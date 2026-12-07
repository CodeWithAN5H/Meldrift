# Stage 8 — Final design review, implementation readiness and project sharing

**Scope:** `design-concepts/` documentation only. **No production
implementation was started, no `src/` or `src-tauri/` file was changed by
Stage 8, and no milestone was authorised by this review.**

> **Amended 2026-12-07:** the user approved the decisions in section C through
> `M7-CAMERA-AND-PRODUCT-AMENDMENT.md`. The Stage 8 review remains the historical
> baseline; implementation status now lives in `09-ROADMAP.md`. An approved row
> below is not a claim that the feature shipped.

- Date: 2026-12-04
- Baseline: Stage 7 commit `2095337` (`feat(design): complete Stage 7 prototype
  validation`), branch `main`
- Inputs: the nine package documents (`00`–`09`), `stage6/AUDIT.md`,
  `stage6/GIT-BASELINE.md`, `stage6/README.md`, `stage7/VALIDATION.md`, the
  Stage 4/5/6 captures and the connected prototype in `mockups/`.
- Evidence level: design documents plus a fixture prototype. Nothing below is
  production-verified, and no prototype interaction proves application
  behaviour.

How to read the decision list: **approved** means the user approved this in an
earlier stage, and it still covers only the design direction, never
implementation. **Provisional** means it is present so the package stays
coherent but may be removed. **Requires approval** means it is proposed only and
must not be implemented until the user decides.

---

## A. Approved design decisions

Only the visual direction and the screens that were explicitly signed off are
listed here. Everything else in the package is specification derived from those
screens, or a proposal.

| # | Approved decision | Evidence | What the approval covers — and does not cover |
| --- | --- | --- | --- |
| A1 | **Concept A — Obsidian Quiet** is the visual direction (near-black ground, hairlines, one ice-blue accent, status colours only for status). | Stage 2–3 exploration in `concept-a/`, `concept-b/`, `concept-c/`, `final/`; `stage4/` and `stage5/` are designated the approved screens in `00-README.md`. | Covers colour, typography and density direction. Does not approve starting implementation. |
| A2 | The **approved Stage 4/5 screens are the visual source of truth**: Home, Server Workspace, Friends, Messages, Voice, Streaming, Settings, Notifications and the interaction-states board, at 1920×1080 and 1280×720. | `stage4/`, `stage5/`, `00-README.md` §1. | Covers layout and visual language at those sizes. Does not mean the screens exist in the application. Server screens are now backed by the M5d amendment. |
| A3 | **1920×1080 is the primary layout and 1280×720 is a real compact layout** (not a scaled frame), with the sidebar collapse, context/members widths and the minimum-window rules as designed. | `05-RESPONSIVE.md`; Stage 7 fluid-shell fix and measurements in `stage7/VALIDATION.md` §3. | Covers the responsive design contract. Does not approve an implementation order or estimate. |
| A4 | The **Planning-PDF non-negotiables are requirements the design must reflect**, not optional styling. | `00-README.md` §3; audit in `08-QA-CHECKLIST.md` §8. | The design reflects them. Only the implementation can enforce them; M10 is where that is checked. |

### Resolved by code and repository evidence (not product approvals)

These are facts established from the repository, not decisions the user made.
They are listed separately so they are never mistaken for approvals.

| Fact | Evidence | Consequence |
| --- | --- | --- |
| The stream viewer cap is **one host + two viewers, host not counted**. | `STREAM_MAX_VIEWERS = ROOM_MAX_MEMBERS - 1 = 2`, `maxStreamViewers = min(2, members - 1)`; `stage6/AUDIT.md` §5. | `docs/ARCHITECTURE.md` "capped at four", `docs/STREAMING.md` and `docs/STATUS.md` are stale; M0 fixes **documentation only**. No server constant changes. |
| A group is **3 people including the host**, enforced on membership. | `README.md` "What works today"; server enforcement. | Voice, spectators and control inherit the same limit. |
| **Groups, the M5a session search index, tab state, a second window, transfer code and a Windows lock handler were absent from the audited baseline.** | `06-FEASIBILITY.md` §§5–6; `stage7/VALIDATION.md` §6; M5a/M5c amendments. | Groups, M5a/M5b search and M7 camera are implemented; tabs (M11), PiP (M12), transfer (M13) and Windows lock (M9) remain approved but unimplemented, never described as shipped. |
| **No font file is tracked or present under `src/design/`**. | `06-FEASIBILITY.md` §4; `01-DESIGN-SYSTEM.md` §3.1. | Local WOFF2 bundling is M1 work, not an existing capability. |
| At the Stage 8 baseline voice was **audio-only** and camera was not implemented. | `README.md`; `docs/VOICE.md`; `06-FEASIBILITY.md` §2. | Historical fact. The 2026-12-07 M7 amendment now implements opt-in camera; prototype camera screens remain presentation only. |
| The prototype is **static fixture data with simulated actions**. | `stage6/README.md` §3; `stage7/VALIDATION.md` §9. | No screen, state or interaction in the package is production-verified. |

