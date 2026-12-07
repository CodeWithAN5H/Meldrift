import { Crown, Headphones, Mic, MicOff, VolumeX } from 'lucide-react';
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
}

/** The real voice roster, including the local participant when connected. */
export function useSessionPeople(scopeId: string, hostId?: string): SessionPerson[] {
  const profile = useWorkspace((state) => state.profile);
  const inVoice = useVoiceRoom((state) => state.roomId === scopeId);
  const muted = useVoiceRoom((state) => (state.roomId === scopeId ? state.muted : false));
  const deafened = useVoiceRoom((state) => (state.roomId === scopeId ? state.deafened : false));
  const speaking = useVoiceRoom((state) => (state.roomId === scopeId ? state.speaking : false));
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

export function SessionIdle({ name, joined }: { name: string; joined: boolean }) {
  return (
    <div className="md-sessionidle">
      <span className="md-sessionidle__icon">
        <Headphones size={22} />
      </span>
      <div>
        <p className="md-sessionidle__title">
          {joined ? `${name} is ready` : 'Voice is not connected'}
        </p>
        <p className="md-sessionidle__text">
          {joined
            ? 'Share a window or display from the session stage. Voice stays on while you move around Meldrift.'
            : 'Join voice to talk with everyone here. Nothing connects automatically.'}
        </p>
      </div>
    </div>
  );
}
