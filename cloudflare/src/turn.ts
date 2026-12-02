import type { TurnStatusView } from '../../shared/contract';
import type { IceServerView } from '../../shared/protocol';
import {
  CLOUDFLARE_TURN_ENDPOINT,
  REALTIME_FREE_GB,
  stunUrls,
  turnSettings,
  type Env,
  type TurnSettings,
  type TurnUsageMode,
} from './config';
import { readTurnUsage, recordTurnIssue, recordTurnMeasurement } from './db';

/* --------------------------------------------------------------------------
   Cloudflare Realtime TURN, used only as a fallback.

   Direct P2P is attempted first: the client always receives STUN, and ICE
   decides whether a relay is needed at all. Nothing here relays media through
   the Worker — TURN is a separate service the browser talks to.

   Credentials are minted per request from a TURN key held in Worker secrets
   (`MELDRIFT_TURN_KEY_ID`, `MELDRIFT_TURN_KEY_API_TOKEN`). They expire, and the
   client refreshes before `expiresAt`. The account API token never leaves the
   Worker.

   Billing, verified against Cloudflare's own documentation (pricing, analytics
   and credential pages, all current at the time of writing):
     * Realtime SFU and TURN share one allowance: the first 1,000 GB of egress
       each month is free, then $0.05/GB. They are not separate free tiers.
     * Only egress (Cloudflare -> TURN client) is billed; ingress is free.
     * TURN usage is available through the GraphQL Analytics API only, with the
       `callsTurnUsageAdaptiveGroups` dataset and the egressBytes metric, and it
       appears in analytics within about 30 seconds. It needs an "Account
       Analytics" token. The dataset is adaptively sampled, so its sums are
       estimates; see the query comment below.
     * Credential expiry stops billing: the allocation can no longer authenticate
       and is dropped, so the credential TTL bounds how long an already-relayed
       call keeps costing money after a gate closes.
     * Stopping issuance does not itself revoke anything. Cloudflare also offers
       a revoke endpoint per credential (`.../credentials/<username>/revoke`),
       which this adapter deliberately does not call: there is no new feature
       here, only a documented operator action.

   What that means for this adapter: the free allowance is real, but it is not a
   spending cap, it is shared with any SFU usage on the same account, and only
   measured usage can be enforced. So the budget gate reads measured bytes in
   `analytics` mode, refuses to issue when a measurement cannot be verified in
   that mode, and says `unmeasured` in capabilities when it is relying on
   credential counts alone. No part of this file can promise a hard billing cap:
   credentials already issued stay valid until they expire.
   -------------------------------------------------------------------------- */

const VALID_ICE = /^(stun|stuns|turn|turns):[^\s]+$/i;

export const TURN_ANALYTICS_ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';

export function turnStatus(env: Env): TurnStatusView {
  const settings = turnSettings(env);
  if (!settings.enabled) {
    const reason =
      env.MELDRIFT_TURN_ENABLED === 'true'
        ? 'TURN is requested but MELDRIFT_TURN_KEY_ID is missing.'
        : 'TURN is disabled (MELDRIFT_TURN_ENABLED != "true"). Direct P2P only.';
    return {
      enabled: false,
      mode: 'none',
      provider: null,
      ttlSeconds: null,
      reason,
      measurement: settings.usageMode,
      budgetGb: settings.monthlyGbLimit,
      safetyPercent: settings.safetyPercent,
    };
  }
  if (!settings.apiToken) {
    return {
      enabled: false,
      mode: 'none',
      provider: null,
      ttlSeconds: null,
      reason: 'MELDRIFT_TURN_KEY_API_TOKEN is not set, so no credentials can be minted.',
      measurement: settings.usageMode,
      budgetGb: settings.monthlyGbLimit,
      safetyPercent: settings.safetyPercent,
    };
  }
  return {
    enabled: true,
    mode: 'short-lived',
    provider: 'cloudflare',
    ttlSeconds: settings.ttlSeconds,
    measurement: settings.usageMode,
    budgetGb: settings.monthlyGbLimit,
    safetyPercent: settings.safetyPercent,
  };
}

function stunOnly(env: Env): IceServerView[] {
  return [{ urls: stunUrls(env) }];
}

function parseIceServers(payload: unknown): IceServerView[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = (payload as { iceServers?: unknown }).iceServers;
  if (!Array.isArray(raw)) return [];
  const servers: IceServerView[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const urls = Array.isArray(record.urls)
      ? record.urls.filter((url): url is string => typeof url === 'string' && VALID_ICE.test(url))
      : typeof record.urls === 'string' && VALID_ICE.test(record.urls)
        ? [record.urls]
        : [];
    if (urls.length === 0) continue;
    servers.push({
      urls,
      ...(typeof record.username === 'string' ? { username: record.username } : {}),
      ...(typeof record.credential === 'string' ? { credential: record.credential } : {}),
    });
  }
  return servers;
}

