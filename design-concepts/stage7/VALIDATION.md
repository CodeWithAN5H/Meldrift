# Stage 7 — final prototype validation

**Scope:** `design-concepts/` only. No production code, backend, database or M8
work was changed. The prototype remains static fixture data with simulated
actions; it is **not** connected to a server, device, capture or database.

## 1. Git baseline

- Working tree: valid Git work tree, branch `main`.
- Baseline commit before Stage 7: `490374f` — Stage 6 documentation correction.
- Existing M8 work in `src/`, `src-tauri/` and `tests/` was present before
  Stage 7 and was left untouched.
- Stage 7 changes are limited to `design-concepts/mockups/`,
  `design-concepts/stage6/responsive/` and this document plus the package
  status notes.
- `design-concepts/board.html` is generated and remains untracked, not committed.

## 2. Screens visually inspected

Stage 7 completed the outstanding visual checks and recaptured the screens whose
content changed.

| Screen | Size | Evidence | Result |
| --- | --- | --- | --- |
| Create Room dialog | 1280×720 | `stage6/responsive/a-dialog-create-1280.png` | Labels, radios, footer and hint fit; no clipping |
| Leave Gaming dialog | 1280×720 | `stage6/responsive/a-dialog-leave-1280.png` | Destructive copy and buttons fit; no clipping |
| Add Friend dialog | 1280×720 | `stage6/responsive/a-dialog-addfriend-1280.png` | Error state and disabled Send fit; no clipping |
| Block Riya dialog | 1280×720 | `stage6/responsive/a-dialog-block-1280.png` | Warning copy and destructive action fit; no clipping |
| Stream pop-out | 1280×720 | inspected through a downscaled temporary capture; reference remains `stage6/responsive/a-popout-1280.png` | Stage, 300px chat panel and stats fit; no clipping |
| Rooms after fixes | 1920×1080 | `stage6/responsive/a-rooms-1920-stage7.png` | Search field, filters and three room cards fit; no false empty state |
| Rooms after fixes | 1280×720 | `stage6/responsive/a-rooms-1280-stage7.png` | Same content, two-column cards, no clipping or horizontal scroll |

The previously inspected Stage 6 screens remain valid: Home, Friends, Messages,
Groups, Server overview, Text, Voice, Camera, Remote, Streaming host,
Notifications, Settings, States, Search, Palette and the four dialogs at 1920.
Stage 7 did not restyle those screens; the fluid-shell change keeps their 1920
layout at 1920 and makes 1280 a real compact layout rather than a scaled frame.

## 3. Layout and route checks

- At 1280×720 the shell is fluid: rail 56, rooms context 206, main 1018; no
  horizontal overflow and no `transform: scale()`.
- At 1536×864 the same layout expands without a transform or horizontal scroll.
- At 1920×1080 the shell fills the window; Rooms uses the 232px context panel and
  the Create Room dialog is centred at 480×425 with no overflow.
- All 22 prototype routes were swept after the fixes: Home, Friends, Messages,
  Rooms, Overview, Text, Camera, Remote, Streaming, Pop-out, Search, Palette,
  Create/Leave/Add friend/Block dialogs, Settings, Notifications, States, Voice,
  Workspace and Groups. Every route rendered its expected base screen; overlays
  appeared only on overlay routes; `body.scrollWidth` never exceeded
  `innerWidth` during the sweep.
- The sweep ran at a narrow practical panel width as well as the 1280/1920
  reference measurements above; no route produced a second scroll axis.
- No console errors were logged in the fresh browser context used for the final
  checks.

## 4. Interaction tests and results

| Test | Result |
| --- | --- |
| Rail Messages from Home | Passed; opens `#a/messages` with the Messages context |
| `Ctrl K` from Rooms | Passed; opens the command palette |
| Palette ArrowDown / Enter | Passed; selection moves and Enter navigates to the selected destination |
| `Escape` from palette or search | Passed; returns to the screen that opened the overlay |
| `Ctrl F` from Rooms | Passed; opens Search |
| Search Enter | Passed; opens the selected first result |
| `Ctrl ,` | Passed; opens Settings |
| Rooms search field | Passed in the prototype; filters 3 cards → 0 → 1 → 3 |
| Rooms no-match state | Passed; only appears for a real no-match query and can be cleared |
| Room Create entry points | Passed; mainbar, sidebar `+` and Home Add friend open their dialogs |
| Create Room confirmation | Passed; shows “Room created (simulated)” and returns to Rooms |
| Room Join / Leave voice | Passed as a simulated toggle with label and toast; no real voice is joined |
| Room Copy invite | Passed as a simulated toast; nothing is copied outside the page |
| Add Friend entry point | Passed; opens the dialog from the Add field and Home |
| Add Friend error and disabled Send | Passed visually; Send remains disabled and no request is sent |
| Block entry point | Passed; More on the selected Riya row opens the Block dialog |
| Leave server confirmation | Passed by direct route only; no UI trigger exists |
| Leave confirmation action | Passed; shows “Left Gaming (simulated)” and returns Home |
| Dialog focus on open | Passed; focus moves to the dialog container |
| `Ctrl Shift M` / `Ctrl D` | **Not available**; no handler exists and no state changes |
| Focus trap / Tab order | **Not verified**; there is no trap, and browser-level Tab did not move focus reliably in the preview |
| 1920 rendering | Passed; no scale transform, no overflow on Rooms/dialog |
| 1280 rendering | Passed; real compact layout, no overflow |
| Server tiles | Passed as presentation; Gaming opens Overview, other tiles show “workspace · simulated only” |
| Generic unbound buttons | Passed as honest presentation; show an explicit “simulated” toast |

