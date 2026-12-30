/**
 * Pure cloud access helpers shared by the app and the Edge Functions:
 * password validation, invite-code checks, error classification and
 * user-facing error copy. No React Native or Supabase imports here.
 */

export const MAX_STATE_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_BOX_SCORE_BYTES = 250 * 1024;
export const MIN_LEAGUE_PASSWORD_BYTES = 8;
export const MAX_LEAGUE_PASSWORD_BYTES = 72;
export const MAX_LEAGUE_NAME_LENGTH = 60;
export const INVITE_CODE_MIN_LENGTH = 5;
export const INVITE_CODE_MAX_LENGTH = 40;

/** UTF-8 byte length (bcrypt's 72-byte limit and storage caps are in bytes). */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Optional league password rule: absent or empty is valid (no password);
 * otherwise it must be 8-72 UTF-8 bytes (bcrypt's limit). Returns an error
 * message or null when valid.
 */
export function validateLeaguePassword(
  password: string | null | undefined
): string | null {
  if (password === null || password === undefined || password.length === 0) {
    return null;
  }
  const bytes = utf8ByteLength(password);
  if (bytes < MIN_LEAGUE_PASSWORD_BYTES) {
    return `League password must be at least ${MIN_LEAGUE_PASSWORD_BYTES} characters.`;
  }
  if (bytes > MAX_LEAGUE_PASSWORD_BYTES) {
    return 'League password is too long (72 bytes maximum).';
  }
  return null;
}

/** Temporary local id used by a new multiplayer league until creation lands. */
export function isTempLeagueId(leagueId: string): boolean {
  return leagueId.startsWith('pending-');
}

/** Invite codes are `league-` + base62 chars, 5-40 chars total. */
export function isValidInviteCodeFormat(code: string): boolean {
  return (
    code.length >= INVITE_CODE_MIN_LENGTH &&
    code.length <= INVITE_CODE_MAX_LENGTH &&
    /^league-[A-Za-z0-9]+$/.test(code)
  );
}

/** Pulls a `league-...` code from plain input or a pasted invite message. */
export function normalizeInviteInput(input: string): string {
  const match = input.match(/league-[A-Za-z0-9]+/);
  return (match ? match[0] : input).trim();
}

export type CloudErrorKind =
  | 'offline'
  | 'access_denied'
  | 'not_found'
  | 'access_removed'
  | 'update_required'
  | 'rate_limited'
  | 'invalid_code_or_password'
  | 'league_not_found'
  | 'invalid_input'
  | 'server_error';

export interface CloudErrorInfo {
  kind: CloudErrorKind;
  /** True when retrying the same request will never succeed. */
  terminal: boolean;
  message: string;
}

function errorFields(error: unknown): {
  status?: number;
  code?: string;
  message: string;
  name: string;
} {
  if (!error || typeof error !== 'object') {
    return { message: typeof error === 'string' ? error : '', name: '' };
  }
  const e = error as Record<string, unknown>;
  const status =
    typeof e.status === 'number'
      ? e.status
      : typeof e.statusCode === 'number'
        ? e.statusCode
        : undefined;
  const code = typeof e.code === 'string' ? e.code : undefined;
  const message =
    typeof e.message === 'string'
      ? e.message
      : typeof e.error_description === 'string'
        ? e.error_description
        : '';
  const name = typeof e.name === 'string' ? e.name : '';
  return { status, code, message, name };
}

/**
 * Classifies a Supabase/PostgREST/fetch error into offline (retryable),
 * server (retryable) or terminal access errors. RLS denials and 401/403 are
 * terminal so clients stop retrying and tell the user to update or rejoin.
 */
export function classifyCloudError(error: unknown): CloudErrorInfo {
  const { status, code, message, name } = errorFields(error);
  const text = `${name} ${message} ${code ?? ''}`.toLowerCase();
  if (
    status === 401 ||
    status === 403 ||
    code === '42501' ||
    code === 'PGRST301' ||
    text.includes('row-level security') ||
    text.includes('permission denied') ||
    text.includes('jwt expired') ||
    text.includes('invalid jwt')
  ) {
    return {
      kind: 'access_denied',
      terminal: true,
      message: 'This league is no longer available to this device. Update the app or ask the commissioner for a new invite.',
    };
  }
  if (
    code === 'PGRST116' ||
    text.includes('0 rows') ||
    text.includes('json object requested') ||
    text.includes('no rows')
  ) {
    return {
      kind: 'not_found',
      terminal: true,
      message: 'This league is no longer available.',
    };
  }
  if (
    text.includes('state_too_large') ||
    text.includes('payload_too_large')
  ) {
    return {
      kind: 'invalid_input',
      terminal: true,
      message: 'The league save is too large to sync to the cloud.',
    };
  }
  if (
    status === 429 ||
    text.includes('rate limit') ||
    text.includes('too many requests')
  ) {
    return {
      kind: 'rate_limited',
      terminal: false,
      message: 'Too many attempts. Wait a few minutes and try again.',
    };
  }
  if (
    name === 'TypeError' ||
    text.includes('failed to fetch') ||
    text.includes('network request failed') ||
    text.includes('fetch failed') ||
    text.includes('networkerror') ||
    text.includes('timeout') ||
    text.includes('econn') ||
    text.includes('offline')
  ) {
    return {
      kind: 'offline',
      terminal: false,
      message: 'Could not reach the cloud. Check your connection and try again.',
    };
  }
  return {
    kind: 'server_error',
    terminal: false,
    message: message || 'Cloud sync failed. Try again in a moment.',
  };
}

/** Maps an Edge Function / API error code to a user-facing message. */
export function cloudErrorMessage(code: string, fallback?: string): string {
  switch (code) {
    case 'invalid_code_or_password':
      return 'Code or password is incorrect.';
    case 'league_full':
      return 'This league is full. Every franchise is managed by another GM.';
    case 'rate_limited':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'access_removed':
      return 'Your access to this league was removed by the commissioner.';
    case 'access_denied':
      return 'Update the app or ask for a new invite.';
    case 'update_required':
      return 'Update the app or ask for a new invite.';
    case 'invalid_input':
      return fallback || 'Check the league code, name and password and try again.';
    case 'not_found':
      return 'This league is no longer available.';
    case 'league_not_found':
      return 'This league was deleted because it stayed inactive. Create a new league or join another one.';
    case 'offline':
      return 'Could not reach the league server. Check your connection and try again.';
    case 'session_failed':
      return 'Could not start a cloud session. Try again when you are online.';
    default:
      return fallback || 'Could not reach the league server. Try again in a moment.';
  }
}

/** True when an Edge Function error code is a terminal access error. */
export function isTerminalAccessCode(code: string): boolean {
  return (
    code === 'access_denied' ||
    code === 'access_removed' ||
    code === 'update_required' ||
    code === 'league_not_found' ||
    code === 'not_found'
  );
}
