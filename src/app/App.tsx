import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useWorkspace } from '@/state/workspace';
import { useNetwork } from '@/state/network';
import { useSignaling } from '@/state/signaling';
import { useUi, viewKey, type View } from '@/state/ui';
import { useSessionLock } from '@/state/sessionLock';
import { useVoice } from '@/state/voice';
import { useVoiceRoom } from '@/state/voiceRoom';
import { isTauri } from '@/lib/ipc';
import { MeldriftMark } from '@/icons/MeldriftMark';
import { Spinner } from '@/components/ui';
import { TitleBar } from './TitleBar';
import { SessionLockBanner } from './SessionLockBanner';
import { useSessionLockBridge } from './useSessionLockBridge';
import { useUiSoundBridge } from './useUiSoundBridge';
import { useTrayHint } from './useTrayHint';
import { ToastHost } from './ToastHost';
import { NavRail } from './NavRail';
import { RoomSidebar } from '@/features/sidebar/RoomSidebar';
import { ContextPanel } from '@/features/room/ContextPanel';
import { SessionDock } from '@/features/session/SessionDock';
import { HomeView } from '@/features/home/HomeView';
import { FriendsView } from '@/features/friends/FriendsView';
import { MessagesView } from '@/features/messages/MessagesView';
import { RoomsView } from '@/features/rooms/RoomsView';
import { NotificationsView } from '@/features/notifications/NotificationsView';
import { GamesView } from '@/features/games/GamesView';
import { SettingsView } from '@/features/settings/SettingsView';
import { RoomView } from '@/features/room/RoomView';
import { ServersView } from '@/features/server/ServersView';
import { ServerView } from '@/features/server/ServerView';
import { ServerSidebar } from '@/features/server/ServerSidebar';
import { ServerRail } from '@/features/server/ServerRail';
import { ServerContextPanel } from '@/features/server/ServerContextPanel';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { BootIntro } from '@/features/boot/BootIntro';
import { ModalHost } from '@/features/modals/ModalHost';
import { CommandPalette } from '@/features/palette/CommandPalette';
import { SearchOverlay } from '@/features/search/SearchOverlay';
import './App.css';

export function App() {
  const ready = useWorkspace((state) => state.ready);
  const bootError = useWorkspace((state) => state.bootError);
  const profile = useWorkspace((state) => state.profile);
  const init = useWorkspace((state) => state.init);
  const initNetwork = useNetwork((state) => state.initialize);
  const initSignaling = useSignaling((state) => state.init);
  const booted = useRef(false);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    // Local data first, then the signaling service, then the stored session.
    // Local mode must have a live, health-checked server before account
    // controls unlock; remote mode must never be replaced by localhost.
    void (async () => {
      await init();
      try {
        await initSignaling();
      } catch {
        // The Account screen surfaces the startup failure and offers a retry.
      }
      await initNetwork();
    })();
  }, [init, initNetwork, initSignaling]);

  useGlobalShortcuts();
  usePushToTalk();
  useSessionLockBridge();
  useUiSoundBridge();
  useTrayHint();

  let content;
  if (!ready) content = <Splash />;
  else if (bootError) content = <BootError message={bootError} onRetry={() => void init()} />;
  else if (!profile) content = <Onboarding />;
  else content = <Shell />;

  return (
    <>
      {content}
      {/* Sits above the first screen and fades away once the app is ready. */}
      <BootIntro ready={ready || Boolean(bootError)} />
    </>
  );
}

/* Below this width the expanded sidebar would push the workspace under the
   764px contract, so it collapses to the icon strip automatically. The choice
   is not persisted: widening the window restores the user's own setting. */
const COMPACT_SIDEBAR_MAX = 1099;

function useCompactSidebar(): boolean {
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= COMPACT_SIDEBAR_MAX,
  );

  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth <= COMPACT_SIDEBAR_MAX);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return compact;
}

function Shell() {
  const view = useUi((state) => state.view);
  const lockBanner = useSessionLock(
    (state) =>
      state.locked ||
      state.recovery ||
      state.monitoring === 'starting' ||
      state.monitoring === 'unavailable',
  );
  const contextOpen = useUi((state) => state.contextOpen);
  const sidebarCollapsed = useWorkspace((state) => state.settings.sidebarCollapsed);
  const sidebarWidth = useWorkspace((state) => state.settings.sidebarWidth);
  const serverSidebarCollapsed = useWorkspace(
    (state) => state.settings.serverSidebarCollapsed,
  );
  const serverSidebarWidth = useWorkspace((state) => state.settings.serverSidebarWidth);
  const serverMembersWidth = useWorkspace((state) => state.settings.serverMembersWidth);
  const serverMembersCollapsed = useWorkspace(
    (state) => state.settings.serverMembersCollapsed,
  );
  const compact = useCompactSidebar();
  const collapsed = sidebarCollapsed || compact;
  const serverCollapsed = serverSidebarCollapsed || compact;
  // Each screen owns its left panel: Rooms and the conversation screens use
  // their reference browse rails, while only a live room and the library use
  // the shared room sidebar.
  const sidebarVisible = view.kind === 'room' || view.kind === 'games' || view.kind === 'server';
  const serverView = view.kind === 'server' ? view : null;
  const showContext =
    view.kind === 'server'
      ? contextOpen && !serverMembersCollapsed
      : view.kind === 'room' && contextOpen;

  return (
    <div className="md-shell" data-lockbanner={lockBanner ? 'true' : 'false'}>
      <NavRail />
      <TitleBar />
      <SessionLockBanner />
      <div
        className="md-body"
        data-context={showContext ? 'true' : 'false'}
        data-sidebar={!sidebarVisible ? 'hidden' : collapsed ? 'collapsed' : 'expanded'}
        data-server={serverView ? 'true' : 'false'}
        style={
          {
            '--sidebar-w': `${collapsed ? 44 : sidebarWidth}px`,
            // Server channel and member panels are independent. Neither uses
            // the temporary Room sidebar's collapsed width.
            '--server-sidebar-w': `${serverCollapsed ? 44 : serverSidebarWidth}px`,
            '--server-members-w': `${serverMembersWidth}px`,
          } as CSSProperties
        }
      >
        {serverView ? <ServerRail serverId={serverView.serverId} /> : null}
        {serverView ? (
          <ServerSidebar
            serverId={serverView.serverId}
            channelId={serverView.channelId}
            collapsed={serverCollapsed}
            narrow={compact}
          />
        ) : sidebarVisible ? (
          <RoomSidebar compact={compact} />
        ) : null}
        <main className="md-workspace" aria-label="Workspace">
          {/* Keyed wrapper: screens crossfade and rise without remounting
              the persistent media sessions that live outside this grid. */}
          <div className="md-view" key={viewKey(view)}>
            <WorkspaceView view={view} />
          </div>
        </main>
        {view.kind === 'room' && contextOpen ? <ContextPanel roomId={view.roomId} /> : null}
        {serverView && showContext ? (
          <ServerContextPanel serverId={serverView.serverId} />
        ) : null}
      </div>
      <SessionDock view={view} />
      <ModalHost />
      <CommandPalette />
      <SearchOverlay />
      <ToastHost />
    </div>
  );
}

