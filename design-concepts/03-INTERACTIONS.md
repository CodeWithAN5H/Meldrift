# Interaction and transition specification — Obsidian Quiet

This document defines how Meldrift behaves: the navigation model, every screen and
surface, the state machine of each important workflow, and the transitions between
states. It is the contract the prototype and the implementation both follow.

Nothing here contradicts the planning PDF; section 11 lists the places where the
existing application and the PDF disagree, and how this design handles them.

---

## 1. Navigation model

Meldrift is a single window with one persistent shell:

```
┌ title bar (40px) ──────────────────────────────────────────────┐
│ window tabs │ drag region │ context │ presence │ quick │ min/max/close
├──────────────┬───────────────────┬──────────────────┬────────────┤
│ nav rail 64  │ sidebar 232       │ main workspace   │ context 232│
│ (destinations│ (rooms, channels, │ (screen)         │ (members / │
│  servers)    │  DMs, filters)    │                  │  profile / │
│              │                   │                  │  chat)     │
├──────────────┴───────────────────┴──────────────────┴────────────┤
│ voice dock 46 (only while in voice / camera / stream)            │
└──────────────────────────────────────────────────────────────────┘
```

**Destinations** (rail): Home, Friends, Messages, Rooms, Notifications, Settings.
Servers appear as tiles below a divider; a server tile opens the server workspace.
**Sidebar content** depends on the destination:

| Destination | Sidebar | Main | Context |
| --- | --- | --- | --- |
| Home | Servers + pinned rooms | Home greeting, continue, activity, favourites, play again | Context panel (details for a selected room / event) |
| Friends | Filters (All, Online, Pending, Blocked, Add friend) | Friend list | Profile panel for the selected friend |
| Messages | DM list + Groups list | Conversation | Conversation details, attachments, call info |
| Rooms | Rooms list (browse) | Room browser / room detail | Members |
| Server | Text + voice channels grouped | Server overview or channel | Members |
| Notifications | (none — full width list) | Notification list | — |
| Settings | Settings categories | Settings content | — |

Keyboard: `Ctrl K` palette, `Ctrl ,` settings, `Ctrl Shift M` mute, `Ctrl D`
deafen, `Ctrl F` search, `Esc` back, `Alt Left/Right` window-tab switching
(proposed; no window tabs exist yet), `Ctrl 1–9` jump to a rail destination.

The positions are fixed: 1 Home, 2 Friends, 3 Messages, 4 Rooms, 5 Notifications,
6 Settings; server tiles take 7 onward in list order. Games is **not** a rail
destination: it is the Games filter inside Rooms and a Home card. The full
shortcut list is `04-KEYBOARD-SHORTCUTS.md`.

Escape has one order everywhere: close an open menu/popover, cancel the focused
dialog, clear a non-empty composer, then pop history. `Esc` never leaves voice,
ends a stream or revokes remote control.

**History** — a single back/forward stack per window tab. Back at a destination
root does nothing (the rail does not navigate back into the previous destination;
the rail is explicit). Deep screens (profile, stream pop-out, settings category)
are history entries, and `Esc` pops them.

---

## 2. Screens and surfaces

“Simulated” means the prototype or the UI uses fixture data and fixtures for
media and network; “Real” means the existing application backend is responsible.

