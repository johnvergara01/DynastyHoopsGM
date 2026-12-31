/**
 * Three-way snapshot merge for cloud sync conflicts. When a compare-and-swap
 * push loses because the cloud rev moved (clock tick, another device), the
 * typical case is benign: the remote change is sim progress (scores, stats,
 * standings) while the local change is a team action (lineup, style, rules).
 * `rebaseSnapshot` diffs both sides against the last-synced snapshot and, when
 * the changed leaf paths do not overlap, applies the local changes onto the
 * remote state so the push can be retried without bugging the GM.
 *
 * Pure functions (no AsyncStorage / Supabase imports) so Node tests can run
 * them directly.
 */
import type { LeagueSnapshot } from '../engine/types';

/** Root fields that are per-device, derived, or handled outside the merge. */
const SKIP_ROOT_KEYS = new Set([
  'cloudRev',
  'lastSyncedAt',
  'userTeamId',
  'sharedBoxScores',
  'schemaVersion',
]);

type Path = (string | number)[];

interface DiffOp {
  path: Path;
  kind: 'set' | 'delete';
  value?: unknown;
  /** Nearest enclosing array path — index shifts make merges unsafe. */
  arrayPath?: Path;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const has = (obj: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

const samePath = (a: Path, b: Path): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** True when `outer` is a prefix of `inner` (or equal). */
const pathWithin = (outer: Path, inner: Path): boolean =>
  outer.length <= inner.length && outer.every((v, i) => v === inner[i]);

function diffInto(
  base: unknown,
  next: unknown,
  path: Path,
  arrayPath: Path | undefined,
  out: DiffOp[]
): void {
  if (Object.is(base, next)) return;
  if (Array.isArray(base) && Array.isArray(next)) {
    const n = Math.max(base.length, next.length);
    for (let i = 0; i < n; i++) {
      const p = [...path, i];
      if (i >= base.length) {
        out.push({ path: p, kind: 'set', value: next[i], arrayPath: arrayPath ?? path });
      } else if (i >= next.length) {
        out.push({ path: p, kind: 'delete', arrayPath: arrayPath ?? path });
      } else {
        diffInto(base[i], next[i], p, arrayPath ?? path, out);
      }
    }
    return;
  }
  if (isPlainObject(base) && isPlainObject(next)) {
    const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
    for (const key of keys) {
      const p = [...path, key];
      const inBase = has(base, key);
      const inNext = has(next, key);
      if (!inBase) {
        out.push({ path: p, kind: 'set', value: next[key], arrayPath });
      } else if (!inNext) {
        out.push({ path: p, kind: 'delete', arrayPath });
      } else {
        diffInto(base[key], next[key], p, arrayPath, out);
      }
    }
    return;
  }
  // Primitive change or type change: the whole value is one leaf op.
  out.push({ path, kind: 'set', value: next, arrayPath });
}

/** Leaf-level changes between two snapshots, ignoring per-device fields. */
function snapshotDiffs(
  base: LeagueSnapshot,
  next: LeagueSnapshot,
  skipKeys: ReadonlySet<string> = new Set()
): DiffOp[] {
  const out: DiffOp[] = [];
  const b = base as unknown as Record<string, unknown>;
  const n = next as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(n)]);
  for (const key of keys) {
    if (SKIP_ROOT_KEYS.has(key) || skipKeys.has(key)) continue;
    const p: Path = [key];
    const inBase = has(b, key);
    const inNext = has(n, key);
    if (!inBase) {
      out.push({ path: p, kind: 'set', value: n[key] });
    } else if (!inNext) {
      out.push({ path: p, kind: 'delete' });
    } else {
      diffInto(b[key], n[key], p, undefined, out);
    }
  }
  return out;
}

const jsonEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

/**
 * Prepend-only feeds that both a clock tick and a local GM action routinely
 * change at index 0 (news, trade history). They merge by keeping both sides'
 * new head items instead of conflicting on index 0.
 */
const PREPEND_LIST_KEYS = ['news', 'tradeHistory'] as const;

function prependedItems(
  base: unknown[],
  next: unknown[]
): { pure: boolean; added: unknown[] } {
  // Pure prepend with an optional tail trim (the fixed-length cap drops the
  // oldest entries): next = [...added, ...base.slice(0, retained)].
  if (base.length === 0) return { pure: true, added: next };
  for (let added = 0; added <= next.length - 1; added++) {
    const retained = next.length - added;
    if (retained > base.length) continue;
    let matches = true;
    for (let i = 0; i < retained; i++) {
      if (!jsonEqual(next[added + i], base[i])) {
        matches = false;
        break;
      }
    }
    if (matches) return { pure: true, added: next.slice(0, added) };
  }
  return { pure: false, added: [] };
}

