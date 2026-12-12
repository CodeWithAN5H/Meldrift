import { useEffect, useState } from 'react';
import {
  Activity,
  AudioLines,
  Database,
  Gamepad2,
  Info,
  Keyboard,
  MonitorPlay,
  Palette,
  RefreshCw,
  Server,
  UserRound,
  Volume2,
  X,
} from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useSignaling } from '@/state/signaling';
import { useUi } from '@/state/ui';
import { useVoice } from '@/state/voice';
import { listAudioOutputs, voiceEngine } from '@/lib/voice';
import { Avatar, Button, Field, Kbd, Switch, Slider } from '@/components/ui';
import { AVATAR_COLORS, vars, type ServerMode } from '@/lib/model';
import { DISPLAY_NAME_PLACEHOLDER, USERNAME_PLACEHOLDER } from '@/lib/profileText';
import { resolutionLabel } from '@/lib/format';
import { normalizeServerUrl, signalingApi } from '@/lib/net/api';
import { isProtocolCompatible, protocolMismatchMessage } from '@shared/contract';
import { STREAM_PRESET_ORDER, STREAM_PRESET_SPECS } from '@/lib/stream/model';
import { APP_VERSION, versionLabel } from '@/lib/version';
import { METRIC_LABELS, diagnostics, type MetricName } from '@/lib/diagnostics';
import { copyText } from '@/lib/clipboard';
import { MicLevel } from '@/features/voice/MicLevel';
import { playUiSound, unlockUiSounds } from '@/lib/audio/uiSounds';
import { UpdatePanel } from './UpdatePanel';
import './settings.css';