| # | Screen / surface | Route (prototype hash) | State owner | Simulated in prototype |
| --- | --- | --- | --- | --- |
| 1 | Home | `#a/home` | `ui.ts` | greeting, activity, continue data, event date |
| 2 | Friends | `#a/friends` | fixture | friends, requests, presence changes |
| 3 | Add friend dialog | home of Friends | fixture | sending a request, error, pending |
| 4 | Private message conversation | `#a/messages/conv-1` | fixture | messages, typing, attachments, calls |
| 5 | Messages call detail | context panel | fixture | call history, participant list |
| 6 | Groups | `#a/messages` (Groups filter) | fixture | group members, invite links, ownership |
| 7 | Rooms browser | `#a/rooms` | fixture | room list, filters, capacity, join |
| 8 | Server workspace | `#a/workspace/general` | fixture | channel list, members, overview card |
| 9 | Server overview (no channel) | `#a/workspace` | fixture | overview, pinned, events, member counts |
| 10 | Text channel | `#a/workspace/general` | fixture | messages, thread reply preview |
| 11 | Voice channel | `#a/workspace/voice` | fixture | participants, latency, mute states |
| 12 | Voice + camera | `#a/voice` | fixture | camera tiles, camera-off placeholders |
| 13 | Game streaming (host) | `#a/streaming` | fixture | stage, LIVE, stats, viewers, chat |
| 14 | Stream pop-out | `#a/streaming/popout` | fixture | stage, stats, chat, controls |
| 15 | Remote control (target) | `#a/workspace/remote` | fixture | request card, active bar, keys |
| 16 | Remote control (controller) | same surface, controller role | fixture | pointer state, stop, input |
| 17 | Notifications | `#a/notifications` | fixture | all notification kinds, filters |
| 18 | Settings | `#a/settings/appearance` | real + fixture | every category |
| 19 | Command palette | overlay | fixture | commands, search by name |
| 20 | Search results | overlay / friends | fixture | queries, no-results, jump-to |
| 21 | Context menus | overlay | — | menu contents, destructive confirm |
| 22 | Interaction states board | `#a/states` | — | all states in one reference |
| 23 | Shortcuts sheet | overlay | — | reference sheet |
| 24 | Leave server / room dialog | overlay | fixture | destructive confirmation |
| 25 | Create room dialog | overlay | fixture | validation, creation, error |
| 26 | Block user confirmation | overlay | fixture | inline menu confirmation |
| 27 | Offline / reconnecting banner | global | fixture | network loss, queue, retry |
| 28 | File transfer (inline card) | inside a message | fixture | progress, pause, resume, fail |
| 29 | Mic test dialog | settings | fixture | real device list, test tone |

**Simulated vs real is always labelled in the prototype.** A simulated call, stream
or remote session carries “Simulated session — not connected to a backend” in its
detail line, and the prototype's data never claims persistence.

---

## 3. State machines

Notation: `state — trigger → state`. “Deferred” means the state must not be
entered automatically; it requires a user action.

### 3.1 Restore workspace

```
closed — launch → restoring (skeleton, panels keep layout)
restoring — restore ok → idle       [voice never auto-joins; mic muted; camera off]
restoring — restore failed → error(local) → Retry | Start fresh
error(local) — start fresh → idle (empty local data; onboarding hint)
idle — join voice (explicit) → voicejoining
```

The restore step never dials a backend and never joins a voice channel. If the
application was in a channel when it closed, it restores that channel *as text*
and shows a quiet prompt (“Rejoin Gaming · voice”); no microphone or camera state
is applied until the user clicks it.

### 3.2 Voice

```
offline — click Join (in a voice channel) → joining (spinner + "Connecting…")
joining — connected → connected·muted          [mic muted, camera off, by default]
joining — failure → failed → Retry | Leave
connected·muted — click mic icon → connected·live   [explicit per session]
connected·live — click mic icon → connected·muted
connected·* — click deafen → deafened (mic also muted, shown)
deafened — click undeafen → connected·muted  [never silent unmute]
connected·* — click camera toggle → camera on (video tiles appear)
camera on — click camera toggle → camera off
connected·* — network loss → reconnecting (attempt n) → connected | offline
connected·* — window close → voice leaves, channel state is not restored
connected·* — Windows lock → intended: control and capture stop, session continues; **not implemented** (no lock handler; see §11 and `06-FEASIBILITY.md` §6.4).
connected·* — leave → offline
```

Camera-call capacity: after 3 participants with camera on, further camera toggles
show “Camera calls support up to three people” and do not enable video. Audio-only
capacity is performance-dependent: after the measured limit new joiners see
“Voice is full” and are not placed in the channel. The value is configurable,
never a hard-coded app cap.

### 3.3 Streaming

```
offline — Start stream → preflight (source pick, quality preset, audio rule, viewers)
preflight — Start → starting (spinner + "Waiting for the first frame…")
starting — first frame → live (LIVE pill, stats, viewers, chat)
starting — 10s no frame → error → Retry | Cancel
live — host pause → paused (badge "Paused", viewers see "Host paused")
paused — resume → starting → live
live — network loss → reconnecting → live | ended
live — frames stop → "Waiting for frames…" overlay, LIVE replaced; auto end after 30s
live — Stop → ended summary (duration, viewers, data)
ended → offline (host returns to workspace; viewers see "Stream ended")
viewer: invite received → joining → live | no-longer-available (stream ended / full / blocked)
```