function listItemKey(key: string, item: unknown): string {
  if (isPlainObject(item)) {
    if (typeof item.id === 'string' || typeof item.id === 'number') {
      return `id:${item.id}`;
    }
    if (key === 'news') {
      return `news:${String(item.seasonYear ?? '')}:${String(item.gameDay ?? '')}:${String(item.text ?? JSON.stringify(item))}`;
    }
  }
  return JSON.stringify(item);
}

/**
 * True when two diff ops cannot coexist in a merge:
 * - same leaf changed to different values on both sides
 * - one side replaced/deleted a subtree the other side changed inside
 * - deletes overlapping any remote change (a delete plus an insert at the
 *   same array index is ambiguous)
 */
function opsPairConflict(l: DiffOp, r: DiffOp): boolean {
  const lp = l.path;
  const rp = r.path;
  const equal = samePath(lp, rp);
  const lInsideR = pathWithin(rp, lp) && !equal;
  const rInsideL = pathWithin(lp, rp) && !equal;

  if (equal) {
    // Both sides deleted the same thing, or set it to the same value: fine.
    if (l.kind === 'delete' && r.kind === 'delete') return false;
    if (l.kind === 'set' && r.kind === 'set' && jsonEqual(l.value, r.value)) {
      return false;
    }
    return true;
  }
  // A set at P replaces the whole subtree — it would clobber any change the
  // other side made inside P.
  if (l.kind === 'set' && rInsideL) return true;
  if (r.kind === 'set' && lInsideR) return true;
  // Deletes vs any overlapping change are ambiguous.
  if (l.kind === 'delete' && (lInsideR || rInsideL)) return true;
  if (r.kind === 'delete' && (lInsideR || rInsideL)) return true;
  return false;
}

function opsConflict(local: DiffOp[], remote: DiffOp[]): boolean {
  for (const l of local) {
    for (const r of remote) {
      if (opsPairConflict(l, r)) return true;
    }
  }
  // Array index shift: deleting an element (path ends in a numeric index)
  // inside an array on one side invalidates the other side's index-based ops
  // anywhere in that same array. Key deletes inside elements don't shift.
  const isElementDelete = (op: DiffOp): boolean =>
    op.kind === 'delete' &&
    typeof op.path[op.path.length - 1] === 'number' &&
    op.arrayPath !== undefined;
  for (const l of local) {
    if (isElementDelete(l) &&
        remote.some((r) => r.arrayPath && samePath(r.arrayPath, l.arrayPath as Path))) {
      return true;
    }
  }
  for (const r of remote) {
    if (isElementDelete(r) &&
        local.some((l) => l.arrayPath && samePath(l.arrayPath, r.arrayPath as Path))) {
      return true;
    }
  }
  return false;
}

/** Applies diff ops onto `root` in place (root must be a private clone). */
function applyOps(root: unknown, ops: DiffOp[]): void {
  // Trailing array deletes are generated in ascending index order; applying
  // them in that order shifts later indexes and misses the last delete. Run
  // numeric-index deletes first, highest index first, before any other op.
  const isIndexDelete = (op: DiffOp) =>
    op.kind === 'delete' && typeof op.path[op.path.length - 1] === 'number';
  const ordered = [...ops].sort((a, b) => {
    const aIdx = isIndexDelete(a);
    const bIdx = isIndexDelete(b);
    if (aIdx && bIdx) {
      return (b.path[b.path.length - 1] as number) - (a.path[a.path.length - 1] as number);
    }
    if (aIdx !== bIdx) return aIdx ? -1 : 1;
    return 0;
  });
  for (const op of ordered) {
    if (op.path.length === 0) continue;
    let cur = root as Record<string, unknown> | unknown[];
    for (let i = 0; i < op.path.length - 1; i++) {
      const key = op.path[i];
      const next = (cur as Record<string | number, unknown>)?.[key as string];
      if (next === null || typeof next !== 'object') return;
      cur = next as Record<string, unknown> | unknown[];
    }
    const last = op.path[op.path.length - 1];
    if (Array.isArray(cur)) {
      if (op.kind === 'delete') {
        if (typeof last === 'number' && last < cur.length) cur.splice(last, 1);
      } else {
        (cur as unknown[])[last as number] = op.value;
      }
    } else if (cur && typeof cur === 'object') {
      const obj = cur as Record<string, unknown>;
      if (op.kind === 'delete') delete obj[last as string];
      else obj[last as string] = op.value;
    }
  }
}

