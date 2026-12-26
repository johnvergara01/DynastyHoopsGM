import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeagueSnapshot } from '../engine/types';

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
