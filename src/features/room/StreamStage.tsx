import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Eye,
  Gamepad2,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  MonitorUp,
  Radio,
  Square,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { StreamMode, StreamPreset } from '@shared/protocol';
import { Avatar, Button, Spinner } from '@/components/ui';
import { useUi } from '@/state/ui';
import { useStreamRoom, STREAM_VIEWER_LIMIT } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { ControlIndicator, ControlSurface } from '@/features/room/ControlSurface';
import { useNetwork } from '@/state/network';
import { useWorkspace } from '@/state/workspace';
import { copyText } from '@/lib/clipboard';
import { isTauri } from '@/lib/ipc';
import {
  STREAM_PRESET_ORDER,
  STREAM_PRESET_SPECS,
  formatBitrate,
  modeLabel,
  presetLabel,
  systemAudioSupport,
  viewerAudioEnabled,
} from '@/lib/stream/model';
import { shouldShowChrome } from '@/lib/stream/presentation';

function VideoSurface({
  stream,
  muted,
  label,
}: {
  stream: MediaStream;
  muted: boolean;
  label: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [stalled, setStalled] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);

  const startPlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    const attempt = video.play();
    if (!attempt) return;
    void attempt.catch(() => {
      // WebView2 may refuse to start a stream that carries audio unless the
      // page had a user gesture. Falling back to muted keeps the picture live
      // instead of leaving a frozen first frame, and offers one click to hear it.
      if (video.muted) return;
      video.muted = true;
      setSoundBlocked(true);
      void video.play().catch(() => undefined);
    });
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Re-assigning the same stream restarts playback for no reason; only do it
    // when the track set actually changed.
    if (video.srcObject !== stream) video.srcObject = stream;
    startPlayback();
    return () => {
      video.srcObject = null;
    };
  }, [stream, startPlayback]);

  // The element's `muted` property is what actually gates playback; the React
  // attribute alone does not change it after mount.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.muted = muted;
    if (!muted) setSoundBlocked(false);
  }, [muted]);

  useEffect(() => {
    const video = videoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (callback: () => void) => number;
          cancelVideoFrameCallback?: (id: number) => void;
        })
      | null;
    if (!video || typeof video.requestVideoFrameCallback !== 'function') return;
    let active = true;
    let callbackId = 0;
    let lastFrame = performance.now();
    const onFrame = () => {
      if (!active) return;
      lastFrame = performance.now();
      setStalled(false);
      callbackId = video.requestVideoFrameCallback?.(onFrame) ?? 0;
    };
    callbackId = video.requestVideoFrameCallback(onFrame);
    const timer = window.setInterval(() => {
      setStalled(performance.now() - lastFrame > 3000);
    }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
      video.cancelVideoFrameCallback?.(callbackId);
    };
  }, [stream]);

  return (
    <>
      <video ref={videoRef} className="md-stream__video" autoPlay muted={muted} playsInline />
      {stalled ? (
        <span className="md-stream__stalled">
          <Loader2 size={12} className="md-spin" />
          Waiting for frames — the shared window may be minimised.
        </span>
      ) : null}
      {soundBlocked ? (
        <button
          type="button"
          className="md-stream__soundgate"
          onClick={() => {
            setSoundBlocked(false);
            const video = videoRef.current;
            if (video) {
              video.muted = false;
              const attempt = video.play();
              if (attempt) void attempt.catch(() => undefined);
            }
          }}
        >
          <Volume2 size={12} /> Enable game audio
        </button>
      ) : null}
      <span className="md-stream__srlabel">{label}</span>
    </>
  );
}

function LiveBadge({ mode }: { mode: StreamMode }) {
  return (
    <span className="md-stage__badge" data-live="true">
      <span className="md-stage__badge-dot" />
      LIVE · {mode === 'desktop' ? 'Display' : 'Window'}
    </span>
  );
}

export interface StreamScope {
  id: string;
  name: string;
  inviteCode: string | null;
  canHost: boolean;
}

