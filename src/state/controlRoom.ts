import { create } from 'zustand';
import type {
  ClientEvent,
  ControlGrantView,
  ControlSessionView,
  ServerEvent,
} from '@shared/protocol';
import { getVoiceTransport } from '@/lib/voice/transport';
import { toIceServers } from '@/lib/voice/model';
import { useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { useSessionLock } from '@/state/sessionLock';
import {
  HeldInput,
  INPUT_FLUSH_MS,
  InputBatcher,
  InjectionPump,
  type InputFrame,
} from '@/lib/control/input';
import { diagnostics } from '@/lib/diagnostics';
import { useStreamRoom } from '@/state/streamRoom';
import { ControlControllerSession, ControlHostSession } from '@/lib/control/session';
import {
  controlDesktop,
  isDesktopLabel,
  isDesktopTarget,
  type ArmedTarget,
  type ControlTarget,
  type NativeKey,
} from '@/lib/control/desktop';
import { streamTargetId } from '@/lib/control/targets';
import { codeForVirtualKey, isBlockedCombination, keyStrokeFor } from '@/lib/control/keys';

/* --------------------------------------------------------------------------
   Remote control and player handoff (M5).

   The server owns the authority: only the stream host can enable control,
   approve a request, revoke or hand off. This store is the host's and the
   controller's client half. It never assumes a grant from UI state alone:

   - the host arms one Windows window through Rust before approving, and Rust
     refuses injection unless that window is armed, focused and not paused;
   - the controller only sends after the user explicitly starts controlling and
     the host's data channel is open;
   - every revoke destroys the peer connection and releases all held keys and
     buttons on both sides.
   -------------------------------------------------------------------------- */

export type ControlLocal =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'connecting'
  | 'active'
  | 'revoked'
  | 'error';

export interface ControlRoomState {
  roomId: string | null;
  session: ControlSessionView | null;
  local: ControlLocal;
  grant: ControlGrantView | null;
  armed: ArmedTarget | null;
  targets: ControlTarget[];
  targetId: string;
  /** The target control was enabled for. Compared by id, not by title, so
   *  a window whose title changes (browser tab, game level) still matches. */
  enabledTargetId: string | null;
  /** Host option for entire-screen grants: allow Alt+Tab, Win, Win+D… */
  systemKeys: boolean;
  setSystemKeys: (allowed: boolean) => void;
  error: string | null;
  notice: string | null;
  latencyMs: number | null;
  heldCount: number;
  /**
   * True while the controller's window has no focus. Input stops and every
   * held key/button is released, but the grant and the data channel survive so
   * a click resumes control instead of forcing a new request.
   */
  inputPaused: boolean;
  /**
   * The controller paused on purpose (Pause button or Ctrl+Alt+Shift+P) to use
   * their own PC. Like `inputPaused` nothing is sent and the session stays
   * connected, but it only ends through Resume, never by clicking the picture.
   */
  pausedByUser: boolean;
  /** Controller: the host's pointer is hidden, so a game is in mouse look. */
  hostCursorHidden: boolean;
  /** Host: the controller paused sending input. */
  controllerPaused: boolean;
  /** Set by Windows lock; cleared only by a fresh explicit control action. */
  lockSuspended: boolean;
  suspendForLock: (reason: string) => void;
  pauseInput: (reason?: string) => void;
  resumeInput: () => void;
  /** Controller: stop sending input and give this PC back, keeping the session. */
  pauseControl: () => void;
  /** Controller: send input again without reconnecting. */
  resumeControl: () => void;
  /** A key captured natively (system shortcuts) on its way to the host. */
  pressNativeKey: (key: NativeKey) => void;
  busy: boolean;
  enterRoom: (roomId: string) => void;
  leaveRoom: () => void;
  sync: () => void;
  refreshTargets: () => Promise<void>;
  setTargetId: (id: string) => void;
  enable: () => Promise<boolean>;
  disable: () => void;
  request: () => void;
  cancel: () => void;
  approve: (userId: string) => Promise<void>;
  reject: (userId: string) => void;
  revoke: (reason?: string) => void;
  release: () => void;
  startControlling: () => Promise<void>;
  stopControlling: (notify?: boolean) => void;
  resumeTarget: () => Promise<void>;
  emergencyStop: () => void;
  pressKey: (input: {
    code: string;
    altKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
  }) => boolean;
  releaseKey: (code: string) => void;
  moveMouse: (dx: number, dy: number) => void;
  /** Absolute pointer position, 0..1 on each axis of the shared picture. */
  pointTo: (x: number, y: number) => void;
  pressMouse: (button: 0 | 1 | 2, down: boolean, at?: { x: number; y: number }) => void;
  scroll: (delta: number) => void;
  handleEvent: (event: ServerEvent) => void;
  onConnection: (status: 'connecting' | 'online' | 'reconnecting' | 'offline') => void;
  reset: () => void;
}

let hostSession: ControlHostSession | null = null;
let controllerSession: ControlControllerSession | null = null;
let pump: InjectionPump | null = null;
const batcher = new InputBatcher();
const held = new HeldInput();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let listeners: Array<() => void> = [];
let listenersReady = false;

function selfId(): string {
  return getVoiceTransport()?.selfId ?? '';
}

function send(event: ClientEvent): boolean {
  return getVoiceTransport()?.send(event) ?? false;
}

function targetLabel(target: ControlTarget): string {
  return `${target.title} · ${target.process}`.slice(0, 120);
}

/**
 * Whether `target` is what control was enabled for. Ids are compared first: a
 * window title can change at any time (a browser tab, a game's level name), and
 * comparing the full label made approval fail for those. After a reload the id
 * is unknown, so the label's process part is compared instead.
 */
function sameEnabledTarget(
  state: Pick<ControlRoomState, 'enabledTargetId' | 'session'>,
  target: ControlTarget,
): boolean {
  if (state.enabledTargetId) return state.enabledTargetId === target.id;
  const label = state.session?.targetLabel;
  if (!label) return true;
  if (label === targetLabel(target)) return true;
  return label.endsWith(` · ${target.process}`) && !isDesktopTarget(target);
}

function iceServers(): RTCIceServer[] {
  const transport = getVoiceTransport();
  const settings = useWorkspace.getState().settings;
  return toIceServers(transport?.iceServers ?? [], {
    stunUrl: settings.voiceStunUrl,
    turnUrl: settings.voiceTurnUrl,
    turnUsername: settings.voiceTurnUsername,
    turnCredential: settings.voiceTurnCredential,
  });
}

/**
 * The server's answer when control is enabled without a running stream. The
 * Enable button is disabled in that state, so this only arrives from a race
 * with a stream that just stopped. It is not an error the user can act on.
 */
export const NO_STREAM_CONTROL_ERROR = 'Start sharing a stream before enabling remote control';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error || 'Remote control failed.');
}