One stream view at a time per viewer; a second stream opens in a picker. The
viewer limit is **one host plus two viewers, and the host is not counted**, even
when a room is configured larger (up to 32). “Full” means the two viewer slots
are taken. Viewers never hear their own audio: the screen-share audio rule
excludes voice chat and the prototype labels it.

### 3.4 Remote control

```
idle — receive request → request(pending, 20s expiry countdown)
request — Approve → starting → active (red bar, "X controls your screen", Stop)
request — Decline → rejected (one-line toast for controller; request card closes)
request — 20s expiry → expired
active — controller clicks Stop → revoked
active — viewer clicks Stop → revoked
active — Windows lock → intended revoke; no lock handler exists, gated (06 §6.4)
active — network loss > 5s → control paused, "Reconnecting control…" → active | revoked
active — hold ends / controller disconnects → revoked
revoked → idle (a short reason line: "Control stopped by host" | "…by you" | "…window locked")
active already (another controller) → new request rejected "(already controlled)"
```

Only one controller per host at any time; only one active session per target window.
Every held key and mouse button is released on stop, expiry and disconnect. A Windows lock is intended to release them the same way, but no lock handler exists yet (gated M9), so it is not claimed.
After reconnecting, the UI shows the permission state again (never silently
restored): the controller must request approval again.

### 3.5 File transfer (proposed; no transfer code exists — `06-FEASIBILITY.md` §6.5)

```
message with attachment → queued (no auto-download)
queued — click Download → transferring (real bytes, speed, %)
transferring — Pause → paused → Resume → transferring
transferring — Peer offline → waiting → transferring | failed (timeout)
transferring — Failure → failed (reason) → Retry | Reveal partial? no partial is
                shown; Retry starts over
complete → complete (size, speed, Reveal)
```

No application-level size cap. If the file system or the network refuses, the
failure names the real constraint (disk full, permission denied, peer limit).

### 3.6 Notifications / DND

```
enabled — new event (not muted) → toast (3.8s) + rail/row dot + count
enabled — muted channel / group → no toast, no dot; muted is separate
DND on — new event → no toast, no sound; rail dot + count only
DND on — click DND chip → DND off (restores toast)
enabled — open Notifications → items stay unread until viewed
viewed → item marked read; “Mark all read” across the list
```

Notifications never auto-surface a stream, call or screen request: a stream invite
is a notification but opening it is a user action.

### 3.7 Search and command palette

```
palette closed — Ctrl K / click → open (focus query, scope default "All")
palette open — typing → filtered results (max 8 per group)
palette open — Enter → open result (command, conversation, setting, help)
palette open — Esc / outside click → close, focus returns
palette open — no matches → no-results state (echo query, Clear)
palette open — command unavailable (permission-restricted, offline) → row shows
                disabled + reason, not silently missing
```

Search field (`Ctrl F` in a chat, or palette scope “Messages”): same states.
A query with no matches shows the no-results state and keeps the query.

---

## 4. Transition inventory

| Transition | Duration / curve | What changes |
| --- | --- | --- |
| Rail destination change | instant | Active item, sidebar content, main content; no slide |
| Sidebar collapse | 180ms `--ease-in-out` | Width 232→44, labels hidden, icons centered |
| Context panel toggle | 180ms | Main workspace reflows; no overlay push animation |
| Window tab switch (proposed; no window tabs exist) | instant | Window content swap, history restored |
| Open profile | 180ms | Panel enters from the right, list keeps state |
| Open stream pop-out (proposed second window; not implemented) | 180ms | Stage fills; controls stay |
| Dialog open | 220ms opacity + 60ms scrim fade | Focus moves to the first control |
| Dialog close | 180ms | Focus returns to the trigger |
| Menu open | 140ms opacity | Flips within the window |
| Toast in | 180ms opacity + 6px rise | Stacks to 3 |
| Toast out | 140ms | Auto 3.8s; hover pauses |
| Skeleton → content | 140ms crossfade | Layout does not jump |
| Unread dot → read | instant on view | Count updates once |
| Presence change | 140ms dot colour | Text also updates |
| Reconnect banner | 180ms opacity | Persists until state changes |
| Stream live state | instant badge | Stats update at 1s intervals (mono) |
| Speaking ring | 90ms | Follows real audio |