export function StreamStage({ scope, online }: { scope: StreamScope; online: boolean }) {
  const profile = useWorkspace((state) => state.profile);
  const openModal = useUi((state) => state.openModal);
  const session = useStreamRoom((state) => state.session);
  const hosting = useStreamRoom((state) => state.hosting);
  const watching = useStreamRoom((state) => state.watching);
  const hostPhase = useStreamRoom((state) => state.hostPhase);
  const viewerPhase = useStreamRoom((state) => state.viewerPhase);
  const pausedShare = useStreamRoom((state) => state.pausedShare);
  const resumePausedShare = useStreamRoom((state) => state.resumePausedShare);
  const previewStream = useStreamRoom((state) => state.previewStream);
  const remoteStream = useStreamRoom((state) => state.remoteStream);
  const viewers = useStreamRoom((state) => state.viewers);
  const hostRuntime = useStreamRoom((state) => state.hostRuntime);
  const viewerRuntime = useStreamRoom((state) => state.viewerRuntime);
  const preset = useStreamRoom((state) => state.preset);
  const mode = useStreamRoom((state) => state.mode);
  const error = useStreamRoom((state) => state.error);
  const notice = useStreamRoom((state) => state.notice);
  const hasSystemAudio = useStreamRoom((state) => state.hasSystemAudio);
  const hasRemoteAudio = useStreamRoom((state) => state.hasRemoteAudio);
  const systemAudioMuted = useStreamRoom((state) => state.systemAudioMuted);
  const setSystemAudioMuted = useStreamRoom((state) => state.setSystemAudioMuted);
  const stopHosting = useStreamRoom((state) => state.stopHosting);
  const setPreset = useStreamRoom((state) => state.setPreset);
  const watch = useStreamRoom((state) => state.watch);
  const unwatch = useStreamRoom((state) => state.unwatch);
  const pushToast = useUi((state) => state.pushToast);
  const controlSession = useControlRoom((state) => state.session);
  const controlLocal = useControlRoom((state) => state.local);
  const controlRevoke = useControlRoom((state) => state.revoke);
  const controlDisable = useControlRoom((state) => state.disable);
  const selfId = useNetwork((state) => state.user?.id);
  const mineControl = Boolean(
    controlSession?.controller && selfId && controlSession.controller.userId === selfId,
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  // The moment this viewer starts controlling, the host's picture fills the
  // monitor. It starts on 'connecting' too, so the switch happens at the click
  // instead of after the input channel opens, and it does not wait for the
  // video element to exist.
  const controllingStream = Boolean(
    session &&
      watching &&
      mineControl &&
      (controlLocal === 'active' || controlLocal === 'connecting'),
  );
  const [immersive, setImmersive] = useState(false);
  const immersiveRun = useRef(0);
  /** True only when this stage put the window into fullscreen, so leaving
   *  control restores what the user had before. */
  const enteredWindowFullscreen = useRef(false);

  const enterImmersive = useCallback(() => {
    const run = ++immersiveRun.current;
    setImmersive(true);
    if (isTauri()) {
      const win = getCurrentWindow();
      void win
        .isFullscreen()
        .then((full) => {
          if (full || run !== immersiveRun.current) return;
          enteredWindowFullscreen.current = true;
          return win.setFullscreen(true);
        })
        .catch(() => undefined);
      return;
    }
    if (!document.fullscreenElement) {
      // Without a recent click the browser may refuse; the fixed overlay still
      // fills the whole window.
      void stageRef.current?.requestFullscreen?.().catch(() => undefined);
    }
  }, []);

  const exitImmersive = useCallback(() => {
    immersiveRun.current += 1;
    setImmersive(false);
    if (enteredWindowFullscreen.current) {
      enteredWindowFullscreen.current = false;
      void getCurrentWindow().setFullscreen(false).catch(() => undefined);
    }
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!controllingStream) return;
    enterImmersive();
    return exitImmersive;
  }, [controllingStream, enterImmersive, exitImmersive]);
  const [chromeIdleMs, setChromeIdleMs] = useState(0);
  const [pointerInside, setPointerInside] = useState(true);
  const lastActivity = useRef(performance.now());

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Chrome may cover the game only briefly in fullscreen. It returns on pointer
  // movement and stays while something is starting or has failed.
  useEffect(() => {
    if (!fullscreen) {
      setChromeIdleMs(0);
      return;
    }
    const timer = window.setInterval(() => {
      setChromeIdleMs(performance.now() - lastActivity.current);
    }, 400);
    return () => window.clearInterval(timer);
  }, [fullscreen]);

  const noteActivity = useCallback(() => {
    lastActivity.current = performance.now();
    // Only clear the idle counter when it is non-zero: a mousemove must not
    // re-render the whole stage at pointer rate.
    setChromeIdleMs((current) => (current === 0 ? current : 0));
  }, []);

  const toggleFullscreen = useCallback(() => {
    const element = stageRef.current;
    if (!element) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
      return;
    }
    const request = element.requestFullscreen?.();
    if (request && typeof request.catch === 'function') {
      request.catch(() => pushToast('Fullscreen is not available here.', 'info'));
    }
  }, [pushToast]);

  const chromeVisible = shouldShowChrome({
    fullscreen,
    pointerInside,
    idleMs: chromeIdleMs,
    pinned: hostPhase === 'starting' || viewerPhase === 'connecting' || viewerPhase === 'error',
  });

  const copyInvite = async () => {
    if (!scope.inviteCode) return;
    const ok = await copyText(scope.inviteCode);
    pushToast(
      ok ? `Invite code ${scope.inviteCode} copied` : 'Could not copy invite code',
      ok ? 'success' : 'error',
    );
  };

  const mine = Boolean(session && profile && session.host.userId === profile.id);
  const openSetup = (mode: StreamMode) => openModal('stream', { roomId: scope.id, mode });
  const streamLive = Boolean(session) && !hosting;

  const stageProps = {
    ref: stageRef,
    'data-fullscreen': fullscreen || immersive,
    'data-immersive': immersive,
    'data-chrome': chromeVisible ? 'shown' : 'hidden',
    onMouseMove: noteActivity,
    onMouseEnter: () => {
      setPointerInside(true);
      noteActivity();
    },
    onMouseLeave: () => setPointerInside(false),
  } as const;

  const fullscreenButton = (
    <Button
      size="sm"
      icon={fullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
      onClick={toggleFullscreen}
      title={fullscreen ? 'Leave fullscreen (Esc)' : 'Fill the screen without stretching the picture'}
    >
      {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
    </Button>
  );

  const chrome = (
    <div className="md-stage__chrome">
      {hosting ? (
        <LiveBadge mode={session?.mode ?? 'window'} />
      ) : session ? (
        <span className="md-stage__badge" data-live="true">
          <span className="md-stage__badge-dot" />
          LIVE · {session.mode === 'desktop' ? 'Display' : 'Window'}
        </span>
      ) : (
        <span className="md-stage__badge" data-live="false">
          <span className="md-stage__badge-dot" />
          Session idle
        </span>
      )}
      {scope.inviteCode ? (
        <span className="md-stage__code">
          <span className="md-eyebrow">Invite</span>
          <button type="button" onClick={() => void copyInvite()} title="Copy invite code">
            {scope.inviteCode}
          </button>
        </span>
      ) : null}
    </div>
  );

  if (hosting && previewStream) {
    const watchers = viewers.length;
    const audioAvailable = systemAudioSupport(mode) === 'display-only';
    return (
      <div className="md-stage" data-streaming="true" {...stageProps}>
        {chrome}
        <div className="md-stream__frame">
          <VideoSurface stream={previewStream} muted label="Your shared screen preview" />
          <div className="md-stream__overlay md-stream__overlay--top">
            <span className="md-stream__pill">
              <Radio size={11} /> You are sharing {modeLabel(session?.mode ?? 'window').toLowerCase()}
            </span>
            <span className="md-stream__pill">
              <Eye size={11} /> {watchers}/{STREAM_VIEWER_LIMIT} watching
            </span>
            {controlSession?.controller ? (
              <ControlIndicator
                name={controlSession.controller.displayName}
                mine={false}
                paused={!controlSession.controllerActive}
              />
            ) : null}
          </div>
          {hostPhase === 'starting' ? (
            <div className="md-stream__scrim">
              <Spinner size={18} /> <span>Starting the stream…</span>
            </div>
          ) : null}
        </div>
        <div className="md-stage__foot md-stream__controls">
          <span className="md-stream__stats">
            {hostRuntime?.width && hostRuntime?.height
              ? `${hostRuntime.width}×${hostRuntime.height}`
              : '—'}
            {' · '}
            {hostRuntime?.fps ? `${Math.round(hostRuntime.fps)} fps` : '—'}
            {' · '}
            {formatBitrate(hostRuntime?.bitrateKbps)}
            {hostRuntime?.quality === 'bandwidth' ? ' · network limited' : ''}
            {hostRuntime?.quality === 'cpu' ? ' · encoder limited' : ''}
          </span>
          {hasSystemAudio ? (
            <Button
              size="sm"
              icon={systemAudioMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
              onClick={() => setSystemAudioMuted(!systemAudioMuted)}
              title="Mute or unmute the system audio in this stream (microphone is unaffected)"
            >
              {systemAudioMuted ? 'Audio off' : 'Audio on'}
            </Button>
          ) : (
            <span className="md-stream__stats" title="Chromium only exposes system audio for display capture">
              {audioAvailable ? 'No system audio track' : 'Window capture has no system audio'}
            </span>
          )}
          <select
            className="md-select md-select--sm"
            value={preset}
            aria-label="Stream quality"
            onChange={(event) => setPreset(event.target.value as StreamPreset)}
          >
            {STREAM_PRESET_ORDER.map((item) => (
              <option key={item} value={item}>
                {STREAM_PRESET_SPECS[item].label}
              </option>
            ))}
          </select>
          {fullscreenButton}
          <Button
            size="sm"
            onClick={() => {
              if (controlSession?.controller) {
                controlRevoke('The host changed the shared window.');
              }
              openSetup(session?.mode ?? 'window');
            }}
          >
            Change source
          </Button>
          <Button
            size="sm"
            variant="danger"
            icon={<Square size={12} />}
            onClick={() => {
              controlDisable();
              stopHosting();
            }}
          >
            Stop stream
          </Button>
        </div>
      </div>
    );
  }

  if (session && watching) {
    const audioOn = viewerAudioEnabled({
      hasAudio: hasRemoteAudio,
      mutedByUser: systemAudioMuted,
    });
    const controlling = mineControl && controlLocal === 'active';
    return (
      <div className="md-stage" data-streaming="true" {...stageProps}>
        {chrome}
        <div className="md-stream__frame">
          {remoteStream ? (
            controlling ? (
              <ControlSurface
                stream={remoteStream}
                muted={!audioOn}
                label={`${session.host.displayName}'s game — remote control`}
                fullscreen={immersive}
                onToggleFullscreen={immersive ? exitImmersive : enterImmersive}
              />
            ) : (
              <VideoSurface
                stream={remoteStream}
                // Muted only when there is no system audio (or the viewer muted
                // it). The host's own preview is always muted to avoid echo.
                muted={!audioOn}
                label={`${session.host.displayName}'s stream`}
              />
            )
          ) : (
            <div className="md-stream__blank">
              <Loader2 size={18} className="md-spin" />
              <span>Connecting to {session.host.displayName}'s stream…</span>
            </div>
          )}
          {controlSession?.controller ? (
            <div className="md-stream__overlay md-stream__overlay--top">
              <ControlIndicator
                name={controlSession.controller.displayName}
                mine={mineControl}
                paused={!controlSession.controllerActive}
              />
            </div>
          ) : null}
          {viewerPhase === 'connecting' ? (
            <div className="md-stream__scrim">
              <Spinner size={18} /> <span>Negotiating video…</span>
            </div>
          ) : null}
          {viewerPhase === 'reconnecting' ? (
            <div className="md-stream__scrim">
              <Loader2 size={18} className="md-spin" />
              <span>Stream reconnecting…</span>
            </div>
          ) : null}
          {viewerPhase === 'error' ? (
            <div className="md-stream__scrim md-stream__scrim--error">
              <span>{error ?? 'The stream could not connect.'}</span>
              <Button size="sm" onClick={() => watch()}>
                Retry
              </Button>
            </div>
          ) : null}
        </div>
        <div className="md-stage__foot md-stream__controls">
          <span className="md-stream__stats">
            {viewerRuntime?.width && viewerRuntime?.height
              ? `${viewerRuntime.width}×${viewerRuntime.height}`
              : '—'}
            {' · '}
            {viewerRuntime?.fps ? `${Math.round(viewerRuntime.fps)} fps` : '—'}
            {' · '}
            {formatBitrate(viewerRuntime?.bitrateKbps)}
            {viewerRuntime?.dropped ? ` · ${viewerRuntime.dropped} dropped` : ''}
            {hasRemoteAudio ? '' : ' · no game audio'}
          </span>
          {hasRemoteAudio ? (
            <Button
              size="sm"
              icon={systemAudioMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
              onClick={() => setSystemAudioMuted(!systemAudioMuted)}
              title="Mute or unmute the host's shared game audio"
            >
              {systemAudioMuted ? 'Audio off' : 'Audio on'}
            </Button>
          ) : null}
          {fullscreenButton}
          <Button size="sm" icon={<Square size={12} />} onClick={() => unwatch()}>
            Leave stream
          </Button>
        </div>
      </div>
    );
  }

  if (streamLive && session) {
    return (
      <div className="md-stage">
        {chrome}
        <div className="md-stage__center">
          <span className="md-stream__host-avatar">
            <Avatar
              name={session.host.displayName}
              color={session.host.avatarColor}
              size={44}
            />
          </span>
          <h2 className="md-stage__title">{session.host.displayName} is live</h2>
          <p className="md-stage__text">
            {modeLabel(session.mode)} · {presetLabel(session.preset)} ·{' '}
            {viewers.length}/{STREAM_VIEWER_LIMIT} watching.
            {mine
              ? ' This stream belongs to your account in another window.'
              : ' Watching is optional and uses the host’s upload bandwidth.'}
          </p>
          {error ? <p className="md-note md-note--error">{error}</p> : null}
          {mine ? null : (
            <Button variant="primary" size="sm" icon={<Eye size={14} />} onClick={() => watch()}>
              Watch stream
            </Button>
          )}
        </div>
        <div className="md-stage__foot">
          <span className="md-stage__hint">
            <Monitor size={12} /> Encoded in WebView2 · voice stays connected
          </span>
        </div>
      </div>
    );
  }

  const owner = scope.canHost;
  const sharePaused = Boolean(pausedShare && pausedShare.roomId === scope.id);
  return (
    <div className="md-stage">
      {chrome}
      <div className="md-stage__center">
        <span className="md-stage__icon">
          <Gamepad2 size={24} />
        </span>
        <h2 className="md-stage__title">
          {sharePaused
            ? 'Screen sharing paused'
            : owner
              ? `Share your screen with ${scope.name}`
              : 'No one is streaming yet'}
        </h2>
        <p className="md-stage__text">
          {sharePaused
            ? 'Windows was locked, so capture and viewer connections stopped. Nothing restarts until you choose Resume sharing.'
            : owner
              ? 'Pick a game window or an entire display. Windows shows the real window list; nothing is captured until you choose a source.'
              : 'When someone starts sharing, it appears here. You can watch without leaving voice.'}
        </p>
        {sharePaused ? (
          <div className="md-stream__startrow">
            <Button
              variant="primary"
              size="sm"
              icon={<MonitorUp size={14} />}
              disabled={!online}
              title={online ? 'Start a fresh share' : 'Reconnect to your server first'}
              onClick={() => void resumePausedShare()}
            >
              Resume sharing
            </Button>
          </div>
        ) : null}
        {owner && !sharePaused ? (
          <div className="md-stream__startrow">
            <Button
              variant="primary"
              size="sm"
              icon={<MonitorUp size={14} />}
              disabled={!online}
              title={online ? 'Share one window' : 'Sign in to share'}
              onClick={() => openSetup('window')}
            >
              Share game window
            </Button>
            <Button
              size="sm"
              icon={<Monitor size={14} />}
              disabled={!online}
              title="Shares the whole display and can include the host's system audio"
              onClick={() => openSetup('desktop')}
            >
              Share entire display
            </Button>
          </div>
        ) : null}
        {notice ? <p className="md-hint">{notice}</p> : null}
        {error && !hosting && !watching ? (
          <p className="md-note md-note--error">{error}</p>
        ) : null}
      </div>
      <div className="md-stage__foot">
        <span className="md-stage__hint">
          <Users size={12} /> Up to {STREAM_VIEWER_LIMIT} viewers · P2P video per viewer
        </span>
      </div>
    </div>
  );
}
