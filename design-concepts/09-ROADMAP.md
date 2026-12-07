# Implementation roadmap — Obsidian Quiet

This roadmap starts **only after explicit approval of this design package**. It
does not touch production code before then. Each milestone is small, keeps the
application working, is tested, and is separately revertible.

Approval of this roadmap means: (1) the visual direction is accepted, (2) the
product decisions marked "proposed" in `06-FEASIBILITY.md` §5 are decided, and
(3) the viewer-cap contradiction is resolved (code already says two viewers,
host not counted).

Work is separated by class so a presentation change never hides a data or media
change:

| Class | Milestones | What changes |
| --- | --- | --- |
| Presentation | M1–M4, M5 (UI), M6 (UI), M8, M10 | Tokens, layout, components, states |
| Backend / database / index | M0 (docs), M5a, M5b, M5c, M5d | Protocol, API, schema, query; M5a/M5b/M5c/M5d approved and implemented |
| Media plane / Rust | M7 (camera), M9 (Windows lock) | WebRTC video, Windows session handling; each gated and measured |

## Rules for every milestone

1. Read the files before editing; never overwrite unrelated changes.
2. No milestone mixes a visual change and a data/schema change.
3. After each milestone: the app builds, a focused test/typecheck passes, and a
   manual smoke test covers the changed screens. Report actual results, not
   "should work".
4. Each milestone leaves `main` usable; no half-migrated purple/obsidian screens
   at the end of a milestone.
5. Existing user data, the database schema and the server contract are preserved
   unless a milestone explicitly (and separately) changes one with a migration.
6. Performance and accessibility are checked at a milestone that touches them,
   not only at the end.

---

## M0 — Resolve inconsistencies and freeze the package (no UI)

**Goal:** remove contradictions the design depends on, so implementation does not
build against a stale doc.

- Confirm the stream viewer cap: two viewers, host not counted
  (`STREAM_MAX_VIEWERS = 2`). `docs/STREAMING.md`'s "four-viewer cap" is stale;
  fix the docs only and do not change the server constant.
- Fix `docs/ARCHITECTURE.md`'s "capped at four" video viewers to the decided
  cap.
- Record the decisions from `06-FEASIBILITY.md` §5 in a short `docs` note:
  window tabs, Groups model (with the §6.1 plan), PiP, Games placement, camera
  in voice (gated M7), Windows lock (gated M9), search Stage A/B and file
  transfer (proposed only). Mark each as approved, deferred or rejected.
- Update `00-README.md` statuses so no deliverable is marked complete before it
  exists.

**Files:** `docs/STREAMING.md`, `docs/ARCHITECTURE.md`, `docs/STATUS.md`,
`design-concepts/00-README.md`.
**Tests:** a focused check that the existing constant equals 2; no server change
expected.
**Exit:** one cap value in code and docs; decisions recorded. **No UI change.**
**Revert:** docs-only change plus a constant.

### M1 — Design tokens, fonts and base layer (visual foundation only)

**Goal:** replace the purple token values with Obsidian Quiet, add the new token
names, bundle the fonts, and keep every screen's layout unchanged.

- Rewrite `src/design/tokens.css` values per `01-DESIGN-SYSTEM.md` §2.9; add
  `--accent-line`, `--line-hairline`, `--surface-float`, `--text-disabled`,
  `--status-*-wash`.
- Add locally bundled WOFF2 files (Manrope, IBM Plex Mono) with `@font-face`,
  `font-display: swap`, and preload; remove any Google Fonts import if present.
- Align `src/design/base.css` (focus ring, scrollbars, selection, reduced
  motion) with the spec.

**Files:** `src/design/tokens.css`, `src/design/base.css`, font assets.
**Tests:** build + typecheck; a focused check that tokens resolve (CSS build or a
visual smoke test of three screens).
**Exit:** app builds, all screens render with the new palette (layout unchanged),
no purple value remains in the token set.
**Risk:** a few hard-coded purple values in features; find them with a search
before deleting the old values. Keep the old value mapping in the doc, not in CSS.

### M2 — Shell: title bar, rail, sidebar (navigation skeleton)

**Goal:** the approved rail (64/56), title bar (40), sidebar (232/44 strip,
resizable), context/members widths, and the voice dock frame — with navigation
and history preserved.

- Rebuild `src/app/App.tsx` shell region and `src/app/NavRail.tsx` to the new
  metrics and states.
- Extend `src/state/ui.ts` types only where needed (`View` for new destinations,
  panel collapse, sidebar width), keeping existing history/palette/toast
  behaviour and the existing shortcuts (`Ctrl K`, `Ctrl Shift M`, `Ctrl D`,
  `F11`, `Esc`).
