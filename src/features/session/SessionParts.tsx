import { useEffect, useRef } from 'react';
import { Crown, Gamepad2, Headphones, Mic, MicOff, Video, VideoOff, VolumeX } from 'lucide-react';
import { Avatar } from '@/components/ui';
import { describeConnection } from '@/lib/voice/model';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useWorkspace } from '@/state/workspace';

const EMPTY_PARTICIPANTS: Record<string, never> = {};

export interface SessionPerson {
  userId: string;
  displayName: string;
  avatarColor: string;
  self: boolean;
  host: boolean;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  connection: string;
  camera: boolean;
  cameraStream: MediaStream | null;
}

/** The real voice roster, including the local participant when connected. */
export function useSessionPeople(scopeId: string, hostId?: string): SessionPerson[] {
  const profile = useWorkspace((state) => state.profile);
  const inVoice = useVoiceRoom((state) => state.roomId === scopeId);
  const muted = useVoiceRoom((state) => (state.roomId === scopeId ? state.muted : false));
  const deafened = useVoiceRoom((state) => (state.roomId === scopeId ? state.deafened : false));
  const speaking = useVoiceRoom((state) => (state.roomId === scopeId ? state.speaking : false));
  const cameraEnabled = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.cameraEnabled : false,
  );
  const localCameraStream = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.localCameraStream : null,
  );
  const remoteCameras = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.remoteCameras : EMPTY_PARTICIPANTS,
  );
  const participants = useVoiceRoom((state) =>
    state.roomId === scopeId ? state.participants : EMPTY_PARTICIPANTS,
  );

  if (!inVoice || !profile) return [];

  return [
    {
      userId: profile.id,
      displayName: profile.displayName,
      avatarColor: profile.avatarColor,
      self: true,
      host: Boolean(hostId && hostId === profile.id),
      muted,
      deafened,
      speaking: speaking && !muted,
      connection: 'Connected',
      camera: cameraEnabled,
      cameraStream: localCameraStream,
    },
    ...Object.values(participants).map((person) => ({
      userId: person.userId,
      displayName: person.displayName,
      avatarColor: person.avatarColor,
      self: person.userId === profile.id,
      host: Boolean(hostId && hostId === person.userId),
      muted: person.muted,
      deafened: person.deafened,
      speaking: (person.audible || person.speaking) && !person.muted,
      connection: describeConnection(person.connection),
      camera: person.camera,
      cameraStream: remoteCameras[person.userId] ?? null,
    })),
  ];
}

export function SessionAvatarStack({
  people,
  limit = 5,
}: {
  people: SessionPerson[];
  limit?: number;
}) {
  const shown = people.slice(0, limit);
  const extra = people.length - shown.length;
  return (
    <span className="md-sessionpeople" aria-label={`${people.length} in voice`}>
      {shown.map((person) => (
        <span key={person.userId} className="md-sessionpeople__avatar">
          <Avatar
            name={person.displayName}
            color={person.avatarColor}
            size={22}
            presence={person.connection === 'Connected' ? 'online' : 'idle'}
          />
        </span>
      ))}
      {extra > 0 ? <span className="md-sessionpeople__more">+{extra}</span> : null}
    </span>
  );
}

export function VoiceTile({
  person,
  size = 'default',
}: {
  person: SessionPerson;
  size?: 'default' | 'large';
}) {
  const status = person.deafened
    ? 'Deafened'
    : person.muted
      ? 'Muted'
      : person.speaking
        ? 'Speaking'
        : person.self
          ? 'You'
          : person.connection;
  return (
    <div
      className="md-voicetile"
      data-size={size}
      data-speaking={person.speaking}
      data-muted={person.muted}
      aria-label={`${person.displayName}, ${status}${person.host ? ', host' : ''}`}
    >
      <span className="md-voicetile__avatar">
        <Avatar
          name={person.displayName}
          color={person.avatarColor}
          size={size === 'large' ? 46 : 32}
        />
        <span className="md-voicetile__signal" aria-hidden="true">
          {person.muted ? <MicOff size={10} /> : <Mic size={10} />}
        </span>
      </span>
      <span className="md-voicetile__body">
        <span className="md-voicetile__name">
          {person.displayName}
          {person.self ? ' · You' : ''}
          {person.camera ? (
            <Video size={10} className="md-voicetile__camera" aria-label="Camera on" />
          ) : null}
          {person.host ? (
            <Crown size={10} className="md-voicetile__crown" aria-label="Host" />
          ) : null}
        </span>
        <span className="md-voicetile__meta">
          {person.deafened ? (
            <VolumeX size={10} />
          ) : person.speaking ? (
            <Headphones size={10} />
          ) : null}
          {status}
        </span>
      </span>
    </div>
  );
}

