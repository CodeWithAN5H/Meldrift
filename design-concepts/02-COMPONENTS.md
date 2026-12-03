# Meldrift component library — Obsidian Quiet

All values come from `01-DESIGN-SYSTEM.md`. A component may not invent a colour,
size, radius or timing. “State” means a visual state; every interactive component
also has a keyboard state and an accessible name.

Contents: 1 Buttons · 2 Icon buttons · 3 Fields · 4 Search · 5 Text areas ·
6 Toggles · 7 Checkboxes · 8 Radios · 9 Sliders · 10 Segmented control ·
11 Navigation rail · 12 Navigation item · 13 Tabs · 14 Server tiles ·
15 Context menu · 16 Menus and popovers · 17 Cards · 18 Panels and sidebars ·
19 Avatars and presence · 20 Message rows · 21 Attachments · 22 Member lists ·
23 Channel lists · 24 Voice and streaming controls · 25 Dialogs ·
26 Toasts · 27 Tooltips · 28 Loading, empty, error and offline · 29 Rows and
lists (shared rules).

---

## 1. Buttons

**Anatomy** — optional leading icon (14px), label, optional trailing icon.
Content is centred; the label truncates; the button never wraps.

| Size | Height | Padding | Font | Radius | Use |
| --- | --- | --- | --- | --- | --- |
| `sm` | 26px | 0 9px | `--type-small` 11.5 | 6px | Inline actions in rows |
| `md` | 32px | 0 12px | `--type-secondary` 12.5 | 8px | Default action |
| `lg` | 42px | 0 16px | `--type-secondary` | 10px | Page-level primary action |

**Variants**

| Variant | Rest | Hover | Pressed | Disabled |
| --- | --- | --- | --- | --- |
| Primary | accent wash fill, accent-line border, `--text-on-accent`? no — `#dde9ee` text | accent-wash-strong, border `#34505d` | `#20252c`-family accent wash deeper | opacity .42 |
| Secondary | transparent, `--line` border, `--text-secondary` | `--surface-raised`, `--line-strong`, `--text-primary` | `--surface-raised-2` | opacity .42 |
| Ghost | transparent, no border, `--text-secondary` | `--surface-raised`, `--text-primary` | `--surface-raised-2` | opacity .42 |
| Danger | transparent, `#3d2925` border, `#d6a29b` text | `#291c18` fill, `#4c322b` border | `#33211d` | opacity .42 |
| Danger filled (irreversible only) | `#5a2b26` fill, `#e7c3bc` text | `#66332c` | `#4a241f` | opacity .42 |

**States** — hover 140ms, pressed 110ms, focus `:focus-visible` ring. Loading
replaces content with a 12px spinner and keeps the label (“Sending”). A button in
loading is not clickable again. Permission-restricted buttons use the disabled
treatment with a tooltip that explains why.

**Behaviour** — one action per click; no double-submit while loading; `Enter` and
`Space` activate; the focus ring stays until focus moves. Buttons never change
size on hover or press.

**Meldrift-specific** — destructive actions (Leave server, Block, Delete) are always
Danger; a filled Danger button is reserved for irreversible confirmation inside a
dialog only (“Leave”, “Delete”). The accent-filled primary is never used twice in
one region.

---

## 2. Icon buttons

30×30 (1920) / 28×28 (1280), radius 8px, 18px icon. Anatomy: icon only, always
with an accessible label (`aria-label` + tooltip on hover after 600ms).

| State | Treatment |
| --- | --- |
| Rest | icon `--text-tertiary` (secondary in a header), transparent background |
| Hover | background `--surface-raised`, icon `--text-primary` |
| Pressed | background `--surface-raised-2`, no movement |
| Active/toggled | icon `--accent`, background `--accent-wash`, border `--accent-line` |
| Disabled | opacity .42, `not-allowed` |
| Loading | 12px spinner replaces the icon, label unchanged |

The same component carries `aria-pressed` when it is a toggle (mute, members panel,
text chat). Focus ring is shared with buttons.

---

## 3. Fields

34px (1920) / 32px (1280), radius 8px, padding 0 11px, 12px text, 14px leading
icon, 8px gap.