## 5. Defects found and fixed

Each fix addressed a confirmed prototype defect, not an approved visual choice.

1. **Messages rail opened Groups** — `NAV_HASH.messages` now points to
   `#a/messages`.
2. **Escape returned to the base screen, losing the origin** — the last non-
   overlay hash is remembered and restored; palette/search return to Rooms,
   dialogs return to their opening screen.
3. **`Ctrl F` did nothing** — now opens the Search overlay.
4. **Create Room entry points were dead** — the sidebar `+` and mainbar Create
   button navigate to the Create dialog.
5. **Create confirmation left the dialog open** — the action now shows the toast
   and returns to Rooms.
6. **Home Add friend and Friends Add field were dead** — both open the Add
   Friend dialog; the selected friend's More button opens Block.
7. **Rooms join/copy were dead, search did not filter, and the no-match state was
   always visible** — join/leave and Copy invite show simulated feedback; the
   search field filters the fixture cards; the empty state is hidden until a
   query has no matches; Clear search resets it.
8. **Palette and Search had no keyboard selection** — Arrow keys move the
   selected result, Enter opens it, and Search Enter opens the first result.
9. **Dialogs and overlays did not receive or retain focus** — dialogs and
   overlays now take focus when rendered, with no visual outline change.
10. **Every server tile opened Gaming** — only Gaming opens the overview; the
    other tiles show an honest simulated-workspace toast instead of pretending to
    be a real server.
11. **Unbound buttons did nothing with no explanation** — generic buttons now
    show a clearly labelled “simulated” toast rather than appearing broken.
12. **The prototype used a global 1920 scale transform** — replaced with a fluid
    shell. 1280 is a real compact layout, not a shrunken 1920 frame.

## 6. Remaining gaps and risks

- **Leave server confirmation has no UI trigger.** It is reachable only by URL;
  the server header has no Leave action. This is a known prototype gap, not a
  hidden feature.
- **There is no focus trap or explicit focus return.** Escape returns by hash;
  Tab order and trapping are unverified in the prototype. The production dialog
  pattern still needs an implementation decision.
- **`Ctrl Shift M` and `Ctrl D` are documented but not implemented.** No global
  mute/deafen state exists in the prototype.
- **Room filter chips only toggle.** The search field filters; the segmented
  Voice/Games/Friends/Invites chips do not narrow the fixture cards.
- **The Create/Add/Block fields are render-only.** Confirming creates or changes
  nothing; only the simulated toast is shown.
- **Room join/leave, copy invite, voice state, camera, remote control and stream
  state are simulated.** No call, capture, screen share, transfer or remote
  session starts.
- **Search and palette use fixture data only.** This is presentation, not the
  in-memory index (M5a) or FTS5 (M5b).
- **The pop-out is a prototype layout mode.** It is not a second Tauri window or
  a picture-in-picture window.
- **Groups have no backend model**, and the rail/context only present the
  approved Stage 5/6 surface.
- **Unresolved decisions still need approval:** window tabs, PiP, file transfer,
  message editing, Groups backend, Search FTS5, camera-in-voice and Windows lock
  handling. None was silently finalised.
- **The camera and stream stages use generated media.** They do not demonstrate
  real capture or encoded media performance.

## 7. Rooms product decision

Rooms stay in the prototype as **provisional** temporary, capacity-limited
drop-in sessions. They remain visually separate from Servers and Groups, have no
channels, and are not expanded. They do not depend on server membership for
their current presentation; removing them later would require revising the rail
and Rooms context, but no server-side dependency was introduced in Stage 7.

## 8. Decisions requiring approval

- Window tabs versus the current hash-routed single window.
- Picture-in-picture as a separate window.
- File-transfer scope and failure handling.
- Message editing and its shortcut.
- Groups backend model.
- Search FTS5 migration versus the in-memory index.
- Camera-in-voice media work.
- Windows lock handling and remote-control revocation.
- Whether to add a Leave trigger or keep the Leave dialog route-only.

## 9. Verification level

Stage 7 adds visual inspection, capture comparison and page-level interaction
tests. It does **not** add production verification. No real Tauri window, WebRTC
media, native input, SQLite database, server socket, filesystem transfer or
Windows session API was exercised. Every simulated action remains labelled as
such, and no screen is marked production-verified.

See `../08-QA-CHECKLIST.md` §11 and `../stage6/AUDIT.md` §6 for the broader
register.
