import type { Database } from 'bun:sqlite';
import { MIN_PASSWORD_LENGTH, normalizeUsername, isValidUsername } from '../../shared/protocol';
import type { PublicUser } from '../../shared/protocol';
import { makeToken, type UserRow } from './db';

/* --------------------------------------------------------------------------
   Identity: argon2id password hashes (Bun's built-in) and opaque 256-bit
   session tokens. Only the SHA-256 digest of a session token is stored, so a
   copied database file cannot be replayed as a set of credentials. The raw
   token exists only in the response that creates it and on the client.

   A session has a fixed lifetime from creation, the same rule the Cloudflare
   adapter uses, so both backends retire credentials on the same schedule.

   Tokens are bearer credentials: serve the service behind HTTPS when it is
   reachable beyond localhost.
   -------------------------------------------------------------------------- */

export interface AuthedUser extends PublicUser {}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    avatarColor: row.avatar_color,
  };
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

export function validateCredentials(username: string, password: string): void {
  if (!isValidUsername(username)) {
    throw new AuthError('Username must be 3-24 letters, numbers or underscores.');
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AuthError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (password.length > 200) {
    throw new AuthError('Password is too long.');
  }
}

/**
 * The `sessions.token` column holds this digest, never the bearer value. A
 * plain SHA-256 is enough: the input is 256 bits of CSPRNG output, so there is
 * nothing to guess and no need for a slow password hash.
 */
export function hashSessionToken(token: string): string {
  return new Bun.CryptoHasher('sha256').update(token).digest('hex');
}

/** Matches the Cloudflare adapter's default: 30 days from creation. */
export const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function createSession(
  db: Database,
  userId: string,
  ttlMs = DEFAULT_SESSION_TTL_MS,
): string {
  const token = makeToken();
  const now = Date.now();
  db.query(
    'INSERT INTO sessions (token, user_id, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)',
  ).run(hashSessionToken(token), userId, now, now, now + ttlMs);
  return token;
}

export function userForToken(db: Database, token: string | null): AuthedUser | null {
  if (!token) return null;
  const digest = hashSessionToken(token);
  const now = Date.now();
  const row = db
    .query(
      `SELECT users.* FROM sessions
       JOIN users ON users.id = sessions.user_id
       WHERE sessions.token = ? AND sessions.expires_at > ?`,
    )
    .get(digest, now) as UserRow | null;
  if (!row) {
    // Housekeeping: an expired token can never become valid again.
    db.query('DELETE FROM sessions WHERE token = ? AND expires_at <= ?').run(digest, now);
    return null;
  }
  db.query('UPDATE sessions SET last_seen = ? WHERE token = ?').run(now, digest);
  return toPublicUser(row);
}

/**
 * Session tokens come from the Authorization header only. A token in the query
 * string ends up in proxy logs, browser history and Referer headers, so the
 * WebSocket upgrade — the one request that cannot set a header — reads its own
 * `?token=` in app.ts instead of accepting one here.
 */
export function tokenFromRequest(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header?.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim() || null;
  }
  return null;
}

export function revokeSession(db: Database, token: string): void {
  db.query('DELETE FROM sessions WHERE token = ?').run(hashSessionToken(token));
}

export function normalizeHandle(value: string): string {
  return normalizeUsername(value);
}
