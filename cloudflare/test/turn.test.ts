import { afterEach, describe, expect, it } from 'bun:test';
import type { Env } from '../src/config';
import { turnSettings } from '../src/config';
import { dayKey, monthKey } from '../src/db';
import {
  ANALYTICS_ROW_LIMIT,
  evaluateTurnGate,
  iceFor,
  measureUsage,
  turnStatus,
  usageFromAnalytics,
  usageFromAnalyticsDetailed,
  usageQuery,
} from '../src/turn';

/* TURN is the only piece of this backend that can cost money, so its gates get
   direct tests: off by default, refuses when a budget is reached or when the
   budget cannot be measured, and never fails a call when the relay service is
   unavailable. */

function envWith(overrides: Partial<Env> = {}): Env {
  return {
    DB: fakeDb({ daily: 0, monthlyGb: 0 }),
    SESSIONS: {} as Env['SESSIONS'],
    ROOMS: {} as Env['ROOMS'],
    MELDRIFT_TURN_ENABLED: 'false',
    MELDRIFT_TURN_DAILY_CREDENTIAL_LIMIT: '100',
    MELDRIFT_TURN_MONTHLY_GB_LIMIT: '1000',
    MELDRIFT_TURN_SAFETY_PERCENT: '80',
    MELDRIFT_TURN_USAGE_MODE: 'unmeasured',
    ...overrides,
  } as Env;
}

interface FakeUsage {
  daily?: number;
  monthlyGb?: number;
  credentials?: number;
  updatedAt?: number | null;
  /** Independently settable, because credential issuance also writes updated_at. */
  measuredAt?: number | null;
  source?: 'manual' | 'analytics';
}

function fakeDb(usage: FakeUsage) {
  const state = { batches: 0, writes: 0 };
  const updatedAt = usage.updatedAt === undefined ? null : usage.updatedAt;
  const measuredAt =
    usage.measuredAt === undefined
      ? updatedAt
      : usage.measuredAt === null
        ? 0
        : usage.measuredAt;
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async all() {
              if (sql.includes('FROM turn_usage')) {
                return {
                  results: [
                    {
                      period: dayKey(),
                      credentials: usage.daily ?? 0,
                      gb_used: 0,
                      updated_at: 0,
                      source: null,
                    },
                    {
                      period: monthKey(),
                      credentials: usage.credentials ?? 0,
                      gb_used: usage.monthlyGb ?? 0,
                      updated_at: updatedAt ?? 0,
                      measured_at: measuredAt ?? 0,
                      source: usage.source ?? null,
                    },
                  ],
                };
              }
              return { results: [] };
            },
            async first() {
              return null;
            },
            async run() {
              // A bandwidth measurement or a rate-limit cleanup.
              if (sql.includes('turn_usage') || String(values[0] ?? '').startsWith('m:')) {
                state.writes += 1;
              }
              return { success: true };
            },
          };
        },
      };
    },
    async batch() {
      state.batches += 1;
      return [];
    },
  };
  return Object.assign(db, {
    batches: () => state.batches,
    writes: () => state.writes,
  }) as unknown as D1Database & { batches: () => number; writes: () => number };
}

const TURN_ENV: Partial<Env> = {
  MELDRIFT_TURN_ENABLED: 'true',
  MELDRIFT_TURN_KEY_ID: 'key-123',
  MELDRIFT_TURN_KEY_API_TOKEN: 'secret-token',
};

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('TURN status', () => {
  it('is disabled by default and says why', () => {
    const status = turnStatus(envWith());
    expect(status.enabled).toBe(false);
    expect(status.mode).toBe('none');
    expect(status.reason).toContain('disabled');
    expect(status.measurement).toBe('unmeasured');
  });

  it('requires a key id as well as the flag', () => {
    const status = turnStatus(envWith({ MELDRIFT_TURN_ENABLED: 'true' }));
    expect(status.enabled).toBe(false);
    expect(status.reason).toContain('MELDRIFT_TURN_KEY_ID');
  });

  it('reports short-lived Cloudflare credentials only when fully configured', () => {
    const status = turnStatus(
      envWith({ ...TURN_ENV, MELDRIFT_TURN_TTL_SECONDS: '600' }),
    );
    expect(status).toMatchObject({
      enabled: true,
      mode: 'short-lived',
      provider: 'cloudflare',
      ttlSeconds: 600,
      measurement: 'unmeasured',
      budgetGb: 1000,
      safetyPercent: 80,
    });
    // A public capabilities response must never carry the token.
    expect(JSON.stringify(status)).not.toContain('secret-token');
  });

  it('reads the usage mode and the analytics age limit from configuration', () => {
    const settings = turnSettings(
      envWith({ MELDRIFT_TURN_USAGE_MODE: 'analytics' }),
    );
    expect(settings.usageMode).toBe('analytics');
    // Analytics lands within ~30s, so a stale reading is refused quickly.
    expect(settings.usageMaxAgeSeconds).toBe(120);

    const manual = turnSettings(envWith({ MELDRIFT_TURN_USAGE_MODE: 'manual' }));
    expect(manual.usageMode).toBe('manual');
    expect(manual.usageMaxAgeSeconds).toBe(72 * 60 * 60);
  });
});

