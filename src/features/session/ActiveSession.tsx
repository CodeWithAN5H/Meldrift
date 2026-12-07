import { Eye, Headphones, Loader2, MonitorUp, Radio } from 'lucide-react';
import { useStreamRoom } from '@/state/streamRoom';
import { useVoiceRoom } from '@/state/voiceRoom';
import { StreamStage } from '@/features/room/StreamStage';
import { SessionAvatarStack, SessionIdle, VoiceTile, useSessionPeople } from './SessionParts';
import { SessionControlBar } from './SessionControls';
import './session.css';

export interface ActiveSessionScope {
  id: string;
  name: string;
  inviteCode: string | null;
  canHost: boolean;
  hostId?: string;
}

/**
 * Shared Room / Group Voice shell. It deliberately does not render a global
 * dock: these controls and the compact dock are mutually exclusive.
 */
export function ActiveSession({
  kind,
  scope,
  online,
}: {
  kind: 'room' | 'group';
  scope: ActiveSessionScope;
  online: boolean;
}) {
  const inVoice = useVoiceRoom((state) => state.roomId === scope.id);
  const voiceStatus = useVoiceRoom((state) => (state.roomId === scope.id ? state.status : 'idle'));
  const streamSession = useStreamRoom((state) => state.session);
  const streamRoomId = useStreamRoom((state) => state.roomId);
  const hosting = useStreamRoom((state) => state.hosting);
  const watching = useStreamRoom((state) => state.watching);
  const live = Boolean(streamSession) && streamRoomId === scope.id;
  const people = useSessionPeople(scope.id, scope.hostId);
  const canHost = kind === 'room' ? scope.canHost : inVoice;

  const stateLabel = live
    ? hosting
      ? 'Sharing your screen'
      : watching
        ? `Watching ${streamSession?.host.displayName ?? 'the stream'}`
        : `${streamSession?.host.displayName ?? 'Someone'} is live`
    : inVoice
      ? voiceStatus === 'connected'
        ? `${people.length} in voice`
        : voiceStatus === 'reconnecting'
          ? 'Reconnecting voice'
          : voiceStatus === 'joining'
            ? 'Connecting voice'
            : voiceStatus === 'error'
              ? 'Voice disconnected'
              : 'Voice connected'
      : 'Not connected';

  return (
    <section
      className="md-session"
      data-kind={kind}
      data-live={inVoice}
      aria-label={kind === 'group' ? 'Group Voice session' : 'Room voice session'}
    >
      <header className="md-session__head">
        <span className="md-session__glyph" data-live={inVoice} aria-hidden="true">
          {live ? <Radio size={17} /> : <Headphones size={17} />}
        </span>
        <div className="md-session__heading">
          <h2>{kind === 'group' ? 'Group Voice' : 'Room voice'}</h2>
          <p>
            {scope.name}
            <span aria-hidden="true">·</span>
            {stateLabel}
          </p>
        </div>
        <div className="md-session__people">
          {people.length > 0 ? <SessionAvatarStack people={people} /> : null}
        </div>
        <span className="md-session__state" data-state={live ? 'live' : inVoice ? voiceStatus : 'idle'}>
          {live ? (
            <>
              <span className="md-session__state-dot" />
              {hosting ? 'SHARING' : watching ? 'WATCHING' : 'LIVE'}
            </>
          ) : inVoice ? (
            <>
              <span className="md-session__state-dot" />
              {voiceStatus === 'reconnecting' ? 'RECONNECTING' : 'CONNECTED'}
            </>
          ) : (
            'IDLE'
          )}
        </span>
      </header>

      <div className="md-session__stage">
        {inVoice || live ? (
          <StreamStage
            scope={{
              id: scope.id,
              name: scope.name,
              inviteCode: scope.inviteCode,
              canHost,
            }}
            online={online}
          />
        ) : (
          <SessionIdle name={scope.name} joined={false} />
        )}
      </div>

      {inVoice ? (
        <div className="md-session__roster" aria-label="People in voice">
          {people.map((person) => (
            <VoiceTile key={person.userId} person={person} />
          ))}
          {live && !hosting ? (
            <span className="md-session__watchhint">
              <Eye size={12} /> Stream and voice stay connected independently
            </span>
          ) : null}
          {canHost && !live ? (
            <span className="md-session__watchhint">
              <MonitorUp size={12} /> Share a window from the stage above
            </span>
          ) : null}
        </div>
      ) : null}

      <SessionControlBar
        scopeId={scope.id}
        scopeName={scope.name}
        kind={kind}
        online={online}
      />
      {voiceStatus === 'reconnecting' ? (
        <p className="md-session__notice" role="status">
          <Loader2 size={11} className="md-spin" /> Voice is reconnecting. Microphone and stream are held.
        </p>
      ) : null}
    </section>
  );
}