function installDesktopListeners(): void {
  if (listenersReady || !controlDesktop.available()) return;
  listenersReady = true;
  void controlDesktop
    .onPaused((reason) => {
      const state = useControlRoom.getState();
      if (!state.armed) return;
      useControlRoom.setState({ armed: { ...state.armed, paused: true }, notice: reason });
      // Tell the room input is paused without ending the grant.
      if (state.roomId && state.grant) {
        send({
          t: 'control.active',
          roomId: state.roomId,
          grantId: state.grant.grantId,
          active: false,
        });
      }
      useUi.getState().pushToast(reason, 'info');
    })
    .then((off) => listeners.push(off));
  void controlDesktop
    .onResumed((reason) => {
      // The controller's input brought the window back to the front.
      const state = useControlRoom.getState();
      if (!state.armed) return;
      useControlRoom.setState({ armed: { ...state.armed, paused: false }, notice: reason });
      if (state.roomId && state.grant) sendActive(state.roomId, state.grant.grantId, true);
    })
    .then((off) => listeners.push(off));
  void controlDesktop
    .onInvalidated((reason) => {
      // Rust has already released held input and disarmed the target. This path
      // is the safety net when the system lock event is delayed or the webview
      // was reloaded mid-transition; it is idempotent with the lock bridge.
      useControlRoom.getState().suspendForLock(reason);
    })
    .then((off) => listeners.push(off));
  void controlDesktop
    .onEmergency(() => {
      useControlRoom.getState().emergencyStop();
    })
    .then((off) => listeners.push(off));
  void controlDesktop
    .onNativeKey((key) => useControlRoom.getState().pressNativeKey(key))
    .then((off) => listeners.push(off));
  void controlDesktop
    .onPauseChord(() => {
      const state = useControlRoom.getState();
      if (state.local !== 'active') return;
      if (state.pausedByUser) state.resumeControl();
      else state.pauseControl();
    })
    .then((off) => listeners.push(off));
}

/** Host: how often the host PC's pointer visibility is checked. */
const CURSOR_POLL_MS = 150;
let cursorTimer: ReturnType<typeof setInterval> | null = null;

