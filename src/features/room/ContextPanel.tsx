import {
  Copy,
  Crown,
  Eye,
  Gamepad2,
  Headphones,
  Mic,
  MicOff,
  ShieldCheck,
  VolumeX,
  X,
} from 'lucide-react';
import { useRoom, useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useUi } from '@/state/ui';
import { useVoice } from '@/state/voice';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom, STREAM_VIEWER_LIMIT } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { ControlPanel } from '@/features/room/ControlPanel';
import { Avatar, Button, IconButton } from '@/components/ui';
import { describeConnection } from '@/lib/voice/model';
import {
  STREAM_PRESET_ORDER,
  STREAM_PRESET_SPECS,
  modeLabel,
  presetLabel,
} from '@/lib/stream/model';
import type { StreamPreset } from '@shared/protocol';
import { copyText } from '@/lib/clipboard';
import '@/features/voice/voice.css';
import './room.css';

const EMPTY_PARTICIPANTS: Record<string, never> = {};
const EMPTY_VIEWERS: never[] = [];

export function ContextPanel({ roomId }: { roomId: string }) {
  const room = useRoom(roomId);
  const profile = useWorkspace((state) => state.profile);
  const settings = useWorkspace((state) => state.settings);
  const capturing = useVoice((state) => state.capturing);
  const micEnabled = useVoice((state) => state.micEnabled);
  const pushToast = useUi((state) => state.pushToast);
  const toggleContext = useUi((state) => state.toggleContext);
  const online = useNetwork((state) => state.status === 'online');
  const remoteMembers = useNetwork((state) => state.members[roomId]);
  const members = online && remoteMembers && remoteMembers.length > 0 ? remoteMembers : null;

  const inVoice = useVoiceRoom((state) => state.roomId === roomId);
  const voiceStatus = useVoiceRoom((state) => (state.roomId === roomId ? state.status : 'idle'));
  const voiceMuted = useVoiceRoom((state) => (state.roomId === roomId ? state.muted : false));
  const voiceDeafened = useVoiceRoom((state) =>
    state.roomId === roomId ? state.deafened : false,
  );
  const voiceSpeaking = useVoiceRoom((state) => (state.roomId === roomId ? state.speaking : false));
  const voiceParticipants = useVoiceRoom((state) =>
    state.roomId === roomId ? state.participants : EMPTY_PARTICIPANTS,
  );
  const streamSession = useStreamRoom((state) =>
    state.roomId === roomId ? state.session : null,
  );
  const streamHosting = useStreamRoom((state) => state.roomId === roomId && state.hosting);
  const streamWatching = useStreamRoom((state) => state.roomId === roomId && state.watching);
  const streamViewers = useStreamRoom((state) =>
    state.roomId === roomId ? state.viewers : EMPTY_VIEWERS,
  );
  const streamMode = useStreamRoom((state) => state.mode);
  const streamPreset = useStreamRoom((state) => state.preset);
  const controlSession = useControlRoom((state) =>
    state.roomId === roomId ? state.session : null,
  );
  const controlLocal = useControlRoom((state) =>
    state.roomId === roomId ? state.local : 'idle',
  );
  const controlDisable = useControlRoom((state) => state.disable);
  const setPreset = useStreamRoom((state) => state.setPreset);
  const openModal = useUi((state) => state.openModal);

  if (!room || !profile) return null;

  const voiceRows = inVoice
    ? [
        {
          userId: profile.id,
          displayName: profile.displayName,
          avatarColor: profile.avatarColor,
          muted: voiceMuted,
          deafened: voiceDeafened,
          speaking: voiceSpeaking,
          connection: 'connected' as const,
          you: true,
        },
        ...Object.values(voiceParticipants).map((participant) => ({
          userId: participant.userId,
          displayName: participant.displayName,
          avatarColor: participant.avatarColor,
          muted: participant.muted,
          deafened: participant.deafened,
          speaking: participant.audible || participant.speaking,
          connection: participant.connection,
          you: false,
        })),
      ]
    : [];

  const copyInvite = async () => {
    const ok = await copyText(room.inviteCode);
    pushToast(ok ? 'Invite code copied' : 'Could not copy code', ok ? 'success' : 'error');
  };

  return (
    <aside className="md-context" aria-label="Room details">
      <section className="md-context__section">
        <header className="md-context__head">
          <h2 className="md-eyebrow">
            Room members ({members ? members.length : 1})
          </h2>
          <span className="md-context__headactions">
            <IconButton label="Copy invite code" onClick={() => void copyInvite()}>
              <Copy size={14} />
            </IconButton>
            <IconButton
              className="md-context__close"
              label="Close room details"
              onClick={toggleContext}
            >
              <X size={14} />
            </IconButton>
          </span>
        </header>

        {members ? (
          members.map((member) => (
            <div className="md-member" key={member.userId}>
              <Avatar
                name={member.displayName}
                color={member.avatarColor}
                size={34}
                presence={member.presence}
              />
              <div className="md-member__body">
                <p className="md-member__name">
                  {member.displayName}
                  {member.role === 'host' ? <Crown size={11} className="md-member__crown" /> : null}
                </p>
                <p className="md-member__meta">
                  {member.role === 'host' ? 'Host' : 'Member'}
                  {member.userId === profile.id ? ' · You' : ''}
                </p>
              </div>
              {member.userId === profile.id ? (
                <Mic
                  size={14}
                  className="md-member__mic"
                  data-on={capturing && micEnabled}
                  aria-label={capturing && micEnabled ? 'Microphone on' : 'Microphone off'}
                />
              ) : null}
            </div>
          ))
        ) : (
          <>
            <div className="md-member">
              <Avatar
                name={profile.displayName}
                color={profile.avatarColor}
                size={34}
                presence="offline"
              />
              <div className="md-member__body">
                <p className="md-member__name">{profile.displayName}</p>
                <p className="md-member__meta">Local room · Not on a server</p>
              </div>
              <Mic
                size={14}
                className="md-member__mic"
                data-on={capturing && micEnabled}
                aria-label={capturing && micEnabled ? 'Microphone on' : 'Microphone off'}
              />
            </div>
            <p className="md-context__note">
              This room lives on this PC. Sign in from Account settings to have friends
              join it.
            </p>
          </>
        )}
      </section>

      <section className="md-context__section">
        <header className="md-context__head">
          <h2 className="md-eyebrow">Voice ({voiceRows.length})</h2>
        </header>

        {voiceRows.length === 0 ? (
          <p className="md-context__empty">
            <Headphones size={14} />
            No one is in voice. Join to talk with this room.
          </p>
        ) : (
          <ul className="md-voicepeople">
            {voiceRows.map((row) => (
              <li
                key={row.userId}
                className="md-voiceperson"
                data-speaking={row.speaking && !row.muted}
              >
                <span className="md-voiceperson__avatar">
                  <Avatar name={row.displayName} color={row.avatarColor} size={30} />
                </span>
                <span className="md-voiceperson__body">
                  <span className="md-voiceperson__name">
                    {row.displayName}
                    {row.you ? ' \u00b7 You' : ''}
                  </span>
                  <span className="md-voiceperson__meta">
                    {row.speaking && !row.muted
                      ? 'Speaking'
                      : row.muted
                        ? describeConnection(row.connection) === 'Connected'
                          ? 'Muted'
                          : `${describeConnection(row.connection)} \u00b7 Muted`
                        : describeConnection(row.connection)}
                    {row.deafened ? ' \u00b7 Deafened' : ''}
                  </span>
                </span>
                <span className="md-voiceperson__icons">
                  {row.muted ? (
                    <MicOff size={13} aria-label="Muted" />
                  ) : (
                    <Mic size={13} aria-label="Microphone on" />
                  )}
                  {row.deafened ? <VolumeX size={13} aria-label="Deafened" /> : null}
                </span>
              </li>
            ))}
          </ul>
        )}

        <p className="md-context__foot">
          <ShieldCheck size={12} />
          {inVoice
            ? voiceStatus === 'connected'
              ? 'Peer-to-peer Opus audio · encrypted with DTLS-SRTP'
              : `Voice ${voiceStatus === 'reconnecting' ? 'reconnecting' : 'connecting'}`
            : 'Server-checked membership · Opus voice'}
        </p>
      </section>

      <section className="md-context__section md-spectate">
        <span className="md-spectate__icon" data-live={Boolean(streamSession)}>
          {streamSession ? <Eye size={20} /> : <Gamepad2 size={20} />}
        </span>
        <h3 className="md-spectate__title">
          {streamSession
            ? streamHosting
              ? 'You are sharing'
              : streamWatching
                ? `Watching ${streamSession.host.displayName}`
                : `${streamSession.host.displayName} is live`
            : room.isOwned
              ? "You're hosting"
              : 'No live stream'}
        </h3>
        <p className="md-spectate__text">
          {streamSession
            ? `${modeLabel(streamHosting ? streamMode : streamSession.mode)} · ${presetLabel(streamHosting ? streamPreset : streamSession.preset)} · ${(streamHosting ? streamViewers : streamSession.viewers).length}/${STREAM_VIEWER_LIMIT} watching. Voice and video use separate connections.`
            : room.isOwned
              ? 'Share a game window or a display from the room stage. Nothing is captured until you pick a source.'
              : 'When the host starts sharing, you can watch without leaving the room or voice.'}
        </p>
        <span className="md-spectate__tag">
          <Eye size={11} /> Spectators never send input
        </span>
      </section>

      {streamSession && streamHosting ? (
        <section className="md-context__section">
          <header className="md-context__head">
            <h2 className="md-eyebrow">Stream</h2>
            <span className="md-control__state" data-on="true">
              {modeLabel(streamMode)}
            </span>
          </header>
          <div className="md-control__targetrow">
            <select
              className="md-select md-select--sm"
              aria-label="Stream quality"
              value={streamPreset}
              onChange={(event) => setPreset(event.target.value as StreamPreset)}
            >
              {STREAM_PRESET_ORDER.map((item) => (
                <option key={item} value={item}>
                  {STREAM_PRESET_SPECS[item].label}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              onClick={() => {
                // A new source is a new picture: control is granted per picture,
                // so turn it off and let the host enable it again.
                if (controlSession?.enabled) controlDisable();
                openModal('stream', { roomId, mode: streamMode });
              }}
            >
              Change source
            </Button>
          </div>
          <p className="md-context__foot">
            Quality changes apply live. The capture stays at the Settings ceiling.
          </p>
        </section>
      ) : null}

      {streamSession ? (
        <section className="md-context__section">
          <header className="md-context__head">
            <h2 className="md-eyebrow">Remote control</h2>
            <span className="md-control__state" data-on={Boolean(controlSession?.enabled)}>
              {controlSession?.queue.length
                ? `${controlSession.queue.length} queued`
                : controlSession?.enabled
                  ? 'On'
                  : 'Off'}
            </span>
          </header>
          <ControlPanel />
        </section>
      ) : null}

      <section className="md-context__section">
        <header className="md-context__head">
          <h2 className="md-eyebrow">Session</h2>
        </header>
        <dl className="md-context__rows">
          <div>
            <dt>Status</dt>
            <dd>{streamSession ? (streamHosting ? 'You are sharing' : 'Live') : 'Idle'}</dd>
          </div>
          <div>
            <dt>Controller</dt>
            <dd>
              {controlSession?.controller
                ? controlSession.controller.displayName
                : controlLocal === 'requesting'
                  ? 'Your request is queued'
                  : 'Nobody'}
            </dd>
          </div>
          <div>
            <dt>Host</dt>
            <dd>{streamSession ? streamSession.host.displayName : room.isOwned ? 'You' : '—'}</dd>
          </div>
          <div>
            <dt>Capture</dt>
            <dd>
              {streamSession
                ? modeLabel(streamHosting ? streamMode : (streamSession.mode as typeof streamMode))
                : '—'}
            </dd>
          </div>
          <div>
            <dt>Quality</dt>
            <dd>
              {streamSession
                ? presetLabel(streamHosting ? streamPreset : (streamSession.preset as typeof streamPreset))
                : `${presetLabel(settings.streamPreset)} default`}
            </dd>
          </div>
          <div>
            <dt>Viewers</dt>
            <dd>
              {streamSession
                ? `${(streamHosting ? streamViewers : streamSession.viewers).length}/${STREAM_VIEWER_LIMIT}`
                : '—'}
            </dd>
          </div>
          <div>
            <dt>Invite</dt>
            <dd className="md-context__code">{room.inviteCode}</dd>
          </div>
        </dl>
        <p className="md-context__foot">
          <ShieldCheck size={12} />
          Video is peer-to-peer · input only after the host grants control
        </p>
      </section>
    </aside>
  );
}
