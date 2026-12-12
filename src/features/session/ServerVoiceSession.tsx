import { useEffect } from 'react';
import { Headphones, Loader2, Users, Video } from 'lucide-react';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { ControlPanel } from '@/features/room/ControlPanel';
import { StreamStage } from '@/features/room/StreamStage';
import { SessionControlBar } from './SessionControls';
import { CameraGrid, VoiceTile, useSessionPeople } from './SessionParts';
import './session.css';

/**
 * Server Voice uses the same media scope as Group Voice. Voice, camera,
 * screenshare and remote control share the channel id; none creates a second
 * peer connection or bypasses the server-owned control authority.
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
  const cameras = people.filter((person) => person.camera);
  const streamSession = useStreamRoom((state) =>
    state.roomId === channelId ? state.session : null,
  );
  const enterStreamRoom = useStreamRoom((state) => state.enterRoom);
  const enterControlRoom = useControlRoom((state) => state.enterRoom);
  const live = Boolean(streamSession);
  const pausedHere = useStreamRoom((state) => state.pausedShare?.roomId === channelId);

  useEffect(() => {
    const stream = useStreamRoom.getState();
    const control = useControlRoom.getState();
    const streamIdle = !stream.hosting && !stream.watching && !stream.session;
    const controlIdle = !control.session && control.local === 'idle';
    if (stream.roomId === channelId || streamIdle) enterStreamRoom(channelId);
    if (control.roomId === channelId || controlIdle) enterControlRoom(channelId);
  }, [channelId, enterStreamRoom, enterControlRoom]);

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
          <Video size={11} /> Voice · camera · screen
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
        <div className="md-voice-session__main">
          {live || pausedHere ? (
            <div className="md-voice-session__stage">
              <StreamStage
                scope={{
                  id: channelId,
                  name: channelName,
                  inviteCode: null,
                  canHost: inVoice,
                }}
                online={online}
              />
            </div>
          ) : null}

          <div
            className="md-voice-session__grid"
            data-camera={cameras.length > 0}
            aria-label="People in this voice channel"
          >
            {people.length > 0 ? (
              cameras.length > 0 ? (
                <CameraGrid people={people} variant="server" />
              ) : (
                people.map((person) => <VoiceTile key={person.userId} person={person} size="large" />)
              )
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
          <div className="md-voice-session__detail">
            <span className="md-eyebrow">Camera and screen</span>
            <p>
              Both are opt-in and off by default. A shared screen is a separate track from camera
              and microphone audio.
            </p>
          </div>
          {streamSession ? (
            <div className="md-voice-session__control">
              <span className="md-eyebrow">Remote control</span>
              <ControlPanel isOwner={false} />
            </div>
          ) : null}
          <p className="md-voice-session__note">
            The streaming host enables control after choosing a window. Every request needs their
            approval, and only one person can control at a time.
          </p>
          {status === 'reconnecting' ? (
            <p className="md-voice-session__notice" role="status">
              <Loader2 size={11} className="md-spin" /> Reconnecting. Camera is off until you enable it.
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
          mayShare={inVoice}
        />
      </footer>
    </section>
  );
}
