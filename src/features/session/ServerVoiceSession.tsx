import { useEffect } from 'react';
import { Headphones, Loader2, Users } from 'lucide-react';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useStreamRoom } from '@/state/streamRoom';
import { useControlRoom } from '@/state/controlRoom';
import { ControlPanel } from '@/features/room/ControlPanel';
import { StreamStage } from '@/features/room/StreamStage';
import { SessionControlBar } from './SessionControls';
import { PersonCard, useSessionPeople } from './SessionParts';
import './session.css';
import '@/features/room/live.css';

/**
 * Server Voice uses the same media scope as Group Voice. Voice, camera,
 * screenshare and remote control share the channel id; none creates a second
 * peer connection or bypasses the server-owned control authority.
 *
 * The screen follows the live-room layout: a stage with the channel controls,
 * participant cards, and a details panel on the right.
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
  const streamSession = useStreamRoom((state) =>
    state.roomId === channelId ? state.session : null,
  );
  const enterStreamRoom = useStreamRoom((state) => state.enterRoom);
  const enterControlRoom = useControlRoom((state) => state.enterRoom);
  const controlSession = useControlRoom((state) =>
    state.roomId === channelId ? state.session : null,
  );
  const live = Boolean(streamSession);
  const pausedHere = useStreamRoom((state) => state.pausedShare?.roomId === channelId);
  const controllerId = controlSession?.controller?.userId ?? null;

  useEffect(() => {
    const stream = useStreamRoom.getState();
    const control = useControlRoom.getState();
    const streamIdle = !stream.hosting && !stream.watching && !stream.session;
    const controlIdle = !control.session && control.local === 'idle';
    if (stream.roomId === channelId || streamIdle) enterStreamRoom(channelId);
    if (control.roomId === channelId || controlIdle) enterControlRoom(channelId);
  }, [channelId, enterStreamRoom, enterControlRoom]);

  return (
    <div className="md-live" data-kind="server">
      <div className="md-live__main">
        <section className="md-live__stage">
          <div className="md-live__stagecard" data-live={live}>
            <div className="md-live__media">
              {live || pausedHere ? (
                <StreamStage
                  scope={{
                    id: channelId,
                    name: channelName,
                    inviteCode: null,
                    canHost: inVoice,
                  }}
                  online={online}
                />
              ) : (
                <div className="md-live__idle">
                  <span className="md-live__idleicon">
                    <Headphones size={22} />
                  </span>
                  <h2>No one is sharing</h2>
                  <p>Join voice or share a screen and the channel fills up here.</p>
                </div>
              )}
            </div>

            <div className="md-live__bar md-live__bar--voice">
              <SessionControlBar
                scopeId={channelId}
                scopeName={channelName}
                kind="server"
                online={online}
                mayShare={inVoice}
              />
            </div>
          </div>
        </section>

        <div className="md-live__tiles" data-count={Math.min(Math.max(people.length, 1), 3)}>
          {people.map((person) => (
            <PersonCard
              key={person.userId}
              person={person}
              controlling={controllerId === person.userId}
            />
          ))}
          {people.length === 0 ? (
            <div className="md-live__join">
              <span className="md-live__joinicon">
                <Users size={18} />
              </span>
              <div className="md-live__joincopy">
                <strong>No one is here</strong>
                <span>Join voice to start talking with this server.</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <aside className="md-live__side" aria-label="Channel details">
        <div className="md-live__tabs">
          <span className="md-live__tab" data-active="true">
            Channel
          </span>
        </div>
        <div className="md-live__tabbody md-live__details">
          <div className="md-live__detail">
            <span className="md-eyebrow">Channel</span>
            <p>{channelName}</p>
          </div>
          <div className="md-live__detail">
            <span className="md-eyebrow">Server</span>
            <p>{serverName}</p>
          </div>
          <div className="md-live__detail">
            <span className="md-eyebrow">Audio</span>
            <p>Peer-to-peer Opus · encrypted with DTLS-SRTP</p>
          </div>
          <div className="md-live__detail">
            <span className="md-eyebrow">Camera and screen</span>
            <p>Both are opt-in and off by default. A shared screen is a separate track.</p>
          </div>
          {streamSession ? (
            <div className="md-live__detail">
              <span className="md-eyebrow">Remote control</span>
              <ControlPanel isOwner={false} />
            </div>
          ) : null}
          <p className="md-live__note">
            The host approves every control request. Only one person controls at a time.
          </p>
          {status === 'reconnecting' && inVoice ? (
            <p className="md-live__notice" role="status">
              <Loader2 size={11} className="md-spin" /> Reconnecting. Camera is off until you
              enable it.
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