describe('TURN bandwidth measurement', () => {
  it('sums egress bytes into GB and ignores unusable payloads', () => {
    expect(
      usageFromAnalytics({
        data: {
          viewer: {
            accounts: [
              {
                callsTurnUsageAdaptiveGroups: [
                  { sum: { egressBytes: 2_000_000_000 } },
                  { sum: { egressBytes: 500_000_000 } },
                ],
              },
            ],
          },
        },
      }),
    ).toBeCloseTo(2.5, 6);

    // Zero traffic is a real measurement, not a failure.
    expect(
      usageFromAnalytics({ data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: [] }] } } }),
    ).toBe(0);
    // An API error must not look like "no usage".
    expect(usageFromAnalytics({ errors: [{ message: 'auth' }] })).toBeNull();
    expect(usageFromAnalytics(null)).toBeNull();
  });

  it('queries the documented dataset and only filters by key when one exists', () => {
    expect(usageQuery(false)).toContain('callsTurnUsageAdaptiveGroups');
    expect(usageQuery(false)).toContain('egressBytes');
    expect(usageQuery(false)).not.toContain('keyId');
    expect(usageQuery(true)).toContain('keyId: $keyId');
    // The documented time filter is the date dimension, not a raw datetime.
    expect(usageQuery(true)).toContain('date_geq: $from');
    expect(usageQuery(true)).toContain('date_leq: $to');
    expect(usageQuery(true)).toContain(`limit: ${ANALYTICS_ROW_LIMIT}`);
    // One aggregate, no dimensions: Cloudflare's billing guidance is a single
    // value per owner, and an ungrouped query cannot be truncated into a
    // misleading partial sum by row count.
    expect(usageQuery(true)).not.toContain('dimensions');
  });

  it('flags a full page and therefore an untrustworthy total', () => {
    const rows = Array.from({ length: ANALYTICS_ROW_LIMIT }, () => ({
      sum: { egressBytes: 1_000_000_000 },
    }));
    const reading = usageFromAnalyticsDetailed({
      data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: rows }] } },
    });
    expect(reading?.truncated).toBe(true);
    expect(reading?.rows).toBe(ANALYTICS_ROW_LIMIT);

    const single = usageFromAnalyticsDetailed({
      data: {
        viewer: {
          accounts: [{ callsTurnUsageAdaptiveGroups: [{ sum: { egressBytes: 5e9 } }] }],
        },
      },
    });
    expect(single).toEqual({ gb: 5, rows: 1, truncated: false });
  });

  it('treats a missing account object as a failure, not as zero usage', () => {
    expect(usageFromAnalyticsDetailed({ data: { viewer: { accounts: [] } } })).toBeNull();
    expect(usageFromAnalyticsDetailed({ data: { viewer: {} } })).toBeNull();
  });

  it('fails closed in analytics mode when the read fails and nothing is cached', async () => {
    const db = fakeDb({ monthlyGb: 0 });
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    const fetcher = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    expect(measurement.verified).toBe(false);
    expect(measurement.reason).toContain('could not be read');
  });

  it('does not let a new credential refresh the age of an old reading', async () => {
    // updated_at is fresh because a credential was just minted; the bandwidth
    // reading itself is ten minutes old and must not be trusted at 120s max age.
    const db = fakeDb({
      monthlyGb: 900,
      updatedAt: NOW - 1_000,
      measuredAt: NOW - 10 * 60_000,
      source: 'analytics',
    });
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('nope', { status: 500 });
    }) as unknown as typeof fetch;

    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    // It re-reads instead of trusting the stale value...
    expect(called).toBe(true);
    // ...and when that read fails, the gate is closed rather than assuming the
    // old, possibly understated 900 GB is current.
    expect(measurement.verified).toBe(false);
    const decision = evaluateTurnGate({
      settings,
      measurement,
      dailyCredentials: 0,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.usedGb).toBe(900);
  });

  it('trusts a measured zero so an idle month does not query on every request', async () => {
    const db = fakeDb({
      monthlyGb: 0,
      updatedAt: NOW - 5_000,
      measuredAt: NOW - 5_000,
      source: 'analytics',
    });
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    expect(called).toBe(false);
    expect(measurement.verified).toBe(true);
    expect(measurement.usedGb).toBe(0);
  });

  it('refuses to trust a truncated analytics page', async () => {
    const db = fakeDb({});
    const rows = Array.from({ length: ANALYTICS_ROW_LIMIT }, () => ({
      sum: { egressBytes: 1e8 },
    }));
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    const fetcher = (async () =>
      new Response(
        JSON.stringify({ data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: rows }] } } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    expect(measurement.verified).toBe(false);
    expect(measurement.reason).toContain('page');
  });

  it('uses a fresh analytics reading without querying again', async () => {
    const db = fakeDb({
      monthlyGb: 120,
      updatedAt: NOW - 30_000,
      source: 'analytics',
    });
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    expect(called).toBe(false);
    expect(measurement.verified).toBe(true);
    expect(measurement.usedGb).toBe(120);
  });

  it('never lowers the stored monthly total with a late read', async () => {
    const db = fakeDb({
      monthlyGb: 300,
      updatedAt: NOW - 10 * 60_000,
      source: 'analytics',
    });
    const settings = turnSettings(
      envWith({
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
    );
    const fetcher = (async () =>
      new Response(
        JSON.stringify({
          data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: [{ sum: { egressBytes: 1_000_000_000 } }] }] } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;

    const measurement = await measureUsage(envWith({ DB: db }), settings, NOW, fetcher);
    expect(measurement.verified).toBe(true);
    expect(measurement.usedGb).toBe(300);
    expect(db.writes()).toBe(1);
  });

  it('treats a stale manual entry as unverified', async () => {
    const settings = turnSettings(
      envWith({ MELDRIFT_TURN_USAGE_MODE: 'manual', MELDRIFT_TURN_USAGE_MAX_AGE_SECONDS: '3600' }),
    );
    const measurement = await measureUsage(
      envWith({ DB: fakeDb({ monthlyGb: 10, updatedAt: NOW - 7200_000, source: 'manual' }) }),
      settings,
      NOW,
    );
    expect(measurement.verified).toBe(false);
    expect(measurement.reason).toContain('manual');
  });
});

describe('TURN gate', () => {
  it('refuses when a required measurement is unavailable, even under budget', () => {
    const settings = turnSettings(envWith({ MELDRIFT_TURN_USAGE_MODE: 'analytics' }));
    const decision = evaluateTurnGate({
      settings,
      dailyCredentials: 0,
      measurement: {
        mode: 'analytics',
        usedGb: 0,
        measuredAt: null,
        source: null,
        verified: false,
        reason: 'analytics unreadable',
      },
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('could not be verified');
  });

  it('allows unmeasured mode but reports that the budget is not enforced', () => {
    const settings = turnSettings(envWith());
    const decision = evaluateTurnGate({
      settings,
      dailyCredentials: 0,
      measurement: {
        mode: 'unmeasured',
        usedGb: 0,
        measuredAt: null,
        source: null,
        verified: false,
      },
      now: NOW,
    });
    expect(decision.allowed).toBe(true);
    expect(decision.verified).toBe(false);
  });

  it('refuses at the safety threshold of measured usage', () => {
    const settings = turnSettings(envWith({ MELDRIFT_TURN_USAGE_MODE: 'manual' }));
    const decision = evaluateTurnGate({
      settings,
      dailyCredentials: 0,
      measurement: {
        mode: 'manual',
        usedGb: 800,
        measuredAt: NOW - 60_000,
        source: 'manual',
        verified: true,
      },
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain('80%');
    expect(decision.ageSeconds).toBe(60);
  });
});

describe('ICE issuance', () => {
  it('returns STUN only when TURN is off', async () => {
    const result = await iceFor(envWith(), 'user-1');
    expect(result.iceServers).toHaveLength(1);
    expect(result.iceServers[0]?.urls[0]).toStartWith('stun:');
    expect(result.expiresAt).toBeUndefined();
  });

  it('refuses to mint credentials once the daily limit is reached', async () => {
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;

    const result = await iceFor(
      envWith({ ...TURN_ENV, DB: fakeDb({ daily: 100 }) }),
      'user-1',
      Date.now(),
      fetcher,
    );
    expect(called).toBe(false);
    expect(result.iceServers).toHaveLength(1);
    expect(result.status.enabled).toBe(false);
    expect(result.status.reason).toContain('Daily TURN credential limit');
  });

  it('refuses once the monthly budget reaches the safety threshold', async () => {
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}', { status: 201 });
    }) as unknown as typeof fetch;

    const result = await iceFor(
      envWith({ ...TURN_ENV, DB: fakeDb({ monthlyGb: 800 }) }),
      'user-1',
      Date.now(),
      fetcher,
    );
    expect(called).toBe(false);
    expect(result.status.enabled).toBe(false);
    expect(result.status.reason).toContain('80%');
  });

  it('does not mint relay credentials when the budget cannot be measured', async () => {
    let called = false;
    const fetcher = (async () => {
      called = true;
      return new Response('{}', { status: 500 });
    }) as unknown as typeof fetch;

    const result = await iceFor(
      envWith({
        ...TURN_ENV,
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
      'user-1',
      NOW,
      fetcher,
    );
    expect(called).toBe(true); // the analytics read happened...
    expect(result.iceServers).toHaveLength(1); // ...and nothing was minted
    expect(result.status.enabled).toBe(false);
    expect(result.status.reason).toContain('could not be verified');
    expect(result.status.measurement).toBe('analytics');
    expect(result.status.usageGb).toBe(0);
  });

  it('passes STUN first, then the minted relay, with an expiry', async () => {
    const db = fakeDb({});
    let authorized = '';
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      authorized = String(new Headers(init?.headers).get('authorization'));
      const body = JSON.parse(String(init?.body ?? '{}')) as { ttl?: number };
      // 30 minutes by default: a short window in which an already-issued
      // credential can keep relaying after the gate closes.
      expect(body.ttl).toBe(1800);
      return new Response(
        JSON.stringify({
          iceServers: [
            { urls: ['stun:stun.cloudflare.com:3478'] },
            {
              urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'javascript:alert(1)'],
              username: 'turn-user',
              credential: 'turn-pass',
            },
          ],
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const result = await iceFor(
      envWith({ ...TURN_ENV, DB: db }),
      'user-1',
      Date.UTC(2026, 10, 29, 12, 0, 0),
    );

    expect(authorized).toBe('Bearer secret-token');
    expect(result.iceServers).toHaveLength(2);
    expect(result.iceServers[0]?.urls[0]).toStartWith('stun:');
    expect(result.iceServers[1]?.username).toBe('turn-user');
    // A non-ICE scheme from the API is dropped, never handed to a peer.
    expect(result.iceServers[1]?.urls).toEqual(['turn:turn.cloudflare.com:3478?transport=udp']);
    expect(result.expiresAt).toBe(Date.UTC(2026, 10, 29, 12, 30, 0));
    expect(result.status.enabled).toBe(true);
    // The issuance is accounted for, which is what the credential gate reads.
    expect(db.batches()).toBe(1);
  });

  it('reads analytics before minting when that mode is configured', async () => {
    const db = fakeDb({});
    const urls: string[] = [];
    const fetcher = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('graphql')) {
        return new Response(
          JSON.stringify({
            data: {
              viewer: {
                accounts: [
                  { callsTurnUsageAdaptiveGroups: [{ sum: { egressBytes: 100_000_000 } }] },
                ],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'p' }] }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const result = await iceFor(
      envWith({
        ...TURN_ENV,
        DB: db,
        MELDRIFT_TURN_USAGE_MODE: 'analytics',
        MELDRIFT_CF_ACCOUNT_ID: 'acct',
        MELDRIFT_CF_ANALYTICS_TOKEN: 'analytics-token',
      }),
      'user-1',
      NOW,
      fetcher,
    );

    expect(urls[0]).toContain('graphql');
    expect(urls[1]).toContain('credentials/generate-ice-servers');
    expect(result.iceServers).toHaveLength(2);
    expect(result.status.usageGb).toBeCloseTo(0.1, 3);
  });

  it('still gives STUN when the relay service fails', async () => {
    const fetcher = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const result = await iceFor(envWith(TURN_ENV), 'user-1', Date.now(), fetcher);
    expect(result.iceServers).toHaveLength(1);
    expect(result.status.enabled).toBe(false);
    expect(result.status.reason).toContain('500');
  });
});
