import { isDesktopTarget, type ControlTarget } from './desktop';

/**
 * Keeps the chosen control target only while it still exists. A window that
 * closed (or a fresh window with the same title) must not leave the panel
 * pointing at an id the native side can no longer arm.
 */
export function chooseTargetId(
  targets: ControlTarget[],
  currentId: string,
  captureLabel: string,
): string {
  if (currentId && targets.some((target) => target.id === currentId)) return currentId;
  const label = captureLabel.toLowerCase();
  if (label) {
    const matching = targets.find((target) => label.includes(target.title.toLowerCase()));
    if (matching) return matching.id;
  }
  return targets.find((target) => !target.minimized)?.id ?? '';
}

/**
 * Picks the target that matches the picture being shared: the shared window for
 * a window stream, the shared display for a screen stream. The stage's Enable
 * control button uses this, so the host never has to pick a screen or window.
 */
export function streamTargetId(
  targets: ControlTarget[],
  captureLabel: string,
  mode: 'window' | 'desktop',
  fallbackId: string,
): string {
  const label = captureLabel.trim().toLowerCase();
  const pool = targets.filter((target) =>
    mode === 'desktop' ? isDesktopTarget(target) : !isDesktopTarget(target),
  );
  if (mode === 'desktop' && label) {
    // "Screen 2" must grant display 2, not the main display.
    const number = label.match(/\d+/)?.[0];
    if (number) {
      const numbered = pool.find((target) =>
        target.title.toLowerCase().includes(`screen ${number}`),
      );
      if (numbered) return numbered.id;
    }
  }
  if (label) {
    const exact = pool.find((target) => target.title.toLowerCase() === label);
    if (exact) return exact.id;
    const partial = pool.find((target) => {
      const title = target.title.toLowerCase();
      return title.length > 0 && (label.includes(title) || title.includes(label));
    });
    if (partial) return partial.id;
  }
  if (pool.length > 0) return (pool.find((target) => !target.minimized) ?? pool[0]).id;
  return chooseTargetId(targets, fallbackId, captureLabel);
}