| State | Border | Background | Text |
| --- | --- | --- | --- |
| Default | `--line` | `--surface-input` | placeholder `--text-tertiary`, value `--text-secondary` |
| Hover | `--line-strong` | `--surface-input` | — |
| Focus | `--accent-line` + 3px halo | `--surface-input` | value `--text-primary` |
| Filled | `--line-strong` | `--surface-input` | value `--text-primary` |
| Error | `#4a302a` | `#140f0d` | value `#e0b3a9`; message below |
| Disabled | `--line` | `--surface-sunken` | opacity .42 |
| Read-only | `--line-hairline` | transparent | `--text-secondary` with lock icon |

Error text: 10px, `--status-danger`-ink, 12px icon, 6px below the field. The
message names the fix (“Use 2–32 letters or numbers”), never only “Invalid”.
Assistive tech gets `aria-invalid` and `aria-describedby` pointing at the message.

---

## 4. Search field

Same as a field with the search icon, a `Ctrl F` keycap hint at the right (8px mono,
1px `--line` border, radius 4px), and a clear (×) button that appears once the
field is non-empty. Typing filters live; `Esc` clears, a second `Esc` leaves.
No-results state uses component 28.

---

## 5. Text areas

Multi-line composer: minimum 46px, maximum 40% of the panel height, then scrolls.
Padding 10px 12px, radius 10px, line height 1.6, max text measure 720px. Enter
sends, Shift+Enter inserts a line. Attachments and emoji sit in a 32px toolbar row
below the text. The composer never grows wider than its panel.

---

## 6. Toggles

34×20, radius pill. Track: `#0b0d10` + `--line`; on: `--accent-wash` +
`--accent-line`. Thumb 14px: `--text-tertiary` at rest, `--accent` when on.
Disabled opacity .35 and no response.

Anatomy: label + description to the left, toggle at the right, whole row clickable
with a 40px hit area. Behaviour: on/off applies immediately for local settings;
changes that need a restart or a rejoin say so in the description. The toggle is a
real `role="switch"` with `aria-checked`, and `Space` toggles it.

Permission-restricted settings show the toggle disabled plus a lock and a reason
(“Locked by the server owner”), never a silent no-op.

---

## 7. Checkboxes

16×16, radius 4px. Off: `--surface-input` + `--line`; on: accent wash, accent
line, 10px check icon. Indeterminate (filters only): a 8px dash. Disabled
opacity .35. The label is clickable; the box never appears without a visible
label or an accessible name. The hit area is at least 28px tall in a list row.

---

## 8. Radios

15px ring, 7px inner dot. Selected: accent wash row + accent dot. Used only in
settings and in the screen-share audio rule, never as a tab substitute. Arrow keys
move selection inside a radio group; only one is in the tab order.

---

## 9. Sliders

4px track, 12px white thumb. Range fill `--accent`; rest track `#191d22`. Values
are shown as a mono number at the right (e.g. `72%`). Step 1 for volume, 5 for
percent-based settings. Keyboard: arrows ±step, `Home`/`End` to the ends. The
live value is announced on change (debounced ~150ms while dragging).

Sliders are only for continuous values (volume, zoom, opacity); discrete choices
use selects or segmented controls.

---

## 10. Segmented control

Height 30px, radius 8px, 1px `--line`; each segment 12px label, selected segment
`--surface-raised` + `--text-primary`. Used for the settings `Auto / Smooth /
Balanced / Quality` preset and for notification filters when the filter is small.
Arrow keys move between segments; `Home`/`End` jump.

---

## 11. Navigation rail

64px wide (56 at 1280), full height under the title bar, `--surface-panel`.
Vertical stack: brand mark (27px) at the top, then Home, Friends, Messages, Rooms,
Notifications; then a 1px divider, then up to 4 server tiles, then flexible space,
then Settings and the user avatar (36px) with its presence dot at the foot.

| Element | Size | States |
| --- | --- | --- |
| Nav item | 38×36 | Rest/hover/active (see 12) |
| Divider | 26×1 | Static |
| Server tile | 38×38, radius 11 | Rest/hover/active/pinned |
| Settings item | 38×36 | Shared with nav item |
| Avatar | 36px | Presence: online/idle/dnd/offline |