/** Host: tells the controller when a game hides the pointer (mouse look). */
function startCursorWatch(): void {
  stopCursorWatch();
  if (!controlDesktop.available()) return;
  let checking = false;
  cursorTimer = setInterval(() => {
    if (checking || !hostSession?.isActive) return;
    checking = true;
    void controlDesktop
      .cursorHidden()
      .then((hidden) => hostSession?.setCursorHidden(hidden))
      .catch(() => undefined)
      .finally(() => {
        checking = false;
      });
  }, CURSOR_POLL_MS);
}

function stopCursorWatch(): void {
  if (cursorTimer) clearInterval(cursorTimer);
  cursorTimer = null;
}

function flush(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!controllerSession) return;
  const frame = batcher.flush(performance.now());
  if (!frame) return;
  controllerSession.send(frame);
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flush();
  }, INPUT_FLUSH_MS);
}

/** The player the host is approving right now. The server revokes the
 *  previous controller just before granting the next one; that revoke must not
 *  disarm the window this approval just armed. */
let approvingFor: string | null = null;

/** When this player last asked for control (see the control.state handler). */
let requestSentAt = 0;

let lastHostError = '';
let lastHostErrorAt = 0;
/** The latency read-out is updated at most twice a second (see onLatency). */
let lastLatencyAt = 0;

/** Injection errors repeat once per input frame; show each one once. */
function reportHostError(message: string, set: (partial: Partial<ControlRoomState>) => void): void {
  const now = Date.now();
  if (message === lastHostError && now - lastHostErrorAt < 4_000) return;
  lastHostError = message;
  lastHostErrorAt = now;
  set({ error: message });
  useUi.getState().pushToast(message, 'error');
}

function releaseAllInputs(): void {
  const released = held.releaseAll();
  for (const key of released.keys) batcher.addWireKey(key);
  for (const button of released.buttons) batcher.addWireButton(button);
  flush();
  useControlRoom.setState({ heldCount: 0 });
}

function closeHostSession(): void {
  pump?.clear();
  pump = null;
  hostSession?.close();
  hostSession = null;
  stopCursorWatch();
  if (useControlRoom.getState().controllerPaused) useControlRoom.setState({ controllerPaused: false });
}