/* ---- measuring usage ----------------------------------------------------- */

export interface Measurement {
  mode: TurnUsageMode;
  /** Month-to-date egress in GB, as far as anything knows. */
  usedGb: number;
  measuredAt: number | null;
  source: 'manual' | 'analytics' | null;
  /** True only when the value is recent enough to make a budget decision. */
  verified: boolean;
  /** Why it is not verified, for logs and capabilities. */
  reason?: string;
}

/*
   Reading the month's egress from `callsTurnUsageAdaptiveGroups`.

   The query shape follows Cloudflare's own billing guidance: one query, one
   value, for one owner. Requesting *no* dimensions collapses the whole range
   into a single group, which is what the docs say to do when the number is
   used for billing, and it avoids the multi-row truncation a `limit` could
   silently apply. If the response nevertheless contains more groups than the
   limit allows, the read is treated as untrustworthy rather than summed.

   Sampling: this is an Adaptive dataset, so Cloudflare may answer from a
   sample and extrapolate, and query-time sampling gets coarser for wider
   ranges. The value is therefore an estimate of what was billed, not an
   invoice, and can in principle differ in either direction. We never let it
   *lower* the stored month total, and we never describe the gate as a hard
   cap. Confirming the estimate against a real account is an operator task.
*/

/** Small on purpose: a single aggregate is expected, so more rows is a red flag. */
export const ANALYTICS_ROW_LIMIT = 10;

export interface AnalyticsReading {
  gb: number;
  rows: number;
  /** True when the page filled the limit, so the sum may be incomplete. */
  truncated: boolean;
}

/** Only egress is billed, so only egress is summed. */
export function usageFromAnalyticsDetailed(payload: unknown): AnalyticsReading | null {
  if (!payload || typeof payload !== 'object') return null;
  const errors = (payload as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.length > 0) return null;
  const accounts = (payload as {
    data?: { viewer?: { accounts?: Array<{ callsTurnUsageAdaptiveGroups?: Array<{ sum?: { egressBytes?: unknown } }> }> } };
  }).data?.viewer?.accounts;
  // No account object at all means the filter matched nothing: an account id
  // that is wrong or unauthorised. That is a failure, not zero usage.
  if (!Array.isArray(accounts) || accounts.length === 0) return null;
  let bytes = 0;
  let rows = 0;
  for (const account of accounts) {
    for (const group of account.callsTurnUsageAdaptiveGroups ?? []) {
      rows += 1;
      const value = group.sum?.egressBytes;
      if (typeof value === 'number' && Number.isFinite(value)) bytes += value;
    }
  }
  return { gb: bytes / 1e9, rows, truncated: rows >= ANALYTICS_ROW_LIMIT };
}

export function usageFromAnalytics(payload: unknown): number | null {
  const reading = usageFromAnalyticsDetailed(payload);
  return reading === null ? null : reading.gb;
}

export function usageQuery(hasKey: boolean): string {
  const keyFilter = hasKey ? ', keyId: $keyId' : '';
  return `query turnUsage($accountId: String!, $from: Time!, $to: Time!${
    hasKey ? ', $keyId: String!' : ''
  }) {
  viewer {
    accounts(filter: { accountTag: $accountId }) {
      callsTurnUsageAdaptiveGroups(
        limit: ${ANALYTICS_ROW_LIMIT}
        filter: { date_geq: $from, date_leq: $to${keyFilter} }
      ) {
        sum { egressBytes }
      }
    }
  }
}`;
}

