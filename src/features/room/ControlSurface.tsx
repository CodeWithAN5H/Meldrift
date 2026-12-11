import { useCallback, useEffect, useRef, useState } from 'react';
import { Gamepad2, Maximize2, Minimize2, MousePointer2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui';
import { useControlRoom } from '@/state/controlRoom';
import { CONTROL_ESCAPE_HINT, resolveEscapeAction } from '@/lib/stream/presentation';

/* --------------------------------------------------------------------------
   The controller's capture surface.

   Control is only released by an explicit action: the Release button, the room
   control, or Escape pressed while the mouse is NOT captured (the documented
   second Escape). Losing pointer lock is the browser's own Escape behaviour and
   must not revoke the grant — that bug made fullscreen and ordinary Escape
   presses end remote control by accident.

   Losing window focus does stop input, because a background window must not
   keep a key held down on the host: every held key/button is released and the
   surface waits for a click. The session and the host's grant stay alive, so
   resuming is instant.
   -------------------------------------------------------------------------- */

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
  const pressMouse = useControlRoom((state) => state.pressMouse);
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

  const captureMouse = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.focus();
    setFocused(true);
    resumeInput();
    if (!locked) {
      try {
        const request = surface.requestPointerLock?.();
        if (request && typeof (request as Promise<void>).catch === 'function') {
          (request as Promise<void>).catch(() => undefined);
        }
      } catch {
        // Pointer lock is optional; keyboard control still works.
      }
    }
  }, [locked, resumeInput]);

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
      if (event.key === 'Escape' && !event.repeat) {
        const action = resolveEscapeAction({
          fullscreen: Boolean(document.fullscreenElement),
          pointerLocked: Boolean(document.pointerLockElement),
          controlling: true,
        });
        // 'exit-fullscreen' and 'release-pointer' are the browser's own
        // transitions: never swallow them and never release control here.
        if (action === 'release-control') {
          event.preventDefault();
          release();
        }
        return;
      }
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
    const onMove = (event: MouseEvent) => {
      if (!activeRef.current || !locked || pausedRef.current || fromHud(event)) return;
      moveMouse(event.movementX, event.movementY);
    };
    const onDown = (event: MouseEvent) => {
      if (!activeRef.current || fromHud(event)) return;
      // Only left/middle/right exist on the host. Before the mouse is captured
      // a click (including the capturing click) would land wherever the host's
      // cursor happens to be, so it is not forwarded.
      if (event.button > 2 || !locked) return;
      if (pausedRef.current) resumeInput();
      pressMouse(event.button as 0 | 1 | 2, true);
      event.preventDefault();
    };
    const onUp = (event: MouseEvent) => {
      if (!activeRef.current || fromHud(event) || event.button > 2) return;
      pressMouse(event.button as 0 | 1 | 2, false);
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
    pressMouse,
    scroll,
    release,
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
      onMouseDown={(event) => {
        setFocused(true);
        if (!locked) {
          event.preventDefault();
          captureMouse();
        }
      }}
    >
      <video ref={videoRef} className="md-stream__video" autoPlay muted={muted} playsInline />
      <span className="md-stream__srlabel">{label}</span>

      <div className="md-controlsurface__hud">
        <span className="md-controlsurface__live">
          <Gamepad2 size={12} /> {inputPaused ? 'Control paused' : 'You have control'}
          {latency !== null ? ` · ${latency} ms input round trip` : ''}
          {heldCount > 0 ? ` · ${heldCount} held` : ''}
        </span>
        <span className="md-controlsurface__hint">
          {locked ? (
            <>
              <ShieldAlert size={11} /> {CONTROL_ESCAPE_HINT}
            </>
          ) : (
            <>
              <MousePointer2 size={11} /> Click the game to capture the mouse
            </>
          )}
        </span>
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
        <button type="button" className="md-controlsurface__capture" onClick={captureMouse}>
          <ShieldAlert size={16} />
          Input paused because this window lost focus. Held keys were released.
          Click here to resume.
        </button>
      ) : !locked ? (
        <button type="button" className="md-controlsurface__capture" onClick={captureMouse}>
          <MousePointer2 size={16} />
          Click to capture your mouse. Keyboard input is already live; Esc frees the mouse,
          Esc again releases control.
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
