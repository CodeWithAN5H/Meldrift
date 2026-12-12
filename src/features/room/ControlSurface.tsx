import { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, Lock, Maximize2, Minimize2, Monitor, MousePointer2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { isDesktopLabel } from '@/lib/control/desktop';
import { pointOnVideo } from '@/lib/control/pointer';

/* --------------------------------------------------------------------------
   The controller's capture surface.

   The mouse works like a remote-desktop tool by default: the pointer is not
   captured, and every move and click is sent as a position on the picture, so
   a click lands exactly where it was made. Games that need relative mouse look
   can lock the mouse (window grants only); a locked mouse sends movement.

   Escape is an ordinary key for the host's PC: apps and games need it. Control
   ends only through the Release button or the room control, never by a stray
   key press. With a locked mouse the browser itself frees the mouse on Escape.

   Losing window focus does stop input, because a background window must not
   keep a key held down on the host: every held key/button is released and the
   surface waits for a click. The session and the host's grant stay alive, so
   resuming is instant.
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
  const [locked, setLocked] = useState(false);
  const [focused, setFocused] = useState(false);

  const active = local === 'active';
  const activeRef = useRef(active);
  activeRef.current = active;
  const pausedRef = useRef(inputPaused);
  pausedRef.current = inputPaused;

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
      setLocked(document.pointerLockElement === surfaceRef.current);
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

  /** Game mouse: relative movement for mouse look. Window grants only. */
  const lockMouse = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    focusSurface();
    if (locked) return;
    try {
      const request = surface.requestPointerLock?.();
      if (request && typeof (request as Promise<void>).catch === 'function') {
        (request as Promise<void>).catch(() => undefined);
      }
    } catch {
      // Pointer lock is optional; the absolute pointer keeps working.
    }
  }, [focusSurface, locked]);

  useEffect(() => {
    // In fullscreen on an entire-screen grant, ask the browser to pass system
    // keys (Alt+Tab, the Windows key) to the page instead of this PC's shell.
    // The host PC still decides whether to accept them.
    if (!active || !desktop || !fullscreen) return;
    const keyboard = keyboardApi();
    void keyboard?.lock?.().catch(() => undefined);
    return () => keyboard?.unlock?.();
  }, [active, desktop, fullscreen]);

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
      surface.focus();
      if (locked) {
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
      const point = locked ? null : pointOnVideo(video, event.clientX, event.clientY);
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
      data-focused={focused}
      data-paused={inputPaused}
      data-mode={desktop ? 'desktop' : 'window'}
      onMouseDown={() => setFocused(true)}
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
              <ShieldAlert size={11} /> Esc frees the mouse
            </>
          ) : notice && /protected|behind another window|blocked|not sent/i.test(notice) ? (
            <>
              <ShieldAlert size={11} /> {notice}
            </>
          ) : (
            <>
              <MousePointer2 size={11} /> Your mouse and keyboard go straight to the host. Release ends control.
            </>
          )}
        </span>
        {!desktop && !locked ? (
          <Button
            size="sm"
            icon={<Lock size={12} />}
            onClick={lockMouse}
            title="For games with mouse look: hides your pointer and sends movement. Esc frees it."
          >
            Lock mouse
          </Button>
        ) : null}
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

      {inputPaused ? (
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
      {mine ? (paused ? 'Control paused' : 'You have control') : `${name} is controlling`}
    </span>
  );
}

/** Kept for callers that only need to know whether control is ours right now. */
export function useIsControlling(): boolean {
  return useControlRoom((state) => state.local === 'active' && !state.inputPaused);
}
