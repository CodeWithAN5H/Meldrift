import { describe, expect, it } from 'vitest';
import {
  CHROME_IDLE_MS,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  fitContain,
  isSameAspect,
  resolveEscapeAction,
  shouldShowChrome,
} from '@/lib/stream/presentation';
import { DiagnosticsLog, METRIC_LABELS, percentile } from '@/lib/diagnostics';

/* These tests pin down the presentation rules that are easy to regress:
   aspect-ratio fitting, the Escape policy that must never revoke control by
   accident, and the diagnostics maths shown to users. */

describe('stream fitting', () => {
  it('letterboxes a 16:9 frame inside a taller box without stretching', () => {
    expect(fitContain({ width: 1000, height: 1000 }, { width: 1920, height: 1080 })).toEqual({
      width: 1000,
      height: 563,
    });
  });

  it('letterboxes a 16:9 frame inside a wider box', () => {
    expect(fitContain({ width: 1600, height: 600 }, { width: 1920, height: 1080 })).toEqual({
      width: 1067,
      height: 600,
    });
  });

  it('keeps portrait sources portrait', () => {
    const fitted = fitContain({ width: 800, height: 800 }, { width: 1080, height: 1920 });
    expect(fitted.width).toBeLessThan(fitted.height);
    expect(isSameAspect(fitted, { width: 1080, height: 1920 })).toBe(true);
  });

  it('returns nothing for a degenerate container while resizing', () => {
    expect(fitContain({ width: 0, height: 500 }, { width: 1920, height: 1080 })).toEqual({
      width: 0,
      height: 0,
    });
    expect(fitContain({ width: Number.NaN, height: 10 }, { width: 16, height: 9 })).toEqual({
      width: 0,
      height: 0,
    });
  });
});

describe('escape policy', () => {
  it('only leaves fullscreen when fullscreen is active', () => {
    expect(
      resolveEscapeAction({ fullscreen: true, pointerLocked: true, controlling: true }),
    ).toBe('exit-fullscreen');
  });

  it('only frees the mouse while pointer-locked, keeping control connected', () => {
    expect(
      resolveEscapeAction({ fullscreen: false, pointerLocked: true, controlling: true }),
    ).toBe('release-pointer');
  });

  it('releases control only when there is no fullscreen or pointer lock', () => {
    expect(
      resolveEscapeAction({ fullscreen: false, pointerLocked: false, controlling: true }),
    ).toBe('release-control');
  });

  it('does nothing when no control session exists', () => {
    expect(
      resolveEscapeAction({ fullscreen: false, pointerLocked: false, controlling: false }),
    ).toBe('none');
  });
});

describe('stage chrome visibility', () => {
  it('hides chrome in a windowed stage too once the pointer rests', () => {
    expect(
      shouldShowChrome({ fullscreen: false, pointerInside: true, idleMs: 60_000, pinned: false }),
    ).toBe(false);
    expect(
      shouldShowChrome({ fullscreen: false, pointerInside: true, idleMs: 10, pinned: false }),
    ).toBe(true);
  });

  it('hides chrome in fullscreen once the pointer is idle and inside', () => {
    expect(
      shouldShowChrome({
        fullscreen: true,
        pointerInside: true,
        idleMs: CHROME_IDLE_MS + 1,
        pinned: false,
      }),
    ).toBe(false);
    expect(
      shouldShowChrome({ fullscreen: true, pointerInside: true, idleMs: 10, pinned: false }),
    ).toBe(true);
  });

  it('keeps chrome while pinned or while the pointer is outside the stage', () => {
    expect(
      shouldShowChrome({ fullscreen: true, pointerInside: true, idleMs: 9_000, pinned: true }),
    ).toBe(true);
    expect(
      shouldShowChrome({ fullscreen: true, pointerInside: false, idleMs: 0, pinned: false }),
    ).toBe(false);
    expect(
      shouldShowChrome({ fullscreen: false, pointerInside: false, idleMs: 0, pinned: false }),
    ).toBe(false);
  });
});

describe('sidebar width', () => {
  it('clamps to a usable range and survives corrupt values', () => {
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(10_000)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(260.6)).toBe(261);
  });
});

describe('diagnostics', () => {
  it('computes interpolated percentiles', () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([5], 0.95)).toBe(5);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 0.95)).toBeCloseTo(3.85, 5);
  });

  it('summarises recorded samples and ignores non-finite values', () => {
    const log = new DiagnosticsLog();
    log.reset();
    for (const value of [10, 20, 30, Number.NaN]) log.record('input.rtt', value);
    const summary = log.summary()['input.rtt'];
    expect(summary).toMatchObject({ count: 3, last: 30, p50: 20, max: 30 });
    expect(log.report()).toContain(METRIC_LABELS['input.rtt']);
    expect(log.report()).toContain('no samples');
  });

  it('keeps a bounded ring so a long session cannot grow forever', () => {
    const log = new DiagnosticsLog();
    for (let index = 0; index < 400; index += 1) log.record('video.fps', index);
    expect(log.count('video.fps')).toBe(240);
  });
});