- Sidebar: collapse to the 44px strip, persist the width locally, keep unread
  dots; no auto-join voice on restore.

**Files:** `src/app/App.tsx`, `src/app/NavRail.tsx`, `src/state/ui.ts`,
shell CSS.
**Tests:** existing UI tests pass; add a test for restore-not-joining voice and
for sidebar collapse.
**Exit:** every destination reachable, history works, 1920 and 1280 shells match
references, no layout regression in screens.
**Risk:** the shell is one large file; edit in small replacements, build after
each.

### M3 — Component primitives

**Goal:** implement the component library once and refactor screens to use it, so
there is one visual language.

- Buttons (5 variants × 3 sizes), icon buttons, fields, search, text area,
  toggles, checkboxes, radios, sliders, segmented controls.
- Rows, cards, panels, avatars/presence, tabs, menus, dialogs, toasts, tooltips.
- Loading/empty/error/offline primitives.
- Focus, pressed, disabled, permission-restricted states per the spec.

**Files:** `src/design/` components + feature CSS; each screen migrated.
**Tests:** focused tests for toggle/switch semantics, dialog focus trap/return,
toast live region; visual smoke.
**Exit:** no screen has a bespoke button/input; all states in §2 of the checklist
representable.
**Risk:** churn across many files; do it screen by screen, each buildable.

### M4 — Conversation screens: Home, Friends, Messages, Settings

**Goal:** implement the approved screens with the new components; simulated data
labelled where the backend is absent.

- Home: greeting, continue, activity, favourites, play-again, new-user empty.
- Friends: filters, list, profile panel, add friend dialog, pending/blocked.
- Messages: DM list, conversation, call detail; groups per the approved decision.
- Settings: all categories (appearance, voice, streaming, notifications,
  privacy, shortcuts, about), mic test dialog.

**Files:** `src/features/home`, `friends`, `messages`, `settings`; `src/state/ui.ts`
modal types; store slices as needed (UI only).
**Tests:** navigation tests per screen, add-friend validation, settings control
behaviour; no backend change.
**Exit:** screens match references at 1920; empty/error states work; sending is
still honest (queued/failed).
**Risk:** settings surface can outgrow the backend; only enable controls with
real behaviour (future ones show a disabled state).

### M5 — Server, Rooms, Notifications, Search, Palette

**Goal:** remaining screens and global surfaces, including server overview, text
channels, context menus, search index and command palette.

- Server workspace + overview, text channel (mentions, unread), rooms browser +
  filters, notifications list + filters/DND.
- Search overlay UI only: the in-memory index is M5a, the persistent FTS5 index
  is M5b. The command palette, context menus and destructive dialogs.
- Groups ship in the approved M5c amendment: private invitation-only
  conversations with persistent text and Group Voice, including screenshare and
  remote control. See `stage8/M5C-GROUPS-AMENDMENT.md`.
- **M5d (approved amendment):** the real persistent Server/Channel backend and
  the completed Server UI. M5c and M5d are the approved schema exceptions;
  see `stage8/M5D-SERVERS-AMENDMENT.md`. Replies remain deferred; the FTS5
  index is implemented separately as M5b.

**Files:** `src/features/room`, `notifications`, `search`, `palette`;
`src/state/ui.ts`.
**Tests:** search indexing/truncation test, notification DND test, dialog
destructive test.
**Exit:** all screens reachable by keyboard; search works locally; no screen is
missed from `03-INTERACTIONS.md` §2.
**Risk:** the local search index could slow startup; measure per `07-…` §5.

### M5a — Search, in-memory conversation index (approved, no migration)

**Goal:** search authorized DMs, Groups, Server text channels and Rooms without
touching the schema.
**Files:** `src/lib/search`, `src/features/search`, workspace indexing hooks.
**Tests:** all four scopes, duplicates, incoming updates, permission removal,
snippets, bounds, route mapping and 200-row cap.
**Exit:** search works for the session; no persistence claim. Implemented per
`stage8/M5A-SEARCH-AMENDMENT.md`.
**Rollback:** revert the client-only files; the prior overlay still works.
**Approval:** granted for M5a; persistent FTS5 is M5b.

### M5b — Search, SQLite FTS5 (approved, migration, implemented)