A transition is never the only explanation of a state: every state is readable in
its static form (text, icon, badge). Reduced motion removes all transitions
except instant swaps and the three continuous animations listed in the design system.

---

## 5. Interaction rules that cross screens

1. **No automatic voice join.** Launch, restore, navigation, server switch and
   window-tab switch never enter a voice channel. Joining is always a click or a
   shortcut pressed by the user.
2. **Join defaults** — microphone muted, camera off, deafen off. The last-used
   device is remembered, the last mute state is not applied silently.
3. **Leaving voice is immediate** and does not ask for confirmation. Stopping a
   stream asks only when viewers are present (one confirm) — then the summary.
4. **Screen share** always opens the Windows picker; the pre-flight step can be
   skipped only by a user setting, and the audio rule is always shown.
5. **Remote control** requires explicit approval per session. It never restores
   after a reconnect; the host sees every controller attempt.
6. **App disconnect and session end** release held keys/mouse immediately. A
   Windows lock is *intended* to do the same, but no lock handler exists yet
   (`06-FEASIBILITY.md` §6.4); it is gated and unverified.
7. **Mentions** never steal focus; they show a dot and a count. The user opens
   the mention.
8. **Message send** is optimistic in the UI but never shown as delivered until the
   server confirms. A failure keeps the text and offers Retry.
9. **Nothing is announced as connected** unless the transport reports it. Pending
   actions are visibly pending.
10. **Destructive actions are two-step**: scope description in the dialog, action
    name on the confirm button, Cancel first in focus order.

---

## 6. Empty, error and offline coverage by screen

| Screen | Empty | Error | Offline / reconnecting |
| --- | --- | --- | --- |
| Home | No favourites, no activity, no recent rooms, no play-again | Activity failed to load + Retry | Banner; cached sections stay |
| Friends | No friends · Add friend; no pending; no blocked | List failed + Retry | Cached list, presence marked unknown |
| Messages | No conversations; no messages in a new conversation | History failed + Retry | Queued messages, sending state |
| Rooms | No rooms match filters | Browser failed + Retry | Cached list, Join disabled |
| Server | No channels; no messages; no members | Channel load failed + Retry | Banner, member counts stale |
| Voice | Not in voice (no tiles) | Join failed + Retry | Attempt count, Retry after 5 |
| Stream | Not streaming (pre-flight or idle) | First frame timeout; stream failed | Pending/LIVE rules in §3.3 |
| Remote | No request | Request expired / target unavailable | Control paused then revoked |
| Notifications | No notifications | Failed + Retry | Cached, badge stale |
| Settings | Not applicable | Save failed + Retry (local error) | Local settings editable |
| Search | No results | Failed + Retry | Cached recent results |
| Palette | No matches | — | Commands needing network disabled |

---

## 7. Interaction states board

The prototype has a dedicated board (`#a/states`, also captured as a PNG) that shows
all the states in this document in a single reference. It is the visual companion of
this specification, not a substitute: components in the main screens must still
exhibit their own states.

---

## 8. Simulated media

Placeholder media is clearly generated and labelled:

- The gaming preview is a dark, synthetic 16:9 still labelled “Simulated preview”.
- The camera preview is a synthetic 4:3 portrait labelled “Simulated camera”.
- A stream stage shows “Simulated stage — no capture” beneath the LIVE pill.
- A remote-control bar shows “Simulated control — no input is sent”.
- A call shows “Simulated call — not connected”.

No simulated action changes a real device, sends input to an application, opens a
real screen-share picker or records anything.

---

## 9. What interactivity the prototype has

Working in the prototype: rail navigation, window tabs, sidebar collapse, context
panel toggle, tabs, server selection, channel selection, menus, dialogs
(open/validate/confirm/close), settings controls (toggles, sliders, radios,
segmented controls save into prototype state), stream start/stop/pause with fake
stats, voice join/leave/mute/deafen, camera on/off, remote approve/decline with a
countdown, notifications and DND, file-transfer progress simulation, search and
command palette, toasts, and the states board.

Not in the prototype (backend-owned): sending real messages, real calls, real
streaming, real control input, real transfers, real presence, real persistence.
Switching a prototype control never changes the actual application state, and the
prototype never pretends to be signed in.

---

## 10. Acceptance of a workflow