const SECTIONS = [
  {
    id: 'account',
    label: 'My account',
    icon: Server,
    group: 'User settings',
    subtitle: 'Server connection, sign-in and the account this PC uses.',
  },
  {
    id: 'profile',
    label: 'Profile',
    icon: UserRound,
    group: 'User settings',
    subtitle: 'How you appear to friends in rooms and direct messages.',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: Palette,
    group: 'App settings',
    subtitle: 'Motion, density and notification behaviour.',
  },
  {
    id: 'audio',
    label: 'Voice & video',
    icon: AudioLines,
    group: 'App settings',
    subtitle: 'Microphone, speaker and voice routing. Changes apply on the next call.',
  },
  {
    id: 'streaming',
    label: 'Streaming',
    icon: MonitorPlay,
    group: 'App settings',
    subtitle: 'Capture quality, system audio and remote-control defaults.',
  },
  {
    id: 'latency',
    label: 'Diagnostics',
    icon: Activity,
    group: 'App settings',
    subtitle: 'This session’s measured stages. Nothing here is uploaded.',
  },
  {
    id: 'data',
    label: 'Local data',
    icon: Database,
    group: 'App settings',
    subtitle: 'What is stored on this PC and where it lives.',
  },
  {
    id: 'about',
    label: 'About',
    icon: Info,
    group: 'App settings',
    subtitle: 'Version, signed updates and the promise behind Meldrift.',
  },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

export function SettingsView({ section }: { section?: string }) {
  const navigate = useUi((state) => state.navigate);
  const [active, setActive] = useState<SectionId>(
    (SECTIONS.find((item) => item.id === section)?.id ?? 'profile') as SectionId,
  );
  const current = SECTIONS.find((item) => item.id === active) ?? SECTIONS[0];
  const groups = [...new Set(SECTIONS.map((item) => item.group))];
  const single = active === 'profile' || active === 'latency';

  return (
    <div className="md-settings">
      <nav className="md-settings__nav" aria-label="Settings sections">
        {groups.map((group) => (
          <div key={group} className="md-settings__navgroup">
            <p className="md-settings__navlabel">{group}</p>
            {SECTIONS.filter((item) => item.group === group).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className="md-settings__navitem"
                  data-active={active === item.id}
                  onClick={() => setActive(item.id)}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
        <button
          type="button"
          className="md-settings__close"
          onClick={() => navigate({ kind: 'home' })}
        >
          <X size={14} /> Close settings
        </button>
      </nav>

      <div className="md-settings__content md-scroll">
        <header className="md-settings__head">
          <h1 className="md-settings__heading">{current.label}</h1>
          <p className="md-settings__sub">{current.subtitle}</p>
        </header>

        <div className="md-settings__cards" data-single={single}>
          {active === 'profile' ? <ProfileSection /> : null}
          {active === 'account' ? <AccountSection /> : null}
          {active === 'audio' ? <AudioSection /> : null}
          {active === 'streaming' ? <StreamingSection /> : null}
          {active === 'appearance' ? <AppearanceSection /> : null}
          {active === 'latency' ? <DiagnosticsSection /> : null}
          {active === 'data' ? <DataSection /> : null}
          {active === 'about' ? <AboutSection /> : null}
        </div>
      </div>
    </div>
  );
}

function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="md-setrow">
      <div className="md-setrow__text">
        <p className="md-setrow__title">{title}</p>
        {hint ? <p className="md-setrow__hint">{hint}</p> : null}
      </div>
      <div className="md-setrow__control">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="md-setcard">
      <h2 className="md-setcard__title">{title}</h2>
      <div className="md-setcard__body">{children}</div>
    </section>
  );
}

/* ---- Account ----------------------------------------------------------- */

const STATUS_TEXT: Record<string, string> = {
  'signed-out': 'Not connected',
  connecting: 'Connecting…',
  online: 'Connected',
  reconnecting: 'Reconnecting…',
  offline: 'Server unreachable',
};

const SIGNALING_TEXT: Record<string, string> = {
  starting: 'Starting…',
  ready: 'Ready',
  failed: 'Failed to start',
  crashed: 'Server stopped unexpectedly',
  stopped: 'Stopped',
  unsupported: 'Desktop app only',
};

function AccountSection() {
  const status = useNetwork((state) => state.status);
  const user = useNetwork((state) => state.user);
  const busy = useNetwork((state) => state.busy);
  const error = useNetwork((state) => state.error);
  const currentServer = useNetwork((state) => state.serverUrl);
  const capabilities = useNetwork((state) => state.capabilities);
  const signIn = useNetwork((state) => state.signIn);
  const signUp = useNetwork((state) => state.signUp);
  const signOut = useNetwork((state) => state.signOut);
  const retry = useNetwork((state) => state.retry);
  const pushToast = useUi((state) => state.pushToast);
  const settings = useWorkspace((state) => state.settings);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const signaling = useSignaling((state) => state.status);
  const retrySignaling = useSignaling((state) => state.retry);
  const setSignalingMode = useSignaling((state) => state.setMode);
  const loadDiagnostics = useSignaling((state) => state.loadDiagnostics);

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [serverMode, setServerMode] = useState<ServerMode>(settings.serverMode);
  const [remoteUrl, setRemoteUrl] = useState(settings.remoteServerUrl);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [testState, setTestState] = useState<{
    state: 'idle' | 'testing' | 'ok' | 'error';
    message: string;
  }>({ state: 'idle', message: '' });
  const [logTail, setLogTail] = useState('');

  const signedIn = Boolean(user) && status !== 'signed-out';
  const localReady = signaling.state === 'ready' && Boolean(signaling.url);
  const serverUrl = serverMode === 'local' ? (signaling.url ?? '') : remoteUrl.trim();
  const canSubmitAuth = serverMode === 'remote' || localReady;

  const changeMode = async (next: ServerMode) => {
    setServerMode(next);
    setTestState({ state: 'idle', message: '' });
    await updateSettings({ serverMode: next, remoteServerUrl: remoteUrl });
    await setSignalingMode(next);
  };

  const commitRemoteUrl = () => {
    if (settings.remoteServerUrl !== remoteUrl) {
      void updateSettings({ remoteServerUrl: remoteUrl });
    }
  };

  const testConnection = async () => {
    setTestState({ state: 'testing', message: '' });
    try {
      const url = normalizeServerUrl(remoteUrl);
      const caps = await signalingApi.capabilities(url);
      if (caps.name !== 'meldrift-signaling' || typeof caps.protocol !== 'number') {
        throw new Error('That address answered, but it is not a Meldrift signaling server.');
      }
      if (!isProtocolCompatible(caps.protocol)) {
        throw new Error(protocolMismatchMessage(caps.protocol));
      }
      const provider = caps.provider === 'cloudflare' ? 'Cloudflare' : 'Bun';
      const relay = caps.turn.enabled ? 'TURN fallback available' : 'direct P2P only';
      setTestState({
        state: 'ok',
        message: `${url} answered${caps.version ? ` (v${caps.version})` : ''} · ${provider} · groups up to ${caps.limits.maxRoomMembers} · ${relay}.`,
      });
    } catch (error) {
      setTestState({
        state: 'error',
        message: error instanceof Error ? error.message : 'Could not reach that server',
      });
    }
  };

  const showDiagnostics = async () => {
    const diagnostics = await loadDiagnostics();
    setLogTail(diagnostics?.logTail || 'No server log has been written yet.');
  };

  const submit = async () => {
    if (busy || !username.trim() || !password || !canSubmitAuth) return;
    setFormError(null);
    const result =
      mode === 'signin'
        ? await signIn({ serverUrl, username, password })
        : await signUp({ serverUrl, username, password, displayName });
    if (result.ok) {
      pushToast(mode === 'signin' ? 'Signed in' : 'Account created', 'success');
      setPassword('');
    } else {
      setFormError(result.error ?? 'Could not reach the server');
    }
  };

  return (
    <>
      <Group title="Connection">
        <Row
          title="Status"
          hint={
            signedIn && currentServer
              ? `${currentServer}${capabilities ? ` · ${capabilities.provider === 'cloudflare' ? 'Cloudflare' : 'Bun'} server` : ''}`
              : serverMode === 'local'
                ? 'Local mode — this PC only.'
                : 'Remote server mode.'
          }
        >
          <span className="md-status" data-state={status}>
            <span className="md-status__dot" aria-hidden="true" />
            {STATUS_TEXT[status] ?? status}
          </span>
        </Row>
        {!signedIn ? (
          <Row
            title="Mode"
            hint="Local runs the bundled server on this PC. Remote connects everyone to one reachable server."
          >
            <div className="md-segment md-account__tabs">
              <button
                type="button"
                className="md-segment__item"
                data-active={serverMode === 'local'}
                onClick={() => void changeMode('local')}
              >
                Local
              </button>
              <button
                type="button"
                className="md-segment__item"
                data-active={serverMode === 'remote'}
                onClick={() => void changeMode('remote')}
              >
                Remote server
              </button>
            </div>
          </Row>
        ) : null}
        {!signedIn && serverMode === 'local' ? (
          <>
            <Row
              title="Local server"
              hint={signaling.url ?? 'Starting the bundled signaling service…'}
            >
              <span className="md-status" data-state={localReady ? 'online' : 'offline'}>
                <span className="md-status__dot" aria-hidden="true" />
                {SIGNALING_TEXT[signaling.state] ?? signaling.state}
              </span>
            </Row>
            {signaling.error ? <p className="md-note md-note--error">{signaling.error}</p> : null}
            <div className="md-account__actions">
              <Button onClick={() => void retrySignaling()}>Retry server</Button>
              <Button onClick={() => void showDiagnostics()}>Show server log</Button>
            </div>
            {signaling.logPath ? (
              <p className="md-note">Server log: {signaling.logPath}</p>
            ) : null}
            {logTail ? <pre className="md-note">{logTail}</pre> : null}
          </>
        ) : null}
        {!signedIn && serverMode === 'remote' ? (
          <>
            <Field
              label="Remote server"
              htmlFor="account-server"
              hint="HTTPS is required for internet-reachable servers. Everyone must use the same address."
            >
              <input
                id="account-server"
                className="md-input"
                value={remoteUrl}
                placeholder="https://voice.example.com"
                spellCheck={false}
                onChange={(event) => {
                  setRemoteUrl(event.target.value);
                  setTestState({ state: 'idle', message: '' });
                }}
                onBlur={commitRemoteUrl}
              />
            </Field>
            <div className="md-account__actions">
              <Button
                onClick={() => void testConnection()}
                disabled={!remoteUrl.trim() || testState.state === 'testing'}
              >
                {testState.state === 'testing' ? 'Testing…' : 'Test connection'}
              </Button>
            </div>
            {testState.message ? (
              <p
                className={`md-note ${testState.state === 'error' ? 'md-note--error' : ''}`}
              >
                {testState.message}
              </p>
            ) : null}
          </>
        ) : null}
        {signedIn && user ? (
          <Row title="Signed in as" hint={`@${user.username}`}>
            <div className="md-account__actions">
              {status !== 'online' ? (
                <Button onClick={retry}>Reconnect</Button>
              ) : null}
              <Button variant="danger" onClick={() => void signOut()} disabled={busy}>
                Sign out
              </Button>
            </div>
          </Row>
        ) : null}
      </Group>

      {error && !signedIn ? (
        <p className="md-note md-note--error">{error}</p>
      ) : null}

      {!signedIn ? (
        <>
          <Group title={mode === 'signin' ? 'Sign in' : 'Create an account'}>
            {serverMode === 'local' && !localReady ? (
              <p className="md-note">Waiting for the local signaling server to answer…</p>
            ) : null}
            <div className="md-segment md-account__tabs">
              <button
                type="button"
                className="md-segment__item"
                data-active={mode === 'signin'}
                onClick={() => setMode('signin')}
              >
                Sign in
              </button>
              <button
                type="button"
                className="md-segment__item"
                data-active={mode === 'signup'}
                onClick={() => setMode('signup')}
              >
                Create account
              </button>
            </div>

            <Field
              label="Username"
              htmlFor="account-username"
              hint="3–24 letters, numbers or underscores."
            >
              <input
                id="account-username"
                className="md-input"
                value={username}
                maxLength={24}
                autoComplete="username"
                spellCheck={false}
                placeholder={USERNAME_PLACEHOLDER}
                onChange={(event) => setUsername(event.target.value)}
              />
            </Field>

            {mode === 'signup' ? (
              <Field
                label="Display name"
                htmlFor="account-display"
                hint="How you appear to friends. You can change it later on the server."
              >
                <input
                  id="account-display"
                  className="md-input"
                  value={displayName}
                  maxLength={32}
                  placeholder={DISPLAY_NAME_PLACEHOLDER}
                  onChange={(event) => setDisplayName(event.target.value)}
                />
              </Field>
            ) : null}

            <Field
              label="Password"
              htmlFor="account-password"
              hint={mode === 'signup' ? 'At least 8 characters.' : undefined}
            >
              <input
                id="account-password"
                className="md-input"
                type="password"
                value={password}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void submit();
                }}
              />
            </Field>

            {formError ? <p className="md-note md-note--error">{formError}</p> : null}

            <div className="md-account__actions">
              <Button
                variant="primary"
                disabled={busy || !username.trim() || !password || !canSubmitAuth}
                onClick={() => void submit()}
              >
                {busy ? 'Working…' : mode === 'signin' ? 'Sign in' : 'Create account'}
              </Button>
            </div>
          </Group>
        </>
      ) : null}

      <Group title="How this works">
        <p className="md-about__text">
          Signed out, Meldrift stays local: rooms, messages and friends live in the
          database on this PC. Signing in switches rooms, chat and presence to your
          server, so friends on other PCs see the same room. Local data is kept and
          returns when you sign out.
        </p>
        <p className="md-about__text">
          Only friends and people in the same room can see your presence. Use an{' '}
          <strong>https://</strong> address if the server is reachable from the internet;
          session tokens are bearer credentials and travel over that connection.
        </p>
      </Group>
    </>
  );
}

/* ---- Profile ----------------------------------------------------------- */

function ProfileSection() {
  const profile = useWorkspace((state) => state.profile);
  const saveProfile = useWorkspace((state) => state.saveProfile);
  const remoteUserId = useNetwork((state) => (state.status === 'signed-out' ? null : state.user?.id));
  const [name, setName] = useState(profile?.displayName ?? '');
  const [handle, setHandle] = useState(profile?.handle ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');

  useEffect(() => {
    setName(profile?.displayName ?? '');
    setHandle(profile?.handle ?? '');
    setBio(profile?.bio ?? '');
  }, [profile?.id]);

  return (
    <>
      <Group title="Identity">
        {remoteUserId ? (
          <p className="md-note">
            Your name, handle and avatar come from your account while you are signed in.
            Sign out from Account settings to edit the local profile.
          </p>
        ) : null}
        <div className="md-profile">
          <Avatar
            name={name || 'Player'}
            color={profile?.avatarColor}
            size={64}
          />
          <div className="md-profile__fields">
            <Field label="Display name" htmlFor="set-name">
              <input
                id="set-name"
                className="md-input"
                value={name}
                maxLength={32}
                disabled={Boolean(remoteUserId)}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => saveProfile({ displayName: name })}
              />
            </Field>
            <Field label="Handle" htmlFor="set-handle" hint="Letters and numbers only.">
              <input
                id="set-handle"
                className="md-input"
                value={handle}
                maxLength={32}
                disabled={Boolean(remoteUserId)}
                onChange={(event) => setHandle(event.target.value)}
                onBlur={() => saveProfile({ handle })}
              />
            </Field>
          </div>
        </div>

        <Field label="About" htmlFor="set-bio" hint="Up to 160 characters. Stored on this PC.">
          <textarea
            id="set-bio"
            className="md-textarea"
            rows={3}
            maxLength={160}
            value={bio}
            disabled={Boolean(remoteUserId)}
            onChange={(event) => setBio(event.target.value)}
            onBlur={() => saveProfile({ bio })}
            placeholder="Tell friends what you play."
          />
        </Field>

        <Field label="Avatar colour">
          <div className="md-swatches">
            {AVATAR_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="md-swatch"
                style={vars({ '--swatch': color })}
                data-active={profile?.avatarColor === color}
                aria-label={`Use ${color}`}
                disabled={Boolean(remoteUserId)}
                onClick={() => saveProfile({ avatarColor: color })}
              />
            ))}
          </div>
        </Field>
      </Group>
    </>
  );
}

