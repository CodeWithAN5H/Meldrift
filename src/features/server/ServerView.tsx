import { useEffect } from 'react';
import {
  Copy,
  Hash,
  Headphones,
  LogOut,
  Mic,
  PanelRight,
  PhoneOff,
  Settings,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { useChannel, useServer, useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useUi } from '@/state/ui';
import { Avatar, Button, EmptyState, IconButton } from '@/components/ui';
import { Menu } from '@/components/Menu';
import { ChatThread } from '@/features/chat/ChatThread';
import { colorFor, vars } from '@/lib/model';
import { copyText } from '@/lib/clipboard';
import '../room/room.css';
import './server.css';

const EMPTY_PARTICIPANTS: Record<string, never> = {};

export function ServerView({ serverId, channelId }: { serverId: string; channelId?: string }) {
  const server = useServer(serverId);
  const channel = useChannel(serverId, channelId ?? null);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const toggleContext = useUi((state) => state.toggleContext);
  const contextOpen = useUi((state) => state.contextOpen);
  const online = useNetwork((state) => state.status === 'online');
  const markChannelRead = useWorkspace((state) => state.markChannelRead);

  const activeVoiceId = useVoiceRoom((state) => state.roomId);
  const voiceStatus = useVoiceRoom((state) =>
    state.roomId === channel?.id ? state.status : 'idle',
  );
  const inVoice = activeVoiceId === channel?.id;
  const participants = useVoiceRoom((state) =>
    state.roomId === channel?.id ? state.participants : EMPTY_PARTICIPANTS,
  );
  const joinVoice = useVoiceRoom((state) => state.join);
  const leaveVoice = useVoiceRoom((state) => state.leave);

  useEffect(() => {
    if (channel?.kind === 'text') void markChannelRead(channel.id);
  }, [channel?.id, channel?.kind, markChannelRead]);

  if (!server) {
    return (
      <div className="md-page">
        <div className="md-card">
          <EmptyState
            icon={<Users size={20} />}
            title="Server not found"
            text="You may have left this server, or the owner deleted it."
            action={
              <Button variant="primary" onClick={() => navigate({ kind: 'servers' })}>
                All servers
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const invite = async () => {
    const ok = await copyText(server.inviteCode);
    pushToast(
      ok ? `Invite code ${server.inviteCode} copied` : 'Could not copy the invite code',
      ok ? 'success' : 'error',
    );
  };

  const leave = async () => {
    const left = await useWorkspace.getState().leaveServer(server.id);
    if (left) {
      pushToast(`Left “${server.name}”`, 'success');
      navigate({ kind: 'servers' });
    }
  };

  return (
    <div className="md-server-screen">
      <header className="md-server-head">
        <span className="md-server-head__glyph" data-voice={channel?.kind === 'voice'}>
          {channel ? (
            channel.kind === 'voice' ? (
              <Headphones size={19} />
            ) : (
              <Hash size={20} />
            )
          ) : (
            <span
              className="md-server-head__tile"
              style={vars({ '--tile-a': colorFor(server.id) })}
              aria-hidden="true"
            >
              {server.name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </span>

        <div className="md-server-head__heading">
          <h1>{channel ? channel.name : server.name}</h1>
          <p>
            {channel
              ? channel.kind === 'voice'
                ? 'Persistent voice channel'
                : 'Server chat'
              : `${server.members.length} ${server.members.length === 1 ? 'member' : 'members'} · ${server.channels.length} channels`}
          </p>
        </div>

        <div className="md-server-head__actions">
          {!contextOpen ? (
            <IconButton label="Show members" onClick={toggleContext}>
              <PanelRight size={16} />
            </IconButton>
          ) : null}
          {channel?.kind === 'voice' ? (
            <Button
              size="sm"
              variant={inVoice ? 'default' : 'primary'}
              icon={inVoice ? <PhoneOff size={14} /> : <Mic size={14} />}
              disabled={!inVoice && !online}
              onClick={() => {
                if (inVoice) leaveVoice();
                else void joinVoice(channel.id, channel.name);
              }}
            >
              {inVoice
                ? voiceStatus === 'joining' || voiceStatus === 'reconnecting'
                  ? 'Connecting…'
                  : 'Leave voice'
                : 'Join voice'}
            </Button>
          ) : null}
          <Button size="sm" icon={<UserPlus size={14} />} onClick={() => void invite()}>
            Invite
          </Button>
          <Menu
            items={[
              {
                id: 'copy',
                label: 'Copy invite code',
                icon: <Copy size={14} />,
                onSelect: () => void invite(),
              },
              {
                id: 'settings',
                label: 'Server settings',
                icon: <Settings size={14} />,
                onSelect: () => openModal('server-settings', { serverId: server.id }),
              },
              ...(server.isOwner
                ? [
                    {
                      id: 'delete',
                      label: 'Delete server',
                      icon: <Trash2 size={14} />,
                      danger: true,
                      onSelect: () => openModal('delete-server', { serverId: server.id }),
                    },
                  ]
                : [
                    {
                      id: 'leave',
                      label: 'Leave server',
                      icon: <LogOut size={14} />,
                      danger: true,
                      onSelect: () => void leave(),
                    },
                  ]),
            ]}
          />
        </div>
      </header>

      {!channel ? (
        <ServerOverview serverId={server.id} />
      ) : channel.kind === 'voice' ? (
        <section className="md-voice-stage" aria-label={`${channel.name} voice channel`}>
          <div className="md-voice-stage__card">
            <div className="md-voice-stage__glyph" data-live={inVoice}>
              <Headphones size={28} />
            </div>
            <h2>{channel.name}</h2>
            <p>
              {inVoice
                ? `Connected · ${Object.keys(participants).length + 1} in voice`
                : 'Join to talk with everyone in this server.'}
            </p>
            <div className="md-voice-stage__roster">
              {inVoice ? (
                <span className="md-voice-stage__person">
                  <span className="md-voice-stage__dot" /> You
                </span>
              ) : null}
              {Object.values(participants).map((participant) => (
                <span key={participant.userId} className="md-voice-stage__person">
                  <Avatar
                    name={participant.displayName}
                    color={participant.avatarColor}
                    size={22}
                  />
                  {participant.displayName}
                </span>
              ))}
              {!inVoice && Object.keys(participants).length === 0 ? (
                <p className="md-voice-stage__empty">No one is in this channel right now.</p>
              ) : null}
            </div>
            <Button
              variant={inVoice ? 'danger' : 'primary'}
              icon={inVoice ? <PhoneOff size={14} /> : <Mic size={14} />}
              disabled={!inVoice && !online}
              onClick={() => {
                if (inVoice) leaveVoice();
                else void joinVoice(channel.id, channel.name);
              }}
            >
              {inVoice ? 'Leave voice' : 'Join voice'}
            </Button>
          </div>
        </section>
      ) : (
        <ChatThread
          scopeType="channel"
          scopeId={channel.id}
          placeholder={`Message #${channel.name}`}
          emptyTitle={`#${channel.name} is quiet`}
          emptyText="This is the start of the channel. Messages persist for every member."
          mentionNames={server.members.map((member) => member.displayName)}
        />
      )}
    </div>
  );
}

function ServerOverview({ serverId }: { serverId: string }) {
  const server = useServer(serverId);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  if (!server) return null;
  const text = server.channels.filter((channel) => channel.kind === 'text');
  const voice = server.channels.filter((channel) => channel.kind === 'voice');
  const owner = server.members.find((member) => member.role === 'owner');

  return (
    <div className="md-server-overview">
      <section className="md-server-overview__hero">
        <div>
          <h2>
            {server.name}
            <span className="md-server-overview__dot" />
          </h2>
          <p>
            {server.members.length} {server.members.length === 1 ? 'member' : 'members'} ·{' '}
            {text.length} text · {voice.length} voice
            {owner ? ` · Created by ${owner.displayName}` : ''}
          </p>
        </div>
        <div className="md-server-overview__actions">
          <Button size="sm" onClick={() => openModal('server-settings', { serverId })}>
            Server settings
          </Button>
        </div>
      </section>

      <div className="md-server-overview__grid">
        <section className="md-server-overview__card">
          <header>
            <span>Start here</span>
            <span>{server.channels.length} channels</span>
          </header>
          {text.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className="md-server-overview__row"
              onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
            >
              <Hash size={15} />
              <span>{channel.name}</span>
              {channel.unreadCount > 0 ? (
                <span className="md-server-overview__badge">{channel.unreadCount}</span>
              ) : (
                <span className="md-server-overview__hint">chat</span>
              )}
            </button>
          ))}
          {voice.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className="md-server-overview__row"
              onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
            >
              <Headphones size={15} />
              <span>{channel.name}</span>
              <span className="md-server-overview__hint">voice</span>
            </button>
          ))}
          <p className="md-server-overview__note">
            Text and voice channels belong to this server. Temporary rooms stay separate.
          </p>
        </section>

        <section className="md-server-overview__card">
          <header>
            <span>Community</span>
            <span>
              {server.members.length} {server.members.length === 1 ? 'member' : 'members'}
            </span>
          </header>
          {server.members.slice(0, 8).map((member) => (
            <div key={member.userId} className="md-server-overview__person">
              <Avatar
                name={member.displayName}
                color={member.avatarColor}
                size={24}
                presence={member.presence}
              />
              <span>{member.displayName}</span>
              <span className="md-server-overview__hint">
                {member.role === 'owner' ? 'Owner' : 'Member'}
              </span>
            </div>
          ))}
          {server.members.length === 0 ? (
            <p className="md-server-overview__note">No members yet.</p>
          ) : null}
        </section>

        <section className="md-server-overview__card">
          <header>
            <span>About</span>
            <span>{new Date(server.createdAt).toLocaleDateString()}</span>
          </header>
          <p className="md-server-overview__description">
            This server is online and account-backed. Messages are stored on the signaling
            service, so closing Meldrift does not remove the community.
          </p>
          <p className="md-server-overview__note">
            Invite code <code>{server.inviteCode}</code>
          </p>
        </section>
      </div>
    </div>
  );
}
