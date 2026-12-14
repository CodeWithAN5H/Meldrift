/* --------------------------------------------------------------------------
   Latency and pipeline diagnostics.

   The old UI showed the data-channel round trip as if it were the whole
   input-to-display latency. It is not: it excludes capture, encode, jitter
   buffering, decode and paint. This log records the stages Meldrift can
   actually measure, keeps a bounded ring per metric, and reports p50/p95/max so
   two machines can be compared honestly (Settings → Diagnostics).

   Everything here is local-only: nothing is uploaded and no value is invented.
   A metric that has not been observed simply has no count.
   -------------------------------------------------------------------------- */

export type MetricName =
  | 'input.rtt'
  | 'input.inject'
  | 'input.queue'
  | 'video.fps'
  | 'video.bitrate'
  | 'video.jitter'
  | 'video.dropped'
  | 'video.sendDelay'
  | 'video.jitterBuffer'
  | 'voice.peerConnect';

export const METRIC_LABELS: Record<MetricName, string> = {
  'input.rtt': 'Input round trip (ms)',
  'input.inject': 'Host inject (ms)',
  'input.queue': 'Host input queue depth',
  'video.fps': 'Video fps',
  'video.bitrate': 'Video bitrate (kbps)',
  'video.jitter': 'Receive jitter (ms)',
  'video.dropped': 'Frames dropped',
  'video.sendDelay': 'Host send queue (ms)',
  'video.jitterBuffer': 'Viewer jitter buffer (ms)',
  'voice.peerConnect': 'Voice peer connect (ms)',
};

const RING_SIZE = 240;

/** Linear-interpolated percentile over an ascending array. p is 0..1. */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const clamped = Math.min(1, Math.max(0, p));
  const position = (sorted.length - 1) * clamped;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

export interface MetricSummary {
  count: number;
  last: number | null;
  p50: number;
  p95: number;
  max: number;
}

export class DiagnosticsLog {
  private readonly series = new Map<MetricName, number[]>();

  record(metric: MetricName, value: number): void {
    if (!Number.isFinite(value)) return;
    let ring = this.series.get(metric);
    if (!ring) {
      ring = [];
      this.series.set(metric, ring);
    }
    ring.push(value);
    if (ring.length > RING_SIZE) ring.shift();
  }

  count(metric: MetricName): number {
    return this.series.get(metric)?.length ?? 0;
  }

  summary(): Partial<Record<MetricName, MetricSummary>> {
    const result: Partial<Record<MetricName, MetricSummary>> = {};
    for (const [metric, values] of this.series) {
      if (values.length === 0) continue;
      const sorted = [...values].sort((a, b) => a - b);
      result[metric] = {
        count: values.length,
        last: values[values.length - 1],
        p50: Math.round(percentile(sorted, 0.5) * 10) / 10,
        p95: Math.round(percentile(sorted, 0.95) * 10) / 10,
        max: sorted[sorted.length - 1],
      };
    }
    return result;
  }

  /** Copyable text for comparing two machines; contains no identifiers. */
  report(): string {
    const summary = this.summary();
    const lines = [`Meldrift diagnostics (${new Date().toISOString()})`];
    for (const metric of Object.keys(METRIC_LABELS) as MetricName[]) {
      const entry = summary[metric];
      lines.push(
        entry
          ? `${METRIC_LABELS[metric]}: p50 ${entry.p50} · p95 ${entry.p95} · max ${entry.max} (n=${entry.count})`
          : `${METRIC_LABELS[metric]}: no samples`,
      );
    }
    return lines.join('\n');
  }

  reset(): void {
    this.series.clear();
  }
}

export const diagnostics = new DiagnosticsLog();

if (typeof window !== 'undefined') {
  // Developer hook: `__meldriftDiagnostics()` in the WebView console prints the
  // same report the Settings screen shows. Read-only, no side effects.
  (window as unknown as { __meldriftDiagnostics?: () => string }).__meldriftDiagnostics = () =>
    diagnostics.report();
}