/* ---- Audio ------------------------------------------------------------- */

function AudioSection() {
  const settings = useWorkspace((state) => state.settings);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const inputs = useVoice((state) => state.inputs);
  const capturing = useVoice((state) => state.capturing);
  const refreshInputs = useVoice((state) => state.refreshInputs);
  const start = useVoice((state) => state.start);
  const stop = useVoice((state) => state.stop);
  const pushToast = useUi((state) => state.pushToast);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [capturingKey, setCapturingKey] = useState(false);

  useEffect(() => {
    void refreshInputs();
    void listAudioOutputs().then(setOutputs).catch(() => setOutputs([]));
  }, [refreshInputs]);

  useEffect(() => {
    if (!capturingKey) return;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setCapturingKey(false);
        return;
      }
      if (event.key.length !== 1) return;
      void updateSettings({ pushToTalkKey: event.key.toUpperCase() });
      setCapturingKey(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capturingKey, updateSettings]);

  const beginMicCheck = async () => {
    const ok = await start({
      deviceId: settings.micDeviceId,
      noiseSuppression: settings.noiseSuppression,
      echoCancellation: settings.echoCancellation,
      autoGainControl: settings.autoGainControl,
      inputVolume: settings.inputVolume,
    });
    if (!ok) pushToast(useVoice.getState().error ?? 'Microphone could not start', 'error');
  };

  return (
    <>
      <Group title="Microphone">
        <Row
          title="Input device"
          hint={inputs.length === 0 ? 'No microphone detected yet — allow access and refresh.' : undefined}
        >
          <div className="md-inline">
            <select
              className="md-select"
              value={settings.micDeviceId}
              onChange={(event) => void updateSettings({ micDeviceId: event.target.value })}
            >
              <option value="default">System default</option>
              {inputs.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Microphone ${index + 1}`}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="md-icon-btn md-icon-btn--round"
              aria-label="Refresh devices"
              onClick={() => {
                void refreshInputs();
                void listAudioOutputs().then(setOutputs).catch(() => setOutputs([]));
              }}
            >
              <RefreshCw size={14} />
            </button>
          </div>
        </Row>

        <Row title="Input level" hint="Applied to the audio other players hear, not just your meter.">
          <div className="md-inline md-inline--grow">
            <Slider
              min={0}
              max={200}
              value={settings.inputVolume}
              aria-label="Microphone input level"
              onValueChange={(value) => {
                voiceEngine.setGain(value);
                void updateSettings({ inputVolume: value });
              }}
            />
            <span className="md-value">{settings.inputVolume}%</span>
          </div>
        </Row>

        <div className="md-miccheck">
          <div className="md-miccheck__head">
            <span className="md-miccheck__label">
              {capturing ? 'Listening' : 'Mic check is off'}
            </span>
            <Button
              size="sm"
              variant={capturing ? 'default' : 'primary'}
              onClick={() => (capturing ? void stop() : void beginMicCheck())}
            >
              {capturing ? 'Stop check' : 'Start check'}
            </Button>
          </div>
          <MicLevel passive={!capturing} />
          <p className="md-hint">
            This check is local. While you are in a room's voice channel, unmuted audio
            is sent to the other members over WebRTC; this check does not transmit.
          </p>
        </div>

        <Row title="Noise suppression">
          <Switch
            label="Noise suppression"
            checked={settings.noiseSuppression}
            onChange={(next) => void updateSettings({ noiseSuppression: next })}
          />
        </Row>
        <Row title="Echo cancellation">
          <Switch
            label="Echo cancellation"
            checked={settings.echoCancellation}
            onChange={(next) => void updateSettings({ echoCancellation: next })}
          />
        </Row>
        <Row title="Automatic gain control">
          <Switch
            label="Automatic gain control"
            checked={settings.autoGainControl}
            onChange={(next) => void updateSettings({ autoGainControl: next })}
          />
        </Row>
        <Row title="Push to talk" hint="The microphone is only live while the key is held.">
          <Switch
            label="Push to talk"
            checked={settings.pushToTalk}
            onChange={(next) => void updateSettings({ pushToTalk: next })}
          />
        </Row>
        <Row title="Push-to-talk key">
          <button
            type="button"
            className="md-keybind"
            data-armed={capturingKey}
            onClick={() => setCapturingKey(true)}
          >
            <Keyboard size={14} />
            {capturingKey ? 'Press a key…' : settings.pushToTalkKey}
          </button>
        </Row>
      </Group>

      <Group title="Speaker">
        <Row title="Output device" hint="Incoming voice plays through this speaker when supported.">
          <select
            className="md-select"
            value={settings.speakerDeviceId}
            onChange={(event) => void updateSettings({ speakerDeviceId: event.target.value })}
          >
            <option value="default">System default</option>
            {outputs.map((device, index) => (
              <option key={device.deviceId || index} value={device.deviceId}>
                {device.label || `Output ${index + 1}`}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Output volume">
          <div className="md-inline md-inline--grow">
            <Slider
              min={0}
              max={200}
              value={settings.outputVolume}
              aria-label="Output volume"
              onValueChange={(value) => void updateSettings({ outputVolume: value })}
            />
            <span className="md-value">{settings.outputVolume}%</span>
          </div>
        </Row>
      </Group>

      <Group title="Voice network">
        <p className="md-note">
          Voice is peer-to-peer. STUN discovers addresses; a TURN server relays audio
          when both peers are behind restrictive NATs. Empty fields use the
          configuration your signaling server advertises. A relay carries roughly
          40 kbps per listener each way, so hosting has a real bandwidth cost — see{' '}
          <strong>docs/VOICE.md</strong>.
        </p>

        <Field
          label="STUN servers"
          htmlFor="voice-stun"
          hint="Comma-separated stun: URLs. Leave empty to use the server default."
        >
          <input
            id="voice-stun"
            className="md-input"
            value={settings.voiceStunUrl}
            placeholder="stun:stun.l.google.com:19302"
            spellCheck={false}
            onChange={(event) => void updateSettings({ voiceStunUrl: event.target.value })}
          />
        </Field>

        <Field
          label="TURN server"
          htmlFor="voice-turn"
          hint="Comma-separated turn: URLs. Required for peers that cannot connect directly."
        >
          <input
            id="voice-turn"
            className="md-input"
            value={settings.voiceTurnUrl}
            placeholder="turn:turn.example.com:3478?transport=udp"
            spellCheck={false}
            onChange={(event) => void updateSettings({ voiceTurnUrl: event.target.value })}
          />
        </Field>

        <Field label="TURN username" htmlFor="voice-turn-user">
          <input
            id="voice-turn-user"
            className="md-input"
            value={settings.voiceTurnUsername}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => void updateSettings({ voiceTurnUsername: event.target.value })}
          />
        </Field>

        <Field
          label="TURN credential"
          htmlFor="voice-turn-credential"
          hint="Stored in this PC's local database, like your session token. Never logged."
        >
          <input
            id="voice-turn-credential"
            className="md-input"
            type="password"
            value={settings.voiceTurnCredential}
            autoComplete="off"
            onChange={(event) => void updateSettings({ voiceTurnCredential: event.target.value })}
          />
        </Field>
      </Group>
    </>
  );
}

/* ---- Streaming --------------------------------------------------------- */

/*
 * Diagnostics.
 *
 * The ping shown during remote control is the input data-channel round trip. It
 * deliberately excludes capture, encode, jitter buffering, decode and paint, so
 * it can look fine while the picture is far behind. This screen reports each
 * stage Meldrift can measure, with p50/p95, so two machines can be compared
 * without guessing.
 */
function DiagnosticsSection() {
  const [, setTick] = useState(0);
  const refresh = () => setTick((value) => value + 1);
  const pushToast = useUi((state) => state.pushToast);
  const summary = diagnostics.summary();
  const metrics = Object.keys(METRIC_LABELS) as MetricName[];

  return (
    <>
      <div className="md-note">
        <strong>Latency is measured in stages.</strong> The control overlay's
        round trip covers one input frame sent to the host and its acknowledgement —
        it does not include capture, encoding, network jitter, decoding or paint.
        Compare this machine with your friend's using these numbers, not the ping
        alone. Nothing here is uploaded.
      </div>

      <Group title="This session">
        <table className="md-diagnostics">
          <thead>
            <tr>
              <th scope="col">Stage</th>
              <th scope="col">p50</th>
              <th scope="col">p95</th>
              <th scope="col">max</th>
              <th scope="col">n</th>
            </tr>
          </thead>
          <tbody>
            {metrics.map((metric) => {
              const entry = summary[metric];
              return (
                <tr key={metric}>
                  <th scope="row">{METRIC_LABELS[metric]}</th>
                  <td>{entry ? entry.p50 : '—'}</td>
                  <td>{entry ? entry.p95 : '—'}</td>
                  <td>{entry ? entry.max : '—'}</td>
                  <td>{entry ? entry.count : 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="md-inline">
          <Button size="sm" icon={<RefreshCw size={12} />} onClick={refresh}>
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              const ok = await copyText(diagnostics.report());
              pushToast(ok ? 'Diagnostics copied' : 'Could not copy diagnostics', ok ? 'success' : 'error');
            }}
          >
            Copy report
          </Button>
          <Button
            size="sm"
            onClick={() => {
              diagnostics.reset();
              refresh();
            }}
          >
            Reset
          </Button>
        </div>
        <p className="md-hint">
          Rows with n = 0 have not been observed in this session. A healthy direct
          connection is usually a low, stable input round trip with a video fps
          close to the preset.
        </p>
      </Group>
    </>
  );
}

function StreamingSection() {
  const settings = useWorkspace((state) => state.settings);
  const updateSettings = useWorkspace((state) => state.updateSettings);

  return (
    <>
      <div className="md-note">
        <strong>Screen capture runs in WebView2.</strong> The host picks a window or
        display from Windows' own picker, and Meldrift negotiates a direct WebRTC
        video connection to each viewer. Audio stays on its own connection, so
        streaming never interrupts voice.
      </div>

      <Group title="Remote control safety">
        <Row
          title="Emergency stop"
          hint="Stops all remote input at once, from any screen. The host and the controller both see it."
        >
          <span className="md-keycaps" aria-label="Control Alt F12">
            <Kbd>Ctrl</Kbd>
            <Kbd>Alt</Kbd>
            <Kbd>F12</Kbd>
          </span>
        </Row>
        <Row
          title="Control is off by default"
          hint="The host arms one window, approves every request and can revoke the grant at any time. Only one person controls at a time."
        >
          <span className="md-value">Host approval</span>
        </Row>
      </Group>

      <Group title="Streaming defaults">
        <Row title="Quality preset" hint="Auto adapts bitrate and resolution to the network.">
          <select
            className="md-select"
            value={settings.streamPreset}
            onChange={(event) =>
              void updateSettings({
                streamPreset: event.target.value as typeof settings.streamPreset,
              })
            }
          >
            {STREAM_PRESET_ORDER.map((preset) => (
              <option key={preset} value={preset}>
                {STREAM_PRESET_SPECS[preset].label}
              </option>
            ))}
          </select>
        </Row>
        <Row title="Maximum resolution" hint="Presets cap resolution; this is the ceiling.">
          <select
            className="md-select"
            value={settings.streamHeight}
            onChange={(event) => void updateSettings({ streamHeight: Number(event.target.value) })}
          >
            {[720, 1080].map((height) => (
              <option key={height} value={height}>
                {resolutionLabel(height)}
              </option>
            ))}
          </select>
        </Row>
        <Row
          title="Share system audio"
          hint="Captures the host's playback audio (game sound) in display capture. Chromium does not expose window-only audio. Microphone stays on the voice connection."
        >
          <Switch
            checked={settings.shareSystemAudio}
            onChange={(checked) => void updateSettings({ shareSystemAudio: checked })}
            label="Share system audio"
          />
        </Row>
        <Row title="Maximum frame rate">
          <select
            className="md-select"
            value={settings.streamFps}
            onChange={(event) => void updateSettings({ streamFps: Number(event.target.value) })}
          >
            {[30, 60].map((fps) => (
              <option key={fps} value={fps}>
                {fps} fps
              </option>
            ))}
          </select>
        </Row>
      </Group>

      <Group title="Control mode">
        <div className="md-modes">
          <ControlModeCard
            active
            title="Single player"
            text="One remote player controls the game at a time, with a queue for everyone else. The host approves each turn and can revoke instantly."
            onSelect={() => undefined}
          />
        </div>
        <p className="md-hint">
          Simultaneous controllers are a future milestone; this build deliberately accepts
          input from one player only.
        </p>
      </Group>
    </>
  );
}

function ControlModeCard({
  active,
  title,
  text,
  onSelect,
}: {
  active: boolean;
  title: string;
  text: string;
  onSelect: () => void;
}) {
  return (
    <button type="button" className="md-mode" data-active={active} onClick={onSelect}>
      <Gamepad2 size={16} />
      <span className="md-mode__title">{title}</span>
      <span className="md-mode__text">{text}</span>
    </button>
  );
}

/* ---- Appearance -------------------------------------------------------- */

function AppearanceSection() {
  const settings = useWorkspace((state) => state.settings);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const reduceMotion = useWorkspace((state) => state.settings.reduceMotion);

  return (
    <>
      <Group title="Theme">
        <Row
          title="Light interface"
          hint="Keeps the same layout with a light ground. Video overlays stay dark for contrast."
        >
          <Switch
            label="Light interface"
            checked={settings.theme === 'light'}
            onChange={(next) =>
              void updateSettings({ theme: next ? 'light' : 'dark' })
            }
          />
        </Row>
      </Group>

      <Group title="Motion">
        <Row
          title="Reduce motion"
          hint="Windows reduced-motion setting is always respected. This adds an override."
        >
          <Switch
            label="Reduce motion"
            checked={reduceMotion}
            onChange={(next) => void updateSettings({ reduceMotion: next })}
          />
        </Row>
        <Row title="Compact density" hint="Tighter spacing for smaller windows.">
          <Switch
            label="Compact density"
            checked={settings.compactDensity}
            onChange={(next) => void updateSettings({ compactDensity: next })}
          />
        </Row>
      </Group>

      <Group title="UI sound effects">
        <Row
          title="Sound effects"
          hint="Subtle cues for voice, control handoff and interface actions. Never mixed into call or stream audio."
        >
          <Switch
            label="UI sound effects"
            checked={settings.uiSounds}
            onChange={(next) => void updateSettings({ uiSounds: next })}
          />
        </Row>
        <Row title="Sound volume" hint="Preview plays at the saved volume.">
          <div className="md-inline-control">
            <Slider
              aria-label="UI sound volume"
              value={settings.uiSoundVolume}
              min={0}
              max={100}
              onValueChange={(value) => void updateSettings({ uiSoundVolume: value })}
            />
            <span className="md-value md-value--mono">{settings.uiSoundVolume}%</span>
            <Button
              size="sm"
              icon={<Volume2 size={13} />}
              onClick={() => {
                unlockUiSounds();
                playUiSound('messageReceived');
              }}
            >
              Preview
            </Button>
          </div>
        </Row>
      </Group>

      <Group title="Notifications">
        <Row
          title="Notification toasts"
          hint="Toast when a new message or friend request arrives. The inbox always records it."
        >
          <Switch
            label="Notification toasts"
            checked={settings.desktopNotifications}
            onChange={(next) => void updateSettings({ desktopNotifications: next })}
          />
        </Row>
        <Row
          title="Do not disturb"
          hint="Pauses in-app toasts. The inbox still records new messages and requests."
        >
          <Switch
            label="Do not disturb"
            checked={settings.dnd}
            onChange={(next) => void updateSettings({ dnd: next })}
          />
        </Row>
      </Group>
    </>
  );
}

/* ---- Data -------------------------------------------------------------- */

function DataSection() {
  const info = useWorkspace((state) => state.info);
  const rooms = useWorkspace((state) => state.rooms);
  const friends = useWorkspace((state) => state.friends);
  const games = useWorkspace((state) => state.games);
  const openModal = useUi((state) => state.openModal);

  return (
    <>
      <Group title="Where your data lives">
        <Row title="Runtime" hint={info?.runtime === 'desktop' ? 'Tauri desktop shell' : 'Browser preview'}>
          <span className="md-value">{info?.runtime === 'desktop' ? 'Desktop' : 'Preview'}</span>
        </Row>
        <Row title="Storage location">
          <span className="md-path" title={info?.dataDir}>
            {info?.dataDir ?? 'Unknown'}
          </span>
        </Row>
      </Group>

      <Group title="Stored on this PC">
        <div className="md-counts">
          <div className="md-count">
            <span className="md-count__value">{rooms.length}</span>
            <span className="md-count__label">Rooms</span>
          </div>
          <div className="md-count">
            <span className="md-count__value">{friends.length}</span>
            <span className="md-count__label">Friends</span>
          </div>
          <div className="md-count">
            <span className="md-count__value">{games.length}</span>
            <span className="md-count__label">Games</span>
          </div>
        </div>
      </Group>

      <Group title="Danger zone">
        <Row
          title="Clear local data"
          hint="Removes your profile, rooms, messages, friends and games from this PC."
        >
          <Button variant="danger" onClick={() => openModal('clear-data')}>
            Clear data
          </Button>
        </Row>
      </Group>
    </>
  );
}

/* ---- About ------------------------------------------------------------- */

function AboutSection() {
  // The bundle that is actually running owns the version, and the channel is
  // parsed from it. Reading a cached native value here is what previously let
  // About show an older release than the installed app.
  return (
    <>
      <div className="md-about">
        <h2 className="md-about__name">Meldrift</h2>
        <p className="md-about__tag">Your game. Everyone's turn.</p>
        <p className="md-about__version">Version {versionLabel(APP_VERSION)}</p>
      </div>
      <Group title="Updates">
        <UpdatePanel />
      </Group>
      <Group title="This build">
        <p className="md-about__text">
          Windows desktop shell with local rooms, chat, friends, peer-to-peer voice,
          window streaming and consent-based remote control. A signaling server ships
          with the app and starts locally; choose Remote in Settings to use a
          self-hosted server instead.
        </p>
      </Group>
      <Group title="Pricing">
        <p className="md-about__text">
          Free forever. No subscriptions, no ads, no premium tier. Hosting a room for
          friends may need a relay server you run yourself.
        </p>
      </Group>
    </>
  );
}