function monthStart(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/**
 * Resolves month-to-date usage. `analytics` reads Cloudflare's GraphQL API and
 * caches the result in D1, so a page of clients does not produce a query each;
 * a cached value that is still fresh is used as-is. When no fresh value exists
 * and the read fails, the result is explicitly unverified and the gate fails
 * closed instead of assuming the budget is intact.
 */
export async function measureUsage(
  env: Env,
  settings: TurnSettings,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<Measurement> {
  const usage = await readTurnUsage(env.DB, now).catch(() => null);
  const usedGb = usage?.monthlyGbUsed ?? 0;
  const measuredAt = usage?.monthlyGbUpdatedAt ?? null;
  const source = usage?.monthlyGbSource ?? null;
  const age = measuredAt === null ? null : Math.max(0, Math.round((now - measuredAt) / 1000));

  if (settings.usageMode === 'unmeasured') {
    return { mode: 'unmeasured', usedGb, measuredAt, source, verified: false };
  }

  if (source === settings.usageMode && age !== null && age <= settings.usageMaxAgeSeconds) {
    return { mode: settings.usageMode, usedGb, measuredAt, source, verified: true };
  }

  if (settings.usageMode === 'manual') {
    return {
      mode: 'manual',
      usedGb,
      measuredAt,
      source,
      verified: false,
      reason:
        age === null
          ? 'No manual TURN usage has been recorded this month.'
          : `The last manual TURN usage entry is ${age}s old (limit ${settings.usageMaxAgeSeconds}s).`,
    };
  }

  if (!settings.accountId || !settings.analyticsToken) {
    return {
      mode: 'analytics',
      usedGb,
      measuredAt,
      source,
      verified: false,
      reason:
        'MELDRIFT_CF_ACCOUNT_ID or MELDRIFT_CF_ANALYTICS_TOKEN is missing, so TURN usage cannot be measured.',
    };
  }

  const hasKey = Boolean(settings.keyId);
  const variables: Record<string, string> = {
    accountId: settings.accountId,
    from: new Date(monthStart(now)).toISOString(),
    to: new Date(now).toISOString(),
  };
  if (hasKey) variables.keyId = settings.keyId as string;

  let payload: unknown = null;
  try {
    const response = await fetcher(TURN_ANALYTICS_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${settings.analyticsToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ query: usageQuery(hasKey), variables }),
    });
    if (response.ok) payload = await response.json().catch(() => null);
  } catch {
    payload = null;
  }

  const reading = usageFromAnalyticsDetailed(payload);
  if (reading === null) {
    return {
      mode: 'analytics',
      usedGb,
      measuredAt,
      source,
      verified: false,
      reason: 'Cloudflare TURN analytics could not be read, so the remaining budget is unknown.',
    };
  }
  if (reading.truncated) {
    return {
      mode: 'analytics',
      usedGb,
      measuredAt,
      source,
      verified: false,
      reason:
        'Cloudflare returned a full analytics page, so the month total may be incomplete and cannot gate TURN.',
    };
  }

  // Never let a partial or delayed read lower the month's total.
  const next = Math.max(usedGb, reading.gb);
  await recordTurnMeasurement(env.DB, next, 'analytics', now).catch(() => undefined);
  return {
    mode: 'analytics',
    usedGb: next,
    measuredAt: now,
    source: 'analytics',
    verified: true,
  };
}

/* ---- gate ---------------------------------------------------------------- */

export interface GateDecision {
  allowed: boolean;
  reason?: string;
  measurement: TurnUsageMode;
  verified: boolean;
  usedGb: number;
  ageSeconds: number | null;
  budgetGb: number;
  thresholdGb: number;
  dailyCredentials: number;
  dailyCredentialLimit: number;
}

export function evaluateTurnGate(input: {
  settings: TurnSettings;
  measurement: Measurement;
  dailyCredentials: number;
  now?: number;
}): GateDecision {
  const { settings, measurement, dailyCredentials } = input;
  const now = input.now ?? Date.now();
  const thresholdGb = (settings.monthlyGbLimit * settings.safetyPercent) / 100;
  const ageSeconds =
    measurement.measuredAt === null
      ? null
      : Math.max(0, Math.round((now - measurement.measuredAt) / 1000));

  const base = {
    measurement: measurement.mode,
    verified: measurement.verified,
    usedGb: measurement.usedGb,
    ageSeconds,
    budgetGb: settings.monthlyGbLimit,
    thresholdGb,
    dailyCredentials,
    dailyCredentialLimit: settings.dailyCredentialLimit,
  };

  if (dailyCredentials >= settings.dailyCredentialLimit) {
    return {
      ...base,
      allowed: false,
      reason: `Daily TURN credential limit reached (${settings.dailyCredentialLimit}).`,
    };
  }

  if (measurement.mode !== 'unmeasured' && !measurement.verified) {
    return {
      ...base,
      allowed: false,
      reason: `TURN usage could not be verified, so no new relay credentials were issued. ${measurement.reason ?? ''}`.trim(),
    };
  }

  if (measurement.usedGb >= thresholdGb) {
    return {
      ...base,
      allowed: false,
      reason: `TURN usage has reached ${settings.safetyPercent}% of the monthly ${settings.monthlyGbLimit} GB budget (${measurement.usedGb.toFixed(2)} GB measured).`,
    };
  }

  return { ...base, allowed: true };
}

function gatedStatus(settings: TurnSettings, decision: GateDecision, reason: string): TurnStatusView {
  return {
    enabled: false,
    mode: 'none',
    provider: 'cloudflare',
    ttlSeconds: null,
    reason,
    measurement: settings.usageMode,
    usageGb: Number(decision.usedGb.toFixed(3)),
    usageAgeSeconds: decision.ageSeconds,
    budgetGb: settings.monthlyGbLimit,
    safetyPercent: settings.safetyPercent,
  };
}

