import { createHmac } from 'node:crypto';

/* --------------------------------------------------------------------------
   TURN credentials for self-hosted relays.

   Two modes, both served only to signed-in clients:

   - static:  MELDRIFT_TURN_USERNAME / MELDRIFT_TURN_CREDENTIAL, the long-lived
              pair you typed into coturn's config. Simple, but a leaked client
              can keep relaying until you rotate it by restarting the server.
   - shared secret: MELDRIFT_TURN_SECRET (coturn `static-auth-secret`). Each
              response mints `expiry:userId` with an HMAC-SHA1 credential, the
              TURN REST convention coturn implements natively. Credentials
              expire without a restart and a leaked one is useless later.

   The secret never leaves the server. Only the derived credential is returned,
   with `expiresAt`, so the client can refresh before it lapses.
   -------------------------------------------------------------------------- */

export const TURN_MIN_TTL_SECONDS = 60;
export const TURN_MAX_TTL_SECONDS = 24 * 60 * 60;
export const TURN_DEFAULT_TTL_SECONDS = 60 * 60;

export interface ShortLivedTurnCredential {
  username: string;
  credential: string;
  expiresAt: number;
}

export function clampTurnTtl(seconds: number | undefined): number {
  if (!Number.isFinite(seconds)) return TURN_DEFAULT_TTL_SECONDS;
  return Math.min(TURN_MAX_TTL_SECONDS, Math.max(TURN_MIN_TTL_SECONDS, Math.floor(seconds!)));
}

/**
 * coturn / TURN REST style credential: username `"<unix expiry>:<user id>"`,
 * password `base64(hmac-sha1(secret, username))`. The relay validates the
 * timestamp itself, so no server state is needed per issuance.
 */
export function shortLivedTurnCredential(
  secret: string,
  userId: string,
  ttlSeconds: number,
  now = Date.now(),
): ShortLivedTurnCredential {
  const ttl = clampTurnTtl(ttlSeconds);
  const expiresAt = now + ttl * 1000;
  const username = `${Math.floor(expiresAt / 1000)}:${userId}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential, expiresAt };
}
