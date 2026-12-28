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

async function signInAnon(): Promise<{ client: SupabaseClient; userId: string }> {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user) throw new Error(`Anonymous sign-in failed: ${error?.message ?? 'no user'}`);
  return { client, userId: data.user.id };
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
    const transfer = await invokeAdmin(A.client, {
      action: 'transfer-commissioner',
      leagueId,
      newCommissionerUserId: userBId,
    });
    record('commissioner can transfer the role', transfer.status === 200, JSON.stringify(transfer.data));
    const setPwAfter = await invokeAdmin(B.client, { action: 'set-password', leagueId, password: 'new-pass-345' });
    record('new commissioner can set-password', setPwAfter.status === 200, JSON.stringify(setPwAfter.data));
    const removeA = await invokeAdmin(B.client, { action: 'remove-member', leagueId, memberUserId: userAId });
    record('commissioner can remove a member', removeA.status === 200 && removeA.data.removed === true, JSON.stringify(removeA.data));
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
  const subscribe = (channel: ReturnType<SupabaseClient['channel']>): Promise<void> =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
  const channelA = member
    .channel(`verify-member:${leagueId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'league_rev_pings', filter: `league_id=eq.${leagueId}` },
      () => {
        memberEvents += 1;
      }
    );
  const channelB = nonMember
    .channel(`verify-nonmember:${leagueId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'league_rev_pings', filter: `league_id=eq.${leagueId}` },
      () => {
        nonMemberEvents += 1;
      }
    );
  await Promise.all([subscribe(channelA), subscribe(channelB)]);
  await wait(1000);
  const { data: row } = await service.from('leagues').select('rev').eq('id', leagueId).maybeSingle();
  const nextRev = ((row as { rev?: number } | null)?.rev ?? 0) + 1;
  await service.from('leagues').update({ rev: nextRev }).eq('id', leagueId);
  for (let i = 0; i < 30 && memberEvents === 0; i += 1) await wait(200);
  await wait(1000);
  record('member receives Realtime rev pings', memberEvents > 0, `events=${memberEvents}`);
  record('non-member receives no Realtime rev pings', nonMemberEvents === 0, `events=${nonMemberEvents}`);
  await member.removeChannel(channelA);
  await nonMember.removeChannel(channelB);
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
