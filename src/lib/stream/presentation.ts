/* --------------------------------------------------------------------------
   Stream presentation maths.

   Pure helpers for the viewing surface: fitting a captured frame inside the
   window without stretching it, deciding when the stream chrome is allowed to
   cover the game, and the Escape policy shared by fullscreen viewing and remote
   control. Keeping these here makes the behaviour testable without a browser,
   which matters because fullscreen, pointer lock and Escape interact in ways
   that are easy to get wrong (and expensive to get wrong: pressing Escape must
   never revoke a control grant by accident).
   -------------------------------------------------------------------------- */

export const SIDEBAR_MIN_WIDTH = 204;
export const SIDEBAR_MAX_WIDTH = 320;
export const SIDEBAR_DEFAULT_WIDTH = 232;
/** Below this the sidebar is not drawn at all; the rail carries navigation. */
export const SIDEBAR_COLLAPSED_WIDTH = 0;

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Fit `content` inside `container` preserving aspect ratio (letterboxing).
 * Never distorts and never returns a negative size for a degenerate container,
 * which happens while a window is being resized.
 */
export function fitContain(container: Size, content: Size): Size {
  if (
    !Number.isFinite(container.width) ||
    !Number.isFinite(container.height) ||
    !Number.isFinite(content.width) ||
    !Number.isFinite(content.height) ||
    container.width <= 0 ||
    container.height <= 0 ||
    content.width <= 0 ||
    content.height <= 0
  ) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(container.width / content.width, container.height / content.height);
  return {
    width: Math.round(content.width * scale),
    height: Math.round(content.height * scale),
  };
}

/** True when the frame is already the right shape, so it can fill the box. */
export function isSameAspect(a: Size, b: Size, tolerance = 0.01): boolean {
  if (!a.width || !a.height || !b.width || !b.height) return false;
  return Math.abs(a.width / a.height - b.width / b.height) <= tolerance;
}

export interface ChromeVisibilityInput {
  fullscreen: boolean;
  /** Pointer is over the stage. */
  pointerInside: boolean;
  /** Milliseconds since the last pointer/key activity. */
  idleMs: number;
  /** Controls stay visible while starting, errored, or explicitly pinned. */
  pinned: boolean;
}

export const CHROME_IDLE_MS = 2600;

/**
 * The stage chrome is unobtrusive: it fades away once the pointer rests or
 * leaves the stage, and comes back on movement. It stays while something needs
 * attention (starting, reconnecting, errored), so a hidden label never hides a
 * real problem. `fullscreen` no longer changes the rule; a windowed stage is
 * just as quiet.
 */
export function shouldShowChrome(input: ChromeVisibilityInput): boolean {
  if (input.pinned) return true;
  if (!input.pointerInside) return false;
  return input.idleMs < CHROME_IDLE_MS;
}

export type EscapeAction = 'none' | 'exit-fullscreen' | 'release-pointer' | 'release-control';

/**
 * The documented Escape policy:
 *
 *  1. Fullscreen: Escape leaves fullscreen and nothing else. Control, the grant
 *     and the input channel all survive.
 *  2. Pointer locked (mouse captured for a game): Escape only frees the mouse.
 *     The browser owns that transition; Meldrift keeps control so the player can
 *     still press keys, and a click recaptures the mouse.
 *  3. Control active without pointer lock: Escape releases control. This is the
 *     only case where Escape revokes anything, and the UI says so.
 */
export function resolveEscapeAction(state: {
  fullscreen: boolean;
  pointerLocked: boolean;
  controlling: boolean;
}): EscapeAction {
  if (state.fullscreen) return 'exit-fullscreen';
  if (state.pointerLocked) return 'release-pointer';
  if (state.controlling) return 'release-control';
  return 'none';
}

/** Human-readable policy text, used in hints so the behaviour stays documented. */
export const CONTROL_ESCAPE_HINT = 'Esc frees the mouse · Esc again releases control';
export const FULLSCREEN_ESCAPE_HINT = 'Esc exits fullscreen — control stays connected';
