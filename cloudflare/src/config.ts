import { ROOM_MAX_MEMBERS, STREAM_MAX_VIEWERS, VOICE_MAX_PARTICIPANTS } from '../../shared/protocol';

/* --------------------------------------------------------------------------
   Worker bindings and configuration.

   Limits are read from `vars` so an operator can change group size without a
   client release. Secrets (TURN key, API token) arrive as Worker secrets and
   are never written to the client, the logs or D1.
   -------------------------------------------------------------------------- */

export interface Env {
  DB: D1Database;
  /** One object per user: sockets, presence, DMs, friend notifications. */
  SESSIONS: DurableObjectNamespace;
  /** One object per room: voice roster, stream, control grant. */
  ROOMS: DurableObjectNamespace;

  MELDRIFT_VERSION?: string;
  MELDRIFT_MAX_ROOM_MEMBERS?: string;
  MELDRIFT_PASSWORD_ITERATIONS?: string;
  MELDRIFT_SESSION_DAYS?: string;
  MELDRIFT_AUTH_BURST?: string;

  MELDRIFT_STUN_URLS?: string;
  MELDRIFT_TURN_ENABLED?: string;
  MELDRIFT_TURN_KEY_ID?: string;
  MELDRIFT_TURN_KEY_API_TOKEN?: string;
  MELDRIFT_TURN_URLS?: string;
  MELDRIFT_TURN_TTL_SECONDS?: string;
  /** Comma-separated browser origins allowed to reach this Worker. */
  MELDRIFT_ALLOWED_ORIGINS?: string;
  MELDRIFT_TURN_DAILY_CREDENTIAL_LIMIT?: string;
  MELDRIFT_TURN_MONTHLY_GB_LIMIT?: string;
  MELDRIFT_TURN_SAFETY_PERCENT?: string;
  /** `unmeasured` (default) | `manual` | `analytics`. */
  MELDRIFT_TURN_USAGE_MODE?: string;
  MELDRIFT_CF_ACCOUNT_ID?: string;
  /** Account Analytics token; never exposed to clients. */
  MELDRIFT_CF_ANALYTICS_TOKEN?: string;
  MELDRIFT_TURN_USAGE_MAX_AGE_SECONDS?: string;
}

