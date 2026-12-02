import { describe, expect, it } from 'bun:test';
import {
  hashPassword,
  hashToken,
  makeSessionToken,
  needsRehash,
  verifyPassword,
} from '../src/auth';
import { allowedOrigins, originAllowed, passwordIterations, sessionTtlMs, type Env } from '../src/config';

/* Password and session handling for the Workers adapter. These run on Bun,
   which has the same WebCrypto surface the Worker uses, so the code under test
   is the production code, not a re-implementation. */

const ITERATIONS = 100_000;

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct-horse-1', ITERATIONS);
    expect(hash.startsWith('pbkdf2-sha256$100000$')).toBe(true);
    // Only the scheme, count and salt shape; the digest must not contain the
    // password in any form.
    expect(hash.includes('correct-horse-1')).toBe(false);
    expect(await verifyPassword('correct-horse-1', hash)).toBe(true);
    expect(await verifyPassword('correct-horse-2', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('salts every hash, so two identical passwords differ', async () => {
    const first = await hashPassword('same-password-1', ITERATIONS);
    const second = await hashPassword('same-password-1', ITERATIONS);
    expect(first).not.toBe(second);
    expect(await verifyPassword('same-password-1', first)).toBe(true);
    expect(await verifyPassword('same-password-1', second)).toBe(true);
  });

  it('treats a malformed stored hash as a failed login, not a crash', async () => {
    for (const stored of ['', 'plain-text', 'pbkdf2-sha256$0$x$y', 'argon2id$1$2$3']) {
      expect(await verifyPassword('anything', stored)).toBe(false);
    }
  });

  it('keeps old hashes working and reports when rehashing is worthwhile', async () => {
    const older = await hashPassword('older-password-1', ITERATIONS);
    expect(needsRehash(older, ITERATIONS)).toBe(false);
    expect(needsRehash(older, ITERATIONS * 2)).toBe(true);
    // The stored count is what verification uses, so raising the default never
    // locks an existing account out.
    expect(await verifyPassword('older-password-1', older)).toBe(true);
  });
});

describe('password and session parameters', () => {
  const env = (values: Partial<Env>): Env => values as unknown as Env;

  it('never drops below a real work factor, whatever the operator sets', () => {
    // A typo must not weaken stored passwords.
    expect(passwordIterations(env({ MELDRIFT_PASSWORD_ITERATIONS: '1' }))).toBe(100_000);
    expect(passwordIterations(env({ MELDRIFT_PASSWORD_ITERATIONS: '-5' }))).toBe(100_000);
    expect(passwordIterations(env({}))).toBe(100_000);
    // The Workers runtime rejects PBKDF2 counts above 100,000, so a larger
    // value must never reach `deriveBits`.
    expect(passwordIterations(env({ MELDRIFT_PASSWORD_ITERATIONS: '99999999' }))).toBe(100_000);
    expect(passwordIterations(env({ MELDRIFT_PASSWORD_ITERATIONS: '200000' }))).toBe(100_000);
  });

  it('keeps session lifetimes within a sane range', () => {
    expect(sessionTtlMs(env({ MELDRIFT_SESSION_DAYS: '0' }))).toBe(24 * 60 * 60 * 1000);
    expect(sessionTtlMs(env({}))).toBe(30 * 24 * 60 * 60 * 1000);
    expect(sessionTtlMs(env({ MELDRIFT_SESSION_DAYS: '3650' }))).toBe(
      90 * 24 * 60 * 60 * 1000,
    );
  });
});

describe('origin allowlist', () => {
  const env = (values: Partial<Env>): Env => values as unknown as Env;

  it('accepts any origin until an operator configures one', () => {
    expect(allowedOrigins(env({}))).toEqual([]);
    expect(originAllowed(env({}), 'https://anything.example')).toBe(true);
    expect(originAllowed(env({ MELDRIFT_ALLOWED_ORIGINS: '   ' }), 'https://x.example')).toBe(true);
  });

  it('matches a configured origin, ignoring case and a trailing slash', () => {
    const configured = env({ MELDRIFT_ALLOWED_ORIGINS: 'https://app.example, https://b.example/' });
    expect(allowedOrigins(configured)).toEqual(['https://app.example', 'https://b.example']);
    expect(originAllowed(configured, 'https://app.example')).toBe(true);
    expect(originAllowed(configured, 'HTTPS://APP.EXAMPLE/')).toBe(true);
    // A prefix or a different port is a different origin.
    expect(originAllowed(configured, 'https://app.example.evil')).toBe(false);
    expect(originAllowed(configured, 'http://app.example')).toBe(false);
    expect(originAllowed(configured, 'https://app.example:8443')).toBe(false);
  });

  it('never rejects a client that sends no Origin at all', () => {
    // The packaged desktop client and curl do not send one.
    expect(originAllowed(env({ MELDRIFT_ALLOWED_ORIGINS: 'https://app.example' }), null)).toBe(true);
  });
});

describe('session tokens', () => {
  it('mints 256-bit tokens whose stored form is a digest', async () => {
    const token = makeSessionToken();
    expect(token).toHaveLength(64);
    expect(token).toMatch(/^[0-9a-f]{64}$/);

    const digest = await hashToken(token);
    expect(digest).toHaveLength(64);
    expect(digest).not.toBe(token);
    expect(await hashToken(token)).toBe(digest);
    expect(makeSessionToken()).not.toBe(token);
  });
});