**Goal:** persistent FTS5 index with a schema migration and trigger upkeep.
**Files:** `server/src/search.ts`, migration v3, D1 `0006_search.sql`, rollback,
search route and capability, client persistent-search path.
**Tests:** all four scopes, trigger insert/update/delete, restart persistence,
membership revocation, migration up/down and backfill, Bun and D1 query paths.
**Exit:** results survive restart; local Wrangler D1 migration/query verified;
M5a remains the fallback. Implemented per `stage8/M5B-SEARCH-PERSISTENCE.md`.
**Rollback:** down migration drops only the FTS table and triggers; messages and
conversations stay, and M5a remains usable.
**Approval:** granted for M5b.

### M5c — Groups (approved amendment, implemented)

**Goal:** private invitation-only groups with persistent text, Group Voice,
screenshare and remote control, reusing the existing media plane.
**Authority:** `stage8/M5C-GROUPS-AMENDMENT.md`.
**Files:** `server/src`, Cloudflare D1 migration, `shared/protocol.ts`, Messages
and Group UI.
**Tests:** invite/join/leave/delete, expiry and reuse, membership/capacity,
persistence, Group Voice, stream/control consent and revocation, migration up
and down preserving Room/DM/Server rows.
**Exit:** Groups work on Bun and Cloudflare contracts; Room/DM/Server behaviour
is unchanged.
**Rollback:** Bun M5c down after stopping the service; manual D1 rollback.
**Status:** implemented on `deepseek/redesign`; not deployed by this slice.

### M6 — Session screens: Voice, Streaming, Remote control (no camera)

**Goal:** restyle (not rebuild) the voice, streaming and remote surfaces and show
every state the existing planes publish.

- Voice channel + voice tiles. Camera tiles are **not** part of M6: they are the
  gated media milestone M7. Without M7 the UI shows audio-only tiles and the gap
  is documented.
- Stream stage, stats (1 Hz), pop-out/PiP per decision, start/pause/end states.
- Remote request card, countdown, active bar, key chips, revoked/locked states.
- No file transfer card in M6: transfers are proposed only (`06` §6.5).

**Files:** `src/features/room` voice/stream/remote surfaces, presentation
helpers (`src/lib/stream/presentation.ts` if it exists), Rust untouched.
**Tests:** focused UI tests over the existing event/state shapes; verify no
teardown path acquired a new UI-triggered call (the M5 verified paths stay the
only ones).
**Exit:** every state in `03-INTERACTIONS.md` §3 is visible and honest;
`Ctrl Alt F12` is documented while control is active; no auto-join/auto-restore.
**Risk:** a high-risk milestone; do not change media logic. If a state needs
new backend data, stop and report it rather than simulating in the product.

### M7 — Camera in voice (gated, media plane)

**Goal:** the §6.3 plan only if approved: a video transceiver per voice peer,
≤3 cameras, explicit toggles, capture cleanup.
**Files:** `src/lib/voice`, `src/lib/voice/session.ts`, the voice tile component.
**Tests:** 2-peer loopback video, 3-peer cap, leave/stop track release; measure
CPU/memory against `07` budgets (not in the M6 baseline).
**Exit:** camera works, or the flag stays off and the UI remains audio-only.
**Rollback:** feature flag returns the audio-only plane.
**Risk:** CPU while encoding; largest media risk in the package.

### M8 — Responsive and scaling

**Goal:** implement the 1280 layout as a real adaptation, the minimum window and
DPI rules.

- Token-level compact values, panel collapse order, sidebar strip overlay below
  1024, emergency layout 940–1024, truncation audit.
- Window minimum stays 940×620; design documents 1024×640.

**Files:** tokens (responsive values), shell CSS, each screen's compact rules.
**Tests:** the test matrix in `05-RESPONSIVE.md` §9, done manually and by
measurement; no horizontal scrollbar check.
**Exit:** every screen has a real 1280 reference and the minimum layout works.
**Risk:** a shrunk 1920 layout passing by eye; measure the panel widths.

### M9 — Windows lock handling (gated, Rust)

**Goal:** the §6.4 plan only if approved: register
`WTSRegisterSessionNotification`, handle `WM_WTSSESSION_CHANGE`, revoke the
control grant, release input and stop camera capture on lock.
**Files:** `src-tauri/src/control.rs`, `src-tauri/src/lib.rs`.
**Tests:** lock/unlock on Windows 11, grant revoked, input released, no silent
restore; manual two-PC check.
**Exit:** the PDF rule is implemented and verified, or it stays documented as a
known limitation (never claimed).
**Rollback:** remove the handler; the gap is reported again.

### M10 — Verification (performance, accessibility, cross-PC)

**Goal:** prove the redesign, with the same honesty as `M6_VERIFICATION.md`.

- Run `07-PERFORMANCE.md` §7 on a release build; write the results with the
  Verified/not verified classification.