Active item: `--surface-raised-2` + `--accent` icon + a 2px accent bar at the
rail’s left edge. Hovered: `--surface-raised`. Server tiles show a 4px pin dot at
the top-right when pinned. The rail never scrolls horizontally.

At 1280 the rail narrows to 56px and tiles to 34px; labels are already absent, so
nothing truncates.

---

## 12. Navigation item

36px tall, 38px wide, icon 18px, optional label in expanded mode (the label is
never shown in the 64px rail). Tooltip on hover after 600ms carries the label.
Active state described in 11. Badge (notifications) is a 6px accent dot at the
top-right of the icon, plus the panel count; it is never a number inside a tiny
circle.

Behaviour: click navigates and keeps the previous screen in history; the active item
is `aria-current="page"`. Keyboard: `Tab` reaches each item; no arrow-key roving in
the rail (it is a list of destinations, not a tablist).

---

## 13. Tabs

Context tab strip (e.g. `# general`, `# clips`, DMs): height 32px, radius 7px,
12.5px label, 15px hash/avatar, badge on the right.

| State | Treatment |
| --- | --- |
| Rest | `--text-secondary`, transparent |
| Hover | `--surface-raised`, `--text-primary` |
| Active | `--surface-raised`, `--text-primary`, 2px accent inset at the left |
| Unread | 6px accent dot before the label (no colour change of the whole tab) |
| Muted | `--text-tertiary` and a small muted icon; no dot |
| Closable | × appears on hover at 14px, 8px radius hit area |
| Disabled/locked | lock icon, `--text-disabled`, tooltip explains |

Scrolls horizontally when it does not fit; the new-tab (+) stays pinned at the
right. Window tabs at the top (Home / server / server) are separate: 26px high,
tab square 14px, × on hover, add button 15px; these represent open windows and are
never the same control as context tabs.

---

## 14. Server tiles

38×38, radius 11px, `--surface-raised` + 1px `--line`, 12.5px semibold initial
in `--text-secondary`. Active: `--surface-raised-2`, `--accent-line` border,
`--text-primary`, plus the shared 2px accent rail bar. Unread: 6px accent dot at
the bottom-right? No — unread is a 3px white/accent dot at the left edge of the
tile? Use the rail convention: unread shows a 4px `--text-primary` dot at the
tile’s left (outside the tile at the rail edge); pinned shows a dot at the
top-right. Hover: 8px radius preview of the server icon. Long-press/right-click
opens the server context menu (Mark as read, Invite, Leave, Copy id).

A server tile is never used for a group or a DM. Groups use a 38px rounded square
with stacked initials; DMs live only in the messages rail.

---

## 15. Context menu

Width 200px, radius 8px, padding 5px, `--surface-float` + `--line` +
`--shadow-float`. Items 28px, radius 6px, 13px icon, 11.5px label, 8px gap.
Hover `--surface-raised`; destructive item `#cd998f` text + danger icon, never a
red fill. Separator: 1px `--line-hairline`, 4px vertical margin.

Behaviour: opens at the pointer (or below-right of the trigger for keyboard), flips
to fit the window, closes on outside click, `Esc`, or item activation. Keyboard:
arrows move, `Enter` activates, `Esc` closes and returns focus to the trigger.
Danger items take a second confirmation only when irreversible (delete server);
blocking a user confirms inline in the menu.

---

## 16. Menus and popovers

Same surface as the context menu but anchored to a control, minimum 180px, maximum
320px, with an optional 32px header. Selects open a menu (not a native listbox) with
34px options, a check mark on the selected one, and the current value shown in the
trigger. Menus never cover the control that opened them.

---

## 17. Cards

Radius 12px, 1px `--line`, `--surface-card`, no shadow by default.
Anatomy: 40px header (10px uppercase `.13em` label in `--text-tertiary`, optional
“See all →” link), 8px body inset. Rows are separated by 1px `--line-hairline`
inset lines; the last row has no separator. Card bodies never nest a card inside a
card.

