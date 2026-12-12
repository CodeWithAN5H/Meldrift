import {
  ChevronRight,
  Copy,
  Crown,
  Hash,
  Headphones,
  Settings,
  UserPlus,
  Users,
} from 'lucide-react';
import { useServer, useWorkspace } from '@/state/workspace';
import { useVoiceRoom } from '@/state/voiceRoom';
import { useUi } from '@/state/ui';
import { Avatar, Button } from '@/components/ui';
import { copyText } from '@/lib/clipboard';
import type { ServerMember } from '@/lib/model';
import { clampSidebarWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/lib/stream/presentation';
import { usePanelResize } from '@/features/sidebar/usePanelResize';
import './server.css';

export function ServerContextPanel({ serverId }: { serverId: string }) {
  const server = useServer(serverId);
  const profile = useWorkspace((state) => state.profile);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const width = useWorkspace((state) => state.settings.serverMembersWidth);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const resize = usePanelResize({
    width,
    enabled: true,
    invert: true,
    onWidth: (next) =>
      useWorkspace.setState((state) => ({
        settings: { ...state.settings, serverMembersWidth: next },
      })),
    onCommit: () =>
      void updateSettings({
        serverMembersWidth: useWorkspace.getState().settings.serverMembersWidth,
      }),
  });

  // Only the voice channel this PC is connected to has a known roster. That is
  // truthful, so no other channel claims people we cannot see.
  const voiceChannelIds = (server?.channels ?? [])
    .filter((channel) => channel.kind === 'voice')
    .map((channel) => channel.id);
  const voiceRoomId = useVoiceRoom((state) => state.roomId);
  // The participants object is stable in the store; deriving a new array in
  // the selector would make every render look like a change.
  const voiceParticipants = useVoiceRoom((state) => state.participants);

  if (!server) return null;

  const inVoiceIds = new Set(
    voiceRoomId && voiceChannelIds.includes(voiceRoomId)
      ? Object.values(voiceParticipants).map((person) => person.userId)
      : [],
  );
  const inVoice = server.members.filter((member) => inVoiceIds.has(member.userId));
  const online = server.members.filter(
    (member) => member.presence !== 'offline' && !inVoiceIds.has(member.userId),
  );
  const offline = server.members.filter(
    (member) => member.presence === 'offline' && !inVoiceIds.has(member.userId),
  );
  const owner = server.members.find((member) => member.role === 'owner');

  const invite = async () => {
    const ok = await copyText(server.inviteCode);
    pushToast(ok ? 'Invite code copied' : 'Could not copy the invite code', ok ? 'success' : 'error');
  };

  return (
    <aside className="md-context md-server-context" aria-label="Server details">
      <section className="md-server-context__head">
        <span className="md-server-context__label">
          <Users size={13} /> Members <span>{server.members.length}</span>
        </span>
        <span className="md-server-context__actions">
          <button
            type="button"
            className="md-server-context__settings"
            aria-label="Server settings"
            title="Server settings"
            onClick={() => openModal('server-settings', { serverId })}
          >
            <Settings size={15} />
          </button>
          <button
            type="button"
            className="md-server-context__settings"
            aria-label="Collapse the members panel"
            title="Collapse the members panel"
            onClick={() => void updateSettings({ serverMembersCollapsed: true })}
          >
            <ChevronRight size={15} />
          </button>
        </span>
      </section>

      <div className="md-server-context__scroll">
        {inVoice.length > 0 ? (
          <section className="md-server-members md-server-members--voice">
            <p className="md-server-members__label">
              <Headphones size={11} aria-hidden="true" /> In voice — {inVoice.length}
            </p>
            {inVoice.map((member) => (
              <MemberRow key={member.userId} member={member} selfId={profile?.id} inVoice />
            ))}
          </section>
        ) : null}
        <MemberGroup label="Online" members={online} selfId={profile?.id} />
        <MemberGroup label="Offline" members={offline} selfId={profile?.id} />
      </div>

      <footer className="md-server-context__foot">
        <Button size="sm" icon={<UserPlus size={14} />} onClick={() => void invite()}>
          Invite
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={<Copy size={14} />}
          onClick={() => void copyText(server.inviteCode)}
        >
          {server.inviteCode}
        </Button>
        {owner ? <p className="md-server-context__owner">Owned by {owner.displayName}</p> : null}
      </footer>

      <span
        className="md-server-context__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the members panel"
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        tabIndex={0}
        onMouseDown={resize}
        onDoubleClick={() => void updateSettings({ serverMembersWidth: 232 })}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowLeft' ? 16 : -16;
          void updateSettings({
            serverMembersWidth: clampSidebarWidth(
              useWorkspace.getState().settings.serverMembersWidth + delta,
            ),
          });
        }}
      />
    </aside>
  );
}

function MemberRow({
  member,
  selfId,
  inVoice,
}: {
  member: ServerMember;
  selfId?: string;
  inVoice?: boolean;
}) {
  return (
    <div className="md-server-member" data-self={member.userId === selfId}>
      <Avatar
        name={member.displayName}
        color={member.avatarColor}
        size={26}
        presence={member.presence}
      />
      <div className="md-server-member__body">
        <span className="md-server-member__name">
          {member.displayName}
          {member.role === 'owner' ? <Crown size={11} aria-label="Server owner" /> : null}
        </span>
        <span className="md-server-member__status">
          {member.role === 'owner' ? 'Owner' : 'Member'}
          <Hash size={10} aria-hidden="true" />
          {inVoice ? 'In voice' : member.presence === 'offline' ? 'Offline' : member.presence}
        </span>
      </div>
    </div>
  );
}

function MemberGroup({
  label,
  members,
  selfId,
}: {
  label: string;
  members: ServerMember[];
  selfId?: string;
}) {
  if (members.length === 0) return null;
  return (
    <section className="md-server-members">
      <p className="md-server-members__label">
        {label} — {members.length}
      </p>
      {members.map((member) => (
        <MemberRow key={member.userId} member={member} selfId={selfId} />
      ))}
    </section>
  );
}