function stopControllerSession(): void {
  controllerSession?.stop();
  controllerSession = null;
  batcher.reset();
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function sendActive(roomId: string, grantId: string, active: boolean): void {
  send({ t: 'control.active', roomId, grantId, active });
}

export const useControlRoom = create<ControlRoomState>((set, get) => ({
  roomId: null,
  session: null,
  local: 'idle',
  grant: null,
  armed: null,
  targets: [],
  targetId: '',
  enabledTargetId: null,
  systemKeys: true,
  error: null,
  notice: null,
  latencyMs: null,
  heldCount: 0,
  inputPaused: false,
  pausedByUser: false,
  hostCursorHidden: false,
  controllerPaused: false,
  lockSuspended: false,
  busy: false,

  setSystemKeys: (allowed) => set({ systemKeys: allowed }),

  suspendForLock: (reason) => {
    const state = get();
    if (state.lockSuspended) return;

    // Controller side: release every held key/button before closing the data
    // channel. The host also releases its own bookkeeping in Rust, so a lost
    // release frame cannot leave a key down.
    if (controllerSession) {
      releaseAllInputs();
      if (state.roomId) send({ t: 'control.release', roomId: state.roomId });
      stopControllerSession();
    }
    // Host side: close the input channel, clear the pump, and revoke the grant.
    // Disable the permission too, even if no grant was active yet.
    if (hostSession || state.armed || state.grant || state.session?.enabled) {
      closeHostSession();
      if (state.armed) void controlDesktop.end().catch(() => undefined);
      if (state.roomId) {
        send({ t: 'control.revoke', roomId: state.roomId });
        // The server ignores this from a non-host. Sending it here closes the
        // permission as well as the active grant, so a new approval is required.
        send({ t: 'control.enable', roomId: state.roomId, enabled: false });
      }
    }
    set({
      armed: null,
      grant: null,
      local: 'revoked',
      latencyMs: null,
      heldCount: 0,
      inputPaused: false,
      pausedByUser: false,
      lockSuspended: true,
      session: state.session
        ? {
            ...state.session,
            enabled: false,
            controller: null,
            controllerActive: false,
            queue: [],
          }
        : null,
      notice: reason,
      error: null,
    });
  },

  pauseInput: (reason) => {
    if (get().local !== 'active' || get().inputPaused) return;
    // Safety first: nothing may stay held down while the controller's window is
    // in the background. The session itself is kept, so resuming needs no grant.
    releaseAllInputs();
    set({
      inputPaused: true,
      notice: reason ?? 'Input paused while this window is in the background. Click the game to resume.',
    });
  },

  resumeInput: () => {
    // A deliberate pause ends only through Resume, never by a click that
    // happened to land on the picture.
    if (!get().inputPaused || get().pausedByUser) return;
    set({ inputPaused: false, notice: 'Input resumed.' });
  },

  pauseControl: () => {
    const state = get();
    if (state.local !== 'active' || state.pausedByUser) return;
    // Every held key and button comes up on the host before input stops, so
    // nothing stays pressed there while this player uses their own PC.
    releaseAllInputs();
    controllerSession?.sendPause(true);
    set({
      inputPaused: true,
      pausedByUser: true,
      notice: 'Control paused. Your mouse and keyboard work on your PC. Resume or press Ctrl+Alt+Shift+P.',
    });
  },

  resumeControl: () => {
    const state = get();
    if (state.local !== 'active' || !state.inputPaused) return;
    controllerSession?.sendPause(false);
    set({ inputPaused: false, pausedByUser: false, notice: 'You have control again.' });
  },

  pressNativeKey: (key) => {
    // Captured keys take the same path as keys the page saw, so held-key
    // tracking, the window-grant shortcut rules and the wire format match.
    const code = codeForVirtualKey(key.vk, key.extended);
    if (!code) return;
    if (!key.down) {
      get().releaseKey(code);
      return;
    }
    const heldCodes = held.keyCodes();
    const has = (...codes: string[]) => codes.some((name) => heldCodes.includes(name));
    get().pressKey({
      code,
      ctrlKey: has('ControlLeft', 'ControlRight'),
      altKey: has('AltLeft', 'AltRight'),
      shiftKey: has('ShiftLeft', 'ShiftRight'),
    });
  },

  enterRoom: (roomId) => {
    installDesktopListeners();
    if (get().roomId === roomId) {
      get().sync();
      return;
    }
    get().leaveRoom();
    set({
      roomId,
      session: null,
      local: 'idle',
      grant: null,
      armed: null,
      targets: [],
      targetId: '',
      enabledTargetId: null,
      error: null,
      notice: null,
      latencyMs: null,
      heldCount: 0,
      inputPaused: false,
      pausedByUser: false,
      lockSuspended: false,
      busy: false,
    });
    get().sync();
    if (controlDesktop.available()) void get().refreshTargets();
  },

  leaveRoom: () => {
    const state = get();
    if (controllerSession) {
      releaseAllInputs();
      if (state.roomId) send({ t: 'control.release', roomId: state.roomId });
      stopControllerSession();
    }
    if (hostSession) {
      if (state.roomId) send({ t: 'control.revoke', roomId: state.roomId });
      closeHostSession();
    }
    if (state.armed) void controlDesktop.end().catch(() => undefined);
    set({
      roomId: null,
      session: null,
      local: 'idle',
      grant: null,
      armed: null,
      error: null,
      notice: null,
      latencyMs: null,
      heldCount: 0,
      inputPaused: false,
      pausedByUser: false,
      lockSuspended: false,
      busy: false,
    });
  },

  sync: () => {
    const roomId = get().roomId;
    if (roomId) send({ t: 'control.sync', roomId });
  },

  refreshTargets: async () => {
    if (!controlDesktop.available()) return;
    try {
      const targets = await controlDesktop.targets();
      // Prefer the window that is currently being streamed: granting control of
      // the picture everyone is watching is the least surprising choice.
      const stream = useStreamRoom.getState();
      // A closed window must not stay selected: approval would arm an id that
      // no longer exists and silently fail. The streamed window or display is
      // preferred, so the stage's one-click Enable control needs no picker.
      const preferred = streamTargetId(
        targets,
        stream.captureLabel ?? '',
        stream.mode,
        get().targetId,
      );
      set({ targets, targetId: preferred, error: null });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  setTargetId: (targetId) => set({ targetId }),

  enable: async () => {
    const state = get();
    if (!state.roomId || useSessionLock.getState().blocked) return false;
    set({ lockSuspended: false });
    if (!controlDesktop.available()) {
      set({ error: 'Remote control needs the Windows desktop app.' });
      return false;
    }
    // One click: refresh the live list and grant the picture that is being
    // shared right now. A window stream grants that window; a screen stream
    // grants that display, so no screen/window picker is needed.
    set({ busy: true, error: null });
    await get().refreshTargets();
    const fresh = get();
    const stream = useStreamRoom.getState();
    const targetId = streamTargetId(
      fresh.targets,
      stream.captureLabel ?? '',
      stream.mode,
      fresh.targetId,
    );
    const target = fresh.targets.find((item) => item.id === targetId);
    if (!target) {
      set({
        busy: false,
        error: 'No window or screen is available to control. Start sharing again.',
      });
      return false;
    }
    const roomId = fresh.roomId;
    if (!roomId) {
      set({ busy: false });
      return false;
    }
    const ok = send({
      t: 'control.enable',
      roomId,
      enabled: true,
      targetLabel: targetLabel(target),
    });
    set({ busy: false });
    if (!ok) {
      set({ error: 'The server connection dropped.' });
      return false;
    }
    set({ targetId: target.id, enabledTargetId: target.id });
    return true;
  },

  disable: () => {
    const state = get();
    // Only a live control session can be turned off. Sending this after the
    // stream ended made the server answer "Start sharing a stream before
    // enabling remote control", which showed up as a toast and a red line.
    if (state.roomId && state.session) {
      send({ t: 'control.enable', roomId: state.roomId, enabled: false });
    }
    closeHostSession();
    if (state.armed) void controlDesktop.end().catch(() => undefined);
    set({
      armed: null,
      grant: null,
      local: 'idle',
      heldCount: 0,
      notice: null,
      error: null,
      enabledTargetId: null,
    });
  },

  request: () => {
    const state = get();
    if (!state.roomId || !state.session?.enabled || useSessionLock.getState().blocked) return;
    // A new request is fresh consent: it is allowed only after the host has
    // explicitly re-enabled control following an unlock.
    if (!send({ t: 'control.request', roomId: state.roomId })) return;
    requestSentAt = Date.now();
    set({ local: 'requesting', error: null, notice: null, lockSuspended: false });
  },

  cancel: () => {
    const state = get();
    if (state.roomId) send({ t: 'control.cancel', roomId: state.roomId });
    set({ local: 'idle', notice: null });
  },

  approve: async (userId) => {
    const state = get();
    if (!state.roomId || !state.session) return;
    if (useSessionLock.getState().blocked) return;
    set({ lockSuspended: false });
    if (!controlDesktop.available()) {
      set({ error: 'Remote control needs the Windows desktop app.' });
      return;
    }
    const target = state.targets.find((item) => item.id === state.targetId);
    if (!target) {
      set({ error: 'The shared window is no longer open. Enable control again.' });
      return;
    }
    if (!sameEnabledTarget(state, target)) {
      set({
        error: 'This is not the screen or window you enabled control for. Enable control for it first.',
      });
      return;
    }
    set({ busy: true, error: null });
    try {
      // Arming verifies the target (and focuses a window) before approval, so
      // no grant ever exists without a valid Windows target.
      const armed = await controlDesktop.arm(
        target.id,
        isDesktopTarget(target) && state.systemKeys,
      );
      if (useSessionLock.getState().blocked) {
        void controlDesktop.end().catch(() => undefined);
        set({ busy: false, armed: null });
        return;
      }
      set({ armed });
    } catch (error) {
      const message = messageOf(error);
      set({ busy: false, error: message });
      useUi.getState().pushToast(message, 'error');
      return;
    }
    closeHostSession();
    approvingFor = userId;
    if (!send({ t: 'control.approve', roomId: state.roomId, userId })) {
      approvingFor = null;
      set({ busy: false, error: 'The server connection dropped.' });
      void controlDesktop.end().catch(() => undefined);
      set({ armed: null });
      return;
    }
    set({ busy: false });
  },

  reject: (userId) => {
    const state = get();
    if (state.roomId) send({ t: 'control.reject', roomId: state.roomId, userId });
  },

  revoke: (reason) => {
    const state = get();
    if (state.roomId) send({ t: 'control.revoke', roomId: state.roomId });
    closeHostSession();
    if (state.armed) void controlDesktop.end().catch(() => undefined);
    set({
      armed: null,
      grant: null,
      local: 'idle',
      heldCount: 0,
      notice: reason ?? 'You revoked control.',
    });
  },

  release: () => {
    const state = get();
    if (!controllerSession) {
      set({ local: 'idle', grant: null });
      return;
    }
    releaseAllInputs();
    if (state.roomId) send({ t: 'control.release', roomId: state.roomId });
    stopControllerSession();
    set({ local: 'idle', grant: null, latencyMs: null, notice: 'You released control.' });
    useUi.getState().pushToast('You released control', 'info');
  },

  startControlling: async () => {
    const state = get();
    if (!state.grant || controllerSession || useSessionLock.getState().blocked) return;
    const transport = getVoiceTransport();
    if (!transport) {
      set({ error: 'Sign in to the server to control a game.', local: 'error' });
      return;
    }
    batcher.reset();
    set({ local: 'connecting', error: null, notice: null });
    controllerSession = new ControlControllerSession({
      iceServers: iceServers(),
      send: (signal) => {
        const roomId = get().roomId;
        if (roomId) send({ ...signal, roomId } as ClientEvent);
      },
      onOpen: () => {
        set({
          local: 'active',
          inputPaused: false,
          pausedByUser: false,
          hostCursorHidden: false,
          notice: 'You have control. Ctrl+Alt+Shift+P pauses it.',
        });
        useUi.getState().pushToast('You have control of the game', 'success');
      },
      onClosed: (reason) => {
        // Clear held keys so they cannot leak into the next grant.
        releaseAllInputs();
        stopControllerSession();
        set({ local: 'revoked', notice: reason, latencyMs: null, grant: null });
        useUi.getState().pushToast(reason, 'error');
      },
      onLatency: (ms) => {
        // An ack arrives for every input frame, up to ~125 a second. Updating
        // the store that often re-rendered the room while playing, which cost
        // the same machine frames it needed for the game.
        const now = performance.now();
        if (now - lastLatencyAt < 500) return;
        lastLatencyAt = now;
        diagnostics.record('input.rtt', ms);
        set({ latencyMs: ms });
      },
      onError: (message) => {
        releaseAllInputs();
        stopControllerSession();
        set({ error: message, local: 'error', grant: null, latencyMs: null });
        useUi.getState().pushToast(message, 'error');
      },
      onCursor: (hidden) => set({ hostCursorHidden: hidden }),
      onNotice: (text) => {
        // The host's PC refused input: say why instead of clicks silently
        // doing nothing.
        const changed = get().notice !== text;
        set({ notice: text });
        if (changed) useUi.getState().pushToast(text, 'info');
      },
    });
    await controllerSession.start(state.grant);
  },

  stopControlling: (notify = true) => {
    if (controllerSession) {
      releaseAllInputs();
      if (notify) {
        const roomId = get().roomId;
        if (roomId) send({ t: 'control.release', roomId });
      }
      stopControllerSession();
    }
    const keepGrant = !notify && get().grant;
    set({
      // A kept grant can be resumed with Start without asking the host again.
      local: keepGrant ? 'granted' : 'idle',
      latencyMs: null,
      heldCount: 0,
      inputPaused: false,
      pausedByUser: false,
      grant: notify ? null : get().grant,
    });
  },

  resumeTarget: async () => {
    const state = get();
    if (!state.armed) return;
    try {
      const armed = await controlDesktop.resume();
      set({ armed, notice: 'Input resumed.' });
      if (state.roomId && state.grant) sendActive(state.roomId, state.grant.grantId, true);
    } catch (error) {
      const message = messageOf(error);
      set({ error: message });
      useUi.getState().pushToast(message, 'error');
    }
  },

  emergencyStop: () => {
    const state = get();
    if (state.roomId) {
      send({ t: 'control.revoke', roomId: state.roomId });
      send({ t: 'control.enable', roomId: state.roomId, enabled: false });
    }
    closeHostSession();
    if (state.armed) void controlDesktop.end().catch(() => undefined);
    set({
      armed: null,
      grant: null,
      local: 'idle',
      heldCount: 0,
      lockSuspended: false,
      notice: 'Emergency stop: remote control is off.',
    });
    useUi.getState().pushToast('Emergency stop — remote control is off', 'error');
  },

  pressKey: (input) => {
    if (get().local !== 'active' || get().inputPaused) return false;
    // On an entire-screen grant system shortcuts are the host's call: the host
    // PC refuses them unless the host allowed them, and says so.
    if (!isDesktopLabel(get().grant?.targetLabel) && isBlockedCombination(input)) return false;
    const stroke = keyStrokeFor(input.code);
    if (!stroke) return false;
    if (!held.pressKey(input.code, stroke)) return false;
    batcher.addKey(stroke, true);
    flush();
    set({ heldCount: held.keyCount + held.buttonCount });
    return true;
  },

  releaseKey: (code) => {
    if (!held.releaseKey(code)) return;
    const stroke = keyStrokeFor(code);
    if (stroke) batcher.addKey(stroke, false);
    flush();
    set({ heldCount: held.keyCount + held.buttonCount });
  },

  moveMouse: (dx, dy) => {
    if (get().local !== 'active' || get().inputPaused) return;
    batcher.addMove(dx, dy);
    scheduleFlush();
  },

  pointTo: (x, y) => {
    if (get().local !== 'active' || get().inputPaused) return;
    batcher.setPointer(x, y);
    scheduleFlush();
  },

  pressMouse: (button, down, at) => {
    const mapped = button === 0 ? 1 : button === 1 ? 3 : 2;
    if (down) {
      if (get().local !== 'active' || get().inputPaused) return;
      if (!held.pressButton(mapped)) return;
    } else if (!held.releaseButton(mapped)) {
      return;
    }
    // The position travels in the same frame as the click; the host moves
    // the pointer there before pressing, so the click lands where it was seen.
    if (at) batcher.setPointer(at.x, at.y);
    batcher.addButton(mapped, down);
    flush();
    set({ heldCount: held.keyCount + held.buttonCount });
  },

  scroll: (delta) => {
    if (get().local !== 'active' || get().inputPaused) return;
    batcher.addWheel(delta);
    flush();
  },

  handleEvent: (event) => {
    switch (event.t) {
      case 'control.state': {
        const view = event.session;
        if (view.roomId !== get().roomId) return;
        const self = selfId();
        const isController = view.controller?.userId === self;
        const state = get();

        if (!isController && controllerSession) {
          releaseAllInputs();
          stopControllerSession();
          set({
            local: 'revoked',
            notice: 'Control ended.',
            latencyMs: null,
            grant: null,
          });
        } else if (!isController && state.local === 'granted') {
          set({ local: 'idle', grant: null });
        } else if (
          !isController &&
          state.local === 'requesting' &&
          !view.queue.some((entry) => entry.userId === self) &&
          // A state broadcast already in flight when we asked does not list us yet.
          Date.now() - requestSentAt > 2_000
        ) {
          // The host skipped or declined the request, or turned control off.
          // Without this the button stayed on "Requesting…" forever.
          set({
            local: 'idle',
            notice: view.enabled
              ? 'The host did not accept your request. You can ask again.'
              : 'The host turned remote control off.',
          });
        }
        if (!view.enabled) {
          closeHostSession();
          if (state.armed) void controlDesktop.end().catch(() => undefined);
          set({ armed: null, grant: null, error: null });
        }
        set({ session: view });
        return;
      }

      case 'control.granted': {
        const grant = event.grant;
        if (grant.roomId !== get().roomId) return;
        if (useSessionLock.getState().blocked) {
          // A grant that was already in flight when Windows locked must not arm
          // a target or create a data channel after the lock.
          send({ t: 'control.revoke', roomId: grant.roomId });
          send({ t: 'control.enable', roomId: grant.roomId, enabled: false });
          set({
            grant: null,
            armed: null,
            local: 'revoked',
            lockSuspended: true,
            session: get().session
              ? { ...get().session!, enabled: false, controller: null, controllerActive: false, queue: [] }
              : null,
          });
          return;
        }
        const self = selfId();
        const isHost = get().session?.host.userId === self;

        if (grant.controller.userId === self) {
          // The controller still has to press Start; a grant alone does not
          // capture or send any input.
          set({
            grant,
            local: 'granted',
            error: null,
            notice: `${grant.targetLabel} is yours once you start controlling.`,
          });
          useUi.getState().pushToast('The host granted you control', 'success');
          return;
        }

        if (isHost) {
          approvingFor = null;
          const armed = get().armed;
          if (!armed) {
            // Never hold a grant we cannot enforce locally.
            if (get().roomId) send({ t: 'control.revoke', roomId: grant.roomId });
            set({ error: 'Control was granted without an armed window.' });
            return;
          }
          closeHostSession();
          let pumpRef: InjectionPump | null = null;
          pumpRef = new InjectionPump(
            async (frame: InputFrame) => {
              // Host-side stages are measured separately from the round trip so
              // a high number can be attributed to the queue or to SendInput.
              diagnostics.record('input.queue', pumpRef?.depth ?? 0);
              const started = performance.now();
              await controlDesktop.inject(frame);
              diagnostics.record('input.inject', performance.now() - started);
            },
            (message) => reportHostError(message, set),
          );
          pump = pumpRef;
          hostSession = new ControlHostSession({
            iceServers: iceServers(),
            grant,
            send: (signal) => {
              const roomId = get().roomId;
              if (roomId) send({ ...signal, roomId } as ClientEvent);
            },
            onActive: () => {
              const state = get();
              if (state.roomId) sendActive(state.roomId, grant.grantId, true);
              startCursorWatch();
            },
            onClosed: (reason) => {
              const state = get();
              closeHostSession();
              if (state.roomId) send({ t: 'control.revoke', roomId: state.roomId });
              void controlDesktop.end().catch(() => undefined);
              set({ armed: null, grant: null, notice: reason, local: 'idle' });
            },
            onInput: (frame) => {
              if (!pump) return Promise.reject(new Error('Remote input is not armed.'));
              return pump.push(frame);
            },
            onError: (message) => reportHostError(message, set),
            onControllerPause: (paused) => {
              const name = grant.controller.displayName;
              set({
                controllerPaused: paused,
                notice: paused ? `${name} paused control.` : `${name} has control again.`,
              });
              useUi.getState().pushToast(paused ? `${name} paused control` : `${name} resumed control`, 'info');
            },
          });
          set({ grant, notice: `${grant.controller.displayName} has control.`, error: null });
        }
        return;
      }

      case 'control.revoked': {
        if (event.roomId !== get().roomId) return;
        const self = selfId();
        const state = get();
        if (event.controllerId === self) {
          releaseAllInputs();
          stopControllerSession();
          set({
            local: 'revoked',
            latencyMs: null,
            grant: null,
            notice: event.reason,
          });
          useUi.getState().pushToast(event.reason, 'info');
        }
        if (state.session?.host.userId === self) {
          closeHostSession();
          if (approvingFor && approvingFor !== event.controllerId) {
            // Handoff: the old controller is out, the window stays armed for
            // the player being approved.
            set({ grant: null, notice: event.reason });
            return;
          }
          if (state.armed) void controlDesktop.end().catch(() => undefined);
          set({ armed: null, grant: null, local: 'idle', notice: event.reason });
        }
        return;
      }

      case 'control.offer': {
        if (event.roomId !== get().roomId || !hostSession) return;
        void hostSession.handleOffer(event.grantId, event.sdp);
        return;
      }

      case 'control.answer': {
        if (event.roomId !== get().roomId || !controllerSession) return;
        void controllerSession.handleAnswer(event.grantId, event.sdp);
        return;
      }

      case 'control.ice': {
        if (event.roomId !== get().roomId) return;
        if (hostSession) void hostSession.handleIce(event.grantId, event.candidate);
        else if (controllerSession) {
          void controllerSession.handleIce(event.grantId, event.candidate);
        }
        return;
      }

      case 'control.error': {
        if (event.roomId && event.roomId !== get().roomId) return;
        const state = get();
        approvingFor = null;
        // A rejected approval must not leave the game armed and focused with no
        // session to use it.
        if (state.armed && !hostSession) {
          void controlDesktop.end().catch(() => undefined);
          set({ armed: null });
        }
        // A stream that stopped while control was being enabled is not a
        // failure to report: clear it instead of a toast and a red line.
        if (event.error === NO_STREAM_CONTROL_ERROR) {
          set({ error: null });
          return;
        }
        set({ error: event.error });
        useUi.getState().pushToast(event.error, 'error');
        return;
      }

      default:
        return;
    }
  },

  onConnection: (status) => {
    if (status === 'online') {
      get().sync();
      return;
    }
    if (controllerSession) {
      releaseAllInputs();
      stopControllerSession();
      set({
        local: 'revoked',
        grant: null,
        latencyMs: null,
        notice: 'Your connection dropped, so control ended.',
      });
    }
    if (hostSession) {
      closeHostSession();
      void controlDesktop.end().catch(() => undefined);
      set({
        armed: null,
        grant: null,
        notice: 'Your connection dropped, so remote control ended.',
      });
    }
  },

  reset: () => {
    get().leaveRoom();
    for (const off of listeners) off();
    listeners = [];
    listenersReady = false;
  },
}));

/* Stream and control are separate stores. When the stream ends, a stale
   "start a stream first" error must not stay in the panel. */
useStreamRoom.subscribe((state, previous) => {
  if (previous.session && !state.session) {
    useControlRoom.setState({ error: null });
  }
});