Variants: list card (rows), media card (16:9 preview with a 2px accent top bar in
the compact variant), profile card (centred identity + fields), hero card (home
header card, radius 18px, 24px padding, max-width 1180px). Hover raises the card
background one step; the whole card is never a click target unless it is a
navigation card, in which case only the header link and the rows are.

---

## 18. Panels and sidebars

| Panel | Width | Header | Scroll | Collapse |
| --- | --- | --- | --- | --- |
| Rooms / channels sidebar | 232 (204–320, resizable) | Server name + chevron, 52px | Channel list | Collapses to 44px icon strip; persists |
| Context panel | 232 (206 at 1280) | Context identity + count, 52px | Sections | Toggleable via header icon |
| Members panel | 232 (206) | “Members 8”, 52px | Member groups | Toggleable; hidden by default on <1280? Never auto hide — user choice |
| Friend profile | 300 (272) | None (profile owns the top) | Whole panel | Closes to the list |
| Voice/stream chat | 340 (300) | Channel name + count | Messages + composer | Toggleable |
| Settings nav | 244 (214) | Section labels | Categories | Fixed; screen scrolls content |

All panels use 1px `--line-hairline` separators against the workspace and never a
shadow. Panel headers are 52px (48 at 1280) and sticky. Panels remember their
collapsed state; the workspace keeps at least 764px of usable width before panels
collapse automatically (see `05-RESPONSIVE.md`).

---

## 19. Avatars and presence

| Size | Use |
| --- | --- |
| 22px | Stacked voice avatars |
| 28px | DM and conversation rows |
| 30px | Members, message header, friend rows in compact lists |
| 32px | Friend rows, stream participants |
| 36px | Chat message avatar, rail user |
| 56px | Profile, voice tile |

Circular, `--surface-raised-2` with a 1px `--line`, initials 9.5–17px semibold in
`--text-secondary`; images fill and crop. Presence dot: 6px on lists (8px on
avatars ≥36px), bottom-right, `--surface-panel` ring of 2px so it survives any
background. Presence is announced with text, not colour alone: the row includes
“Online”, “Idle”, “Do not disturb” or “Offline” where the layout allows, and a
title otherwise.

States: online `#6fae90`, idle `#cf9470`, dnd `#c98a84` (with a 6px “do not
disturb” bar inside), offline `--text-tertiary`, muted uses the offline ring on a
dimmed avatar. Speaking: 2px accent ring + the mic icon, driven by real audio.

Group avatar: stacked 22px initials; server mark: 38px tile initial; brand: local
SVG diamond placeholder. Replacing artwork never changes any dimension.

---

## 20. Message rows

Row padding 8px 10px, radius 9px, hover `--surface-raised`. Group start adds
20px top padding. Gutter 32px holds the 36px avatar or a 9.5px mono timestamp on
hover. Header: 13px name (650) + 10px mono timestamp, 2px gap. Text: 13px/1.6 in
`#c3c9ce` (body secondary), max measure 720px. Mentions: accent wash pill,
`--text-primary`. Reply line: 2px accent-line bar, 11px text. Unread: a 2px accent
bar at the left + a 13px primary name; no row-wide fill.

Day separator: 9.5px uppercase `.14em` label, 1px hairlines each side.
New-message divider: accent hairline + 9px label.

States: hover, group-start, unread, mention, selected (jump-to via search), sending
(8px spinner beside the message), failed (12px danger icon + “Retry” action),
deleted (muted “Message deleted”, no content reflow). Edited messages show
“(edited)” in micro text.

---

## 21. Attachments

400px card, radius 9px, `--surface-card` + `--line`. Thumbnail 52×40 (radius 6),
name 12px 600, meta 10.5px tertiary, optional 3px progress with the accent fill
and a mono percentage.

States: queued, transfer progress (real bytes, mono `%`), paused (Resume action),
failed (danger icon + Retry), complete (file size + Reveal). File transfers show
real size and speed, never an invented cap; the app imposes **no** application-level
size limit. Audio attachments show a 32px play control, duration and a real level
waveform; playback is local.

Voice note/stream clip thumbnails are 56×42 with a play icon; a LIVE clip shows the
LIVE pill. Attachments never auto-download; a file offers Download/Reveal.

---

## 22. Member lists

