import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeagueSnapshot } from '../engine/types';
import { classifyCloudError } from './cloudAccess';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const isSupabaseConfigured =
  Boolean(SUPABASE_URL) && Boolean(SUPABASE_ANON_KEY);

/**
 * True when the league should use cloud sync: Supabase is configured and the
 * league was not created as single-player (`league.multiplayer === false`).
 * Absent/true keeps the legacy cloud behavior for older saves.
 */
export function leagueSyncsToCloud(
  snapshot: LeagueSnapshot | null | undefined
): boolean {
  return isSupabaseConfigured && snapshot?.league.multiplayer !== false;
}

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    // Load the SDK only when cloud sync is configured and first used, so local
    // mode does not pay for it at startup.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createClient } = require('@supabase/supabase-js') as typeof import('@supabase/supabase-js');
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

export interface CloudSession {
  client: SupabaseClient;
  userId: string;
}

export type CloudSessionResult =
  | ({ ok: true } & CloudSession)
  | {
      ok: false;
      kind: 'unconfigured' | 'offline' | 'session_failed';
      message: string;
    };

let sessionPromise: Promise<CloudSessionResult> | null = null;

/**
 * Ensures this install has a Supabase anonymous session (no login UI). The
 * session is stored by the Supabase SDK in AsyncStorage. Runs lazily only when
 * a cloud operation needs it — never at app startup and never for
 * single-player leagues. Parallel callers share one in-flight sign-in.
 */
export function ensureCloudSession(): Promise<CloudSessionResult> {
  if (!isSupabaseConfigured) {
    return Promise.resolve({
      ok: false,
      kind: 'unconfigured' as const,
      message: 'Supabase is not configured.',
    });
  }
  if (sessionPromise) return sessionPromise;
  const attempt = (async (): Promise<CloudSessionResult> => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        ok: false,
        kind: 'unconfigured',
        message: 'Supabase is not configured.',
      };
    }
    try {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();
      if (!sessionError && sessionData.session?.user) {
        return { ok: true, client: supabase, userId: sessionData.session.user.id };
      }
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error || !data.user) {
        const info = classifyCloudError(error);
        const offline = info.kind === 'offline';
        sessionPromise = null;
        return {
          ok: false,
          kind: offline ? 'offline' : 'session_failed',
          message: offline
            ? 'Could not reach the cloud. Check your connection and try again.'
            : 'Could not start a cloud session. Try again when you are online.',
        };
      }
      return { ok: true, client: supabase, userId: data.user.id };
    } catch (err) {
      const info = classifyCloudError(err);
      sessionPromise = null;
      return {
        ok: false,
        kind: info.kind === 'offline' ? 'offline' : 'session_failed',
        message:
          info.kind === 'offline'
            ? 'Could not reach the cloud. Check your connection and try again.'
            : 'Could not start a cloud session. Try again when you are online.',
      };
    }
  })();
  sessionPromise = attempt;
  return attempt;
}

/** Clears the cached session promise (tests / sign-out edge cases). */
export function resetCloudSessionCache(): void {
  sessionPromise = null;
}
