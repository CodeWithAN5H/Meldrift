import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Gamepad2,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  Pause,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { controlDesktop, isDesktopLabel } from '@/lib/control/desktop';
import { pointOnVideo } from '@/lib/control/pointer';

/* --------------------------------------------------------------------------
   The controller's capture surface.

   The mouse works like a remote-desktop tool by default: an ordinary pointer,
   and every move and click is sent as a position on the picture, so a click
   lands exactly where it was made.

   Games turn the camera with relative mouse movement, which absolute positions
   cannot carry: they stop at the edge of the picture, so the camera stopped
   turning too. When the host's game hides its pointer (mouse look), the next
   click locks the mouse and movement is sent as deltas with no edge, and the
   lock is let go again when the game shows its pointer. "Lock mouse" does the
   same by hand.

   In the desktop app every key, system shortcuts included (Windows key, Win+D,
   Alt+Tab, Ctrl+Esc), is taken from Windows while this surface has focus, so it
   reaches the host instead of this PC (see keycapture.rs). In a browser the
   Keyboard Lock API does what it can in fullscreen.

   Pause (or Ctrl+Alt+Shift+P) stops input and gives this PC back without
   ending the session; Resume carries on instantly. Losing window focus pauses
   too, and a click resumes. Either way every held key/button is released on
   the host first.
   -------------------------------------------------------------------------- */

interface KeyboardLock {
  lock?: (codes?: string[]) => Promise<void>;
  unlock?: () => void;
}

