# Stage 6 references — connected prototype

26 screenshots: every new Stage 6 screen at 1920×1080 (this folder) and at
1280×720 (`responsive/`). Captured from `../mockups/app.html` with headless
Chrome at device scale factor 1, on 3 December 2026. Each capture is a real
layout, not a scaled 1920 frame.

## 1. Routes and captures

Open `mockups/app.html#a/<route>`.

| Screen | Route | 1920 capture | 1280 capture |
| --- | --- | --- | --- |
| Rooms (browse) | `#a/rooms` | `a-rooms-1920.png` | `responsive/a-rooms-1280.png` |
| Groups | `#a/groups` | `a-groups-1920.png` | `responsive/a-groups-1280.png` |
| Server overview | `#a/overview` | `a-overview-1920.png` | `responsive/a-overview-1280.png` |
| Text channel | `#a/text` | `a-text-1920.png` | `responsive/a-text-1280.png` |
| Voice + camera | `#a/camera` | `a-camera-1920.png` | `responsive/a-camera-1280.png` |
| Remote control | `#a/remote` | `a-remote-1920.png` | `responsive/a-remote-1280.png` |
| Stream pop-out | `#a/popout` | `a-popout-1920.png` | `responsive/a-popout-1280.png` |
| Search overlay | `#a/search` | `a-search-1920.png` | `responsive/a-search-1280.png` |
| Command palette | `#a/palette` | `a-palette-1920.png` | `responsive/a-palette-1280.png` |
| Create room dialog | `#a/dialog/create` | `a-dialog-create-1920.png` | `responsive/a-dialog-create-1280.png` |
| Leave server dialog | `#a/dialog/leave` | `a-dialog-leave-1920.png` | `responsive/a-dialog-leave-1280.png` |
| Add friend dialog | `#a/dialog/addfriend` | `a-dialog-addfriend-1920.png` | `responsive/a-dialog-addfriend-1280.png` |
| Block user dialog | `#a/dialog/block` | `a-dialog-block-1920.png` | `responsive/a-dialog-block-1280.png` |

The existing Stage 4/5 screens remain at `#a/home`, `#a/friends`,
`#a/messages`, `#a/voice`, `#a/streaming`, `#a/settings`,
`#a/notifications`, `#a/states`, `#a/workspace`.

## 2. What is interactive

- Rail and server tiles navigate (tiles open `#a/overview`; the rail's Messages
  opens the Messages destination with its DM and Groups sidebar). The footer gear
  opens Settings.
- Every `data-hash` control navigates: room cards, channel rows, palette
  results, dialog Cancel, etc.
- Room filters, segmented choices, radios and toggles toggle in the prototype.
- Dialog confirm buttons show a "Simulated · not saved" toast and navigate back.
- `Ctrl K` opens the command palette, `Ctrl ,` opens Settings, `Esc` closes an
  overlay back to its base screen.
- Search overlay, palette and all four dialogs render over the real screen
  beneath (rooms, workspace, overview, friends).

The prototype uses hash navigation, so browser back/forward works between
screens.

## 3. What is simulated (and labelled)

| Shown | Labelled | Reality |
| --- | --- | --- |
| Room / group / server data | "Simulated" where a backend would own it | Static fixtures |
| Stream stage (pop-out) | "Simulated stage · no capture" | Generated image |
| Camera tiles | "Simulated feeds · no capture" | Two crops of one generated image + one camera-off tile |
| Remote control session | "Simulated session · not connected to a backend" | Static grant UI, no input sent |
| Dialogs' results | Toast "Simulated · not saved" | Nothing persisted |
| Voice levels / latency | "Simulated · 28 ms" in docks where shown | Static numbers |

Nothing simulated starts a call, capture, screen share, transfer or remote
session, and nothing marks itself connected to a server.

## 4. Layout rules shown

- Rooms: rail 64 | rooms sidebar 232 | content (no members panel). 1280: 206
  sidebar, two-column room cards.
- Groups: 300px group-info panel at 1920, 272px at 1280 (hidden below 1180).
- Server overview: hero + three cards across at 1920; two columns at 1280 with
  the Pinned card spanning both (no half-empty row).
- Text channel: workspace grid with members; unread divider, mention pill and
  thread card are visible states.
- Camera: 3× 16:9 tiles, top-aligned, controls directly beneath; no duplicate
  voice strip at the bottom.
- Remote control: 2×2 state cards; the left panel keeps safety rows readable
  at 206px (no wrapping mid-label at 1280).
- Pop-out: rail stays; stage fills; a 340px stream chat panel replaces the
  members column (300px at 1280).

## 5. Known gaps and verification level

- The pop-out is a prototype layout mode, not the real second Tauri window or a
  picture-in-picture window (both are proposed and not implemented).
- Settings categories are still the approved Stage 5 Settings screen; separate
  routes for each category were not added.
- Groups are implemented as the approved M5c amendment; see
  `stage8/M5C-GROUPS-AMENDMENT.md`. Window tabs, PiP, camera-in-voice, Windows
  lock and file transfer are **not implemented**. Their gates are in
  `06-FEASIBILITY.md` §6 (M6, M7, M9 and the proposed extras) and need approval.
- Search here was presentation only in Stage 6. The M5a in-memory conversation
  index is now implemented (`stage8/M5A-SEARCH-AMENDMENT.md`); the persistent
  FTS5 index is now M5b, implemented with a migration and rollback.
- The server workspace, overview and text channel captures were fixture-backed.
  The product Server surface is now backed by the approved M5d schema and API;
  see `stage8/M5D-SERVERS-AMENDMENT.md`. Replies shown in the text
  reference remain deferred, and no reply storage exists.
- The camera screen uses generated media; no real capture is shown.
- Every capture was inspected for layout on the fixed screens; Stage 7 then
  inspected the five remaining 1280 screens (Create, Leave, Add friend, Block and
  the pop-out) and recaptured Rooms at 1920/1280 after its search/empty-state
  fix.
- Chrome logged no console errors on the routes checked.

**Verification level:** captures exist and were visually inspected; prototype
interactions were tested; **no screen is production-verified**. See
`stage6/AUDIT.md` §6, `stage7/VALIDATION.md` and `08-QA-CHECKLIST.md` §11.
