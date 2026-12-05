import { Plus } from 'lucide-react';
import { useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { colorFor, vars } from '@/lib/model';
import './server.css';

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function ServerRail({ serverId }: { serverId: string }) {
  const servers = useWorkspace((state) => state.servers);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const online = useWorkspace((state) => Boolean(state.profile));

  return (
    <nav className="md-serverrail" aria-label="Servers">
      <button
        type="button"
        className="md-serverrail__home"
        aria-label="All servers"
        title="All servers"
        onClick={() => navigate({ kind: 'servers' })}
      >
        <span aria-hidden="true">M</span>
      </button>
      <div className="md-serverrail__list">
        {servers.map((server) => (
          <button
            key={server.id}
            type="button"
            className="md-serverrail__tile"
            style={vars({ '--tile-a': colorFor(server.id) })}
            data-active={server.id === serverId}
            aria-label={server.name}
            aria-current={server.id === serverId ? 'page' : undefined}
            title={server.name}
            onClick={() =>
              navigate({
                kind: 'server',
                serverId: server.id,
                channelId: server.channels.find((channel) => channel.kind === 'text')?.id,
              })
            }
          >
            {initials(server.name)}
          </button>
        ))}
      </div>
      {online ? (
        <button
          type="button"
          className="md-serverrail__add"
          aria-label="Create a server"
          title="Create a server"
          onClick={() => openModal('create-server')}
        >
          <Plus size={17} />
        </button>
      ) : null}
    </nav>
  );
}