function keyboardApi(): KeyboardLock | null {
  return (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard ?? null;
}

export function ControlSurface({
  stream,
  label,
  muted = true,
  fullscreen = false,
  onToggleFullscreen,
}: {
  stream: MediaStream;
  label: string;
  /** Game/system audio follows the viewer's own mute choice. */
  muted?: boolean;
  /** The stage fills the monitor while controlling; the HUD can leave it. */
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const local = useControlRoom((state) => state.local);
  const heldCount = useControlRoom((state) => state.heldCount);
  const latency = useControlRoom((state) => state.latencyMs);
  const inputPaused = useControlRoom((state) => state.inputPaused);
  const pressKey = useControlRoom((state) => state.pressKey);
  const releaseKey = useControlRoom((state) => state.releaseKey);
  const moveMouse = useControlRoom((state) => state.moveMouse);
  const pointTo = useControlRoom((state) => state.pointTo);
  const pressMouse = useControlRoom((state) => state.pressMouse);
  const desktop = useControlRoom((state) => isDesktopLabel(state.grant?.targetLabel));
  const notice = useControlRoom((state) => state.notice);
  const scroll = useControlRoom((state) => state.scroll);
  const release = useControlRoom((state) => state.release);
  const pauseInput = useControlRoom((state) => state.pauseInput);
  const resumeInput = useControlRoom((state) => state.resumeInput);
  const pausedByUser = useControlRoom((state) => state.pausedByUser);
  const pauseControl = useControlRoom((state) => state.pauseControl);
  const resumeControl = useControlRoom((state) => state.resumeControl);
  const hostCursorHidden = useControlRoom((state) => state.hostCursorHidden);
  const [locked, setLocked] = useState(false);
  const [focused, setFocused] = useState(false);
  /** The surface (not just the window) has keyboard focus. */
  const [surfaceFocused, setSurfaceFocused] = useState(false);
  /** System shortcuts are captured natively (desktop app). */
  const [nativeKeys, setNativeKeys] = useState(false);

  const active = local === 'active';
  const activeRef = useRef(active);
  activeRef.current = active;
  const pausedRef = useRef(inputPaused);
  pausedRef.current = inputPaused;
  const cursorHiddenRef = useRef(hostCursorHidden);
  cursorHiddenRef.current = hostCursorHidden;
  /** The lock was taken because the host's game hid its pointer. */
  const autoLocked = useRef(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  useEffect(() => {
    const video = videoRef.current;
    if (video) video.muted = muted;
  }, [muted]);

  useEffect(() => {
    return () => {
      if (useControlRoom.getState().local === 'active') {
        // The surface also unmounts when the video briefly drops (reconnect,
        // Retry). Stop sending input but keep the host's grant.
        useControlRoom.getState().stopControlling(false);
      }
    };
  }, []);

  useEffect(() => {
    // Pointer lock is a mouse convenience, not the control session. Losing it
    // (Escape, tab switch, OS gesture) leaves the grant untouched.
    const onPointerLock = () => {
      const nowLocked = document.pointerLockElement === surfaceRef.current;
      if (!nowLocked) autoLocked.current = false;
      setLocked(nowLocked);
    };
    document.addEventListener('pointerlockchange', onPointerLock);
    return () => document.removeEventListener('pointerlockchange', onPointerLock);
  }, []);

  /** Takes keyboard focus back and resumes after the window lost focus. */
  const focusSurface = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus();
    setFocused(true);
    resumeInput();
  }, [resumeInput]);

  /**
   * Game mouse: hides the pointer and sends raw relative movement with no edge,
   * so a camera turns as far as the mouse moves. Must run inside a click.
   */
  const requestLock = useCallback((auto: boolean) => {
    const surface = surfaceRef.current;
    if (!surface || document.pointerLockElement === surface) return;
    autoLocked.current = auto;
    const lock = (options?: { unadjustedMovement: boolean }) =>
      (surface.requestPointerLock as (options?: unknown) => Promise<void> | void)?.call(surface, options);
    try {
      // Unadjusted movement skips this PC's pointer acceleration, so the host's
      // game gets the same counts the mouse produced.
      const request = lock({ unadjustedMovement: true });
      if (request && typeof request.catch === 'function') {
        request.catch(() => {
          try {
            const plain = lock();
            if (plain && typeof plain.catch === 'function') plain.catch(() => undefined);
          } catch {
            // Pointer lock is optional; the absolute pointer keeps working.
          }
        });
      }
    } catch {
      // Pointer lock is optional; the absolute pointer keeps working.
    }
  }, []);

  const lockMouse = useCallback(() => {
    focusSurface();
    requestLock(false);
  }, [focusSurface, requestLock]);

  const unlockMouse = useCallback(() => {
    autoLocked.current = false;
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Not locked.
      }
    }
  }, []);

  useEffect(() => {
    // The host's game showed its pointer again (a menu, alt-tab): give the
    // ordinary pointer back if the lock was taken for mouse look.
    if (!hostCursorHidden && autoLocked.current) unlockMouse();
  }, [hostCursorHidden, unlockMouse]);

  useEffect(() => {
    // A paused player gets their mouse back.
    if (pausedByUser) unlockMouse();
  }, [pausedByUser, unlockMouse]);

  // Desktop app: take keys from Windows while this surface has focus, so system
  // shortcuts reach the host. Armed for the whole session so the pause chord
  // works while paused.
  const capturing = active && !inputPaused && surfaceFocused;
  useEffect(() => {
    if (!active || !controlDesktop.available()) return;
    let cancelled = false;
    void controlDesktop
      .captureKeys(true, capturing)
      .then((installed) => {
        if (!cancelled) setNativeKeys(installed);
      })
      .catch(() => {
        if (!cancelled) setNativeKeys(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, capturing]);
  useEffect(() => {
    if (!active || !controlDesktop.available()) return;
    return () => {
      void controlDesktop.captureKeys(false, false).catch(() => undefined);
      setNativeKeys(false);
    };
  }, [active]);

  useEffect(() => {
    // Browser fallback: in fullscreen, ask the browser to pass system keys
    // (Alt+Tab, the Windows key, Esc) to the page instead of this PC's shell.
    // The host PC still decides whether to accept them.
    if (!active || nativeKeys) return;
    const keyboard = keyboardApi();
    if (!keyboard?.lock) return;
    const apply = () => {
      if (document.fullscreenElement) void keyboard.lock?.().catch(() => undefined);
      else keyboard.unlock?.();
    };
    apply();
    document.addEventListener('fullscreenchange', apply);
    return () => {
      document.removeEventListener('fullscreenchange', apply);
      keyboard.unlock?.();
    };
  }, [active, nativeKeys, fullscreen]);

  useEffect(() => {
    if (!active) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    // Keyboard input follows the surface without requiring pointer lock; the
    // player only has to click once to capture the mouse.
    surface.focus();
    setFocused(true);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeRef.current) return;
      // A locked mouse is freed by the browser on Escape; that press is the
      // browser's, not the game's. Every other Escape goes to the host.
      if (event.key === 'Escape' && document.pointerLockElement) return;
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      // Never steal keys from an input inside the app.
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (!locked && document.activeElement !== surface && !surface.contains(document.activeElement)) {
        return;
      }
      if (pausedRef.current) resumeInput();
      const forwarded = pressKey(event);
      if (forwarded) event.preventDefault();
      // Application shortcuts (mic mute, deafen, F11, Escape-to-close-modal)
      // listen on the window bubble phase. While a key is being played into the
      // game it must not also toggle something locally, so stop it here, after
      // the remote-control handling above. Escape's fullscreen/pointer-lock
      // transitions return earlier and are never swallowed.
      event.stopPropagation();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!activeRef.current) return;
      releaseKey(event.code);
    };
    const fromHud = (event: Event) =>
      Boolean((event.target as HTMLElement | null)?.closest?.('.md-controlsurface__hud, .md-controlsurface__capture'));
    const video = videoRef.current;
    const onMove = (event: MouseEvent) => {
      if (!activeRef.current || pausedRef.current || fromHud(event)) return;
      if (locked) {
        moveMouse(event.movementX, event.movementY);
        return;
      }
      // Absolute pointer: follow the mouse while it is over the picture.
      const point = pointOnVideo(video, event.clientX, event.clientY);
      if (point) pointTo(point.x, point.y);
    };
    const onDown = (event: MouseEvent) => {
      if (!activeRef.current || fromHud(event)) return;
      // Only left/middle/right exist on the host.
      if (event.button > 2) return;
      if (pausedRef.current) resumeInput();
      // Still paused: the player paused on purpose, and only Resume ends that.
      if (useControlRoom.getState().inputPaused) return;
      surface.focus();
      if (locked) {
        pressMouse(event.button as 0 | 1 | 2, true);
        event.preventDefault();
        return;
      }
      if (cursorHiddenRef.current) {
        // The host's game is in mouse look: take the lock (this click is the
        // gesture the browser requires) and press without a position, which
        // would snap the camera.
        requestLock(true);
        pressMouse(event.button as 0 | 1 | 2, true);
        event.preventDefault();
        return;
      }
      // A click on the black bars around the picture has no place on the
      // host's screen, so it is not sent.
      const point = pointOnVideo(video, event.clientX, event.clientY);
      if (!point) return;
      pressMouse(event.button as 0 | 1 | 2, true, point);
      event.preventDefault();
    };
    const onUp = (event: MouseEvent) => {
      if (!activeRef.current || event.button > 2) return;
      // A release is always sent, even over the HUD or outside the picture,
      // so a button can never stay held on the host.
      const relative = locked || cursorHiddenRef.current;
      const point = relative ? null : pointOnVideo(video, event.clientX, event.clientY);
      pressMouse(event.button as 0 | 1 | 2, false, point ?? undefined);
    };
    const onWheel = (event: WheelEvent) => {
      if (!activeRef.current || pausedRef.current || fromHud(event)) return;
      scroll(-event.deltaY);
      event.preventDefault();
    };
    // The browser's context menu would swallow the right-button release and
    // leave the button held on the host until teardown.
    const onContextMenu = (event: MouseEvent) => {
      if (!activeRef.current) return;
      event.preventDefault();
    };
    // A background window must not keep keys down, but it must not end the
    // session either: pause, release held inputs, and resume on click.
    const onBlur = () => {
      setFocused(false);
      pauseInput();
    };
    const onFocus = () => setFocused(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') pauseInput();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('mouseup', onUp, true);
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    active,
    locked,
    requestLock,
    pressKey,
    releaseKey,
    moveMouse,
    pointTo,
    pressMouse,
    scroll,
    pauseInput,
    resumeInput,
  ]);

  const letGo = () => {
    try {
      document.exitPointerLock?.();
    } catch {
      // Not locked.
    }
    release();
  };

  return (
    <div
      className="md-controlsurface"
      ref={surfaceRef}
      tabIndex={0}
      role="application"
      aria-label={`Remote game control: ${label}`}
      data-locked={locked}
      data-controlling={active && !inputPaused}
      data-focused={focused}
      data-paused={inputPaused}
      data-mode={desktop ? 'desktop' : 'window'}
      onMouseDown={() => setFocused(true)}
      onFocus={() => setSurfaceFocused(true)}
      onBlur={(event) => {
        // Focus moving to a HUD button stays inside the surface.
        const next = event.relatedTarget as Node | null;
        if (!next || !event.currentTarget.contains(next)) setSurfaceFocused(false);
      }}
    >
      <video ref={videoRef} className="md-stream__video" autoPlay muted={muted} playsInline />
      <span className="md-stream__srlabel">{label}</span>

      <div className="md-controlsurface__hud">
        <span className="md-controlsurface__live">
          {desktop ? <Monitor size={12} /> : <Gamepad2 size={12} />}{' '}
          {inputPaused ? 'Control paused' : desktop ? 'You control their screen' : 'You have control'}
          {latency !== null ? ` · ${latency} ms input round trip` : ''}
          {heldCount > 0 ? ` · ${heldCount} held` : ''}
        </span>
        <span className="md-controlsurface__hint">
          {locked ? (
            <>
              <Lock size={11} /> Game mouse:{' '}
              {nativeKeys ? 'Ctrl+Alt+Shift+P pauses and frees it' : 'Esc frees it'}
            </>
          ) : notice && /protected|behind another window|blocked|not sent/i.test(notice) ? (
            <>
              <ShieldAlert size={11} /> {notice}
            </>
          ) : hostCursorHidden && !inputPaused ? (
            <>
              <Lock size={11} /> The game is using mouse look: click to turn the camera freely
            </>
          ) : (
            <>
              <MousePointer2 size={11} />
              {nativeKeys
                ? 'Every key, Win and Alt+Tab included, goes to the host. Ctrl+Alt+Shift+P pauses.'
                : 'Your mouse and keyboard go straight to the host. Release ends control.'}
            </>
          )}
        </span>
        {!locked && !inputPaused ? (
          <Button
            size="sm"
            icon={<Lock size={12} />}
            onClick={lockMouse}
            title="For games with mouse look: hides your pointer and sends movement with no screen edge."
          >
            Lock mouse
          </Button>
        ) : null}
        {pausedByUser ? (
          <Button size="sm" variant="primary" icon={<Play size={12} />} onClick={() => {
            resumeControl();
            surfaceRef.current?.focus();
          }}>
            Resume
          </Button>
        ) : (
          <Button
            size="sm"
            icon={<Pause size={12} />}
            onClick={pauseControl}
            title="Stop sending input and use your own PC. The session stays connected. Ctrl+Alt+Shift+P"
          >
            Pause
          </Button>
        )}
        {onToggleFullscreen ? (
          <Button
            size="sm"
            icon={fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            onClick={onToggleFullscreen}
            title={fullscreen ? 'Show Meldrift around the game' : 'Fill the screen with the game'}
          >
            {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </Button>
        ) : null}
        <Button size="sm" variant="danger" onClick={letGo}>
          Release
        </Button>
      </div>

      {pausedByUser ? (
        <div className="md-controlsurface__pausecard" role="status">
          <strong>Control paused</strong>
          <span>
            Nothing is sent to the host. Your mouse and keyboard work on your own PC, and the
            session stays connected.
          </span>
          <Button
            variant="primary"
            icon={<Play size={14} />}
            onClick={() => {
              resumeControl();
              surfaceRef.current?.focus();
            }}
          >
            Resume control
          </Button>
          <span>
            or press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>
          </span>
        </div>
      ) : inputPaused ? (
        <button type="button" className="md-controlsurface__capture" onClick={focusSurface}>
          <ShieldAlert size={16} />
          Input paused because this window lost focus. Held keys were released.
          Click here to resume.
        </button>
      ) : null}
    </div>
  );
}

/** Shown to the host and spectators while someone is controlling. */
export function ControlIndicator({
  name,
  mine,
  paused,
}: {
  name: string;
  mine: boolean;
  paused: boolean;
}) {
  return (
    <span className="md-control__stagebadge" data-mine={mine} data-paused={paused}>
      <Gamepad2 size={11} />
      {mine
        ? paused
          ? 'Control paused'
          : 'You have control'
        : paused
          ? `${name} paused control`
          : `${name} is controlling`}
    </span>
  );
}

/** Kept for callers that only need to know whether control is ours right now. */
export function useIsControlling(): boolean {
  return useControlRoom((state) => state.local === 'active' && !state.inputPaused);
}