---

## B. Provisional decisions

| # | Provisional decision | Why it is provisional | What removal would require |
| --- | --- | --- | --- |
| B1 | **Rooms stay in the design** as temporary, capacity-limited drop-in sessions: voice and streaming with no channels, visually separate from Servers and Groups, and not dependent on server membership. | Rooms are useful for the "watch a host's game and take turns" promise, but they are not final product shape. They are kept so the package is coherent, not because they are approved permanently. | Removing Rooms would require revising the rail, the Rooms destination, the Rooms context panel and the Home "continue / play again" cards. No server-side dependency was introduced by Stage 7, so removal is still presentation work. |

Rooms are **not** a Server and **not** a Group. A Server is a persistent
community with Text/Voice channels and history; a Group is an optional,
invitation-only Messages conversation; a Room is a temporary session. Keeping
Rooms provisional does not expand its scope to channels, membership or history.

---

## C. Decisions and their approval status

Rows C1, C2, C3, C7, C8, C9 and C12 were approved on 2026-12-07 by
`M7-CAMERA-AND-PRODUCT-AMENDMENT.md`. The approval covers implementation; it
does not make an unimplemented feature shipped. The remaining rows retain their
original gate. Each row keeps the original proposal so the decision is not
silently rewritten.

| # | Decision | Proposal in the package | Why it needs approval | Gate / fallback if rejected |
| --- | --- | --- | --- | --- |
| C1 | **Window tabs vs a single window** | A tab strip of open windows/routes, each tab a saved route; `Ctrl W` closes a tab and confirms when a call or stream runs in it. | New navigation model and window lifecycle; the PDF does not describe tabs, and the app is single-window today (`06` §5.1). | **Approved 2026-12-07** — milestone M11. If removed later, navigation stays hash-routed through the rail; closing a tab must still never leave a session. |
| C2 | **Separate-window picture-in-picture** | A second always-on-top Tauri window while a stream is live, resizable, showing the stage only. | New multi-window lifecycle; no second window exists (`06` §5.3, §6.5). | **Approved 2026-12-07** — milestone M12, as a real second Tauri window. If removed later, the pop-out stays an in-window layout mode. |
| C3 | **File-transfer scope** | Attachment cards with real size/speed, pause/resume, failure reasons; **no application-level size cap**. | No transfer code exists; needs peer protocol, disk handling and failure UX; the PDF forbids an arbitrary app cap (`06` §6.5). | **Approved 2026-12-07** — milestone M13, P2P first in all four conversation scopes. |
| C4 | **Message editing and the `Up` shortcut** | `Up` in an empty composer edits the last sent message; edited messages show "(edited)". | No edit support is evidenced; the shortcut is deliberately unbound until the backend supports edit (`04-KEYBOARD-SHORTCUTS.md`; `08-QA-CHECKLIST.md` §10 #7). | Gate: backend + product. If rejected, `Up` stays unassigned and the prototype keeps the edit affordance disabled. |
| C5 | **Groups backend model** | Approved as M5c: invitation-only groups inside Messages with `groups`, `group_members`, hashed `group_invites`, group messages and Group Voice. | The amendment records ownership, single-use invites and the shared message store. | Implemented on `deepseek/redesign`; see `M5C-GROUPS-AMENDMENT.md`. |
| C6 | **Search persistence: in-memory (Stage A) vs SQLite FTS5 (Stage B)** | Stage A is approved and implemented as M5a: a bounded per-session index over DMs, Groups, Server text channels and Rooms, with 200 returned rows and no migration. Stage B is also approved and implemented as M5b: persistent `messages_fts` with backfill, triggers and a down migration. | Stage B changes the database; the migration and rollback are documented in `06` §6.2. | Implemented: `M5A-SEARCH-AMENDMENT.md` and `M5B-SEARCH-PERSISTENCE.md`. Stage A remains the offline fallback. |
| C7 | **Camera in voice** | A video transceiver per voice peer, capture only on an explicit toggle, at most 3 cameras. The 3-person voice cap means no fourth camera seat exists. | The voice plane was audio-only before M7; this is real media-plane work, not presentation (`06` §6.3). | **Approved 2026-12-07 and implemented as M7** — Room, Group and Server Voice, opt-in and off by default, at most three cameras, camera and screenshare independent. Physical-device verification is reported separately. |
| C8 | **Windows lock handling** | Register `WTSRegisterSessionNotification`, handle `WM_WTSSESSION_CHANGE`; on lock revoke the control grant, release held input and stop camera capture, while audio continues; gated M9. | No lock/session notification is registered today, so the PDF's lock rule is **not implemented and unverified** (`06` §6.4). | **Approved 2026-12-07** — milestone M9. On lock revoke control, release held input, stop camera and screenshare capture, and make voice-audio behavior explicit. Not implemented yet; never claimed before verification. |
| C9 | **Games placement: rail destination vs Rooms filter** | Games becomes a filter inside Rooms plus a Home card that reads the existing game library; no separate rail item. | Changes current navigation and needs confirmation that the existing library stays the source (`06` §5.4). | **Approved 2026-12-07** — Games is a separate main navigation destination, backed by the existing library. The proposal above is superseded. |
| C10 | **Rejoin-voice prompt after restore** | Restore the channel **as text**, show a quiet one-click "Rejoin Gaming · voice" banner; never auto-join. | New prompt state; it matches the PDF's strongest rule but still needs sign-off on the exact behaviour (`06` §5.6). | Gate: product. If rejected, restore shows the channel with no prompt and the user joins from the channel; auto-join stays forbidden. |
| C11 | **Sidebar width persistence** | Remember the sidebar width (204–320px) per window state in local settings, double-click restores 232px. | Adds a local preference and a resize interaction (`06` §5.7). | Gate: product. If rejected, the sidebar stays fixed at 232px. |
| C12 | **Leave trigger** | Add a Leave action in the server header; today the Leave dialog is reachable only by URL, which Stage 7 records as a prototype gap. | Whether the confirmation is reachable from the UI at all is a product decision (`stage7/VALIDATION.md` §6, §8). | **Approved 2026-12-07** as part of the leave guarantees; tab changes and PiP close never count as leaving. |
| C13 | **Light theme** | The token set is dark-only for the initial release. | A Windows light-theme user is a real audience; the package must not silently exclude them (`08-QA-CHECKLIST.md` §10 #8). | Gate: product. If required, it is a separate token/theme milestone, not a half-migrated palette. |
| C14 | **Release-level: self-hosted TURN verification and installer signing** | TURN endpoints are configurable but not verified in M6; release builds are unsigned until a certificate is configured. | These are release decisions with security and distribution impact (`08-QA-CHECKLIST.md` §10 #9–#10). | Gate: release. Neither is required to start the visual milestones, and neither may be claimed as done. |

No item in this section is silently finalised. The prototype shows some of
these surfaces; a surface in a prototype is **not** a decision.

---

## D. Technical implementation dependencies

"Presentation" work changes visuals only. Anything else is gated and listed with
the files or systems it touches.

| Work area | What the redesign needs | Files / systems | Gate |
| --- | --- | --- | --- |
| **Frontend / UI** | Token values and aliases, locally bundled fonts, shell metrics, component primitives, every screen and state, 1280 layout and panel collapse, focus styles. | `src/design/tokens.css`, `base.css`, font assets, `src/app/`, `src/features/`, feature CSS. | M1–M6, M8. No schema, media or Rust change. |
| **Rust / Tauri** | The window minimum stays 940×620; title-bar drag regions and window controls are unchanged; **M9 adds** `WTSRegisterSessionNotification` and `WM_WTSSESSION_CHANGE`. | `src-tauri/tauri.conf.json`, `src-tauri/src/control.rs`, `src-tauri/src/lib.rs`. | M9 only for lock handling; no Rust change for the visual milestones. |
| **Backend / signalling** | No change for the visual restyle. M5c adds Groups routes, events and media-scope authorization; M5d adds server/channel routes and events. Search Stage B (C6) adds the FTS5 trigger writer and `/api/search`. | `shared/protocol.ts`, `server/src`, `cloudflare/`, `docs/SERVER_CONTRACT.md`. | M5b/M5c/M5d approved and implemented. |
| **SQLite / database migrations** | `messages_fts` (M5b), plus the approved M5c group tables and `group` message scope, and the M5d server/channel tables plus `channel` scope. Each has a down migration and a backup; Room/DM rows are preserved. UI preferences use existing local settings. | `server/src/db.ts`, `cloudflare/migrations`, `cloudflare/rollbacks`. | M5b/M5c/M5d approved and implemented. |
| **WebRTC / media plane** | Camera video on voice peers (M7); stop capture on lock (M9); pause/resume via the existing capture track (`track.enabled`); no recorder and no SFU are added. | `src/lib/voice`, `src/lib/voice/session.ts`, stream stage components. | M7, M9. |
| **Windows-specific APIs** | `SendInput` already exists; session/lock notification is missing (M9); `getDisplayMedia` and the Windows picker already exist; DPI and multi-monitor behaviour must be measured. | `src-tauri/src/control.rs`, capture code. | M9 for lock; M10 for DPI/monitor verification. |
| **Font assets** | One Manrope variable WOFF2 plus IBM Plex Mono 400/500 WOFF2, with OFL notices, local `@font-face`, preload, `font-display: swap`, **total ≤ 150 KB**. | Font files under `src/design/`, `base.css`. | M1. |
| **Verification tooling** | Performance measurement on the M6 hardware, contrast measurement against the built tokens, keyboard audit, manual cross-PC checklist. | `07-PERFORMANCE.md` §7, `08-QA-CHECKLIST.md` §§4–5/§11, `docs/M6_VERIFICATION.md`. | M10. |

Architecture evaluation: keeping Tauri 2, React, WebView2/WebRTC and SQLite is
the default. The redesign adds no process, service, framework or paid
dependency. Each exception (Groups, FTS5, camera, lock) is isolated, flagged,
tested and revertible.

---

## E. Implementation roadmap (consolidated M0–M10)

The roadmap is **not approved to start**. Gate 1 is approval of the decisions in
section C; Gate 2 is explicit approval to begin implementation. A milestone may
not begin before both.

Order and dependencies:

| Order | Milestone | Class | Depends on | Status |
| --- | --- | --- | --- | --- |
| 1 | M0 | Docs/decisions | Approval of this review | **Gated** — needs the decision record (C1–C14) |
| 2 | M1 | Presentation | M0 | Ready after package approval; not approved |
| 3 | M2 | Presentation | M1 | Ready after package approval; not approved |
| 4 | M3 | Presentation | M1, M2 | Ready after package approval; not approved |
| 5 | M4 | Presentation | M3 | Ready after package approval; not approved |
| 6 | M5 | Presentation | M3, M4 | Ready after package approval; not approved |
| 7 | M5a | Client index | M5 | **Implemented** — approved search amendment |
| 8 | M5b | Database | M5a | **Implemented** — approved persistent FTS5 amendment |
| 9 | M5c | Backend | M3, M4 | **Implemented** — approved Groups amendment |
| 10 | M6 | Presentation | M3, M5 | **Implemented** — active-session UI |
| 11 | M7 | Media plane | M6 | **Implemented** — approved camera amendment |
| 12 | M8 | Presentation | M4–M7 | Ready; responsive/accessibility verification |
| 13 | M9 | Rust / media | M6, M7 | Approved — Windows lock, not implemented |
| 14 | M11 | Presentation/state | M6, M8 | Approved — window tabs, not implemented |
| 15 | M12 | Multi-window | M7, M8, M11 | Approved — PiP, not implemented |
| 16 | M13 | Protocol/storage/UI | M5b, M5c, M5d, M8 | Approved — file transfer, not implemented |
| 17 | M10 | All | All | Final gate — re-run after M11–M13 |

Per milestone:

### M0 — Resolve inconsistencies and freeze the package (no UI) — **gated**
- **Scope:** confirm the viewer cap in code and fix the stale docs; record every
  C-section decision as approved, deferred or rejected. No UI change.
- **Depends on:** user approval of this review.
- **Deliverables:** corrected `docs/STREAMING.md`, `docs/ARCHITECTURE.md`,
  `docs/STATUS.md`; a short `docs` decision note; updated status in
  `design-concepts/00-README.md`.
- **Tests:** a focused check that the existing viewer constant equals 2; no
  server behaviour change expected.
- **Rollback:** documentation-only change, plus a constant check; trivially
  revertible.
- **Why gated:** implementation must not build against a stale doc.

### M1 — Design tokens, fonts and base layer — presentation
- **Scope:** replace the purple token values with Obsidian Quiet, add
  `--accent-line`, `--line-hairline`, `--surface-float`, `--text-disabled` and
  the status aliases; bundle the WOFF2 fonts and preload them; align the focus
  ring, scrollbars, selection and reduced-motion base.
- **Depends on:** M0.
- **Deliverables:** new token values, local font files with OFL notices,
  `base.css` focus/scroll/motion rules; **layout unchanged**.
- **Tests:** build and typecheck; token-resolution check; visual smoke of three
  screens; search confirms no purple literal remains.
- **Rollback:** revert tokens/fonts; the layout was never changed.
- **Status:** ready after approval; not approved.

### M2 — Shell: title bar, rail, sidebar — presentation
- **Scope:** 40px title bar, 64/56px rail, 232px sidebar with 44px icon strip,
  context/members widths, voice dock frame; keep navigation and history.
- **Depends on:** M1.
- **Deliverables:** updated shell and rail components; sidebar width state;
  existing shortcuts preserved.
- **Tests:** existing UI tests; a new test for restore-not-joining voice and for
  sidebar collapse; manual shell comparison at 1920/1280.
- **Rollback:** shell changes are revertible; no data change.
- **Status:** ready after approval; not approved.

### M3 — Component primitives — presentation
- **Scope:** buttons, icon buttons, fields, search, text area, toggles,
  checkboxes, radios, sliders, segmented controls, rows, cards, panels, avatars,
  tabs, menus, dialogs, toasts, tooltips, loading/empty/error/offline.
- **Depends on:** M1, M2.
- **Deliverables:** one visual language used by every screen; all states in
  `08-QA-CHECKLIST.md` §2 representable.
- **Tests:** toggle `role="switch"`/`aria-checked`, dialog focus move and
  return, toast live region, focus ring; visual smoke.
- **Rollback:** component-level revert; no data change.
- **Status:** ready after approval; not approved.

### M4 — Conversation screens: Home, Friends, Messages, Settings — presentation
- **Scope:** approved screens with simulated data labelled where no backend
  exists; add-friend validation, settings categories, mic test surface.
- **Depends on:** M3.
- **Deliverables:** the four screens matching references; empty/error states;
  honest queued/failed sending.
- **Tests:** navigation per screen, add-friend validation, settings controls;
  no backend change. Manual 1920/1280 comparison.
- **Rollback:** revert screens; persisted data untouched.
- **Status:** ready after approval; not approved. Settings controls without real
  behaviour ship disabled, not half-working.

### M5 — Server, Rooms, Notifications, Search UI, Palette — presentation
- **Scope:** server workspace and overview, text channel, rooms browser and
  filters, notifications and DND, search overlay UI, palette, context menus,
  destructive dialogs. Groups are delivered separately by the approved M5c
  amendment.
- **Depends on:** M3, M4.
- **Deliverables:** all listed screens reachable by keyboard; search UI with
  no-results and a 200-row render cap; dialogs with focus handling.
- **Tests:** search UI truncation, notification DND, destructive dialog,
  keyboard path; manual smoke.
- **Rollback:** presentation revert; no table created.
- **Status:** ready after approval; not approved.

### M5d — Servers and Channels — **approved amendment**
- **Scope:** persistent account-backed Servers, memberships, Text/Voice
  channels, channel messages, unread and realtime events; the M5 Server UI.
- **Depends on:** M3, M4.
- **Authority:** `M5D-SERVERS-AMENDMENT.md` supersedes only the schema-limited
  sentence and the false “Existing servers/channels” claim. FTS5 and Groups
  remain gated. Replies and ownership transfer are deferred.
- **Tests:** Bun server lifecycle/permissions/unread/voice/migration tests,
  frontend typecheck/tests/build, Cloudflare typecheck and D1 migration SQL.
- **Rollback:** Bun down migration and the manual D1 rollback preserve Room/DM
  rows and remove only channel/server data.
- **Status:** implemented; Cloudflare behaviour not deployed in this slice.

### M5a — Search, in-memory conversation index — **approved amendment**
- **Scope:** bounded session index over DMs, Groups, Server text channels and
  Rooms; no persistence and no migration.
- **Depends on:** M5.
- **Authority:** `M5A-SEARCH-AMENDMENT.md` records indexing, permission,
  warm-up, bound and navigation decisions.
- **Deliverables:** client index module, live authorization filtering,
  snippets/sender/timestamps, navigation with message focus, loading/error
  states and the 200-row cap.
- **Tests:** all four scopes, duplicate prevention, incoming updates, stale
  permission removal, snippets, bounds and route mapping; typecheck, build and
  full frontend regression.
- **Rollback:** revert the client-only files; no schema or protocol changed.
- **Status:** implemented on `deepseek/redesign`; persistent FTS5 is M5b.

### M5b — Search, SQLite FTS5 — **approved amendment, implemented**
- **Scope:** persistent `messages_fts` with triggers, a backfill in migration v3,
  an up migration and a down migration, on Bun and D1.
- **Depends on:** M5a.
- **Authority:** `M5B-SEARCH-PERSISTENCE.md` records provider compatibility,
  permission SQL, backfill, bounds and rollback.
- **Deliverables:** FTS5 index, triggers, backfill, server search route and
  capability, client persistent-search path with M5a fallback.
- **Tests:** all scopes; trigger insert/update/delete; restart; migration
  up/down; membership revocation; Bun and D1 query paths; browser restart/retry.
- **Rollback:** down migration drops only the FTS table and triggers; messages
  and conversations remain, and Stage A stays usable.
- **Status:** implemented; no Cloudflare deployment in this slice.

### M5c — Groups — **approved amendment**
- **Scope:** private invitation-only Groups with persistent text, one Group
  Voice room per group, screenshare and remote control. Groups have no
  channels, no Server-style roles and no offline hosting.
- **Depends on:** M3, M4.
- **Authority:** `M5C-GROUPS-AMENDMENT.md` supersedes the original `06` §6.1
  sketch. It records the corrected Group Voice scope, `groups.owner_id`
  ownership, hashed single-use invites and the shared message store.
- **Deliverables:** Bun and Cloudflare group persistence, routes and events;
  membership/capacity rules; Messages group UI with Group Voice, screenshare
  and remote-control handoff.
- **Tests:** lifecycle, invite expiry/reuse, capacity, persistence, Group Voice,
  stream/control consent and revocation, migration up/down preserving
  Room/DM/Server rows, Bun contract and Cloudflare contract/typecheck.
- **Rollback:** Bun M5c down is valid after stopping the service; Cloudflare
  `rollbacks/0005_groups.down.sql` removes only group data.
- **Status:** implemented on `deepseek/redesign`; not deployed in this slice.

### M6 — Session screens: Voice, Streaming, Remote control (no camera) — presentation
- **Scope:** restyle voice channel and audio-only tiles, stream stage and stats
  (1 Hz), pop-out layout per C2, remote request/active/revoked states and
  `Ctrl Alt F12` key chips; **no file transfer**; **no camera tiles**.
- **Depends on:** M3, M5.
- **Deliverables:** every state in `03-INTERACTIONS.md` §3 visible and honest;
  no new teardown call triggered by the UI.
- **Tests:** focused UI tests over existing state shapes; verify no teardown
  path gained a new UI-triggered call; manual smoke at 1920/1280.
- **Rollback:** presentation revert; media logic untouched.
- **Status:** ready after approval; **high-risk**; PiP decision (C2) needed for
  the pop-out.

### M7 — Camera in voice — **gated, media plane**
- **Scope:** video transceiver per voice peer; capture only on explicit toggle;
  ≤3 cameras; 4th toggle refused with the cap message; hidden tiles pause their
  sender; cleanup on leave/stop/revoke.
- **Depends on:** M6; camera approval.
- **Deliverables:** working camera or the flag stays off; measured CPU/memory
  against `07` (not in the M6 baseline).
- **Tests:** 2-peer loopback video, 3-peer cap, leave/stop track release, CPU
  and memory measurement.
- **Rollback:** feature flag restores the audio-only plane.
- **Status:** gated.

### M8 — Responsive and scaling — presentation
- **Scope:** real 1280 layout, panel collapse order, 44px sidebar strip,
  emergency layout 940–1024, DPI and multi-monitor rules, truncation audit;
  window minimum stays 940×620.
- **Depends on:** M4–M7.
- **Deliverables:** every screen with a real 1280 reference and a working
  minimum layout.
- **Tests:** `05-RESPONSIVE.md` §9 matrix by measurement; no horizontal
  scrollbar; 100–200% scaling on two displays.
- **Rollback:** revert compact values; the 1920 layout was not replaced.
- **Status:** ready after approval; not approved. **Important:** uncommitted
  M8-era modifications already exist in the working tree (22 files under `src/`
  and `tests/`); this milestone must start by inspecting them, not by
  overwriting them.

### M9 — Windows lock handling — **gated, Rust**
- **Scope:** register `WTSRegisterSessionNotification`, handle
  `WM_WTSSESSION_CHANGE`; on lock revoke the control grant, release held input
  and stop camera capture; the audio behaviour on lock needs its own decision.
- **Depends on:** M6; lock approval.
- **Deliverables:** handler, grant revocation, input release, capture stop.
- **Tests:** lock/unlock on Windows 11, grant revoked, input released, no
  silent restore, two-PC manual check.
- **Rollback:** remove the handler; the PDF rule returns to being a documented
  limitation, never a claim.
- **Status:** gated; currently **not implemented**.

### M10 — Verification (performance, accessibility, cross-PC) — final gate
- **Scope:** run `07-PERFORMANCE.md` §7 on a release build; audit keyboard and
  contrast per `08-QA-CHECKLIST.md` §§4–5; repeat the manual cross-PC checklist
  or state that it was not repeated; re-run gated milestone tests or state that
  they were not run; update statuses.
- **Depends on:** every implemented milestone.
- **Deliverables:** a written verification record with measured numbers and a
  Verified/not verified/known-limitation classification.
- **Tests:** measured runs only; never invent a number.
- **Rollback:** not applicable; verification does not change behaviour.
- **Status:** final gate; no row becomes production-verified before it.

---

## F. Risks and performance

### Measured baseline and budgets

Baseline from `07-PERFORMANCE.md` §2: Windows 11, i5-14400F, 16 GB, RTX 3060,
release build, one host + one viewer on loopback, 1280×720 capture. The redesign
is held to a budget; the budgets are **targets, not results**.

| Metric | Measured baseline | Budget after implementation |
| --- | --- | --- |
| Idle CPU (Home open) | 0.4% | ≤ 0.6% |
| Idle memory | 439 MB | ≤ 470 MB |
| Voice-only CPU added | 16.7% | ≤ 17.7% |
| Host streaming CPU added | 42.8% | ≤ 44.3% |
| Worst case (voice + stream + spectator) | 55.9% | ≤ 58.4% |
| Viewer CPU (voice + stream) | 29.1% | ≤ 31% |
| Memory in a streaming session | 639 MB | ≤ 679 MB (+40 MB) |
| Frame time at rest / stage + chat | not measured | ≤ 2 ms / ≤ 4 ms (95th percentile) |
| Startup to interactive | not measured for the redesign | current release + ≤ 150 ms |
| Long task during navigation | none observed | none > 50 ms |

Camera-in-voice has **no baseline** and must be measured separately in M7. No
claim is made that the redesign improves performance; the goal is that it does
not measurably harm it. The design supports the budget through: no
`backdrop-filter`, no glow or pulsing, colour/opacity-only transitions, shadows
only on floating surfaces, virtualised lists above 200 rows, local fonts, and at
most three continuous animations (spinner, typing dots, level meter), none while
idle.

### Top risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| The dense 1920 layout hides truncation at 1280. | Medium | A real 1280 layout per screen; panel-width measurement, not by eye; 940–1024 emergency check. |
| Hairline-only states fail non-text contrast. | High | States also change background/text or add the focus ring; selected rows use the accent inset plus background; focus ring uses `--accent-bright` (10.18:1). |
| UI cost while the host is encoding. | High | No blur/glow/row animation; stats at 1 Hz; measure against the budgets before shipping; simplify the UI, not the media path. |
| Camera tiles push CPU/memory over budget (host at 55.9% already). | High | Cap 3 cameras; pause hidden senders; measure in M7; keep camera off by default. |
| Window tabs or PiP orphan a session. | High | Tabs share one media session per window; PiP is a view over the existing stage; closing either follows the existing leave/stop path. |
| Remote-control UI misrepresents revocation or held input. | Critical | Do not change the M5-verified teardown paths; mirror existing server events; release input on stop, expiry and disconnect. |
| Windows lock rule is claimed but has no handler. | Critical | Keep it gated M9 and visibly unimplemented; never present "control ended" as lock enforcement until tested. |
| FTS5 migration grows the database or slows startup. | Medium | Bounded backfill and prefix queries; down migration; Stage A fallback; startup cost remains unmeasured on a 10k corpus. |
| Groups schema loses or duplicates membership. | High | Additive tables behind a flag; up/down tests; backup before migration. |
| Simulated prototype is mistaken for a working backend. | Medium | Every simulated surface is labelled; this review and the QA register keep the distinction. |

### Streaming, camera and media plane

- Streaming is one host + two viewers (host not counted); one encoded stream per
  viewer, roughly 3–8 Mbps per viewer at the presets. Larger audiences need an
  SFU, which is **not** part of the plan.
- Capture never starts without the Windows picker and an explicit choice; the
  host can pause/resume using the existing capture track; a frame stall replaces
  the LIVE badge with a waiting overlay and auto-ends after 30 s.
- Camera video is **not** in the measured baseline. M7 must measure CPU and
  memory with 2 and 3 peers; until then, camera performance is **unverified**.
- No recording exists and none is added.

### WebRTC, NAT and TURN

- Voice is a peer-to-peer audio mesh; peers still need STUN and often TURN. The
  server supplies STUN defaults and optional TURN credentials to signed-in
  clients; TURN relays media and consumes bandwidth, so it is off unless
  configured.
- Self-hosted TURN is **open and unverified**; no relay becomes mandatory and
  no paid service is introduced.
- Control runs over a dedicated WebRTC data channel; focus loss, reconnection
  and NAT do not silently restore permissions.

### Remote-control safety

- Injection uses Win32 `SendInput`; it is **focus-based, not a security
  sandbox**. Elevated games and kernel anti-cheat may reject synthetic input.
- One controller per host at a time, FIFO queue, explicit approval, instant
  revoke/retake, emergency stop `Ctrl Alt F12`, automatic release on every
  disconnect, stream stop and app-exit path.
- The UI reflects existing server events; it must not invent a new teardown path.
  The M6 soak and reconnect results remain the evidence for the existing paths.

### Windows lock and session behaviour

- **No session/lock notification is registered today.** The PDF rule ("locking
  Windows revokes remote control immediately") is **not implemented and
  unverified**.
- Intended behaviour after M9: on lock revoke the grant, release held keys/buttons
  and stop camera capture; whether audio continues is a product decision.
- Removing a grant must never restore it after reconnection; the controller
  requests approval again.
- Until M9 is implemented and tested, every mention of the rule stays a documented
  limitation.

### Database migration and rollback

- The approved additive migrations are Groups (M5c), Servers/Channels (M5d)
  and the implemented FTS5 index (M5b). Each needs an up migration, a down migration,
  a backup and a tested data-preservation path.
- No milestone mixes a visual change with a schema change.
- If a migration fails or a budget is exceeded, the milestone is reverted; the UI
  must remain honest (no half-enabled gate).

### Accessibility and focus management

- Contrast is computed against the real tokens: primary 17.36:1, secondary
  7.62:1, tertiary 5.13:1 on the app ground; tertiary is **not** used on raised
  rows (4.27:1). Disabled text is never essential and always has opacity plus a
  `not-allowed` cursor.
- Focus is `:focus-visible` only, 2px `--accent-bright`, and never relies on the
  low-contrast accent hairline. Status colours always pair with text or an icon.
- **Stage 7 could not verify a focus trap or reliable Tab order** in the
  prototype; the production dialog pattern still needs an implementation
  decision and a keyboard audit in M10.
- `Ctrl Shift M` and `Ctrl D` are documented but have no prototype handler;
  they must be implemented and tested, not assumed.

### Minimum window and responsive behaviour

- Design minimum is 1024×640 with the 44px sidebar strip, closed context/members
  and a visible composer; the Tauri minimum stays 940×620 and is not raised.
- Below 940×620 no layout is promised; the window cannot reach it.
- The main column never drops below 764px; below that the sidebar overlays the
  workspace behind a scrim.
- `Ctrl Shift S` collapses the sidebar; a panel the user collapsed is not
  reopened by resizing; no horizontal page scrollbar at any supported size.
- DPI is logical pixels only (no double scaling); moving between 100–200% and
  between monitors re-renders and does not restart the UI.

---

## Readiness gates and verdict

1. **Gate 1 — decision record:** the user decides C1–C14 (approved, deferred or
   rejected). The 2026-12-07 amendment approved C1, C2, C3, C7, C8, C9 and C12.
2. **Gate 2 — implementation start:** explicit approval of the roadmap. The
   approved milestones are being delivered on `deepseek/redesign`.
3. **Milestone status:** M5a/M5b/M5c/M5d, M6 and M7 camera are implemented;
   M9 lock, M11 tabs, M12 PiP and M13 transfer are approved but not implemented.
4. **Gate 4 — M10:** only measured, repeated verification can mark production
   behaviour; no prototype evidence substitutes for it.

**Verdict:** the design package is internally consistent and implementable on the
existing Tauri 2 / React / WebView2 / SQLite stack, with gated exceptions for
Groups, persistent search, camera-in-voice and Windows lock. It is **not
approved for implementation**. The remaining blockers are product decisions, not
unknown design work. No screen, state or interaction in `design-concepts/` is
production-verified, and the prototype is fixture data with simulated actions.

## Evidence index

- `00-README.md` — package layout, non-negotiables, simulated/real table.
- `01-DESIGN-SYSTEM.md` — tokens, typography, dimensions, effects, migration map.
- `02-COMPONENTS.md` — component anatomy, sizes, variants and states.
- `03-INTERACTIONS.md` — navigation, screens, state machines, conflicts.
- `04-KEYBOARD-SHORTCUTS.md` — global/in-app shortcuts, focus rules.
- `05-RESPONSIVE.md` — breakpoints, 1920/1280 layouts, collapse order, limits.
- `06-FEASIBILITY.md` — feasibility verdicts, decisions, gated plans, risks.
- `07-PERFORMANCE.md` — measured baseline, budgets, verification method.
- `08-QA-CHECKLIST.md` — coverage, states, a11y, non-negotiables, register.
- `09-ROADMAP.md` — milestone detail, dependencies, testing, rollback.
- `stage6/AUDIT.md`, `stage6/GIT-BASELINE.md`, `stage6/README.md` — evidence.
- `stage7/VALIDATION.md` — inspected screens, fixes, gaps, verification level.