- Run `08-QA-CHECKLIST.md` §5 (a11y, contrast, reduced motion), the §4 keyboard
  audit and the §11 verification register; no row becomes production-verified
  from the prototype.
- Repeat the manual cross-PC checklist in `docs/M6_VERIFICATION.md` on the
  redesigned UI (or state clearly that it was not repeated).
- Re-run the gated milestones' tests (M7, M9) or state clearly that
  they were not run because they are not approved.
- Update `00-README.md` statuses and add the verification record.

**Files:** `docs/` verification note, `design-concepts/00-README.md`.
**Tests:** none new beyond the measured runs; a build + full focused suite.
**Exit:** the package states what was measured, what was not, and the redesign is
either within budget or the deviation is documented.
**Risk:** a reported number that was not measured; never do this.

---

## Order, dependencies and what is not in a milestone

| Order | Milestone | Class | Depends on | Approved decisions needed |
| --- | --- | --- | --- | --- |
| 1 | M0 docs/decisions | Backend/docs | Approval | Viewer cap, decisions 2–11 |
| 2 | M1 tokens/fonts | Presentation | M0 | — |
| 3 | M2 shell | Presentation | M1 | — |
| 4 | M3 components | Presentation | M1, M2 | — |
| 5 | M4 conversation screens | Presentation | M3 | Sidebar resize |
| 6 | M5 server/rooms/notifications/palette | Presentation | M3, M4 | Games placement |
| 7 | M5a search in-memory | Client index | M5 | Approved amendment; implemented |
| 8 | M5b search FTS5 | Database | M5a | Approved; implemented |
| 9 | M5c Groups | Backend | M3, M4 | Approved amendment; implemented |
| 10 | M6 voice/stream/remote UI | Presentation | M3, M5 | PiP |
| 11 | M7 camera in voice | Media plane | M6 | Camera §6.3 |
| 12 | M8 responsive | Presentation | M4–M7 | — |
| 13 | M9 Windows lock | Rust / media | M6 | Lock behaviour §6.4 |
| 14 | M10 verification | All | All | — |

**Not in any milestone** (deliberately): message editing, stream recording, a
second simultaneous controller, gamepad forwarding, macOS/Linux input, a light
theme, a new app name/icon (temporary placeholders stay), server-side TLS,
installer signing, window tabs, picture-in-picture and file transfer. The last
three are proposed-only presentation extras (`06` §6.5) and need explicit
approval before they get a milestone. Each is a product decision or a release concern, not this
redesign.

## Testing strategy per milestone

- Prefer the existing test setup; do not add a new test framework.
- Focused unit tests for logic the milestone changes (sidebar state, restore
  defaults, search indexing, dialog focus, DND filters).
- Migration tests for M5b/M5c: up, down, rebuild and data preservation.
- Media tests in M7/M9: loopback video, camera cap, lock/unlock, input release.
- One manual smoke path per changed screen at 1920 and 1280.
- No broad end-to-end suite as a substitute for the smoke path; no claim of
  cross-PC verification from a loopback run.

## Rollback

Every milestone is a mergeable commit (or small set) behind no long-lived branch.
Reverting a milestone must restore a working app: no milestone changes the
database schema without its own documented migration, a backup and a down
migration. M5b/M5c run behind feature flags; M7/M9 behind flags with teardown
tests. A reverted gate must leave the UI honest, not half-enabled.

## Architecture evaluation

Keeping Tauri 2, React, WebView2/WebRTC and SQLite is the default. Changes are
proposed only where evidence shows a missing capability: Windows lock handling
(no notification exists), camera video (the voice plane is audio-only), Groups
(no model exists) and persistent search (no index exists). Each is isolated,
gated, tested and revertible; none replaces a working system. If a future
measurement shows a change is not justified, the milestone is dropped rather than
forced.

## Definition of done for the overall redesign

1. Every deliverable in `00-README.md` exists and is current.
2. No screen is purple; no mixed palette.
3. 1920 and 1280 references exist for every screen, and the app matches them.
4. Every state in `03-INTERACTIONS.md` is implemented or explicitly deferred.
5. `08-QA-CHECKLIST.md` is fully checked or has documented exceptions.
6. Performance and accessibility are measured, within budget or documented.
7. Nothing from the PDF's non-negotiables is violated; every decision is
   recorded, and unimplemented rules (Windows lock, camera) are reported as gaps,
   not claimed.
8. Verification levels are explicit: captured, visually inspected, interactively
   tested, production-verified; no gated milestone is claimed from the prototype.
8. The final report states what was done, what changed, what remains and the
   risks — without claiming unverified success.
