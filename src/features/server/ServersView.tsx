import { Plus, Server, UserPlus } from 'lucide-react';
import { selectServers, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { useNetwork } from '@/state/network';
import { Button, EmptyState } from '@/components/ui';
import { colorFor, vars } from '@/lib/model';
import '../room/room.css';
import './server.css';

export function ServersView() {
  const servers = useWorkspace(selectServers);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const online = useNetwork((state) => state.status === 'online');

  return (
    <div className="md-page">
      <header className="md-page__head">
        <div>
          <h1 className="md-page__title">Servers</h1>
          <p className="md-page__sub">
            Persistent communities with text and voice channels. Separate from temporary rooms.
          </p>
        </div>
        <div className="md-page__actions">
          <Button
            size="sm"
            icon={<UserPlus size={14} />}
            disabled={!online}
            onClick={() => openModal('join-server')}
          >
            Join
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={14} />}
            disabled={!online}
            onClick={() => openModal('create-server')}
          >
            Create server
          </Button>
        </div>
      </header>

      {servers.length === 0 ? (
        <div className="md-card">
          <EmptyState
            icon={<Server size={20} />}
            title={online ? 'No servers yet' : 'Sign in to use servers'}
            text={
              online
                ? 'Create a community or join one with a seven-character invite code.'
                : 'Servers are account-backed and stay online. Rooms remain available for temporary sessions.'
            }
            action={
              online ? (
                <Button variant="primary" onClick={() => openModal('create-server')}>
                  Create your first server
                </Button>
              ) : (
                <Button onClick={() => navigate({ kind: 'settings', section: 'account' })}>
                  Open account settings
                </Button>
              )
            }
          />
        </div>
      ) : (
        <div className="md-server-grid">
          {servers.map((server) => {
            const text = server.channels.filter((channel) => channel.kind === 'text');
            const unread = text.reduce((sum, channel) => sum + channel.unreadCount, 0);
            return (
              <button
                key={server.id}
                type="button"
                className="md-server-card"
                onClick={() =>
                  navigate({
                    kind: 'server',
                    serverId: server.id,
                    channelId: text[0]?.id,
                  })
                }
              >
                <span
                  className="md-server-card__tile"
                  style={vars({ '--tile-a': colorFor(server.id) })}
                  aria-hidden="true"
                >
                  {server.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="md-server-card__body">
                  <strong>{server.name}</strong>
                  <span>
                    {server.members.length} {server.members.length === 1 ? 'member' : 'members'}
                    <span aria-hidden="true"> · </span>
                    {server.channels.length} channels
                  </span>
                </span>
                {unread > 0 ? <span className="md-server-card__unread">{unread}</span> : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
