import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ChevronRight, Minus, Search, Square, Copy, X } from 'lucide-react';
import { isTauri } from '@/lib/ipc';
import { useUi, type View } from '@/state/ui';
import { useWorkspace } from '@/state/workspace';
import { Kbd } from '@/components/ui';
import { MeldriftMark } from '@/icons/MeldriftMark';

/* Windows chrome: our own drag strip, our own caption buttons. The native
   frame is disabled in tauri.conf.json so the app keeps one continuous
   obsidian surface, with the mark at the left, a command search in the middle
   and the caption controls at the right. */

export function TitleBar() {
  const [maximized, setMaximized] = useState(false);
  const setSearchOpen = useUi((state) => state.setSearchOpen);
  const view = useUi((state) => state.view);

  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win.isMaximized().then(setMaximized).catch(() => undefined);
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => undefined);
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);
    return () => unlisten?.();
  }, []);

  const call = (action: 'minimize' | 'toggleMaximize' | 'close') => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    void win[action]().catch(() => undefined);
  };

  return (
    <header className="md-titlebar" data-tauri-drag-region>
      <div className="md-titlebar__left" data-tauri-drag-region>
        <MeldriftMark size={22} />
        <span className="md-titlebar__word">Meldrift</span>
        <Breadcrumb view={view} />
      </div>

      <button
        type="button"
        className="md-search"
        aria-label="Search messages, people and rooms"
        onClick={() => setSearchOpen(true)}
      >
        <Search size={15} className="md-search__icon" />
        <span className="md-search__placeholder">Search anything...</span>
        <span className="md-search__kbd">
          <Kbd>Ctrl</Kbd>
          <Kbd>F</Kbd>
        </span>
      </button>

      <div className="md-titlebar__right" data-tauri-drag-region>
        <div className="md-caption">
          <button
            type="button"
            className="md-caption__btn"
            aria-label="Minimize"
            onClick={() => call('minimize')}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="md-caption__btn"
            aria-label={maximized ? 'Restore' : 'Maximize'}
            onClick={() => call('toggleMaximize')}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {maximized ? <Copy size={12.5} /> : <Square size={12.5} />}
          </button>
          <button
            type="button"
            className="md-caption__btn md-caption__btn--close"
            aria-label="Close"
            onClick={() => call('close')}
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </header>
  );
}

/* A short trail, only inside a live room or a server channel. */
function Breadcrumb({ view }: { view: View }) {
  const room = useWorkspace((state) =>
    view.kind === 'room' ? state.rooms.find((item) => item.id === view.roomId) ?? null : null,
  );
  const server = useWorkspace((state) =>
    view.kind === 'server'
      ? state.servers.find((item) => item.id === view.serverId) ?? null
      : null,
  );

  if (view.kind === 'room' && room) {
    return (
      <span className="md-crumb">
        <ChevronRight size={12} aria-hidden="true" />
        <span>Rooms</span>
        <ChevronRight size={12} aria-hidden="true" />
        <span className="md-crumb__leaf">{room.name}</span>
      </span>
    );
  }
  if (view.kind === 'server' && server) {
    const channel = server.channels.find((item) => item.id === view.channelId);
    return (
      <span className="md-crumb">
        <ChevronRight size={12} aria-hidden="true" />
        <span>{server.name}</span>
        {channel ? (
          <>
            <ChevronRight size={12} aria-hidden="true" />
            <span className="md-crumb__leaf">
              {channel.kind === 'text' ? '#' : ''}
              {channel.name}
            </span>
          </>
        ) : null}
      </span>
    );
  }
  return null;
}