export type SnapshotRebase =
  /** Local had no cloud-visible changes — adopt the remote snapshot. */
  | { kind: 'adopt-remote' }
  /** Disjoint changes merged — push this snapshot at the remote rev. */
  | { kind: 'merged'; snapshot: LeagueSnapshot }
  /** Overlapping changes — the GM must choose (existing conflict prompt). */
  | { kind: 'conflict' };

/**
 * Merges a losing local snapshot onto a newer cloud snapshot.
 * `base` is the snapshot both sides last agreed on (`PersistController.lastSynced`).
 */
export function rebaseSnapshot(
  base: LeagueSnapshot,
  local: LeagueSnapshot,
  remote: LeagueSnapshot
): SnapshotRebase {
  if (base.league.id !== local.league.id || base.league.id !== remote.league.id) {
    return { kind: 'conflict' };
  }
  // Merge concurrent prepends into shared feeds (local trade news vs. a clock
  // tick's recap, both trade histories) so they do not collide on index 0.
  const handled = new Set<string>();
  const listMerges: { key: string; value: unknown[] }[] = [];
  const baseObj = base as unknown as Record<string, unknown>;
  const localObj = local as unknown as Record<string, unknown>;
  const remoteObj = remote as unknown as Record<string, unknown>;
  for (const key of PREPEND_LIST_KEYS) {
    const b = baseObj[key];
    const l = localObj[key];
    const r = remoteObj[key];
    if (!Array.isArray(b) || !Array.isArray(l) || !Array.isArray(r)) continue;
    const lp = prependedItems(b, l);
    const rp = prependedItems(b, r);
    if (!lp.pure || !rp.pure) continue;
    const seen = new Set<string>();
    const added: unknown[] = [];
    for (const item of [...lp.added, ...rp.added]) {
      const itemKey = listItemKey(key, item);
      if (seen.has(itemKey)) continue;
      seen.add(itemKey);
      added.push(item);
    }
    // If either side trimmed the tail (fixed-length cap), keep that same window
    // size; otherwise the feed was below its cap and both prepends fit.
    const localTrimmed = l.length - lp.added.length < b.length;
    const remoteTrimmed = r.length - rp.added.length < b.length;
    const cap = localTrimmed || remoteTrimmed
      ? Math.max(l.length, r.length)
      : b.length + lp.added.length + rp.added.length;
    listMerges.push({ key, value: [...added, ...b].slice(0, cap) });
    handled.add(key);
  }

  const localOps = snapshotDiffs(base, local, handled);
  if (localOps.length === 0 && listMerges.every((m) => jsonEqual(baseObj[m.key], localObj[m.key]))) {
    return { kind: 'adopt-remote' };
  }
  const remoteOps = snapshotDiffs(base, remote, handled);
  if (opsConflict(localOps, remoteOps)) return { kind: 'conflict' };
  // A live draft is tightly coupled: ownership changes (trade) and pick results
  // (draft slot used) touch different fields but cannot be merged safely.
  const draftPhase =
    base.offseason?.phase === 'draft' ||
    local.offseason?.phase === 'draft' ||
    remote.offseason?.phase === 'draft';
  if (draftPhase) {
    const draftKeys = new Set(['offseason', 'futurePicks', 'players', 'teams']);
    const touchesDraft = (ops: typeof localOps) =>
      ops.some((op) => draftKeys.has(String(op.path[0])));
    if (touchesDraft(localOps) && touchesDraft(remoteOps)) return { kind: 'conflict' };
  }

  const merged = JSON.parse(JSON.stringify(remote)) as LeagueSnapshot;
  applyOps(merged, localOps);
  for (const m of listMerges) {
    (merged as unknown as Record<string, unknown>)[m.key] = m.value;
  }
  // Per-device fields come from the local side; sync bookkeeping from remote.
  merged.userTeamId = local.userTeamId;
  merged.sharedBoxScores = {
    ...(local.sharedBoxScores ?? {}),
    ...(remote.sharedBoxScores ?? {}),
  };
  merged.cloudRev = remote.cloudRev;
  merged.lastSyncedAt = remote.lastSyncedAt;
  return { kind: 'merged', snapshot: merged };
}
