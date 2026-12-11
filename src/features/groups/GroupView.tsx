import { useEffect, useState } from 'react';
import {
  Copy,
  Crown,
  Headphones,
  Link2,
  LogOut,
  Mic,
  MicOff,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type { Group, GroupMember } from '@/lib/model';
import { Avatar, Button } from '@/components/ui';
import { ChatThread } from '@/features/chat/ChatThread';
import { ControlPanel } from '@/features/room/ControlPanel';
import { ActiveSession } from '@/features/session/ActiveSession';
import { copyText } from '@/lib/clipboard';
import { useControlRoom } from '@/state/controlRoom';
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
  const joining = useVoiceRoom((state) => state.joining);
  const peers = useVoiceRoom((state) => state.participants);
  const joinVoice = useVoiceRoom((state) => state.join);
  const leaveVoice = useVoiceRoom((state) => state.leave);
  const session = useStreamRoom((state) =>
    state.roomId === group.id ? state.session : null,
  );
  const hosting = useStreamRoom((state) =>
    state.roomId === group.id && state.hosting,
  );
  const enterStreamRoom = useStreamRoom((state) => state.enterRoom);
  const enterControlRoom = useControlRoom((state) => state.enterRoom);
  const online = useNetwork((state) => state.status === 'online');
  const leaveGroup = useWorkspace((state) => state.leaveGroup);
  const createGroupInvite = useWorkspace((state) => state.createGroupInvite);
  const [invite, setInvite] = useState<{ token: string; expiresAt: number } | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);

  const owner = group.ownerId === profile?.id;
  const inVoice = voiceRoomId === group.id;
  const live = Boolean(session);

  // Group Voice uses the same ephemeral media scope as a Room. Entering the
  // group selects that scope; navigating away must not stop a live stream or
  // release a control grant.
  useEffect(() => {
    const stream = useStreamRoom.getState();
    const control = useControlRoom.getState();
    const streamIdle = !stream.hosting && !stream.watching && !stream.session;
    const controlIdle =
      control.local === 'idle' &&
      !control.armed &&
      (!control.session || (!control.session.enabled && !control.session.controller));
    if (stream.roomId === group.id || streamIdle) enterStreamRoom(group.id);
    if (control.roomId === group.id || controlIdle) enterControlRoom(group.id);
  }, [group.id, enterStreamRoom, enterControlRoom]);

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
          {!inVoice && !live ? (
            <Button
              size="sm"
              variant="primary"
              icon={<Headphones size={14} />}
              disabled={!online || joining || Boolean(voiceRoomId)}
              title={
                voiceRoomId
                  ? 'Leave the current call before joining another'
                  : 'Join group voice'
              }
              onClick={() => void join()}
            >
              {joining ? 'Joining…' : 'Join voice'}
            </Button>
          ) : null}
        </div>
      </header>

      <div className="md-groupview__body">
        <div className="md-groupview__main">
          {inVoice || live ? (
            <ActiveSession
              kind="group"
              online={online}
              scope={{
                id: group.id,
                name: group.name,
                inviteCode: null,
                canHost: inVoice,
                hostId: group.ownerId,
              }}
            />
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