Grouped sections: ONLINE — n, OFFLINE — n, with uppercase 10px labels. Rows 40px
(1920) / 36px (1280): 30px avatar, 12.5px name, 10.5px activity line, optional
role chip or mic state at the right. Offline rows are dimmed (name secondary,
avatar 55% and grayscale) but never hidden. Role chips: Member, Owner, Controller.

Host/controller states: a 13px mic or mic-off icon at the right for voice members;
“In voice · speaking” activity text is real state, not animation. Clicking a member
opens the profile panel; right-click opens the member context menu (Message, Invite,
Copy id, Block).

---

## 23. Channel lists

Sections: TEXT CHANNELS / VOICE CHANNELS, 10px uppercase labels with a collapsed
chevron. Rows 32px (29 at 1280), radius 8px: 15px icon (`#` for text, speaker for
voice), 12.5px name, optional badge (unread count) at the right.

| State | Treatment |
| --- | --- |
| Rest | `--text-secondary`, icon tertiary |
| Hover | `--surface-raised`, `--text-primary` |
| Active | `--surface-raised`, primary text, 2px accent inset bar |
| Unread | name primary + 16px accent-wash count badge |
| Muted | tertiary text, muted icon; no badge fill |
| Voice occupied | 6px status dot + “n in voice” in micro text |
| Locked/restricted | lock icon, tertiary, tooltip explains |

Voice channels show connected participants as indented 22px sub-rows with mic state;
the user is never moved into them automatically. The header add (+) opens Create
channel; a category header is not a click target. The list scrolls; sections
collapse independently, and the collapse state persists.

---

## 24. Voice and streaming controls

**Voice dock** (persistent while in voice, 46px strip at the app’s bottom or a
floating bar over video): 6px green dot + “Voice connected” + channel name +
latency (mono), mic/deafen buttons at the right, plus 32px stream/share entry.

**Microphone toggle**: 30px icon button; on = accent icon, muted = danger icon in a
danger wash + `aria-pressed`; push-to-talk shows a key chip when it is the active
mode. A muted microphone is always visible as muted, even in a tiny window.

**Deafen**: separate 30px toggle; deafening also mutes (state shown on both),
undeafening restores the previous mute state, never silently unmuting.

**Camera**: 30px toggle; off by default on join, with the “join with camera off”
setting; on = accent. Camera tiles: 16:9, radius 10, letterboxed video, name +
mic at the bottom-left over a soft scrim, camera-off shows a neutral placeholder
with an icon, never a black frame pretending to be video.

**Screen share**: 30px toggle; starting opens the Windows picker and a 40px
pre-flight card (source, resolution, frame rate, the audio rule, Start/Cancel).
While sharing: accent icon + “Sharing” + 2px accent border on the preview tile.
Stopping is immediate and stops capture everywhere.

**Stream stage**: 16:9 media area with `--surface-sunken`, radius 11px; LIVE pill
top-left (24px, `--status-live-wash`), stats cards top-right (mono), bottom bar
with viewers, “Open chat”, “Picture-in-picture”. Host: Start stream / Stop stream
(Danger outline, not filled). “Starting” shows a spinner + “Waiting for the first
frame…” and never a fake LIVE badge. A frozen frame is not shown as live: if frames
stop, a waiting overlay replaces the badge.

**Remote control grant cards**: request card (controller name, target window,
Approve/Decline, 20s expiry countdown in mono), active bar (host sees “X controls
your screen”, controller sees “You control X” + Stop), emergency stop hint
(`Ctrl Alt F12` keycap chips). Red bar when active, never just a dot.

**Viewer audio**: the screen-share audio rule is a radio group with one enforced
option (“App audio only — excludes voice chat”) and one disabled option (“All
system audio”) with an explanation. It is never presented as a free toggle.

---

## 25. Dialogs

Widths: small 400, standard 480, wide 560; max height 80% of the window, then the
body scrolls. Radius 14px, `--surface-float`, `--shadow-modal`, scrim
`--scrim`. Padding 20px; title 15px 650; body 13px/1.6 secondary; footer actions
at the right, 8px gap, Cancel (ghost) + action (primary or danger).

