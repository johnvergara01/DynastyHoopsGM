/**
 * Supabase Edge Function source for league administration. Bundled with
 * esbuild into supabase/functions/league-admin/index.ts (see package.json
 * `build:league-admin-function`).
 *
 * Actions: create-league, join-league, set-password, remove-member,
 * unban-member, release-team, list-members, transfer-commissioner.
 *
 * Security:
 *  - Every call verifies the caller's Supabase user JWT with auth.getUser
 *    (gateway API keys are rejected). The user id always comes from the
 *    verified token, never from the request body.
 *  - Membership/role checks happen server-side with the service-role client.
 *  - Password hashing/verification run in service-role-only SQL functions.
 *  - Join failures and league creation are rate-limited.
 *  - Passwords, hashes, invite codes and tokens are never logged.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  cloudErrorMessage,
  isTerminalAccessCode,
  isValidInviteCodeFormat,
  normalizeInviteInput,
  validateLeaguePassword,
  MAX_STATE_JSON_BYTES,
  MAX_LEAGUE_NAME_LENGTH,
  utf8ByteLength,
} from '../src/storage/cloudAccess';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): void;
};

const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_STATE_BYTES = MAX_STATE_JSON_BYTES;
// Rate limits are relaxed while the multiplayer flow is under test. Override
// any of them with Supabase function secrets (for example CREATE_USER_LIMIT).
function envLimit(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  const value = raw ? Number(raw) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}
const JOIN_FAIL_LIMIT = envLimit('JOIN_FAIL_LIMIT', 50);
const JOIN_FAIL_WINDOW_S = 15 * 60;
const CREATE_USER_LIMIT = envLimit('CREATE_USER_LIMIT', 50);
const CREATE_IP_LIMIT = envLimit('CREATE_IP_LIMIT', 200);
const CREATE_GLOBAL_LIMIT = envLimit('CREATE_GLOBAL_LIMIT', 5000);
const CREATE_WINDOW_S = 24 * 60 * 60;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

class ApiError extends Error {
  status: number;
  code: string;
  constructor(code: string, status = 400, message?: string) {
    super(message ?? cloudErrorMessage(code));
    this.code = code;
    this.status = status;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function pgError(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { message?: string; code?: string };
    return [e.message, e.code && `code=${e.code}`].filter(Boolean).join(' | ');
  }
  return String(error);
}

function normalizeErrorCode(message: string): string {
  for (const code of [
    'invalid_input',
    'state_too_large',
    'payload_too_large',
    'league_full',
    'access_removed',
  ]) {
    if (message.includes(code)) return code;
  }
  if (message.includes('duplicate key')) return 'invalid_input';
  return 'server_error';
}

function randomInviteCode(): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  // 24 chars of base62 ≈ 143 bits; rejection sampling avoids modulo bias.
  const out: string[] = [];
  const limit = 256 - (256 % alphabet.length);
  while (out.length < 24) {
    const bytes = new Uint8Array(48);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= limit) continue;
      out.push(alphabet[byte % alphabet.length]);
      if (out.length === 24) break;
    }
  }
  return `league-${out.join('')}`;
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
  const real = req.headers.get('x-real-ip');
  return real?.trim() || 'unknown';
}

async function getVerifiedUserId(
  req: Request,
  service: SupabaseClient
): Promise<string> {
  const header = req.headers.get('Authorization') ?? req.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new ApiError('access_denied', 401);
  const token = match[1].trim();
  // API keys are not user sessions; a user JWT has three dot-separated parts.
  if (!token || token.split('.').length !== 3) {
    throw new ApiError('access_denied', 401);
  }
  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user?.id) {
    throw new ApiError('access_denied', 401);
  }
  return data.user.id;
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const lengthHeader = req.headers.get('content-length');
  if (lengthHeader && Number(lengthHeader) > MAX_BODY_BYTES) {
    throw new ApiError('invalid_input', 413, 'Request body is too large.');
  }
  const text = await req.text();
  if (utf8ByteLength(text) > MAX_BODY_BYTES) {
    throw new ApiError('invalid_input', 413, 'Request body is too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError('invalid_input', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError('invalid_input', 400);
  }
  return parsed as Record<string, unknown>;
}

function str(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function bool(value: unknown): boolean {
  return value === true;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

async function rateLimitCheck(
  service: SupabaseClient,
  keys: { key: string; limit: number; windowSeconds: number }[]
): Promise<boolean> {
  for (const { key, limit, windowSeconds } of keys) {
    const { data, error } = await service.rpc('rate_limit_check', {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) throw error;
    if (data === false) return false;
  }
  return true;
}

async function rateLimitBump(
  service: SupabaseClient,
  key: string,
  windowSeconds: number
): Promise<number> {
  const { data, error } = await service.rpc('rate_limit_bump', {
    p_key: key,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return typeof data === 'number' ? data : 0;
}

async function recordJoinFailure(
  service: SupabaseClient,
  userId: string,
  ip: string,
  code: string
): Promise<void> {
  const keys = [
    `join-fail:user:${userId}`,
    `join-fail:ip:${ip}`,
    `join-fail:league:${code || 'unknown'}`,
  ];
  for (const key of keys) {
    try {
      await rateLimitBump(service, key, JOIN_FAIL_WINDOW_S);
    } catch {
      // Rate-limit bookkeeping must not change the join error.
    }
  }
}

async function getActiveMembership(
  service: SupabaseClient,
  leagueId: string,
  userId: string
): Promise<{
  role: string;
  removed_at: string | null;
  gm_id?: string | null;
  team_id?: string | null;
} | null> {
  const { data, error } = await service
    .from('league_members')
    .select('role, removed_at, gm_id, team_id')
    .eq('league_id', leagueId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (
    (data as {
      role: string;
      removed_at: string | null;
      gm_id?: string | null;
      team_id?: string | null;
    } | null) ?? null
  );
}

async function requireCommissioner(
  service: SupabaseClient,
  leagueId: string,
  userId: string
): Promise<void> {
  const membership = await getActiveMembership(service, leagueId, userId);
  if (!membership || membership.removed_at || membership.role !== 'commissioner') {
    throw new ApiError('access_denied', 403);
  }
}

async function legacyJoinsOpen(service: SupabaseClient): Promise<boolean> {
  const { data, error } = await service
    .from('service_config')
    .select('value')
    .eq('key', 'legacy_join_until')
    .maybeSingle();
  if (error) throw error;
  const value = (data as { value?: unknown } | null)?.value;
  if (typeof value !== 'string') return false;
  const deadline = Date.parse(value);
  return Number.isFinite(deadline) && Date.now() <= deadline;
}

async function handleCreateLeague(
  service: SupabaseClient,
  userId: string,
  ip: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const name = str(body.name, MAX_LEAGUE_NAME_LENGTH + 1);
  if (!name || name.length > MAX_LEAGUE_NAME_LENGTH) {
    throw new ApiError('invalid_input', 400, 'League name must be 1-60 characters.');
  }
  const gmId = str(body.gmId, 81);
  if (!gmId || gmId.length > 80 || !/^[A-Za-z0-9_-]+$/.test(gmId)) {
    throw new ApiError('invalid_input', 400, 'Invalid GM id.');
  }
  const stateJson = body.stateJson;
  if (!stateJson || typeof stateJson !== 'object' || Array.isArray(stateJson)) {
    throw new ApiError('invalid_input', 400, 'Invalid league state.');
  }
  const schemaVersion = (stateJson as { schemaVersion?: unknown }).schemaVersion;
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1 ||
    schemaVersion > 1000
  ) {
    throw new ApiError('invalid_input', 400, 'Unsupported league save version.');
  }
  const serialized = JSON.stringify(stateJson);
  if (utf8ByteLength(serialized) > MAX_STATE_BYTES) {
    throw new ApiError('state_too_large', 413);
  }
  let password: string | null = null;
  if (body.password !== undefined && body.password !== null && body.password !== '') {
    if (typeof body.password !== 'string') {
      throw new ApiError('invalid_input', 400);
    }
    const passwordError = validateLeaguePassword(body.password);
    if (passwordError) {
      throw new ApiError('invalid_input', 400, passwordError);
    }
    password = body.password;
  }
  const meta =
    body.league && typeof body.league === 'object' && !Array.isArray(body.league)
      ? (body.league as Record<string, unknown>)
      : {};
  const nextSimRaw = str(meta.nextSimTimestamp, 64);
  const nextSim = Number.isFinite(Date.parse(nextSimRaw))
    ? nextSimRaw
    : new Date(Date.now() + 8 * 3600 * 1000).toISOString();

  // Idempotency token: a retried create call with the same client token (for
  // example after a lost response) returns the league already created instead
  // of making a duplicate.
  const rawToken = str(body.clientToken, 120);
  const clientToken = /^[A-Za-z0-9_-]{8,120}$/.test(rawToken) ? rawToken : '';
  if (clientToken) {
    const { data: existingKey, error: keyError } = await service
      .from('league_creation_keys')
      .select('league_id')
      .eq('token', clientToken)
      .maybeSingle();
    if (keyError) throw keyError;
    const existingId = (existingKey as { league_id?: string } | null)?.league_id;
    if (existingId) {
      const { data: existingLeague } = await service
        .from('leagues')
        .select('id')
        .eq('id', existingId)
        .maybeSingle();
      if (existingLeague) return { leagueId: existingId, reused: true };
      await service.from('league_creation_keys').delete().eq('token', clientToken);
    }
  }

  // Count create attempts (user, IP, global) after validation.
  const userCount = await rateLimitBump(
    service,
    `create:user:${userId}`,
    CREATE_WINDOW_S
  );
  if (userCount > CREATE_USER_LIMIT) throw new ApiError('rate_limited', 429);
  const ipCount = await rateLimitBump(
    service,
    `create:ip:${ip}`,
    CREATE_WINDOW_S
  );
  if (ipCount > CREATE_IP_LIMIT) throw new ApiError('rate_limited', 429);
  const globalCount = await rateLimitBump(
    service,
    'create:global',
    CREATE_WINDOW_S
  );
  if (globalCount > CREATE_GLOBAL_LIMIT) throw new ApiError('rate_limited', 429);

  const leagueId = randomInviteCode();
  if (clientToken) {
    // Claim the token first. A concurrent retry loses the insert and gets the
    // winner's league id instead of creating a second league.
    const { error: claimError } = await service
      .from('league_creation_keys')
      .insert({ token: clientToken, league_id: leagueId });
    if (claimError) {
      const { data: existingKey } = await service
        .from('league_creation_keys')
        .select('league_id')
        .eq('token', clientToken)
        .maybeSingle();
      const existingId = (existingKey as { league_id?: string } | null)?.league_id;
      if (existingId) {
        for (let i = 0; i < 20; i += 1) {
          const { data: ready } = await service
            .from('leagues')
            .select('id')
            .eq('id', existingId)
            .maybeSingle();
          if (ready) return { leagueId: existingId, reused: true };
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      throw claimError;
    }
  }
  const { error } = await service.rpc('create_league_tx', {
    p_id: leagueId,
    p_name: name,
    p_season_year: Math.round(num(meta.seasonYear, 2026)),
    p_current_game_day: Math.round(num(meta.currentGameDay, 1)),
    p_next_sim_timestamp: nextSim,
    p_sim_interval_hours: Math.round(num(meta.simIntervalHours, 8)),
    p_salary_cap: Math.round(num(meta.salaryCap, 140_000_000)),
    p_state_json: stateJson,
    p_draft_active: bool(meta.draftActive),
    p_clock_command_pending: bool(meta.clockCommandPending),
    p_clock_paused: bool(meta.clockPaused),
    p_gm_id: gmId,
    p_user_id: userId,
    p_password: password,
  });
  if (error) {
    if (clientToken) {
      await service.from('league_creation_keys').delete().eq('token', clientToken);
    }
    const message = pgError(error);
    const code = normalizeErrorCode(message);
    throw new ApiError(code, code === 'invalid_input' ? 400 : code === 'server_error' ? 500 : 413);
  }
  try {
    await service.rpc('prune_rate_limits');
  } catch {
    // Best-effort cleanup.
  }
  return { leagueId };
}

async function handleJoinLeague(
  service: SupabaseClient,
  userId: string,
  ip: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const rawCode = str(body.code, 200);
  const code = normalizeInviteInput(rawCode);
  const gmId = str(body.gmId, 81);
  if (gmId && (gmId.length > 80 || !/^[A-Za-z0-9_-]+$/.test(gmId))) {
    throw new ApiError('invalid_input', 400, 'Invalid GM id.');
  }
  const password =
    typeof body.password === 'string' && body.password.length > 0
      ? body.password
      : null;

  // Block repeated failed attempts before any password comparison.
  const allowed = await rateLimitCheck(service, [
    { key: `join-fail:user:${userId}`, limit: JOIN_FAIL_LIMIT, windowSeconds: JOIN_FAIL_WINDOW_S },
    { key: `join-fail:ip:${ip}`, limit: JOIN_FAIL_LIMIT, windowSeconds: JOIN_FAIL_WINDOW_S },
    ...(code
      ? [{ key: `join-fail:league:${code}`, limit: JOIN_FAIL_LIMIT, windowSeconds: JOIN_FAIL_WINDOW_S }]
      : []),
  ]);
  if (!allowed) throw new ApiError('rate_limited', 429);

  if (!code || !isValidInviteCodeFormat(code)) {
    await recordJoinFailure(service, userId, ip, code);
    throw new ApiError('invalid_code_or_password', 400);
  }

  const { data: league, error: leagueError } = await service
    .from('leagues')
    .select('id, state_json, security_version')
    .eq('id', code)
    .maybeSingle();
  if (leagueError) throw leagueError;
  if (!league) {
    await recordJoinFailure(service, userId, ip, code);
    // Saved-league auto-rejoin (rejoin: true) gets a clear "deleted" error
    // so the app can stop retrying and explain that the league is gone. Typed
    // invite codes keep the generic error so codes stay unenumerable.
    if (body.rejoin === true) throw new ApiError('league_not_found', 404);
    throw new ApiError('invalid_code_or_password', 400);
  }
  const securityVersion = num(
    (league as { security_version?: unknown }).security_version,
    0
  );

  const existing = await getActiveMembership(service, code, userId);
  if (existing) {
    if (existing.removed_at) {
      throw new ApiError('access_removed', 403);
    }
    // Safe legacy backfill: the SQL function locks the league row and only
    // accepts the gmId when no other active member uses it and it does not own
    // a different team. A rejected backfill is a silent no-op.
    if (!existing.gm_id && gmId) {
      const { error: backfillError } = await service.rpc('backfill_member_gm_tx', {
        p_league_id: code,
        p_user_id: userId,
        p_gm_id: gmId,
      });
      if (backfillError) throw backfillError;
    }
    return { leagueId: code, role: existing.role };
  }

  // Optional password check (never reveals whether the code exists).
  const { data: secret, error: secretError } = await service
    .from('league_secrets')
    .select('password_hash')
    .eq('league_id', code)
    .maybeSingle();
  if (secretError) throw secretError;
  const hasPassword = Boolean((secret as { password_hash?: unknown } | null)?.password_hash);

  if (securityVersion < 1) {
    const windowOpen = await legacyJoinsOpen(service);
    if (!windowOpen && !hasPassword) {
      await recordJoinFailure(service, userId, ip, code);
      throw new ApiError('invalid_code_or_password', 400);
    }
  }

  if (hasPassword) {
    if (!password) {
      await recordJoinFailure(service, userId, ip, code);
      throw new ApiError('invalid_code_or_password', 400);
    }
    const { data: valid, error: verifyError } = await service.rpc(
      'verify_league_password',
      { p_league_id: code, p_password: password }
    );
    if (verifyError) throw verifyError;
    if (valid !== true) {
      await recordJoinFailure(service, userId, ip, code);
      throw new ApiError('invalid_code_or_password', 400);
    }
  }

  // A league with every franchise owned by another GM is full. Check this
  // after the password gate so the response never reveals a code to a
  // non-member; existing members already returned above. Only an actually
  // unowned team counts as open: gmId is caller-supplied, so matching an
  // existing owner's gmId must never bypass the full-league gate. The
  // transactional join RPC repeats this check under a row lock.
  const teams = ((league as { state_json?: { teams?: unknown } }).state_json?.teams ??
    []) as unknown;
  if (Array.isArray(teams) && teams.length > 0) {
    const hasOpenTeam = teams.some((team) => {
      if (!team || typeof team !== 'object') return false;
      const t = team as { id?: unknown; ownerUserId?: unknown };
      if (typeof t.id !== 'string' || !t.id) return false;
      return !t.ownerUserId;
    });
    if (!hasOpenTeam) throw new ApiError('league_full', 409);
  }

  // One transaction: compute the role under the league lock (including the
  // legacy commissioner rule), check the league again, claim the first open
  // team for this GM, insert the membership and bump rev. Concurrent joins for
  // the last open team or the legacy commissioner role cannot both succeed.
  const { error: insertError } = await service.rpc('join_league_tx', {
    p_league_id: code,
    p_user_id: userId,
    p_gm_id: gmId,
  });
  if (insertError) {
    const errCode = normalizeErrorCode(pgError(insertError));
    if (errCode === 'league_full') throw new ApiError('league_full', 409);
    if (errCode === 'access_removed') throw new ApiError('access_removed', 403);
    throw new ApiError(errCode, errCode === 'server_error' ? 500 : 400);
  }

  // Another request may have inserted a row first — return the stored role.
  const stored = await getActiveMembership(service, code, userId);
  if (!stored) throw new ApiError('server_error', 500);
  if (stored.removed_at) throw new ApiError('access_removed', 403);
  return { leagueId: code, role: stored.role };
}

async function handleSetPassword(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  if (!isValidInviteCodeFormat(leagueId)) throw new ApiError('invalid_input', 400);
  await requireCommissioner(service, leagueId, userId);
  let password: string | null = null;
  if (body.password !== undefined && body.password !== null && body.password !== '') {
    if (typeof body.password !== 'string') throw new ApiError('invalid_input', 400);
    const passwordError = validateLeaguePassword(body.password);
    if (passwordError) throw new ApiError('invalid_input', 400, passwordError);
    password = body.password;
  }
  const { error } = await service.rpc('set_league_password_tx', {
    p_league_id: leagueId,
    p_password: password,
  });
  if (error) {
    const code = normalizeErrorCode(pgError(error));
    throw new ApiError(code, code === 'server_error' ? 500 : 400);
  }
  return { ok: true, passwordSet: password !== null };
}

async function handleRemoveMember(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  const memberUserId = str(body.memberUserId, 64);
  if (!isValidInviteCodeFormat(leagueId) || !/^[0-9a-f-]{36}$/i.test(memberUserId)) {
    throw new ApiError('invalid_input', 400);
  }
  await requireCommissioner(service, leagueId, userId);
  const { data: target, error: targetError } = await service
    .from('league_members')
    .select('role, removed_at')
    .eq('league_id', leagueId)
    .eq('user_id', memberUserId)
    .maybeSingle();
  if (targetError) throw targetError;
  if (!target) throw new ApiError('invalid_input', 400, 'Member not found.');
  const targetRow = target as { role: string; removed_at: string | null };
  // Do not return early for an already-removed row: the RPC also clears the
  // team claim left behind by old removal calls and rechecks the last-
  // commissioner rule under the league lock.
  if (targetRow.role === 'commissioner' && !targetRow.removed_at) {
    const { data: commissioners, error: countError } = await service
      .from('league_members')
      .select('user_id')
      .eq('league_id', leagueId)
      .eq('role', 'commissioner')
      .is('removed_at', null);
    if (countError) throw countError;
    if ((commissioners ?? []).length <= 1) {
      throw new ApiError(
        'invalid_input',
        400,
        'Promote another commissioner before removing the last one.'
      );
    }
  }
  // One transaction: mark the member removed, free their team claim, clear
  // their push/watchlist data and bump rev so every device reloads the state.
  const { error } = await service.rpc('remove_league_member_tx', {
    p_league_id: leagueId,
    p_user_id: memberUserId,
  });
  if (error) {
    const code = normalizeErrorCode(pgError(error));
    throw new ApiError(code, code === 'server_error' ? 500 : 400);
  }
  return { removed: true };
}

async function handleUnbanMember(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  const memberUserId = str(body.memberUserId, 64);
  if (!isValidInviteCodeFormat(leagueId) || !/^[0-9a-f-]{36}$/i.test(memberUserId)) {
    throw new ApiError('invalid_input', 400);
  }
  await requireCommissioner(service, leagueId, userId);
  // One transaction: verify the target row exists and no other active member
  // now uses its gm_id before restoring access.
  const { error } = await service.rpc('unban_league_member_tx', {
    p_league_id: leagueId,
    p_user_id: memberUserId,
  });
  if (error) {
    const message = pgError(error);
    if (message.includes('gm_id_in_use')) {
      throw new ApiError(
        'invalid_input',
        400,
        'Cannot restore this member: their GM id is used by another active member.'
      );
    }
    const code = normalizeErrorCode(message);
    throw new ApiError(
      code,
      code === 'server_error' ? 500 : 400,
      code === 'invalid_input' ? 'Member not found.' : undefined
    );
  }
  return { unbanned: true };
}

async function handleReleaseTeam(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  const teamId = str(body.teamId, 80);
  if (!isValidInviteCodeFormat(leagueId) || teamId === '') {
    throw new ApiError('invalid_input', 400);
  }
  await requireCommissioner(service, leagueId, userId);
  // One transaction: verify the team exists in state_json, clear its owner,
  // push token and draft watchlist, and bump rev so every device reloads.
  const { error } = await service.rpc('release_league_team_tx', {
    p_league_id: leagueId,
    p_team_id: teamId,
  });
  if (error) {
    const code = normalizeErrorCode(pgError(error));
    throw new ApiError(
      code,
      code === 'server_error' ? 500 : 400,
      code === 'invalid_input' ? 'Team not found.' : undefined
    );
  }
  return { released: true };
}

async function handleListMembers(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  if (!isValidInviteCodeFormat(leagueId)) throw new ApiError('invalid_input', 400);
  const membership = await getActiveMembership(service, leagueId, userId);
  if (!membership || membership.removed_at) {
    throw new ApiError('access_denied', 403);
  }
  const isCommissioner = membership.role === 'commissioner';
  let query = service
    .from('league_members')
    .select('user_id, gm_id, team_id, role, joined_at, removed_at')
    .eq('league_id', leagueId);
  if (!isCommissioner) query = query.is('removed_at', null);
  const { data, error } = await query.order('joined_at', { ascending: true });
  if (error) throw error;
  const members = ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    user_id: row.user_id,
    gm_id: row.gm_id ?? null,
    team_id: row.team_id ?? null,
    role: row.role,
    joined_at: row.joined_at,
    ...(isCommissioner ? { removed_at: row.removed_at ?? null } : {}),
  }));
  return { members };
}

async function handleTransferCommissioner(
  service: SupabaseClient,
  userId: string,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const leagueId = str(body.leagueId, 100);
  const newCommissioner = str(body.newCommissionerUserId, 64);
  if (!isValidInviteCodeFormat(leagueId) || !/^[0-9a-f-]{36}$/i.test(newCommissioner)) {
    throw new ApiError('invalid_input', 400);
  }
  await requireCommissioner(service, leagueId, userId);
  const { error } = await service.rpc('transfer_league_commissioner_tx', {
    p_league_id: leagueId,
    p_new_user: newCommissioner,
  });
  if (error) {
    const code = normalizeErrorCode(pgError(error));
    throw new ApiError(code, code === 'server_error' ? 500 : 400);
  }
  return { ok: true };
}

async function handle(
  service: SupabaseClient,
  req: Request
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'invalid_input', message: 'Use POST.' }, 405);
  }
  const userId = await getVerifiedUserId(req, service);
  const body = await readJsonBody(req);
  const action = str(body.action, 40);
  const ip = clientIp(req);
  let result: Record<string, unknown>;
  switch (action) {
    case 'create-league':
      result = await handleCreateLeague(service, userId, ip, body);
      break;
    case 'join-league':
      result = await handleJoinLeague(service, userId, ip, body);
      break;
    case 'set-password':
      result = await handleSetPassword(service, userId, body);
      break;
    case 'remove-member':
      result = await handleRemoveMember(service, userId, body);
      break;
    case 'unban-member':
      result = await handleUnbanMember(service, userId, body);
      break;
    case 'release-team':
      result = await handleReleaseTeam(service, userId, body);
      break;
    case 'list-members':
      result = await handleListMembers(service, userId, body);
      break;
    case 'transfer-commissioner':
      result = await handleTransferCommissioner(service, userId, body);
      break;
    default:
      throw new ApiError('invalid_input', 400, 'Unknown action.');
  }
  return jsonResponse(result);
}

Deno.serve(async (req) => {
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    return jsonResponse(
      { error: 'server_error', message: 'Supabase service credentials are not configured.' },
      500
    );
  }
  const service = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  try {
    return await handle(service, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return jsonResponse(
        { error: error.code, message: error.message, terminal: isTerminalAccessCode(error.code) },
        error.status
      );
    }
    console.error('league-admin failed:', pgError(error));
    return jsonResponse(
      { error: 'server_error', message: cloudErrorMessage('server_error') },
      500
    );
  }
});
