/* --------------------------------------------------------------------------
   Passwords and sessions for the Workers runtime.

   Workers has no native Argon2id and no long-lived process to hide a WASM
   hash behind, so the Cloudflare adapter uses PBKDF2-HMAC-SHA256 through
   WebCrypto: a random 16-byte salt, 100,000 iterations and a 32-byte derived
   key. The iteration count is not operator-tunable in practice: the Workers
   runtime refuses PBKDF2 counts above 100,000, and going lower weakens stored
   hashes. This is a deliberate, documented difference from the Bun adapter's
   Argon2id.

   The iteration count is stored in the hash string, so raising it never
   invalidates existing accounts: old hashes keep verifying with their own
   count, and `needsRehash` tells the caller when to upgrade one on login.

   Session tokens are 256 bits of CSPRNG output. Only their SHA-256 digest is
   stored, so a database dump cannot be replayed as credentials.
   -------------------------------------------------------------------------- */

const SCHEME = 'pbkdf2-sha256';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations: number): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await derive(password, salt, iterations);
  return `${SCHEME}$${iterations}$${toBase64(salt)}$${toBase64(derived)}`;
}

export function needsRehash(stored: string, targetIterations: number): boolean {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== SCHEME) return true;
  return Number(parts[1]) < targetIterations;
}

/** A malformed hash verifies as false rather than throwing. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== SCHEME) return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  try {
    const salt = fromBase64(parts[2]!);
    const expected = fromBase64(parts[3]!);
    const actual = await derive(password, salt, iterations);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let index = 0; index < actual.length; index += 1) diff |= actual[index]! ^ expected[index]!;
    return diff === 0;
  } catch {
    return false;
  }
}

export function makeSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Session tokens come from the Authorization header only; a token in the query
 * string leaks into logs and history. The WebSocket upgrade reads its own
 * `?token=` in index.ts, because a browser cannot set headers there.
 */
export function tokenFromRequest(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (header?.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim() || null;
  }
  return null;
}