export interface IceResult {
  iceServers: IceServerView[];
  expiresAt?: number;
  status: TurnStatusView;
}

/**
 * Issues ICE configuration for one signed-in user. TURN is skipped — never
 * degraded into a paid surprise — when the gate says stop, and the caller still
 * gets working STUN.
 */
export async function iceFor(
  env: Env,
  _userId: string,
  now = Date.now(),
  fetcher: typeof fetch = fetch,
): Promise<IceResult> {
  const status = turnStatus(env);
  const settings = turnSettings(env);
  const stun = stunOnly(env);

  if (!status.enabled || !settings.keyId || !settings.apiToken) {
    return { iceServers: stun, status };
  }

  const usage = await readTurnUsage(env.DB, now).catch(() => null);
  const measurement = await measureUsage(env, settings, now, fetcher);
  const decision = evaluateTurnGate({
    settings,
    measurement,
    dailyCredentials: usage?.dailyCredentials ?? 0,
    now,
  });

  if (!decision.allowed) {
    return { iceServers: stun, status: gatedStatus(settings, decision, decision.reason ?? 'TURN is paused.') };
  }

  let response: Response;
  try {
    response = await fetcher(
      `${CLOUDFLARE_TURN_ENDPOINT}/${encodeURIComponent(settings.keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${settings.apiToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ttl: settings.ttlSeconds }),
      },
    );
  } catch {
    return {
      iceServers: stun,
      status: gatedStatus(settings, decision, 'The TURN credential service could not be reached.'),
    };
  }

  if (!response.ok) {
    return {
      iceServers: stun,
      status: gatedStatus(
        settings,
        decision,
        `The TURN credential service answered ${response.status}.`,
      ),
    };
  }

  const servers = parseIceServers(await response.json().catch(() => null));
  const relay = servers.filter((server) => server.urls.some((url) => /^turns?:/i.test(url)));
  if (relay.length === 0) {
    return {
      iceServers: stun,
      status: gatedStatus(
        settings,
        decision,
        'The TURN credential service returned no usable relay servers.',
      ),
    };
  }

  // The service also returns its own STUN URL; merge it into one STUN entry so
  // the client receives STUN first and exactly one relay entry.
  const extraStun = servers
    .flatMap((server) => server.urls)
    .filter((url) => /^stuns?:/i.test(url));
  const stunList = [...new Set([...stunUrls(env), ...extraStun])];

  await recordTurnIssue(env.DB, settings.ttlSeconds, now).catch(() => undefined);
  return {
    iceServers: [{ urls: stunList }, ...relay],
    expiresAt: now + settings.ttlSeconds * 1000,
    status: {
      ...status,
      measurement: settings.usageMode,
      usageGb: Number(decision.usedGb.toFixed(3)),
      usageAgeSeconds: decision.ageSeconds,
      budgetGb: settings.monthlyGbLimit,
      safetyPercent: settings.safetyPercent,
    },
  };
}

/** Diagnostics for `/api/usage`; never includes a secret. */
export async function turnUsageReport(env: Env, now = Date.now()) {
  const settings = turnSettings(env);
  const usage = await readTurnUsage(env.DB, now).catch(() => null);
  const measurement = await measureUsage(env, settings, now);
  const decision = evaluateTurnGate({
    settings,
    measurement,
    dailyCredentials: usage?.dailyCredentials ?? 0,
    now,
  });
  const thresholdGb = decision.thresholdGb;

  return {
    status: turnStatus(env),
    measurement: measurement.mode,
    verified: measurement.verified,
    verificationProblem: measurement.reason ?? null,
    dailyCredentials: usage?.dailyCredentials ?? 0,
    dailyCredentialLimit: settings.dailyCredentialLimit,
    monthlyCredentials: usage?.monthlyCredentials ?? 0,
    monthlyGbUsed: Number(measurement.usedGb.toFixed(3)),
    monthlyGbMeasuredAt: measurement.measuredAt,
    monthlyGbSource: measurement.source,
    monthlyGbLimit: settings.monthlyGbLimit,
    safetyPercent: settings.safetyPercent,
    thresholdGb,
    issuanceAllowed: decision.allowed,
    issuanceReason: decision.reason ?? null,
    freeAllowanceGb: REALTIME_FREE_GB,
    note:
      'Cloudflare Realtime billing is egress-only and the first 1,000 GB/month is free, shared with SFU on this account. ' +
      'Credentials already issued stay valid until they expire, so this is a spending brake, not a hard cap.',
  };
}