function CameraTile({ person }: { person: SessionPerson }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = person.cameraStream;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    if (stream) void video.play().catch(() => undefined);
    return () => {
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [stream]);

  return (
    <div
      className="md-cameratile"
      data-speaking={person.speaking}
      data-camera={person.camera}
      aria-label={`${person.displayName}, ${person.camera ? 'camera on' : 'camera off'}${person.host ? ', host' : ''}`}
    >
      <video ref={videoRef} autoPlay muted playsInline aria-hidden="true" />
      {!stream ? (
        <span className="md-cameratile__fallback">
          <Avatar name={person.displayName} color={person.avatarColor} size={42} />
          <span>{person.camera ? 'Camera connecting…' : 'Camera off'}</span>
        </span>
      ) : null}
      <span className="md-cameratile__label">
        <span className="md-cameratile__name">
          {person.displayName}
          {person.self ? ' · You' : ''}
          {person.host ? <Crown size={10} className="md-voicetile__crown" aria-label="Host" /> : null}
        </span>
        <span className="md-cameratile__meta">
          {person.camera ? <Video size={10} /> : <VideoOff size={10} />}
          {person.camera ? (person.muted ? 'Camera · mic off' : 'Camera') : 'Camera off'}
        </span>
      </span>
    </div>
  );
}

/**
 * Camera people are rendered separately from the stream stage. The label is
 * always "Camera", never "live", so a camera is not mistaken for a shared
 * screen. Non-camera people get an honest avatar tile in mixed Server grids.
 */
/* One live-room participant card: name on the left, avatar or camera preview
   on the right, and the one true activity at the bottom. */
export function PersonCard({
  person,
  controlling = false,
}: {
  person: SessionPerson;
  controlling?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = person.cameraStream;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.srcObject !== stream) video.srcObject = stream;
    if (stream) void video.play().catch(() => undefined);
    return () => {
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [stream]);

  const stateLabel = controlling
    ? 'Controlling'
    : person.speaking
      ? 'Speaking'
      : person.muted
        ? 'Muted'
        : person.deafened
          ? 'Deafened'
          : 'Listening';

  return (
    <div
      className="md-person"
      data-speaking={person.speaking && !controlling}
      data-controlling={controlling || undefined}
      data-muted={person.muted && !controlling ? true : undefined}
      aria-label={`${person.displayName}, ${stateLabel}`}
    >
      <div className="md-person__head">
        <span className="md-person__name">
          {person.displayName}
          {person.self ? ' \u00b7 You' : ''}
          {person.host ? <Crown size={10} className="md-person__crown" aria-label="Host" /> : null}
        </span>
        {stream ? (
          <span className="md-person__camera" aria-hidden="true">
            <video ref={videoRef} autoPlay muted playsInline />
          </span>
        ) : (
          <Avatar name={person.displayName} color={person.avatarColor} size={34} />
        )}
      </div>
      <span className="md-person__state">
        {controlling ? (
          <Gamepad2 size={12} />
        ) : person.speaking ? (
          <Mic size={12} />
        ) : person.muted ? (
          <MicOff size={12} />
        ) : person.deafened ? (
          <VolumeX size={12} />
        ) : (
          <Headphones size={12} />
        )}
        {stateLabel}
      </span>
    </div>
  );
}

export function CameraGrid({
  people,
  variant = 'stage',
}: {
  people: SessionPerson[];
  variant?: 'stage' | 'strip' | 'server';
}) {
  if (people.length === 0) return null;
  return (
    <div
      className="md-cameragrid"
      data-variant={variant}
      data-count={Math.min(people.length, 3)}
      aria-label={`${people.filter((person) => person.camera).length} camera${people.filter((person) => person.camera).length === 1 ? '' : 's'} on`}
    >
      {people.map((person) => (
        <CameraTile key={person.userId} person={person} />
      ))}
    </div>
  );
}