Behaviour: focus moves in, `Esc` cancels, outside click cancels except during a
destructive confirmation, focus is trapped while open, and returns to the trigger.
Destructive dialogs state the consequence and the scope (“You will leave Gaming and
stop receiving its messages”), and the confirm button names the action, never “OK”.

Modal kinds in scope: Create room, Join room, Add friend, Add game, Microphone
test, Delete room, Remove friend, Clear local data, Stream pre-flight, Leave
server, Delete account, Stream end summary. Each has loading, error and success
states; errors stay inside the dialog with a Retry.

---

## 26. Toasts

Width max 360, min 280, radius 9px, `--surface-float` + `--line`, padding 10px
11px, 13px icon, 11.5px message, × at the right. Tones: info (accent edge),
success (success line + icon), warning (`#46302a` border + warning icon), error
(danger border + danger icon). Stack at most 3, newest at the bottom, 8px gap,
bottom-right 24px above the voice dock. Auto-dismiss 3.8s; hover pauses; × closes
immediately; critical errors (call dropped, permission revoked) do not auto-dismiss
and include an action.

Announced through `role="status"`/`aria-live="polite"`; errors use
`role="alert"`. A toast never carries the only copy of an error: the originating
surface keeps an error state too.

---

## 27. Tooltips

Max width 240px, padding 6px 9px, radius 6px, 10px label, inverted surface
(`#e8eaed` on `#0a0b0d`), 7px arrow. Appear after 600ms hover or immediately
on focus; disappear on leave/blur/`Esc`. Never contain interactive content; the
full text of a truncated value is the one exception that may be long, and it wraps.
Tooltips are supplementary: the same information is available to assistive tech
through an accessible name or description.

---

## 28. Loading, empty, error and offline

**Skeleton** — 28px circle + two bars (7px, radius 3, one 48%), 5px vertical
padding, subtle pulse 1.2s only while loading. Never a shimmer sweep. Skeletons
match the final layout; maximum 6 rows, then “Loading more…” only when there is
more.

**Spinner** — 12px (inline) / 14px (page), 1.5px accent-line track, 1.5px accent
arc, 1s linear. With a label where space allows. Never a full-screen spinner for
longer than 1s: after that, a skeleton or the content state.

**Empty state** — icon 34px in a 9px-radius sunken box, 12px title, 10.5px
description max 240px, optional primary action. Used for no friends, no messages, no
results, no stream viewers. It explains the next action, never only “Nothing here”.

**Error state** — danger icon, 12px title, 10.5px description that names the cause
where known, Retry action. Used inline (message failed, stream failed, connection
failed) and in dialogs. A failed state keeps the user’s content and offers retry;
it never discards input silently.

**Offline banner** — 10.5px bar with a warning icon and explicit text (“You’re
offline · 2 messages queued”), plus Retry when the app can. A banner is a status,
not a toast; it persists until the state changes.

**Reconnecting** — the connection indicator becomes a warning dot + “Reconnecting…”
with an attempt count in mono; the workspace stays usable for local actions and marks
server-backed actions as pending. After 5 attempts it offers “Retry now” instead of
looping silently.

**No-results** — a search-specific empty state that echoes the query, offers Clear,
and keeps the query in the field.

---

## 29. Shared rules for rows and lists

1. A row is a `button` or has `role="button"`/`role="option"`; never a clickable
   `div` without semantics.
2. Row height comes from tokens (48/42); content never changes it.
3. Hover/selected change background and/or the inset accent bar, never position.
4. Row text truncates with an ellipsis and exposes the full value in a title.
5. Actions inside a row appear on hover and on focus-within, and are always
   reachable by keyboard in the row’s action order.
6. Lists virtualise above 200 rows (chat, members, search); the first 200 render
   normally and scroll position is preserved on updates.
7. Section headers are sticky only in long lists (members, settings, notifications)
   and never inside chat.
8. Empty, loading, error and offline states are handled by the list, not only by
   the page.
9. Maximum width of any list text is the chat measure (720px); long rows never
   stretch body text across a 1920 window.
10. No list row animates on insert except a 180ms opacity fade for a new message
    at the bottom of a chat that is already scrolled to the bottom.
