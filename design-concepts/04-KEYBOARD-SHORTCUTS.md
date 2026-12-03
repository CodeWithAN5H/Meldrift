# Keyboard shortcuts — Obsidian Quiet

Global shortcuts are registered by the Rust side (Tauri) and must work while the
window is focused. In-app shortcuts are handled by React and never fire while a text
field owns the key, unless noted. Shortcuts are single-press; there are no chords
longer than three keys and no shortcut that requires the mouse.

`Ctrl` means Control on Windows; `Meta` is not used. `←/→/↑/↓` are arrows.

## Global (work anywhere in the window)

| Shortcut | Action | Notes |
| --- | --- | --- |
| `Ctrl K` | Command palette | Opens with the query focused; a second press closes |
| `Ctrl Shift M` | Mute / unmute microphone | Only while in a voice session; otherwise disabled with a tooltip |
| `Ctrl D` | Deafen / undeafen | Deafening also mutes; undeafen restores the previous mute state |
| `Ctrl ,` | Settings | Opens the last settings category |
| `F11` | Fullscreen toggle | Window state only; remembered next launch |
| `Esc` | Back / close | One order: menu/popover, then focused dialog, then history pop. In a composer the first press only clears a non-empty draft. Never leaves voice, ends a stream or stops remote control |
| `Ctrl F` | Search in the current screen | Chat search, settings search, palette scope |
| `Ctrl N`? — not assigned | — | There is no “new message” shortcut; opening a DM is explicit |
| `Alt ←` / `Alt →` | Previous / next window tab | Cycles open window tabs |
| `Ctrl 1`…`Ctrl 9` | Jump to rail destination 1–9 | Fixed positions: 1 Home, 2 Friends, 3 Messages, 4 Rooms, 5 Notifications, 6 Settings, 7+ server tiles in list order. Games is **not** a rail destination. Keys beyond the available destinations do nothing |
| `Ctrl Shift S` | Toggle sidebar | Collapses to the icon strip |
| `Ctrl Shift P` | Toggle context panel | Members / profile / chat panel |
| `Ctrl Shift A`? — not assigned | — | No “add friend” global shortcut; it is a screen action |
| `Ctrl L`? — not assigned | — | No URL bar; the app is not a browser |

Push-to-talk is a user setting with a single key (default `V`, configurable, never
`Ctrl`+letter and never a system key). While push-to-talk is active, the microphone
is muted until the key is held; releasing returns to muted. The shortcut is shown in
Settings → Voice.

## Navigation

| Context | Keys |
| --- | --- |
| Rail and sidebar lists | `Tab`/`Shift Tab` moves; `Enter`/`Space` activates |
| Window tabs (proposed; not implemented) | `Alt ←/→`; `Ctrl W` closes the active window tab (never closes the last one silently; a confirmation appears when a stream or call runs in it) |
| Menus and popovers | `↑/↓` move, `Enter` activates, `Esc` closes and returns focus |
| Dialogs | `Tab` cycles inside, `Shift Tab` reverses, `Esc` cancels, `Enter` activates the focused button |
| Settings categories | `↑/↓` moves, `Enter` opens |
| Segmented controls / radios | Arrows move, `Home`/`End` jump to ends |
| Members and channel lists | Arrows move between rows, `Enter` opens, `Shift F10` opens the row context menu |

## Chat and messages

| Shortcut | Action |
| --- | --- |
| `Enter` | Send message |
| `Shift Enter` | Insert a new line |
| `Up` (empty composer) | Edit the last sent message (Meldrift keeps this if the backend supports edit; otherwise it is not assigned — the prototype shows it disabled) |
| `Esc` | Clear the composer, then leave the conversation |
| `Ctrl F` | Search the conversation |
| `Alt ↑`/`Alt ↓` | Jump to the previous / next unread message in the conversation |
| `Shift Esc` | Mark all read in the current channel |

`Up` to edit is only bound if the current application supports message edit; the
`README`/`STATUS` do not mention editing, so it is listed as **unresolved** in §08
and is not bound in the prototype.

## Voice

| Shortcut | Action |
| --- | --- |
| `Ctrl Shift M` | Mute / unmute (only in voice) |
| `Ctrl D` | Deafen / undeafen (only in voice) |
| Push-to-talk key | Hold to transmit |
| `Esc` | Does **not** leave voice |
| Leave | Button in the voice dock only (no shortcut, to prevent accidents) |
| `Ctrl Shift V`? — not assigned | Joining voice is always explicit from a channel |

## Streaming

| Shortcut | Action |
| --- | --- |
| `Esc` | Closes the pre-flight or the pop-out when nothing is live; while live it only closes menus |
| Stop stream | Button only; it is destructive and confirms when viewers are present |
| `Ctrl Shift F`? — not assigned | — |
| Pop-out (proposed; second window not implemented) | Button in the stage bar (`04-RESPONSIVE.md` §7 for its behaviour) |

## Remote control

| Shortcut | Action |
| --- | --- |
| `Ctrl Alt F12` | Emergency stop (host and controller) |
| Stop | Button in the remote bar |
| `Esc` | Does not stop control; it is only for closing menus |

The emergency-stop shortcut is the only chord longer than three keys (`Ctrl Alt F12`)
and exists because a held key can otherwise make the mouse unusable. It is always
documented on screen while a remote session is active.

## Shortcuts that deliberately do not exist

- No shortcut sends a friend request, joins a voice channel, starts a stream, grants
  remote control or deletes anything. Those are explicit actions with dialogs.
- No shortcut toggles notification DND without confirmation? DND toggles from its chip
  (a click), not a global key.
- No shortcut records audio or video (recording is not in the initial release).
- No shortcut changes voice device, screen source or stream quality (settings only).

Esc has one order everywhere: close an open menu/popover, cancel the focused
dialog, clear a non-empty composer, then pop history. It never leaves voice, ends
a stream or revokes remote control. Window snapping with `Win`+arrows is handled
by Windows; the app does not override it.

## Focus rules

1. Focus always follows the visual order.
2. A shortcut that opens a surface moves focus into it and returns focus on close.
3. A shortcut never fires while the focused control uses the key (e.g. `Esc` in a
   field clears the field first; a double press closes the screen).
4. Focus is visible at all times; nothing hides the ring.
5. When a panel collapses, focus moves to the control that opened it.
6. Focus is never trapped; `Esc` always has an exit.
7. Window shortcuts do not work while a modal in another window tab owns focus.

## Discoverability

- Settings shows this list under Settings → Shortcuts (searchable).
- Every tooltip on a control that has a shortcut includes the keycap chips.
- The command palette lists every command with its shortcut.
