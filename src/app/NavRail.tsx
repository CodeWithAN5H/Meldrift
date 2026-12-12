import {
  Bell,
  Gamepad2,
  House,
  Library,
  MessageSquare,
  Server as ServerIcon,
  Settings as SettingsIcon,
  Users,
} from 'lucide-react';
import { Avatar } from '@/components/ui';
import { useWorkspace } from '@/state/workspace';
import { playUiSound } from '@/lib/audio/uiSounds';
import { useNotifications } from '@/state/notifications';
import { useUi, type View } from '@/state/ui';

interface NavEntry {
  id: string;
  label: string;
  icon: typeof House;
  view: View;
  match: Array<View['kind']>;
}

/* Destination order follows the approved rail. Games stays until its placement
   decision (Stage 8 C9) is approved; Notifications now lands before it. */
const ENTRIES: NavEntry[] = [
  { id: 'home', label: 'Home', icon: House, view: { kind: 'home' }, match: ['home'] },
  {
    id: 'friends',
    label: 'Friends',
    icon: Users,
    view: { kind: 'friends' },
    match: ['friends'],
  },
  {
    id: 'messages',
    label: 'Messages',
    icon: MessageSquare,
    view: { kind: 'messages' },
    match: ['messages'],
  },
  {
    id: 'rooms',
    label: 'Rooms',
    icon: Gamepad2,
    view: { kind: 'rooms' },
    match: ['rooms', 'room'],
  },
  {
    id: 'servers',
    label: 'Servers',
    icon: ServerIcon,
    view: { kind: 'servers' },
    match: ['servers', 'server'],
  },
  {
    id: 'notifications',
    label: 'Notifications',
    icon: Bell,
    view: { kind: 'notifications' },
    match: ['notifications'],
  },
  { id: 'games', label: 'Games', icon: Library, view: { kind: 'games' }, match: ['games'] },
];

export function NavRail() {
  const view = useUi((state) => state.view);
  const navigate = useUi((state) => state.navigate);
  const profile = useWorkspace((state) => state.profile);
  const unread = useNotifications(
    (state) => state.items.filter((item) => !item.read).length,
  );

  const settingsActive = view.kind === 'settings';

  return (
    <div className="md-rail-col">
      <nav className="md-nav" aria-label="Primary navigation">
        {ENTRIES.map((entry) => {
          const active = entry.match.includes(view.kind);
          const Icon = entry.icon;
          return (
            <button
              key={entry.id}
              type="button"
              className="md-nav__item"
              data-active={active}
              aria-label={entry.label}
              aria-current={active ? 'page' : undefined}
              title={entry.label}
              onClick={() => {
                playUiSound('nav');
                navigate(entry.view);
              }}
            >
              <span className="md-nav__glyph">
                <Icon size={18} strokeWidth={1.7} />
              </span>
              {entry.id === 'notifications' && unread > 0 ? (
                <span className="md-nav__badge" aria-label={`${unread} unread`}>
                  {unread > 9 ? '9+' : unread}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="md-rail__foot">
        <button
          type="button"
          className="md-nav__item"
          data-active={settingsActive}
          aria-label="Settings"
          aria-current={settingsActive ? 'page' : undefined}
          title="Settings"
          onClick={() => {
            playUiSound('nav');
            navigate({ kind: 'settings' });
          }}
        >
          <span className="md-nav__glyph">
            <SettingsIcon size={18} strokeWidth={1.7} />
          </span>
        </button>
        {profile ? (
          <Avatar
            name={profile.displayName}
            color={profile.avatarColor}
            size={30}
            presence="online"
          />
        ) : null}
      </div>
    </div>
  );
}