A workflow is correct when all of these hold:

1. It is reachable by keyboard only, in one path with no traps.
2. Every state in its machine is documented and visually distinct.
3. Failure, offline and permission cases have a next step.
4. No step silently changes voice, camera, control or notification permission.
5. Simulated steps are labelled as simulated.
6. It is honest about what the backend does and what the UI fakes.
7. It does not require a decorative effect to be understood.
8. It does not steal focus, auto-play, auto-join or auto-download.

---

## 11. Conflicts between the current app, the PDF and this design

| # | Conflict | Decision in this design |
| --- | --- | --- |
| 1 | `docs/ARCHITECTURE.md` says video viewers are “capped at four” and STATUS/README say two viewers, while the PDF says camera calls ≤3 and streaming up to two viewers | Streaming is **one host + two viewers; the host is not counted**. Code evidence: `STREAM_MAX_VIEWERS = ROOM_MAX_MEMBERS - 1 = 2` and `maxStreamViewers = min(2, members - 1)` (`shared/protocol.ts`, `server/src/app.ts`; `stage6/AUDIT.md` §5), so a larger room still yields two viewers. Camera calls at **3 total participants**. `docs/ARCHITECTURE.md` (“four”), `docs/STATUS.md` and `docs/STREAMING.md` are stale and are corrected in M0 before they are trusted. |
| 2 | PDF says “no built-in stream recording in the initial release”; current prototype has none, but a recording control could appear later | No recording control exists in the design, in the prototype or in the initial release. A later version shows it as a disabled item with a tooltip until implemented. |
| 3 | PDF: audio-only voice capacity is performance-dependent; current app has a fixed number | Capacity is measured (M6 table) and configurable; the UI shows “Voice is full” rather than a hard cap in code. |
| 4 | Windows lock behaviour: the PDF says lock revokes remote control; it does not say whether a voice call ends | **Intended, not implemented** (product decision awaiting approval): lock revokes control, releases input and stops camera capture while audio continues; sign-out and app close leave voice. The Rust code registers no lock/session notification, so the PDF rule is **not implemented and unverified**; it is gated in M9 with a Windows session-notification plan (`06` §6.4). |
| 5 | Current purple token set vs approved Obsidian Quiet | Replacement map in `01-DESIGN-SYSTEM.md` §2.9; the redesign does not keep two accents. |
| 6 | Current rail has Home/Friends/Rooms/Games/Settings; Concept A adds Messages, Notifications and server tiles | The rail is the approved Concept A rail; Rooms and Games remain destinations. **Approved 2026-12-07:** Games is a separate main navigation destination, not a Rooms filter. |
| 7 | Current Home is a general landing; the PDF calls for getting back into activity quickly | Home is the approved Concept A Home (continue/activity/favourites), with a single primary action. |
| 8 | Groups: the PDF calls them optional; current code has no group model | Approved and implemented as M5c: an invitation-only conversation list inside Messages, distinct from Servers and DMs, with persistent text, Group Voice, screenshare, opt-in camera (M7) and consent-based remote control (`06` §6.1, `09` M5c). |
| 9 | Search: the PDF implies finding messages/people; the code had no index (only the command palette and per-screen filtering) | Two stages, each approved separately: the in-memory session index (no migration, M5a) is approved and implemented (`stage8/M5A-SEARCH-AMENDMENT.md`); the persistent SQLite FTS5 index with schema migration, rebuild and rollback is also approved and implemented (M5b, `stage8/M5B-SEARCH-PERSISTENCE.md`). |
| 10 | Camera inside voice: the PDF allows camera calls; the voice plane was audio-only at design time | Approved and implemented as M7: opt-in video transceiver on existing voice peers in Room, Group and Server Voice; off by default and after reconnect, ≤3 cameras, independent of screenshare (`06` §6.3). Physical-camera verification is still pending. |
| 11 | Window tabs and picture-in-picture: the prototype presents both; the app is a single window with neither | Approved as M11 (tabs) and M12 (real second Tauri window), but **not implemented**. Closing a tab or PiP must never leave the session (`06` §6.5). |
| 12 | File transfer: the prototype shows progress states; no transfer code exists | Approved as M13: DMs, Groups, Server Text and Rooms; P2P first, explicit acceptance, progress and interrupted-transfer handling. **Not implemented** yet (`06` §6.5). |
