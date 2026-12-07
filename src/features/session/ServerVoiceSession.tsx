import { Headphones, Loader2, ShieldCheck, Users } from 'lucide-react';
import { useVoiceRoom } from '@/state/voiceRoom';
import { SessionControlBar } from './SessionControls';
import { VoiceTile, useSessionPeople } from './SessionParts';
import './session.css';

/**
 * Server Voice is intentionally voice-only. It shares the roster and controls
 * with Room/Group sessions but never mounts StreamStage or ControlPanel.
 */
export function ServerVoiceSession({
  channelId,
  channelName,
  serverName,
  ownerId,
  online,
}: {
  channelId: string;
  channelName: string;
  serverName: string;
  ownerId?: string;
  online: boolean;
}) {
  const inVoice = useVoiceRoom((state) => state.roomId === channelId);
  const status = useVoiceRoom((state) => (state.roomId === channelId ? state.status : 'idle'));
  const people = useSessionPeople(channelId, ownerId);

  return (
    <section className="md-voice-session" aria-label={`${channelName} voice channel`}>
      <header className="md-voice-session__head">
        <span className="md-voice-session__glyph" data-live={inVoice}>
          <Headphones size={19} />
        </span>
        <div className="md-voice-session__heading">
          <h2>{channelName}</h2>
          <p>
            {serverName}
            <span aria-hidden="true">·</span>
            Server Voice
            <span aria-hidden="true">·</span>
            {people.length} {people.length === 1 ? 'person' : 'people'} connected
          </p>
        </div>
        <span className="md-voice-session__badge">
          <ShieldCheck size={11} /> Voice only
        </span>
        <span
          className="md-voice-session__state"
          data-state={inVoice ? status : 'idle'}
          role="status"
        >
          {inVoice ? (
            <>
              <span className="md-voice-session__dot" />
              {status === 'reconnecting'
                ? 'Reconnecting'
                : status === 'connected'
                  ? 'Connected'
                  : 'Connecting'}
            </>
          ) : (
            'Not joined'
          )}
        </span>
      </header>

      <div className="md-voice-session__body">
        <div className="md-voice-session__grid" aria-label="People in this voice channel">
          {people.length > 0 ? (
            people.map((person) => <VoiceTile key={person.userId} person={person} size="large" />)
          ) : (
            <div className="md-voice-session__empty">
              <span className="md-voice-session__emptyicon">
                <Users size={22} />
              </span>
              <h3>No one is in this channel</h3>
              <p>Join voice to start talking with this server. Nothing connects automatically.</p>
            </div>
          )}
        </div>

        <aside className="md-voice-session__aside" aria-label="Channel details">
          <div className="md-voice-session__detail">
            <span className="md-eyebrow">Channel</span>
            <p>{channelName}</p>
          </div>
          <div className="md-voice-session__detail">
            <span className="md-eyebrow">Audio</span>
            <p>Peer-to-peer Opus · encrypted with DTLS-SRTP</p>
          </div>
          <p className="md-voice-session__note">
            Server Voice has no screen sharing or remote control. Those stay in Rooms and Group Voice.
          </p>
          {status === 'reconnecting' ? (
            <p className="md-voice-session__notice" role="status">
              <Loader2 size={11} className="md-spin" /> Reconnecting after a network change.
            </p>
          ) : null}
        </aside>
      </div>

      <footer className="md-voice-session__foot">
        <SessionControlBar
          scopeId={channelId}
          scopeName={channelName}
          kind="server"
          online={online}
        />
      </footer>
    </section>
  );
}
