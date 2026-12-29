/**
 * Live Supabase security verification (SUPABASE_SECURITY_PLAN.md §7.1).
 * Run with tsx after applying supabase/schema.sql and deploying league-admin:
 *
 *   EXPO_PUBLIC_SUPABASE_URL=... EXPO_PUBLIC_SUPABASE_ANON_KEY=... \
 *   SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/verifySupabaseSecurity.ts
 *
 * Uses local env only; never commit keys. Creates temporary leagues/users and
 * deletes them through the service role at the end.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '';
const ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CLOCK_SECRET = process.env.CLOCK_CRON_SECRET ?? '';

if (!URL || !ANON_KEY || !SERVICE_KEY) {
  console.error('Missing EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}
const checks: Check[] = [];
function record(name: string, ok: boolean, detail?: string): void {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`);
}

function serviceClient(): SupabaseClient {
  return createClient(URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function anonClient(): SupabaseClient {
  return createClient(URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Creates a throwaway authenticated test user through the admin API.
// The app uses anonymous sign-in; the auth service rate-limits repeated
// anonymous sign-ins from one test IP, so the live security script uses
// equivalent authenticated users to stay repeatable. The returned user id is
// deleted in the finally cleanup.
async function signInAnon(): Promise<{ client: SupabaseClient; userId: string }> {
  const admin = serviceClient();
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const email = `audit-${suffix}@example.com`;
  const password = `Audit-${suffix}-9xQ`;
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError || !created.user) {
    throw new Error(`Test user creation failed: ${createError?.message ?? 'no user'}`);
  }
  const client = anonClient();
  const { data: signed, error: signError } = await client.auth.signInWithPassword({ email, password });
  if (signError || !signed.user) {
    await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
    throw new Error(`Test user sign-in failed: ${signError?.message ?? 'no user'}`);
  }
  return { client, userId: created.user.id };
}

async function invokeAdmin(
  client: SupabaseClient,
  body: Record<string, unknown>
): Promise<{ status: number; data: Record<string, unknown> }> {
  const { data, error } = await client.functions.invoke('league-admin', { body });
  if (!error) return { status: 200, data: (data as Record<string, unknown>) ?? {} };
  const context = (error as { context?: { status?: number; json?: () => Promise<unknown> } }).context;
  let payload: Record<string, unknown> = {};
  try {
    payload = ((await context?.json?.()) as Record<string, unknown>) ?? {};
  } catch {
    // ignore non-JSON error bodies
  }
  return { status: context?.status ?? 0, data: payload };
}

function makeStateJson(name: string, schemaVersion = 25): Record<string, unknown> {
  return {
    schemaVersion,
    teams: [{ id: 'T01', ownerUserId: null }],
    players: [],
    schedule: [],
    news: [],
    newsWatch: null,
  };
}

async function expectRows(
  label: string,
  result: PromiseLike<{ data: unknown; error: unknown }>,
  expectEmpty: boolean
): Promise<boolean> {
  try {
    const { data, error } = await result;
    const rows = Array.isArray(data) ? data.length : data ? 1 : 0;
    const reason = error
      ? String((error as { message?: string }).message ?? error)
      : expectEmpty
        ? `got ${rows} rows`
        : 'no rows';
    if (expectEmpty) {
      // PostgREST returns a permission error when the role has no grant, and
      // zero rows when RLS hides them. Both mean the caller cannot read.
      const ok = Boolean(error) || rows === 0;
      record(label, ok, reason);
      return ok;
    }
    const ok = !error && rows > 0;
    record(label, ok, reason);
    return ok;
  } catch (err) {
    record(label, false, String(err));
    return false;
  }
}

async function main(): Promise<void> {
  const service = serviceClient();
  const anon = anonClient();
  const createdLeagues: string[] = [];
  const createdUsers: string[] = [];
  let leagueId = '';
  let userAId = '';
  let userBId = '';

  try {
    // 1. Anon denial ---------------------------------------------------------
    for (const table of [
      'leagues',
      'league_shared_box_scores',
      'league_box_scores',
      'league_rev_pings',
      'league_members',
      'league_secrets',
      'league_join_attempts',
    ]) {
      await expectRows(
        `anon cannot select ${table}`,
        anon.from(table).select('*').limit(1),
        true
      );
    }
    const anonInsert = await anon
      .from('leagues')
      .insert({
        id: 'league-anonsecuritytest',
        name: 'Anon',
        next_sim_timestamp: new Date().toISOString(),
        state_json: makeStateJson('Anon'),
      });
    record('anon cannot insert leagues', Boolean(anonInsert.error), 'insert unexpectedly succeeded');
    const anonHelper = await anon.rpc('is_league_member', { p_league_id: 'league-x' });
    record('anon cannot execute is_league_member', Boolean(anonHelper.error), 'rpc unexpectedly succeeded');
    // Keep one real check of the app's anonymous sign-in path. The bulk checks
    // below use admin-created users to avoid auth rate limits (the app signs in
    // anonymously, so this verifies that provider is still enabled).
    const anonProbe = anonClient();
    const anonSignIn = await anonProbe.auth.signInAnonymously();
    if (anonSignIn.data.user?.id) createdUsers.push(anonSignIn.data.user.id);
    record(
      'anonymous sign-in path works',
      !anonSignIn.error && Boolean(anonSignIn.data.session),
      anonSignIn.error?.message ?? 'no session'
    );

    // 2. Anonymous user A creates a league ----------------------------------
    const A = await signInAnon();
    userAId = A.userId;
    createdUsers.push(userAId);
    const created = await invokeAdmin(A.client, {
      action: 'create-league',
      name: 'Security Test League',
      gmId: 'mp-test-a',
      password: 'correct-horse-1',
      stateJson: makeStateJson('Security Test League'),
      league: { seasonYear: 2026, currentGameDay: 1 },
    });
    leagueId = typeof created.data.leagueId === 'string' ? created.data.leagueId : '';
    record(
      'create-league returns a random league- invite code',
      created.status === 200 && /^league-[A-Za-z0-9]{20,40}$/.test(leagueId),
      JSON.stringify(created.data)
    );
    if (!leagueId) return;
    createdLeagues.push(leagueId);

    await expectRows(
      'creator can read the league',
      A.client.from('leagues').select('id').eq('id', leagueId),
      false
    );
    const directInsert = await A.client.from('leagues').insert({
      id: 'league-directinserttest',
      name: 'Direct',
      next_sim_timestamp: new Date().toISOString(),
      state_json: makeStateJson('Direct'),
    });
    record('member cannot INSERT leagues directly', Boolean(directInsert.error), 'insert unexpectedly succeeded');
    const updateA = await A.client
      .from('leagues')
      .update({ name: 'Security Test League', rev: 1 })
      .eq('id', leagueId)
      .eq('rev', 0)
      .select('rev');
    record(
      'creator can UPDATE the league',
      !updateA.error && Array.isArray(updateA.data) && updateA.data.length === 1,
      updateA.error?.message
    );
    const secretRead = await A.client.from('league_secrets').select('*').limit(1);
    record(
      'members cannot read league_secrets',
      Boolean(secretRead.error) || (secretRead.data ?? []).length === 0,
      'secret row visible'
    );

    // 3. Non-member B --------------------------------------------------------
    const B = await signInAnon();
    userBId = B.userId;
    createdUsers.push(userBId);
    await expectRows(
      'non-member cannot read the league',
      B.client.from('leagues').select('id').eq('id', leagueId),
      true
    );
    const updateB = await B.client.from('leagues').update({ name: 'Hacked' }).eq('id', leagueId).select('id');
    record(
      'non-member cannot update the league',
      Boolean(updateB.error) || (updateB.data ?? []).length === 0,
      'update unexpectedly succeeded'
    );
    const wrongCode = await invokeAdmin(B.client, { action: 'join-league', code: 'league-wrongcode', gmId: 'mp-test-b' });
    record(
      'join with wrong code returns generic invalid_code_or_password',
      wrongCode.data.error === 'invalid_code_or_password',
      JSON.stringify(wrongCode.data)
    );
    const wrongPassword = await invokeAdmin(B.client, {
      action: 'join-league',
      code: leagueId,
      password: 'wrong-password',
      gmId: 'mp-test-b',
    });
    record(
      'join with wrong password returns invalid_code_or_password',
      wrongPassword.data.error === 'invalid_code_or_password',
      JSON.stringify(wrongPassword.data)
    );
    const joined = await invokeAdmin(B.client, {
      action: 'join-league',
      code: leagueId,
      password: 'correct-horse-1',
      gmId: 'mp-test-b',
    });
    record(
      'user B joins with the right code + password as member',
      joined.status === 200 && joined.data.role === 'member',
      JSON.stringify(joined.data)
    );
    await expectRows(
      'member B can read the league',
      B.client.from('leagues').select('id').eq('id', leagueId),
      false
    );

    // 4. Commissioner checks -------------------------------------------------
    const listB = await invokeAdmin(B.client, { action: 'list-members', leagueId });
    record(
      'member can list members',
      listB.status === 200 && Array.isArray(listB.data.members) && (listB.data.members as unknown[]).length >= 2,
      JSON.stringify(listB.data)
    );
    const setPwB = await invokeAdmin(B.client, { action: 'set-password', leagueId, password: 'another-pass-2' });
    record('non-commissioner cannot set-password', setPwB.data.error === 'access_denied', JSON.stringify(setPwB.data));
    const removeB = await invokeAdmin(B.client, { action: 'remove-member', leagueId, memberUserId: userAId });
    record('non-commissioner cannot remove-member', removeB.data.error === 'access_denied', JSON.stringify(removeB.data));
    const promoteB = await invokeAdmin(B.client, {
      action: 'transfer-commissioner',
      leagueId,
      newCommissionerUserId: userBId,
    });
    record('non-commissioner cannot transfer-commissioner', promoteB.data.error === 'access_denied', JSON.stringify(promoteB.data));
    // Give A a claimed team with push/watchlist data so remove-member can be
    // checked for freeing the franchise and stripping private fields.
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            {
              id: 'T01',
              ownerUserId: 'mp-test-a',
              draftPushToken: 'push-token-a',
              draftWatchlistIds: ['p1'],
            },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    // A legacy membership with no gm_id cannot be promoted until the member
    // rejoins to backfill it safely (team_id alone is not trusted).
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: 'T01' })
      .eq('league_id', leagueId)
      .eq('user_id', userBId);
    const transferNoGm = await invokeAdmin(A.client, {
      action: 'transfer-commissioner',
      leagueId,
      newCommissionerUserId: userBId,
    });
    record(
      'transfer rejects a legacy member with no gm_id',
      transferNoGm.data.error === 'invalid_input',
      JSON.stringify(transferNoGm.data)
    );
    const backfillJoin = await invokeAdmin(B.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-b',
    });
    const backfilledMembership = await service
      .from('league_members')
      .select('gm_id, role')
      .eq('league_id', leagueId)
      .eq('user_id', userBId)
      .maybeSingle();
    const backfilledRow = backfilledMembership.data as { gm_id?: string | null; role?: string } | null;
    record(
      'legacy backfill refuses a team owner gmId when the recorded team differs',
      backfillJoin.status === 200 && backfilledRow?.gm_id === null,
      JSON.stringify({ res: backfillJoin.data, backfilledRow })
    );
    // A validly migrated membership has its gm_id already; restore it so the
    // transfer checks below can run.
    await service
      .from('league_members')
      .update({ gm_id: 'mp-test-b', team_id: null })
      .eq('league_id', leagueId)
      .eq('user_id', userBId);
    const transfer = await invokeAdmin(A.client, {
      action: 'transfer-commissioner',
      leagueId,
      newCommissionerUserId: userBId,
    });
    record('commissioner can transfer the role', transfer.status === 200, JSON.stringify(transfer.data));
    const transferRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const transferState = (
      transferRow.data as { state_json?: { commissionerUserId?: unknown } } | null
    );
    record(
      'transfer updates state_json.commissionerUserId atomically',
      transferState?.state_json?.commissionerUserId === 'mp-test-b',
      JSON.stringify(transferState?.state_json?.commissionerUserId)
    );
    const promotedMembership = await service
      .from('league_members')
      .select('gm_id, role')
      .eq('league_id', leagueId)
      .eq('user_id', userBId)
      .maybeSingle();
    const promotedRow = promotedMembership.data as { gm_id?: string | null; role?: string } | null;
    record(
      'transfer promotes the member with the matching gm_id',
      promotedRow?.gm_id === 'mp-test-b' && promotedRow?.role === 'commissioner',
      JSON.stringify(promotedRow)
    );
    const setPwAfter = await invokeAdmin(B.client, { action: 'set-password', leagueId, password: 'new-pass-345' });
    record('new commissioner can set-password', setPwAfter.status === 200, JSON.stringify(setPwAfter.data));
    const removeA = await invokeAdmin(B.client, { action: 'remove-member', leagueId, memberUserId: userAId });
    record('commissioner can remove a member', removeA.status === 200 && removeA.data.removed === true, JSON.stringify(removeA.data));
    const removeRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const removedState = removeRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null;
    const removedTeams = Array.isArray(removedState?.state_json?.teams)
      ? removedState.state_json.teams
      : [];
    const freedTeam = removedTeams.find((team) => team.id === 'T01');
    const keptTeam = removedTeams.find((team) => team.id === 'T02');
    record(
      'remove-member frees the removed GM team claim',
      Boolean(freedTeam) &&
        freedTeam?.ownerUserId === null &&
        !('draftPushToken' in (freedTeam ?? {})) &&
        !('draftWatchlistIds' in (freedTeam ?? {})),
      JSON.stringify(freedTeam)
    );
    record(
      'remove-member keeps other teams unchanged',
      keptTeam?.ownerUserId === 'mp-test-b',
      JSON.stringify(keptTeam)
    );
    const removedMembership = await service
      .from('league_members')
      .select('removed_at, team_id')
      .eq('league_id', leagueId)
      .eq('user_id', userAId)
      .maybeSingle();
    const removedRow = removedMembership.data as { removed_at?: string | null; team_id?: string | null } | null;
    record(
      'remove-member marks membership removed and clears team_id',
      Boolean(removedRow?.removed_at) && removedRow?.team_id === null,
      JSON.stringify(removedRow)
    );
    // Legacy rows removed by the old edge function may still own a team. A
    // repeat remove-member must free that team instead of returning early.
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a', draftPushToken: 'legacy-token' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    const removeAgain = await invokeAdmin(B.client, { action: 'remove-member', leagueId, memberUserId: userAId });
    const repairRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const repairTeams = (
      repairRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null
    )?.state_json?.teams ?? [];
    const repairedTeam = repairTeams.find((team) => team.id === 'T01');
    record(
      'repeat remove-member frees a team left locked by the old flow',
      removeAgain.status === 200 &&
        removeAgain.data.removed === true &&
        repairedTeam?.ownerUserId === null &&
        !('draftPushToken' in (repairedTeam ?? {})),
      JSON.stringify({ res: removeAgain.data, repairedTeam })
    );
    await expectRows(
      'removed member cannot read the league',
      A.client.from('leagues').select('id').eq('id', leagueId),
      true
    );
    const rejoinRemoved = await invokeAdmin(A.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-a',
    });
    record('removed member cannot rejoin', rejoinRemoved.data.error === 'access_removed', JSON.stringify(rejoinRemoved.data));
    const lastCommissioner = await invokeAdmin(B.client, {
      action: 'remove-member',
      leagueId,
      memberUserId: userBId,
    });
    record(
      'last active commissioner cannot be removed',
      lastCommissioner.data.error === 'invalid_input',
      JSON.stringify(lastCommissioner.data)
    );
    const unban = await invokeAdmin(B.client, { action: 'unban-member', leagueId, memberUserId: userAId });
    record('commissioner can unban a member', unban.status === 200, JSON.stringify(unban.data));
    await expectRows(
      'unbanned member can read the league again',
      A.client.from('leagues').select('id').eq('id', leagueId),
      false
    );
    const unbanMissing = await invokeAdmin(B.client, {
      action: 'unban-member',
      leagueId,
      memberUserId: '00000000-0000-4000-8000-000000000000',
    });
    record(
      'unban missing member returns invalid_input',
      unbanMissing.data.error === 'invalid_input',
      JSON.stringify(unbanMissing.data)
    );

    // 4b. Full league checks (with and without gmId) ------------------------
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-b' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    const joiner = await signInAnon();
    createdUsers.push(joiner.userId);
    const fullWithGm = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-c',
    });
    record(
      'join full league with gmId returns league_full',
      fullWithGm.data.error === 'league_full',
      JSON.stringify(fullWithGm.data)
    );
    const fullWithoutGm = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
    });
    record(
      'join full league without gmId returns league_full',
      fullWithoutGm.data.error === 'league_full',
      JSON.stringify(fullWithoutGm.data)
    );
    const fullWrongPw = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'wrong-password',
    });
    record(
      'full league check does not reveal status before password',
      fullWrongPw.data.error === 'invalid_code_or_password',
      JSON.stringify(fullWrongPw.data)
    );
    const fullForgedGm = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-b',
    });
    record(
      'join full league with another owner gmId returns league_full',
      fullForgedGm.data.error === 'league_full',
      JSON.stringify(fullForgedGm.data)
    );
    const existingMemberRejoin = await invokeAdmin(B.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-b',
    });
    record(
      'existing member can rejoin a full league',
      existingMemberRejoin.status === 200,
      JSON.stringify(existingMemberRejoin.data)
    );
    await expectRows(
      'rejected joiner is not a member',
      joiner.client.from('leagues').select('id').eq('id', leagueId),
      true
    );
    // With an open team present, a new user still cannot claim another GM's
    // identity (gmId matching an owned team must be rejected).
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: null },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    const forgedOpenGm = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-b',
    });
    record(
      'open-league join rejects a gmId that owns an existing team',
      forgedOpenGm.data.error === 'invalid_input',
      JSON.stringify(forgedOpenGm.data)
    );
    await expectRows(
      'forged-gmId joiner is not a member',
      joiner.client.from('leagues').select('id').eq('id', leagueId),
      true
    );
    // A legitimate new joiner claims the open team in the join transaction.
    const joiner2 = await signInAnon();
    createdUsers.push(joiner2.userId);
    const realJoin = await invokeAdmin(joiner2.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-test-c',
    });
    const joinedRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const joinedTeams = (
      joinedRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null
    )?.state_json?.teams ?? [];
    const claimedByC = joinedTeams.find((team) => team.id === 'T01');
    record(
      'join claims an open team atomically in state_json',
      realJoin.status === 200 && claimedByC?.ownerUserId === 'mp-test-c',
      JSON.stringify({ res: realJoin.data, claimedByC })
    );
    // A legacy member with no gm_id must not be able to adopt another owner's
    // gmId through the backfill, or a later removal would free the victim team.
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: null })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    // Clear A's gm_id too so the rejection comes from the team-owner check
    // rather than the active-member gm_id conflict check.
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: 'T01' })
      .eq('league_id', leagueId)
      .eq('user_id', userAId);
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    const safeBackfill = await invokeAdmin(joiner2.client, {
      action: 'join-league',
      code: leagueId,
      gmId: 'mp-test-c',
    });
    const safeMembership = await service
      .from('league_members')
      .select('gm_id')
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId)
      .maybeSingle();
    record(
      'legacy gm_id backfill accepts a gmId that owns no team',
      safeBackfill.status === 200 && (safeMembership.data as { gm_id?: unknown } | null)?.gm_id === 'mp-test-c',
      JSON.stringify({ res: safeBackfill.data, gm: safeMembership.data })
    );
    // Reset to a legacy null gm_id (with a stale team_id pointing at T01) and
    // try to adopt the owner of T01: the backfill must reject it.
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: 'T01' })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    const spoofBackfill = await invokeAdmin(joiner2.client, {
      action: 'join-league',
      code: leagueId,
      gmId: 'mp-test-a',
    });
    const spoofMembership = await service
      .from('league_members')
      .select('gm_id')
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId)
      .maybeSingle();
    record(
      'legacy gm_id backfill rejects another team owner gmId',
      spoofBackfill.status === 200 && (spoofMembership.data as { gm_id?: unknown } | null)?.gm_id === null,
      JSON.stringify({ res: spoofBackfill.data, gm: spoofMembership.data })
    );
    // A recorded team_id is never trusted for ownership: even when it matches
    // an owned team and no other membership row conflicts, the backfill must
    // refuse the team owner's gmId (stale team_id cannot adopt an identity).
    await service
      .from('league_members')
      .update({ team_id: null })
      .eq('league_id', leagueId)
      .eq('user_id', userAId);
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-c' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    const ownBackfill = await invokeAdmin(joiner2.client, {
      action: 'join-league',
      code: leagueId,
      gmId: 'mp-test-c',
    });
    const ownMembership = await service
      .from('league_members')
      .select('gm_id')
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId)
      .maybeSingle();
    record(
      'legacy backfill refuses a team owner gmId even when recorded team matches',
      ownBackfill.status === 200 &&
        (ownMembership.data as { gm_id?: unknown } | null)?.gm_id === null,
      JSON.stringify({ res: ownBackfill.data, gm: ownMembership.data })
    );
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: 'T01' })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    await service
      .from('league_members')
      .update({ gm_id: 'mp-test-a', team_id: null })
      .eq('league_id', leagueId)
      .eq('user_id', userAId);
    const removeLegacy = await invokeAdmin(B.client, {
      action: 'remove-member',
      leagueId,
      memberUserId: joiner2.userId,
    });
    const victimRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const victimTeam = (
      (victimRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null)
        ?.state_json?.teams ?? []
    ).find((team) => team.id === 'T01');
    record(
      'removing a gm_id-less legacy member with a stale team_id does not free another GM team',
      removeLegacy.status === 200 && victimTeam?.ownerUserId === 'mp-test-a',
      JSON.stringify({ res: removeLegacy.data, victimTeam })
    );
    // A sole legacy null-gm member's own recorded team is cleared on removal,
    // including its push token and watchlist.
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
            { id: 'T03', ownerUserId: null },
          ],
        },
      })
      .eq('id', leagueId);
    const legacyClearUser = await signInAnon();
    createdUsers.push(legacyClearUser.userId);
    const legacyClearJoin = await invokeAdmin(legacyClearUser.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-legacy-clear',
    });
    await service
      .from('league_members')
      .update({ gm_id: null, team_id: 'T03' })
      .eq('league_id', leagueId)
      .eq('user_id', legacyClearUser.userId);
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
            {
              id: 'T03',
              ownerUserId: 'mp-legacy-clear',
              draftPushToken: 'legacy-token-2',
              draftWatchlistIds: ['p2'],
            },
          ],
        },
      })
      .eq('id', leagueId);
    const legacyClearRemove = await invokeAdmin(B.client, {
      action: 'remove-member',
      leagueId,
      memberUserId: legacyClearUser.userId,
    });
    const legacyClearRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const legacyClearTeam = (
      (legacyClearRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null)
        ?.state_json?.teams ?? []
    ).find((team) => team.id === 'T03');
    const legacyClearMember = await service
      .from('league_members')
      .select('team_id')
      .eq('league_id', leagueId)
      .eq('user_id', legacyClearUser.userId)
      .maybeSingle();
    record(
      'removing a null-gm member does not clear a team from team_id alone',
      legacyClearJoin.status === 200 &&
        legacyClearRemove.status === 200 &&
        legacyClearTeam?.ownerUserId === 'mp-legacy-clear' &&
        legacyClearTeam?.draftPushToken === 'legacy-token-2' &&
        (legacyClearMember.data as { team_id?: unknown } | null)?.team_id === null,
      JSON.stringify({
        join: legacyClearJoin.data,
        res: legacyClearRemove.data,
        team: legacyClearTeam,
        member: legacyClearMember.data,
      })
    );
    // Clear C's stale team_id after the removal check so later operations do
    // not depend on it.
    await service
      .from('league_members')
      .update({ team_id: null })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    // Commissioner can free a stuck legacy team and clear its alerts without
    // trusting a stale membership team_id.
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            {
              id: 'T01',
              ownerUserId: 'mp-legacy',
              draftPushToken: 'ExponentPushToken[test]',
              draftWatchlistIds: ['p1'],
            },
            { id: 'T02', ownerUserId: 'mp-test-b' },
          ],
        },
      })
      .eq('id', leagueId);
    await service
      .from('league_members')
      .update({ team_id: 'T01' })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    const releaseNonComm = await invokeAdmin(A.client, {
      action: 'release-team',
      leagueId,
      teamId: 'T01',
    });
    const releaseTeam = await invokeAdmin(B.client, {
      action: 'release-team',
      leagueId,
      teamId: 'T01',
    });
    const releaseRow = await service
      .from('leagues')
      .select('state_json')
      .eq('id', leagueId)
      .maybeSingle();
    const releasedMember = await service
      .from('league_members')
      .select('team_id')
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId)
      .maybeSingle();
    const releasedT01 = (
      (releaseRow.data as { state_json?: { teams?: Array<Record<string, unknown>> } } | null)
        ?.state_json?.teams ?? []
    ).find((team) => team.id === 'T01');
    record(
      'release-team is commissioner only',
      releaseNonComm.data.error === 'access_denied',
      JSON.stringify(releaseNonComm.data)
    );
    record(
      'commissioner can release a claimed legacy team and clear alerts',
      releaseTeam.status === 200 &&
        releasedT01?.ownerUserId === null &&
        !('draftPushToken' in (releasedT01 ?? {})) &&
        !('draftWatchlistIds' in (releasedT01 ?? {})) &&
        (releasedMember.data as { team_id?: unknown } | null)?.team_id === null,
      JSON.stringify({ res: releaseTeam.data, releasedT01, member: releasedMember.data })
    );
    const releaseMissing = await invokeAdmin(B.client, {
      action: 'release-team',
      leagueId,
      teamId: 'T99',
    });
    record(
      'release-team rejects an unknown team',
      releaseMissing.data.error === 'invalid_input',
      JSON.stringify(releaseMissing.data)
    );

    // Legacy league concurrent joins must create exactly one commissioner.
    const legacyId = `league-LegacyRace${Date.now().toString(36)}`;
    const legacyInsert = await service.from('leagues').insert({
      id: legacyId,
      name: 'Legacy Race',
      next_sim_timestamp: new Date().toISOString(),
      state_json: {
        ...makeStateJson('Legacy Race'),
        teams: Array.from({ length: 6 }, (_, i) => ({
          id: `L0${i + 1}`,
          ownerUserId: null,
        })),
      },
      security_version: 0,
    });
    if (!legacyInsert.error) {
      createdLeagues.push(legacyId);
      const racers = [];
      for (let i = 0; i < 6; i += 1) {
        const racer = await signInAnon();
        createdUsers.push(racer.userId);
        racers.push(racer);
      }
      const raceResults = await Promise.all(
        racers.map((racer, i) =>
          invokeAdmin(racer.client, {
            action: 'join-league',
            code: legacyId,
            gmId: `mp-legacy-racer-${i + 1}`,
          })
        )
      );
      const raceCommissioners = raceResults.filter(
        (r) => r.status === 200 && r.data.role === 'commissioner'
      ).length;
      const raceMembers = await service
        .from('league_members')
        .select('role')
        .eq('league_id', legacyId)
        .is('removed_at', null);
      const dbCommissioners = (raceMembers.data ?? []).filter(
        (m) => (m as { role?: unknown }).role === 'commissioner'
      ).length;
      record(
        'concurrent legacy joins create exactly one commissioner',
        raceResults.every((r) => r.status === 200) &&
          raceCommissioners === 1 &&
          dbCommissioners === 1,
        JSON.stringify({
          statuses: raceResults.map((r) => r.status),
          raceCommissioners,
          dbCommissioners,
        })
      );
      // Legacy leagues can have two active commissioner rows. Removing the one
      // named in state_json.commissionerUserId must move the mirror to the
      // remaining DB commissioner so their app controls stay visible.
      await service
        .from('league_members')
        .update({ role: 'member' })
        .eq('league_id', legacyId);
      await service
        .from('league_members')
        .update({ role: 'commissioner', gm_id: 'mp-race-comm-a' })
        .eq('league_id', legacyId)
        .eq('user_id', racers[0].userId);
      await service
        .from('league_members')
        .update({ role: 'commissioner', gm_id: 'mp-race-comm-b' })
        .eq('league_id', legacyId)
        .eq('user_id', racers[1].userId);
      await service
        .from('leagues')
        .update({
          state_json: {
            ...makeStateJson('Legacy Race'),
            commissionerUserId: 'mp-race-comm-a',
            teams: Array.from({ length: 6 }, (_, i) => ({
              id: `L0${i + 1}`,
              ownerUserId: i === 0 ? 'mp-race-comm-a' : i === 1 ? 'mp-race-comm-b' : null,
            })),
          },
          security_version: 0,
        })
        .eq('id', legacyId);
      const removeCoComm = await invokeAdmin(racers[1].client, {
        action: 'remove-member',
        leagueId: legacyId,
        memberUserId: racers[0].userId,
      });
      const commMirrorRow = await service
        .from('leagues')
        .select('state_json, rev')
        .eq('id', legacyId)
        .maybeSingle();
      const commMirror = (
        commMirrorRow.data as { state_json?: { commissionerUserId?: unknown } } | null
      )?.state_json?.commissionerUserId;
      const activeComms = await service
        .from('league_members')
        .select('user_id')
        .eq('league_id', legacyId)
        .eq('role', 'commissioner')
        .is('removed_at', null);
      record(
        'removing one of two legacy commissioners repairs state_json.commissionerUserId',
        removeCoComm.status === 200 &&
          commMirror === 'mp-race-comm-b' &&
          (activeComms.data ?? []).length === 1 &&
          (activeComms.data as Array<{ user_id: string }>)[0]?.user_id === racers[1].userId,
        JSON.stringify({ res: removeCoComm.data, commMirror, activeComms: activeComms.data })
      );
      // A repeated remove of an already-removed commissioner must repair a
      // stale mirror too, and unbanning that legacy commissioner while another
      // active commissioner remains must demote them to member.
      await service
        .from('leagues')
        .update({
          state_json: {
            ...makeStateJson('Legacy Race'),
            commissionerUserId: 'mp-race-comm-a',
            teams: Array.from({ length: 6 }, (_, i) => ({
              id: `L0${i + 1}`,
              ownerUserId: i === 0 ? 'mp-race-comm-a' : i === 1 ? 'mp-race-comm-b' : null,
            })),
          },
          security_version: 0,
        })
        .eq('id', legacyId);
      const repeatRemoveCoComm = await invokeAdmin(racers[1].client, {
        action: 'remove-member',
        leagueId: legacyId,
        memberUserId: racers[0].userId,
      });
      const repeatMirrorRow = await service
        .from('leagues')
        .select('state_json')
        .eq('id', legacyId)
        .maybeSingle();
      const repeatMirror = (
        repeatMirrorRow.data as { state_json?: { commissionerUserId?: unknown } } | null
      )?.state_json?.commissionerUserId;
      record(
        'repeat removal of an already-removed commissioner repairs a stale mirror',
        repeatRemoveCoComm.status === 200 && repeatMirror === 'mp-race-comm-b',
        JSON.stringify({ res: repeatRemoveCoComm.data, repeatMirror })
      );
      const unbanLegacyComm = await invokeAdmin(racers[1].client, {
        action: 'unban-member',
        leagueId: legacyId,
        memberUserId: racers[0].userId,
      });
      const restoredComm = await service
        .from('league_members')
        .select('role, removed_at')
        .eq('league_id', legacyId)
        .eq('user_id', racers[0].userId)
        .maybeSingle();
      const unbanMirrorRow = await service
        .from('leagues')
        .select('state_json')
        .eq('id', legacyId)
        .maybeSingle();
      const unbanMirror = (
        unbanMirrorRow.data as { state_json?: { commissionerUserId?: unknown } } | null
      )?.state_json?.commissionerUserId;
      const commsAfterUnban = await service
        .from('league_members')
        .select('user_id')
        .eq('league_id', legacyId)
        .eq('role', 'commissioner')
        .is('removed_at', null);
      record(
        'unbanning a legacy commissioner with another active one demotes them to member',
        unbanLegacyComm.status === 200 &&
          (restoredComm.data as { role?: unknown; removed_at?: unknown } | null)?.role === 'member' &&
          (restoredComm.data as { removed_at?: unknown } | null)?.removed_at === null &&
          unbanMirror === 'mp-race-comm-b' &&
          (commsAfterUnban.data ?? []).length === 1 &&
          (commsAfterUnban.data as Array<{ user_id: string }>)[0]?.user_id === racers[1].userId,
        JSON.stringify({
          res: unbanLegacyComm.data,
          restored: restoredComm.data,
          unbanMirror,
          comms: commsAfterUnban.data,
        })
      );
      // Mirror repair must also run when the target is a non-commissioner
      // whose gmId still sits in a stale mirror.
      await service
        .from('leagues')
        .update({
          state_json: {
            ...makeStateJson('Legacy Race'),
            commissionerUserId: 'mp-race-comm-a',
            teams: Array.from({ length: 6 }, (_, i) => ({
              id: `L0${i + 1}`,
              ownerUserId: i === 0 ? 'mp-race-comm-a' : i === 1 ? 'mp-race-comm-b' : null,
            })),
          },
          security_version: 0,
        })
        .eq('id', legacyId);
      const removeNonComm = await invokeAdmin(racers[1].client, {
        action: 'remove-member',
        leagueId: legacyId,
        memberUserId: racers[0].userId,
      });
      const nonCommMirrorRow = await service
        .from('leagues')
        .select('state_json')
        .eq('id', legacyId)
        .maybeSingle();
      const nonCommMirror = (
        nonCommMirrorRow.data as { state_json?: { commissionerUserId?: unknown } } | null
      )?.state_json?.commissionerUserId;
      record(
        'removing a non-commissioner member repairs a stale mirror',
        removeNonComm.status === 200 && nonCommMirror === 'mp-race-comm-b',
        JSON.stringify({ res: removeNonComm.data, nonCommMirror })
      );
      await service
        .from('leagues')
        .update({
          state_json: {
            ...makeStateJson('Legacy Race'),
            commissionerUserId: 'mp-race-comm-a',
            teams: Array.from({ length: 6 }, (_, i) => ({
              id: `L0${i + 1}`,
              ownerUserId: i === 0 ? 'mp-race-comm-a' : i === 1 ? 'mp-race-comm-b' : null,
            })),
          },
          security_version: 0,
        })
        .eq('id', legacyId);
      const unbanNonComm = await invokeAdmin(racers[1].client, {
        action: 'unban-member',
        leagueId: legacyId,
        memberUserId: racers[0].userId,
      });
      const nonCommUnbanRow = await service
        .from('leagues')
        .select('state_json')
        .eq('id', legacyId)
        .maybeSingle();
      const nonCommUnbanMirror = (
        nonCommUnbanRow.data as { state_json?: { commissionerUserId?: unknown } } | null
      )?.state_json?.commissionerUserId;
      record(
        'unbanning a non-commissioner member repairs a stale mirror',
        unbanNonComm.status === 200 && nonCommUnbanMirror === 'mp-race-comm-b',
        JSON.stringify({ res: unbanNonComm.data, nonCommUnbanMirror })
      );
    } else {
      record('legacy race league setup', false, legacyInsert.error.message);
    }

    // A gm_id stays reserved after removal: a new user cannot take it, and an
    // unban refuses a gm_id that another active member now uses.
    await service
      .from('leagues')
      .update({
        state_json: {
          ...makeStateJson('Security Test League'),
          teams: [
            { id: 'T01', ownerUserId: 'mp-test-a' },
            { id: 'T02', ownerUserId: 'mp-test-b' },
            { id: 'T03', ownerUserId: null },
          ],
        },
      })
      .eq('id', leagueId);
    const reuseUser = await signInAnon();
    createdUsers.push(reuseUser.userId);
    const reuseJoin = await invokeAdmin(reuseUser.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-reuse',
    });
    record(
      'new member can join an open team with a fresh gmId',
      reuseJoin.status === 200,
      JSON.stringify(reuseJoin.data)
    );
    const reuseRemove = await invokeAdmin(B.client, {
      action: 'remove-member',
      leagueId,
      memberUserId: reuseUser.userId,
    });
    const reuseAttempt = await invokeAdmin(joiner.client, {
      action: 'join-league',
      code: leagueId,
      password: 'new-pass-345',
      gmId: 'mp-reuse',
    });
    record(
      'removed member gmId cannot be reused by a new user',
      reuseRemove.status === 200 && reuseAttempt.data.error === 'invalid_input',
      JSON.stringify({ remove: reuseRemove.data, attempt: reuseAttempt.data })
    );
    const conflictUnban = await service
      .from('league_members')
      .update({ gm_id: 'mp-test-a' })
      .eq('league_id', leagueId)
      .eq('user_id', joiner2.userId);
    const unbanConflict = await invokeAdmin(B.client, {
      action: 'unban-member',
      leagueId,
      memberUserId: joiner2.userId,
    });
    record(
      'unban refuses a gmId used by another active member',
      !conflictUnban.error &&
        unbanConflict.data.error === 'invalid_input' &&
        /GM id/i.test(String(unbanConflict.data.message ?? '')),
      JSON.stringify(unbanConflict.data)
    );
    const reuseUnban = await invokeAdmin(B.client, {
      action: 'unban-member',
      leagueId,
      memberUserId: reuseUser.userId,
    });
    record(
      'removed member can be restored when their gmId is still free',
      reuseUnban.status === 200,
      JSON.stringify(reuseUnban.data)
    );

    // 5. Limits --------------------------------------------------------------
    const oversized = {
      ...makeStateJson('Big'),
      blob: 'x'.repeat(2 * 1024 * 1024 + 100),
    };
    const bigInsert = await service.from('leagues').insert({
      id: 'league-bigstatesecuritytest',
      name: 'Too Big',
      next_sim_timestamp: new Date().toISOString(),
      state_json: oversized,
    });
    record(
      'oversized state_json is rejected by the DB trigger',
      Boolean(bigInsert.error) && /state_too_large|invalid_input/.test(String(bigInsert.error?.message)),
      bigInsert.error?.message
    );
    const bigBox = await service.from('league_box_scores').insert({
      league_id: leagueId,
      game_id: 'g-big',
      payload: { blob: 'x'.repeat(300 * 1024) },
    });
    record('oversized box score payload is rejected by the DB trigger', Boolean(bigBox.error), 'insert succeeded');

    // 6. Clock ---------------------------------------------------------------
    const clockHeaders = { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}` };
    const clockNoSecret = await fetch(`${URL}/functions/v1/league-clock`, {
      method: 'POST',
      headers: clockHeaders,
      body: '{}',
    });
    record('league-clock without secret returns 401', clockNoSecret.status === 401, String(clockNoSecret.status));
    const clockWrong = await fetch(`${URL}/functions/v1/league-clock`, {
      method: 'POST',
      headers: { ...clockHeaders, 'x-clock-secret': 'definitely-wrong' },
      body: '{}',
    });
    record('league-clock with wrong secret returns 401', clockWrong.status === 401, String(clockWrong.status));
    if (CLOCK_SECRET) {
      const diffFetch = await fetch(`${URL}/functions/v1/league-clock`, {
        method: 'POST',
        headers: { ...clockHeaders, 'x-clock-diag': '1', 'x-clock-secret': CLOCK_SECRET },
        body: '{}',
      });
      const diag = (await diffFetch.json().catch(() => ({}))) as Record<string, unknown>;
      record(
        'x-clock-diag does not expose serviceKeyPrefix',
        !('serviceKeyPrefix' in diag),
        JSON.stringify(diag)
      );
    }

    // 7. Realtime positive / negative ---------------------------------------
    // A is a member again after the unban; use a fresh authenticated user who
    // never joined the league for the non-member negative check.
    const C = await signInAnon();
    createdUsers.push(C.userId);
    await checkRealtime(leagueId, A.client, C.client, service);

    // 8. Cleanup happens in finally.
  } finally {
    for (const id of [
      ...createdLeagues,
      'league-anonsecuritytest',
      'league-directinserttest',
      'league-bigstatesecuritytest',
    ]) {
      try {
        await service.from('leagues').delete().eq('id', id);
      } catch {
        // best effort
      }
    }
    for (const id of createdUsers) {
      try {
        await service.auth.admin.deleteUser(id);
      } catch {
        // best effort
      }
    }
    const failed = checks.filter((c) => !c.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed.`);
    if (failed.length) process.exitCode = 1;
  }
}

async function checkRealtime(
  leagueId: string,
  member: SupabaseClient,
  nonMember: SupabaseClient,
  service: SupabaseClient
): Promise<void> {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  let memberEvents = 0;
  let nonMemberEvents = 0;
  const statuses: string[] = [];

  const runAttempt = async (attempt: number): Promise<void> => {
    let memberStatus = 'none';
    let nonMemberStatus = 'none';
    const subscribe = (
      channel: ReturnType<SupabaseClient['channel']>,
      setStatus: (value: string) => void
    ): Promise<void> =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 8000);
        channel.subscribe((status) => {
          setStatus(status);
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer);
            resolve();
          }
        });
      });
    const suffix = `${leagueId}-${attempt}-${Date.now()}`;
    const channelA = member
      .channel(`verify-member:${suffix}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'league_rev_pings', filter: `league_id=eq.${leagueId}` },
        () => {
          memberEvents += 1;
        }
      );
    const channelB = nonMember
      .channel(`verify-nonmember:${suffix}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'league_rev_pings', filter: `league_id=eq.${leagueId}` },
        () => {
          nonMemberEvents += 1;
        }
      );
    await Promise.all([
      subscribe(channelA, (value) => (memberStatus = value)),
      subscribe(channelB, (value) => (nonMemberStatus = value)),
    ]);
    await wait(1500);
    const { data: row } = await service.from('leagues').select('rev').eq('id', leagueId).maybeSingle();
    const nextRev = ((row as { rev?: number } | null)?.rev ?? 0) + 1;
    await service.from('leagues').update({ rev: nextRev }).eq('id', leagueId);
    for (let i = 0; i < 40 && memberEvents === 0; i += 1) await wait(200);
    await wait(500);
    statuses.push(
      `attempt${attempt} status=${memberStatus}/${nonMemberStatus} events=${memberEvents}/${nonMemberEvents}`
    );
    await member.removeChannel(channelA);
    await nonMember.removeChannel(channelB);
  };

  for (let attempt = 0; attempt < 2 && memberEvents === 0; attempt += 1) {
    await runAttempt(attempt);
  }
  record('member receives Realtime rev pings', memberEvents > 0, statuses.join('; '));
  record(
    'non-member receives no Realtime rev pings',
    nonMemberEvents === 0,
    `events=${nonMemberEvents} ${statuses.join('; ')}`
  );
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
