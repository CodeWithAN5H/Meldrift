import { useState } from 'react';
import {
  Copy,
  Crown,
  Headphones,
  Link2,
  LogOut,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  ShieldCheck,
  Trash2,
  Users,
  VolumeX,
} from 'lucide-react';
import type { Group, GroupMember } from '@/lib/model';
import { Avatar, Button, IconButton } from '@/components/ui';
import { ChatThread } from '@/features/chat/ChatThread';
import { ControlPanel } from '@/features/room/ControlPanel';
import { StreamStage } from '@/features/room/StreamStage';
import { copyText } from '@/lib/clipboard';
import { useNetwork } from '@/state/network';
import { useStreamRoom } from '@/state/streamRoom';
import { useUi } from '@/state/ui';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useWorkspace } from '@/state/workspace';
import './groups.css';

export function GroupAvatar({ group, size = 30 }: { group: Group; size?: number }) {
  return (
    <span className="md-groupavatar" data-size={size} title={group.name} aria-hidden="true">
      <Users size={Math.round(size * 0.46)} />
    </span>
  );
}

export function GroupView({ group }: { group: Group }) {
  const profile = useWorkspace((state) => state.profile);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const voiceRoomId = useVoiceRoom((state) => state.roomId);
  const voiceName = useVoiceRoom((state) => state.roomName);
  const voiceStatus = useVoiceRoom((state) => state.status);
  const joining = useVoiceRoom((state) => state.joining);
  const muted = useVoiceRoom((state) => state.muted);
  const deafened = useVoiceRoom((state) => state.deafened);
  const peers = useVoiceRoom((state) => state.participants);
  const speaking = useVoiceRoom((state) => state.speaking);
  const joinVoice = useVoiceRoom((state) => state.join);
  const leaveVoice = useVoiceRoom((state) => state.leave);
  const toggleMuted = useVoiceRoom((state) => state.toggleMuted);
  const toggleDeafened = useVoiceRoom((state) => state.toggleDeafened);
  const session = useStreamRoom((state) => state.session);
  const hosting = useStreamRoom((state) => state.hosting);
  const watchStream = useStreamRoom((state) => state.watch);
  const unwatchStream = useStreamRoom((state) => state.unwatch);
  const streamWatching = useStreamRoom((state) => state.watching);
  const online = useNetwork((state) => state.status === 'online');
  const leaveGroup = useWorkspace((state) => state.leaveGroup);
  const createGroupInvite = useWorkspace((state) => state.createGroupInvite);
  const [invite, setInvite] = useState<{ token: string; expiresAt: number } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);

  const owner = group.ownerId === profile?.id;
  const inVoice = voiceRoomId === group.id;
  const voiceCount = inVoice ? Object.keys(peers).length + 1 : 0;
  const live = Boolean(session);

  const join = async () => {
    await joinVoice(group.id, group.name);
  };

  const createInvite = async () => {
    if (inviteBusy) return;
    setInviteBusy(true);
    const next = await createGroupInvite(group.id);
    setInviteBusy(false);
    if (next) {
      setInvite(next);
      const copied = await copyText(next.token);
      pushToast(copied ? 'Invitation copied' : 'Invitation created', copied ? 'success' : 'info');
    }
  };

  const copyInvite = async () => {
    if (!invite) return;
    const ok = await copyText(invite.token);
    pushToast(ok ? 'Invitation copied' : 'Could not copy invitation', ok ? 'success' : 'error');
  };

  const leave = async () => {
    if (inVoice) leaveVoice();
    const left = await leaveGroup(group.id);
    if (left) {
      pushToast(`Left “${group.name}”`, 'info');
      useUi.getState().navigate({ kind: 'messages' });
    }
  };

  return (
    <div className="md-groupview">
      <header className="md-groupview__head">
        <GroupAvatar group={group} size={34} />
        <div className="md-groupview__heading">
          <h2 className="md-groupview__name">{group.name}</h2>
          <p className="md-groupview__meta">
            <span>{group.members.length} members</span>
            <span className="md-messages__dot" aria-hidden="true" />
            <span>{owner ? 'You own this group' : 'Invite only'}</span>
            {live ? (
              <>
                <span className="md-messages__dot" aria-hidden="true" />
                <span className="md-groupview__live">Live</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="md-groupview__actions">
          {inVoice ? (
            <>
              <IconButton
                label={deafened ? 'Undeafen' : 'Deafen'}
                onClick={toggleDeafened}
              >
                {deafened ? <VolumeX size={15} /> : <Headphones size={15} />}
              </IconButton>
              <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMuted}>
                {muted ? <MicOff size={15} /> : <Mic size={15} />}
              </IconButton>
              <Button size="sm" variant="danger" icon={<PhoneOff size={14} />} onClick={() => leaveVoice()}>
                Leave voice
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="primary"
              icon={<Headphones size={14} />}
              disabled={!online || joining || Boolean(voiceRoomId)}
              title={voiceRoomId ? 'Leave the current call before joining another' : 'Join group voice'}
              onClick={() => void join()}
            >
              {joining ? 'Joining…' : 'Join voice'}
            </Button>
          )}
          <Button
            size="sm"
            icon={<MonitorUp size={14} />}
            disabled={!inVoice || !online}
            title={
              !inVoice
                ? 'Join Group Voice before sharing your screen'
                : live
                  ? 'Open the sharing settings'
                  : 'Share a window or display with the group'
            }
            onClick={() => openModal('stream', { roomId: group.id, mode: 'window' })}
          >
            {hosting ? 'Sharing' : 'Share screen'}
          </Button>
        </div>
      </header>

      <div className="md-groupview__body">
        <div className="md-groupview__main">
          {inVoice || live ? (
            <section className="md-groupvoice" aria-label="Group voice">
              <div className="md-groupvoice__bar">
                <span className="md-groupvoice__state" data-live={inVoice}>
                  <Headphones size={14} />
                  {inVoice
                    ? voiceStatus === 'connected'
                      ? `Group Voice · ${voiceCount} in call`
                      : 'Connecting Group Voice…'
                    : session
                      ? `${session.host.displayName} is sharing`
                      : 'Group Voice'}
                </span>
                {inVoice ? (
                  <span className="md-groupvoice__people">
                    <Avatar name={profile?.displayName ?? 'You'} size={22} />
                    {Object.values(peers).map((peer) => (
                      <Avatar
                        key={peer.userId}
                        name={peer.displayName}
                        color={peer.avatarColor}
                        size={22}
                      />
                    ))}
                  </span>
                ) : null}
                <span className="md-groupvoice__spacer" />
                {session && !hosting ? (
                  <Button
                    size="sm"
                    variant={streamWatching ? 'default' : 'primary'}
                    onClick={() => (streamWatching ? unwatchStream() : watchStream())}
                  >
                    {streamWatching ? 'Leave stream' : 'Watch stream'}
                  </Button>
                ) : null}
                <span className="md-groupvoice__hint">
                  {inVoice ? (speaking ? 'You are speaking' : voiceName) : 'Listening only'}
                </span>
              </div>
              {session ? (
                <StreamStage
                  scope={{ id: group.id, name: group.name, inviteCode: null, canHost: inVoice }}
                  online={online}
                />
              ) : null}
            </section>
          ) : null}

          <ChatThread
            scopeType="group"
            scopeId={group.id}
            placeholder={`Message ${group.name}`}
            emptyTitle={`This is the start of ${group.name}`}
            emptyText="Messages stay here for every member, even after everyone signs off."
            mentionNames={group.members.map((member) => member.displayName)}
          />
        </div>

        <aside className="md-grouppanel" aria-label="Group details">
          <section className="md-grouppanel__section">
            <header className="md-grouppanel__head">
              <h3 className="md-eyebrow">Members · {group.members.length}</h3>
              {online ? <span className="md-grouppanel__tag">Live presence</span> : null}
            </header>
            <div className="md-grouppanel__members">
              {group.members.map((member) => (
                <MemberRow
                  key={member.userId}
                  member={member}
                  owner={member.userId === group.ownerId}
                  self={member.userId === profile?.id}
                  inVoice={inVoice}
                  peer={peers[member.userId]}
                />
              ))}
            </div>
          </section>

          <section className="md-grouppanel__section">
            <header className="md-grouppanel__head">
              <h3 className="md-eyebrow">Invitation</h3>
              <ShieldCheck size={14} className="md-grouppanel__icon" />
            </header>
            {owner ? (
              <>
                <p className="md-grouppanel__text">
                  Single use, expires in seven days. Creating a new invitation cancels the previous
                  unused one.
                </p>
                {invite ? (
                  <div className="md-invite">
                    <code className="md-invite__token">{invite.token}</code>
                    <div className="md-invite__foot">
                      <span>
                        Expires {new Date(invite.expiresAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                      <Button size="sm" icon={<Copy size={12} />} onClick={() => void copyInvite()}>
                        Copy
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Link2 size={13} />}
                    disabled={inviteBusy}
                    onClick={() => void createInvite()}
                  >
                    {inviteBusy ? 'Creating…' : 'Create invitation'}
                  </Button>
                )}
              </>
            ) : (
              <p className="md-grouppanel__text">
                Only {group.members.find((member) => member.userId === group.ownerId)?.displayName ??
                  'the owner'}{' '}
                can invite people. Ask them for a fresh invitation.
              </p>
            )}
          </section>

          {session ? (
            <section className="md-grouppanel__section">
              <header className="md-grouppanel__head">
                <h3 className="md-eyebrow">Remote control</h3>
                <span className="md-grouppanel__tag">{hosting ? 'You are hosting' : 'Host managed'}</span>
              </header>
              <ControlPanel isOwner={false} />
            </section>
          ) : null}

          <section className="md-grouppanel__section">
            <header className="md-grouppanel__head">
              <h3 className="md-eyebrow">Group</h3>
            </header>
            {owner ? (
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 size={13} />}
                onClick={() => openModal('delete-group', { groupId: group.id })}
              >
                Delete group
              </Button>
            ) : (
              <Button size="sm" icon={<LogOut size={13} />} onClick={() => void leave()}>
                Leave group
              </Button>
            )}
            <p className="md-grouppanel__fine">
              Group messages are stored on your server. Voice, screenshare and remote control are
              live only and leave nothing behind.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function MemberRow({
  member,
  owner,
  self,
  inVoice,
  peer,
}: {
  member: GroupMember;
  owner: boolean;
  self: boolean;
  inVoice: boolean;
  peer: { muted?: boolean; speaking?: boolean; connection: string } | undefined;
}) {
  return (
    <div className="md-groupmember">
      <Avatar name={member.displayName} color={member.avatarColor} size={28} presence={member.presence} />
      <span className="md-groupmember__body">
        <span className="md-groupmember__name">
          {member.displayName}
          {self ? ' (you)' : ''}
        </span>
        <span className="md-groupmember__meta">
          {owner ? (
            <>
              <Crown size={10} /> Owner
            </>
          ) : member.presence === 'online' ? (
            'Online'
          ) : (
            'Offline'
          )}
        </span>
      </span>
      {inVoice && (self || peer) ? (
        <span className="md-groupmember__voice" data-speaking={self ? false : peer?.speaking}>
          {peer?.muted ? <MicOff size={11} /> : <Mic size={11} />}
        </span>
      ) : null}
    </div>
  );
}