function int(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

export const DEFAULT_STUN_URLS = ['stun:stun.cloudflare.com:3478'];

/** Cloudflare TURN endpoint and its documented limits. */
export const CLOUDFLARE_TURN_ENDPOINT = 'https://rtc.live.cloudflare.com/v1/turn/keys';
export const CLOUDFLARE_TURN_MIN_TTL = 60;
export const CLOUDFLARE_TURN_MAX_TTL = 172_800;

export interface Limits {
  maxRoomMembers: number;
  maxVoiceParticipants: number;
  maxStreamViewers: number;
}

export function limitsFor(env: Env): Limits {
  const roomCap = Math.min(32, Math.max(1, int(env.MELDRIFT_MAX_ROOM_MEMBERS, ROOM_MAX_MEMBERS)));
  return {
    maxRoomMembers: roomCap,
    maxVoiceParticipants: Math.min(VOICE_MAX_PARTICIPANTS, roomCap),
    maxStreamViewers: Math.min(STREAM_MAX_VIEWERS, Math.max(0, roomCap - 1)),
  };
}

/**
 * The Workers runtime rejects PBKDF2 iteration counts above 100,000 with
 * "iteration counts above 100000 are not supported", so registration fails
 * outright above that. 100,000 is therefore both this adapter's floor (a typo
 * must not weaken stored hashes) and its ceiling (the strongest value the
 * platform accepts). Verification reads the count from the hash, so existing
 * rows keep working.
 */
export const PASSWORD_ITERATIONS = 100_000;

export function passwordIterations(env: Env): number {
  const requested = int(env.MELDRIFT_PASSWORD_ITERATIONS, PASSWORD_ITERATIONS);
  return Math.min(PASSWORD_ITERATIONS, Math.max(PASSWORD_ITERATIONS, requested));
}

/** Auth attempts allowed per client address per minute. */
export function authBurst(env: Env): number {
  return Math.min(10_000, Math.max(1, int(env.MELDRIFT_AUTH_BURST, 12)));
}

export function sessionTtlMs(env: Env): number {
  return Math.min(90, Math.max(1, int(env.MELDRIFT_SESSION_DAYS, 30))) * 24 * 60 * 60 * 1000;
}

export function stunUrls(env: Env): string[] {
  const list = (env.MELDRIFT_STUN_URLS ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => /^(stun|stuns):[^\s]+$/i.test(entry));
  return list.length > 0 ? list : DEFAULT_STUN_URLS;
}

export type TurnUsageMode = 'unmeasured' | 'manual' | 'analytics';

export interface TurnSettings {
  enabled: boolean;
  keyId: string | null;
  apiToken: string | null;
  ttlSeconds: number;
  dailyCredentialLimit: number;
  monthlyGbLimit: number;
  safetyPercent: number;
  usageMode: TurnUsageMode;
  accountId: string | null;
  analyticsToken: string | null;
  /**
   * How old a measurement may be before the gate refuses to guess. Analytics
   * updates within about 30 seconds; manual entry is only as good as the
   * operator, so it gets a much longer allowance.
   */
  usageMaxAgeSeconds: number;
}

function usageMode(value: string | undefined): TurnUsageMode {
  return value === 'analytics' || value === 'manual' ? value : 'unmeasured';
}

export function turnSettings(env: Env): TurnSettings {
  // 30 minutes by default: long enough for a normal session, and it is the
  // window in which a credential that was already minted keeps relaying (and
  // billing) after the gate stops issuing new ones. The client refreshes
  // before `expiresAt`, so a shorter TTL does not drop an active call.
  const ttl = Math.min(
    CLOUDFLARE_TURN_MAX_TTL,
    Math.max(CLOUDFLARE_TURN_MIN_TTL, int(env.MELDRIFT_TURN_TTL_SECONDS, 1800)),
  );
  return {
    // Off unless an operator explicitly turns it on *and* supplies a key.
    enabled: env.MELDRIFT_TURN_ENABLED === 'true' && Boolean(env.MELDRIFT_TURN_KEY_ID),
    keyId: env.MELDRIFT_TURN_KEY_ID ?? null,
    apiToken: env.MELDRIFT_TURN_KEY_API_TOKEN ?? null,
    ttlSeconds: ttl,
    dailyCredentialLimit: Math.max(0, int(env.MELDRIFT_TURN_DAILY_CREDENTIAL_LIMIT, 100)),
    monthlyGbLimit: Math.max(0, int(env.MELDRIFT_TURN_MONTHLY_GB_LIMIT, 1000)),
    safetyPercent: Math.min(100, Math.max(1, int(env.MELDRIFT_TURN_SAFETY_PERCENT, 80))),
    usageMode: usageMode(env.MELDRIFT_TURN_USAGE_MODE),
    accountId: env.MELDRIFT_CF_ACCOUNT_ID ?? null,
    analyticsToken: env.MELDRIFT_CF_ANALYTICS_TOKEN ?? null,
    usageMaxAgeSeconds: Math.max(
      30,
      int(
        env.MELDRIFT_TURN_USAGE_MAX_AGE_SECONDS,
        usageMode(env.MELDRIFT_TURN_USAGE_MODE) === 'analytics' ? 120 : 72 * 60 * 60,
      ),
    ),
  };
}

/** Cloudflare's Realtime free allowance, shared by SFU and TURN. */
export const REALTIME_FREE_GB = 1000;

/*
   Origin allowlist.

   Empty (the default) keeps the previous behaviour and accepts any origin, so
   local mode and the desktop shell keep working before an operator configures
   anything. When it is set, a request that *carries* an Origin header must
   match it; requests with no Origin (native clients, curl) are still accepted,
   because Origin is a browser control and rejecting it here would break the
   packaged desktop app without adding security.

   This is defence in depth for a bearer-token design, not authentication: the
   token is still what authorises a connection.
*/
export function allowedOrigins(env: Env): string[] {
  return (env.MELDRIFT_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/\/$/, '').toLowerCase())
    .filter(Boolean);
}

export function originAllowed(env: Env, origin: string | null): boolean {
  if (!origin) return true;
  const list = allowedOrigins(env);
  if (list.length === 0) return true;
  return list.includes(origin.trim().replace(/\/$/, '').toLowerCase());
}
