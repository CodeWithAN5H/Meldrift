import { ChevronLeft, ChevronRight, Hash, Headphones, Plus, UserPlus } from 'lucide-react';
import { useServer, useWorkspace } from '@/state/workspace';
import { useUi } from '@/state/ui';
import { useVoiceRoom } from '@/state/voiceRoom';
import { colorFor, vars, type ChannelKind } from '@/lib/model';
import { clampSidebarWidth, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/lib/stream/presentation';
import { copyText } from '@/lib/clipboard';
import { usePanelResize } from '@/features/sidebar/usePanelResize';
import './server.css';

export function ServerSidebar({
  serverId,
  channelId,
  collapsed,
  narrow,
}: {
  serverId: string;
  channelId?: string;
  collapsed: boolean;
  narrow: boolean;
}) {
  const server = useServer(serverId);
  const navigate = useUi((state) => state.navigate);
  const openModal = useUi((state) => state.openModal);
  const pushToast = useUi((state) => state.pushToast);
  const voiceRoomId = useVoiceRoom((state) => state.roomId);
  const profile = useWorkspace((state) => state.profile);
  const width = useWorkspace((state) => state.settings.serverSidebarWidth);
  const updateSettings = useWorkspace((state) => state.updateSettings);
  const resize = usePanelResize({
    width,
    enabled: !collapsed,
    onWidth: (next) =>
      useWorkspace.setState((state) => ({
        settings: { ...state.settings, serverSidebarWidth: next },
      })),
    onCommit: () =>
      void updateSettings({
        serverSidebarWidth: useWorkspace.getState().settings.serverSidebarWidth,
      }),
  });

  if (!server) return null;

  const text = server.channels.filter((channel) => channel.kind === 'text');
  const voice = server.channels.filter((channel) => channel.kind === 'voice');
  const inVoice = voiceRoomId !== null && voice.some((channel) => channel.id === voiceRoomId);

  const create = (kind: ChannelKind) => openModal('create-channel', { serverId, kind });

  const invite = async () => {
    const ok = await copyText(server.inviteCode);
    pushToast(ok ? `Invite code ${server.inviteCode} copied` : 'Could not copy the invite code', ok ? 'success' : 'error');
  };

  if (collapsed) {
    return (
      <aside className="md-server-side md-server-side--compact" aria-label={`${server.name} channels`}>
        {!narrow ? (
          <button
            type="button"
            className="md-server-side__expand"
            aria-label="Expand the channel panel"
            title="Expand the channel panel"
            onClick={() => void updateSettings({ serverSidebarCollapsed: false })}
          >
            <ChevronRight size={15} />
          </button>
        ) : null}
        {text.map((channel) => (
          <button
            key={channel.id}
            type="button"
            className="md-server-side__icon"
            data-active={channel.id === channelId}
            aria-label={`#${channel.name}`}
            title={`#${channel.name}`}
            onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
          >
            <Hash size={16} />
            {channel.unreadCount > 0 ? <span className="md-server-side__dot" /> : null}
          </button>
        ))}
        {voice.map((channel) => (
          <button
            key={channel.id}
            type="button"
            className="md-server-side__icon"
            data-active={channel.id === channelId}
            data-live={voiceRoomId === channel.id}
            aria-label={channel.name}
            title={channel.name}
            onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
          >
            <Headphones size={16} />
          </button>
        ))}
      </aside>
    );
  }

  return (
    <aside className="md-server-side" aria-label={`${server.name} channels`}>
      <header className="md-server-side__head">
        <span
          className="md-server-side__tile"
          style={vars({ '--tile-a': colorFor(server.id) })}
          aria-hidden="true"
        >
          {server.name.slice(0, 1).toUpperCase()}
        </span>
        <div className="md-server-side__title">
          <strong>{server.name}</strong>
          <span>
            {server.members.length} {server.members.length === 1 ? 'member' : 'members'}
          </span>
        </div>
        <button
          type="button"
          className="md-server-side__collapse"
          aria-label="Collapse the channel panel"
          title="Collapse the channel panel"
          onClick={() => void updateSettings({ serverSidebarCollapsed: true })}
        >
          <ChevronLeft size={15} />
        </button>
      </header>

      <div className="md-server-side__scroll">
        <section className="md-server-group">
          <header className="md-server-group__head">
            <span>Text channels</span>
            {server.isOwner ? (
              <button
                type="button"
                className="md-server-group__add"
                aria-label="Create text channel"
                title="Create text channel"
                onClick={() => create('text')}
              >
                <Plus size={14} />
              </button>
            ) : null}
          </header>
          {text.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className="md-server-channel"
              data-active={channel.id === channelId}
              onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
            >
              <Hash size={15} />
              <span className="md-server-channel__name">{channel.name}</span>
              {channel.unreadCount > 0 ? (
                <span
                  className="md-server-channel__unread"
                  aria-label={`${channel.unreadCount} unread`}
                >
                  {channel.unreadCount > 9 ? '9+' : channel.unreadCount}
                </span>
              ) : null}
            </button>
          ))}
        </section>

        <section className="md-server-group">
          <header className="md-server-group__head">
            <span>Voice channels</span>
            {server.isOwner ? (
              <button
                type="button"
                className="md-server-group__add"
                aria-label="Create voice channel"
                title="Create voice channel"
                onClick={() => create('voice')}
              >
                <Plus size={14} />
              </button>
            ) : null}
          </header>
          {voice.map((channel) => (
            <button
              key={channel.id}
              type="button"
              className="md-server-channel"
              data-active={channel.id === channelId}
              data-live={voiceRoomId === channel.id}
              onClick={() => navigate({ kind: 'server', serverId, channelId: channel.id })}
            >
              <Headphones size={15} />
              <span className="md-server-channel__name">{channel.name}</span>
              {voiceRoomId === channel.id ? <span className="md-server-channel__live">You</span> : null}
            </button>
          ))}
        </section>
      </div>

      <footer className="md-server-side__foot">
        {inVoice ? <p className="md-server-side__voice">Voice connected</p> : null}
        <button type="button" className="md-server-side__invite" onClick={() => void invite()}>
          <UserPlus size={15} />
          Invite people
        </button>
        {profile ? (
          <p className="md-server-side__you">
            <span className="md-server-side__status" /> {profile.displayName}
          </p>
        ) : null}
      </footer>

      <span
        className="md-server-side__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the channel panel"
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        tabIndex={0}
        onMouseDown={resize}
        onDoubleClick={() => void updateSettings({ serverSidebarWidth: 232 })}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowLeft' ? -16 : 16;
          void updateSettings({
            serverSidebarWidth: clampSidebarWidth(
              useWorkspace.getState().settings.serverSidebarWidth + delta,
            ),
          });
        }}
      />
    </aside>
  );
}
