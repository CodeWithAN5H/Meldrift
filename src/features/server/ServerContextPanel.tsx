import { Copy, Crown, Hash, Settings, UserPlus, Users } from 'lucide-react';
import { useServer, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { Avatar, Button } from '@/components/ui';
import { copyText } from '@/lib/clipboard';
import type { ServerMember } from '@/lib/model';
import './server.css';

export function ServerContextPanel({ serverId }: { serverId: string }) {
  const server = useServer(serverId);
  const profile = useWorkspace((state) => state.profile);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);

  if (!server) return null;

  const online = server.members.filter((member) => member.presence !== 'offline');
  const offline = server.members.filter((member) => member.presence === 'offline');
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
        <button
          type="button"
          className="md-server-context__settings"
          aria-label="Server settings"
          title="Server settings"
          onClick={() => openModal('server-settings', { serverId })}
        >
          <Settings size={15} />
        </button>
      </section>

      <div className="md-server-context__scroll">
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
    </aside>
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
        <div key={member.userId} className="md-server-member" data-self={member.userId === selfId}>
          <Avatar
            name={member.displayName}
            color={member.avatarColor}
            size={26}
            presence={member.presence}
          />
          <div className="md-server-member__body">
            <span className="md-server-member__name">
              {member.displayName}
              {member.role === 'owner' ? (
                <Crown size={11} aria-label="Server owner" />
              ) : null}
            </span>
            <span className="md-server-member__status">
              {member.role === 'owner' ? 'Owner' : 'Member'}
              <Hash size={10} aria-hidden="true" />
              {member.presence === 'offline' ? 'Offline' : member.presence}
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}
