import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauri } from '@/lib/ipc';
import type { InputFrame } from './input';

/* --------------------------------------------------------------------------
   Typed bridge to the Rust input layer.

   Only the desktop build can inject input. In the browser preview `available`
   is false and the UI explains that remote control needs the Windows app
   instead of pretending it works.
   -------------------------------------------------------------------------- */

export interface ControlTarget {
  id: string;
  title: string;
  process: string;
  minimized: boolean;
}

export interface ArmedTarget {
  id: string;
  title: string;
  process: string;
  paused: boolean;
}

/** Native ids of whole-monitor targets ("Entire screen"). */
export const DESKTOP_TARGET_PREFIX = 'desktop:';
/** The process name the native layer reports for whole-monitor targets. */
export const DESKTOP_TARGET_PROCESS = 'Desktop';

export function isDesktopTarget(target: Pick<ControlTarget, 'id'> | null | undefined): boolean {
  return Boolean(target?.id.startsWith(DESKTOP_TARGET_PREFIX));
}

/**
 * Whether a grant's label names a whole monitor. Labels are "title · process";
 * real windows always carry an executable name, so the "Desktop" process can
 * only be a monitor target.
 */
export function isDesktopLabel(label: string | null | undefined): boolean {
  return Boolean(label?.endsWith(` · ${DESKTOP_TARGET_PROCESS}`));
}

export const controlDesktop = {
  available: (): boolean => isTauri(),

  targets: (): Promise<ControlTarget[]> => invoke<ControlTarget[]>('control_targets'),

  /** `systemKeys` lets an entire-screen controller use Alt+Tab and the Windows key. */
  arm: (id: string, systemKeys = false): Promise<ArmedTarget> =>
    invoke<ArmedTarget>('control_arm', { id, systemKeys }),

  resume: (): Promise<ArmedTarget> => invoke<ArmedTarget>('control_resume'),

  end: (): Promise<void> => invoke<void>('control_end'),

  armed: (): Promise<ArmedTarget | null> => invoke<ArmedTarget | null>('control_armed'),

  inject: (frame: InputFrame): Promise<void> =>
    invoke<void>('control_inject', {
      batch: {
        keys: frame.keys,
        moves: frame.moves,
        buttons: frame.buttons,
        wheel: frame.wheel,
        to: frame.to ?? null,
      },
    }),

  onPaused: (handler: (reason: string) => void): Promise<UnlistenFn> =>
    listen<string>('control://paused', (event) => handler(event.payload)),

  onResumed: (handler: (reason: string) => void): Promise<UnlistenFn> =>
    listen<string>('control://resumed', (event) => handler(event.payload)),

  onInvalidated: (handler: (reason: string) => void): Promise<UnlistenFn> =>
    listen<string>('control://invalidated', (event) => handler(event.payload)),

  onEmergency: (handler: () => void): Promise<UnlistenFn> =>
    listen<string>('control://emergency', () => handler()),

  /** Host: whether an application (usually a game in mouse look) hides the pointer. */
  cursorHidden: (): Promise<boolean> => invoke<boolean>('control_cursor_hidden'),

  /**
   * Controller: take keys from this PC's Windows shell while controlling, so
   * the Windows key, Alt+Tab and friends reach the host. `armed` keeps the
   * pause chord (Ctrl+Alt+Shift+P) working while capture itself is off.
   */
  captureKeys: (armed: boolean, capturing: boolean): Promise<boolean> =>
    invoke<boolean>('control_capture_keys', { armed, capturing }),

  onNativeKey: (handler: (key: NativeKey) => void): Promise<UnlistenFn> =>
    listen<NativeKey>('control://key', (event) => handler(event.payload)),

  onPauseChord: (handler: () => void): Promise<UnlistenFn> =>
    listen<null>('control://pause-toggle', () => handler()),
};

/** A key taken from Windows by the controller's keyboard capture. */
export interface NativeKey {
  vk: number;
  scan: number;
  extended: boolean;
  down: boolean;
}