function WorkspaceView({ view }: { view: View }) {
  switch (view.kind) {
    case 'home':
      return <HomeView />;
    case 'friends':
      return <FriendsView friendId={view.friendId ?? null} />;
    case 'messages':
      return <MessagesView friendId={view.friendId ?? null} groupId={view.groupId ?? null} />;
    case 'rooms':
      return <RoomsView />;
    case 'servers':
      return <ServersView />;
    case 'server':
      return <ServerView serverId={view.serverId} channelId={view.channelId} />;
    case 'notifications':
      return <NotificationsView />;
    case 'games':
      return <GamesView />;
    case 'settings':
      return <SettingsView section={view.section} />;
    case 'room':
      return <RoomView roomId={view.roomId} />;
    default:
      return <HomeView />;
  }
}

function Splash() {
  return (
    <div className="md-splash">
      <div className="md-splash__glow" aria-hidden="true" />
      <MeldriftMark size={44} />
      <p className="md-splash__word">Meldrift</p>
      <Spinner size={14} label="Starting Meldrift" />
    </div>
  );
}

function BootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="md-splash">
      <div className="md-splash__glow" aria-hidden="true" />
      <MeldriftMark size={40} />
      <p className="md-splash__word">Meldrift could not start</p>
      <p className="md-splash__text">{message}</p>
      <button type="button" className="md-btn md-btn--primary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/* ---- Global shortcuts -------------------------------------------------- */

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const ui = useUi.getState();
      const mod = event.ctrlKey || event.metaKey;

      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        ui.setSearchOpen(false);
        ui.setPaletteOpen(!ui.paletteOpen);
        return;
      }
      if (mod && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        ui.setPaletteOpen(false);
        ui.setSearchOpen(true);
        return;
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault();
        const room = useVoiceRoom.getState();
        if (room.roomId) {
          room.toggleMuted();
          ui.pushToast(room.muted ? 'Microphone muted' : 'Microphone unmuted');
          return;
        }
        const voice = useVoice.getState();
        voice.setMicEnabled(!voice.micEnabled);
        ui.pushToast(voice.micEnabled ? 'Microphone muted' : 'Microphone unmuted');
        return;
      }
      if (mod && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        const room = useVoiceRoom.getState();
        if (room.roomId) {
          room.toggleDeafened();
          return;
        }
        const voice = useVoice.getState();
        voice.setDeafened(!voice.deafened);
        return;
      }
      if (event.key === 'F11') {
        event.preventDefault();
        if (isTauri()) {
          const win = getCurrentWindow();
          void win.isFullscreen().then((full) => win.setFullscreen(!full));
        }
        return;
      }
      if (event.key === 'Escape') {
        if (ui.modal) {
          ui.closeModal();
        } else if (ui.paletteOpen) {
          ui.setPaletteOpen(false);
        } else if (ui.searchOpen) {
          ui.setSearchOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Push-to-talk: the microphone is only live while the bound key is held. */
function usePushToTalk() {
  const pushToTalk = useWorkspace((state) => state.settings.pushToTalk);
  const pushToTalkKey = useWorkspace((state) => state.settings.pushToTalkKey);
  const micEnabled = useVoice((state) => state.micEnabled);
  const held = useVoice((state) => state.pushToTalkHeld);
  const setHeld = useVoice((state) => state.setPushToTalkHeld);

  useEffect(() => {
    if (!pushToTalk) {
      setHeld(false);
      return;
    }
    const matches = (event: KeyboardEvent) =>
      event.key.length === 1 && event.key.toUpperCase() === pushToTalkKey.toUpperCase();
    const onDown = (event: KeyboardEvent) => {
      if (matches(event) && !event.repeat) setHeld(true);
    };
    const onUp = (event: KeyboardEvent) => {
      if (matches(event)) setHeld(false);
    };
    const onBlur = () => setHeld(false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [pushToTalk, pushToTalkKey, setHeld]);

  useEffect(() => {
    const live = micEnabled && (!pushToTalk || held);
    // Routes through the voice store so peers and the server learn about the
    // change, not just the local audio graph.
    useVoiceRoom.getState().applyTransmit(live);
  }, [micEnabled, held, pushToTalk]);
}
