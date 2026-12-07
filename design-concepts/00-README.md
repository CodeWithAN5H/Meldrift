# Meldrift redesign package

**Concept A — Obsidian Quiet**
Design package for the Meldrift desktop product. Everything here is a
specification or a prototype: **no production code has been changed.**

- Source of truth for requirements: the original 18-topic planning PDF
  (extracted text kept in `.cloud-attachments/`).
- Visual source of truth: the approved Concept A screens in `stage4/` and
  `stage5/`.
- Everything in this folder is design work; `src/` and `src-tauri/` are
  untouched.

---

## 1. Package layout

| Path | What it is | Status |
| --- | --- | --- |
| `01-DESIGN-SYSTEM.md` | Tokens (colour, type, dimensions, effects) and the migration map from the current purple token set | Corrected 2026-12-03; not production-verified |
| `02-COMPONENTS.md` | Component library: anatomy, sizes, variants, every state, behaviour | Corrected 2026-12-03; not production-verified |
| `03-INTERACTIONS.md` | Transitions, state machines and permission flows | Corrected 2026-12-03; not production-verified |
| `04-KEYBOARD-SHORTCUTS.md` | Global and contextual shortcut reference | Corrected 2026-12-03; not production-verified |
| `05-RESPONSIVE.md` | 1920×1080 primary, 1280×720 validation, collapse rules, DPI, multi-monitor | Corrected 2026-12-03; not production-verified |
| `06-FEASIBILITY.md` | Implementation reality against the actual Tauri/React/WebRTC code | Corrected 2026-12-03; not production-verified |
| `07-PERFORMANCE.md` | Measured baseline, design budgets, architecture review | Corrected 2026-12-03; not production-verified |
| `08-QA-CHECKLIST.md` | Validation checklist and unresolved decisions | Corrected 2026-12-03; not production-verified |
| `09-ROADMAP.md` | Milestones for implementation, gated on approval | Corrected 2026-12-03; not production-verified |
| `mockups/app.html` | Connected prototype (simulated data, clearly marked) | Working prototype (simulated data); Stage 6 routes added |
| `mockups/stage6.css`, `mockups/stage6.js` | Stage 6 prototype extension: new screens, overlays, dialogs, routed navigation | Working prototype extension |
| `stage4/` | Approved Home + Server Workspace references (1920 and 1280) | Approved |
| `stage5/` | Approved Friends, Messages, Voice, Streaming, Settings, Notifications, states (1920 and 1280) | Approved |
| `stage6/` | Stage 6 references: 13 screens × 2 sizes (26 PNGs) — Rooms, Groups, Server overview, Text, Camera, Remote, Pop-out, Search, Palette and 4 dialogs; index in `stage6/README.md` | Captured; Stage 7 Rooms recaptures and validation in `stage7/VALIDATION.md` |
| `stage6/AUDIT.md` | Correction-pass audit: token counts, contrast measurements, font licences, code facts and verification levels | Evidence; not production verification |
| `stage6/GIT-BASELINE.md` | Recorded Git baseline before the correction pass | Evidence |
| `stage7/VALIDATION.md` | Stage 7 final prototype validation: inspected screens, interaction tests, fixes, remaining gaps and pending approvals | Evidence; prototype only |
| `stage8/FINAL-REVIEW.md` | Stage 8 consolidated final design review: approved/provisional/unresolved decisions, implementation dependencies, gated roadmap, risks and project-sharing record | Evidence; M5c/M5d implementation recorded in their amendments |
| `stage8/M5C-GROUPS-AMENDMENT.md` | M5c Groups amendment: ownership/membership, hashed single-use invites, the shared message store, Group Voice, screenshare and remote-control reuse | Approved amendment; implemented on `deepseek/redesign` |
| `stage8/M5A-SEARCH-AMENDMENT.md` | M5a in-memory conversation search: indexing/update rules, live authorization, bounded memory, snippets, navigation and states | Approved amendment; implemented on `deepseek/redesign` |
| `stage8/M5B-SEARCH-PERSISTENCE.md` | M5b persistent FTS5 search: triggers, backfill, Bun/D1 compatibility, permission SQL, migration and rollback | Approved amendment; implemented on `deepseek/redesign` |
| `stage8/M7-CAMERA-AND-PRODUCT-AMENDMENT.md` | M7 camera in Room/Group/Server Voice, plus approved lock, Games, tabs, PiP, transfer and leave decisions | Approved 2026-12-07; camera implemented, later milestones planned |

**Status vocabulary.** Nothing in this package is production-verified. Captures
were made and visually inspected; prototype interactions were exercised; none of
that proves a feature works in the real application. Stage 7 completed the final
prototype pass and recorded it in `stage7/VALIDATION.md`. Stage 8 consolidated
the final design review, implementation dependencies and project-sharing
preparation in `stage8/FINAL-REVIEW.md` and `CONTRIBUTING.md`. Production work
is now limited to the approved amendments on `deepseek/redesign`: M5a, M5b, M5c,
M5d, the M6 active-session UI and M7 camera. M9 Windows lock, M11 window tabs,
M12 PiP and M13 file transfer are approved milestones but **not implemented**.
M10 is the final verification step and must be re-run after M11–M13.

`concept-a/`, `concept-b/`, `concept-c/`, `final/` hold the earlier Stage 2–3
exploration that led to Concept A. They are kept for traceability, not for
implementation.

---

## 2. What the product is

A free Windows desktop app where friends gather in rooms, talk over voice, watch
a host's game live and take turns controlling it. No subscriptions, no ads, no
premium tier. The redesign keeps that product and the PDF's decisions; it changes
the interface, not the promise.

Three conversation kinds must stay visibly distinct:

| Kind | What it is | Visual treatment |
| --- | --- | --- |
| **Private messages** | One-to-one DMs, and group DMs created explicitly | Friend avatar + presence dot; DM rail in the context panel |
| **Groups** | Private invitation-only groups outside a server (implemented as M5c) | Group mark (stacked initials); no channels; voice, screenshare, opt-in camera (M7) and remote control |
| **Servers** | Persistent spaces with Text and Voice channels | Square mark with initial; channel list; members panel |

A server is not a group and a DM is not a channel. The rail, the tab strip and
the context panel must keep them apart at all times (see `02-COMPONENTS.md`).

---

## 3. Non-negotiables carried from the PDF

These are design constraints, not suggestions. Each is verified in
`08-QA-CHECKLIST.md`.

1. Restoring a workspace never auto-joins voice.
2. The microphone starts muted and the camera starts off.
3. Camera calls support at most three participants in the initial release.
   **Implemented as opt-in M7 camera** in Room, Group and Server Voice; off by
   default, independent of screenshare. Physical-camera verification is
   reported separately.
4. Audio-only voice capacity is performance-dependent and is not promised as a
   fixed number in the UI.
5. One remote controller controls a broadcaster at a time.
6. Remote control requires explicit approval and can be revoked immediately.
7. Every disconnect releases held remote keys and mouse buttons.
8. Sensitive control permissions never silently restore after reconnection.
9. Locking Windows revokes remote control immediately.
   **Not implemented today** (no lock handler); gated M9, unverified.
10. Viewers never hear their own voices echoed through shared system audio.
11. Voice-chat playback is excluded from shared game/system audio.
12. There is no built-in stream recording in the initial release.
13. File transfers have no arbitrary app-level size cap. **Approved M13, not
    implemented yet**; P2P first, explicit acceptance, progress and interrupted-
    transfer handling are required.
14. Windows-first desktop experience.
15. Prefer less complexity and lower overhead over extra features.

---

## 4. How to read this package

- `01-DESIGN-SYSTEM.md` defines every value once. Components in
  `02-COMPONENTS.md` reference those tokens; they do not invent new colours,
  sizes, radii or timings.
- `03-INTERACTIONS.md` defines how states change and what the user sees, hears
  or gets told while they change.
- `05-RESPONSIVE.md` defines the compact layout; it is a real second layout,
  not a scaled-down 1920 canvas.
- `06-FEASIBILITY.md` states plainly what the current codebase can implement
  as designed, what needs work, and what must be documented as a limitation.
- `09-ROADMAP.md` is the only document that authorises production work, and
  only after explicit approval.

---

## 5. Simulated vs real

The prototype in `mockups/` is a connected interactive prototype. It is
explicitly **not** a working application:

| In the prototype | In the real product |
| --- | --- |
| Room, friend, message and participant data | SQLite / server-backed data |
| "Live" stream preview image | Real captured surface through WebView2 |
| Remote-control approval flow | Server-authorised grant + Win32 `SendInput` |
| Voice dots and meters | Real WebRTC audio levels |
| Settings values | Persisted settings, real devices |
| "Connected" indicators | Real socket and peer connection states |

No simulated call, stream or remote-control session is presented as connected to
a backend. The prototype never claims a backend is running. Window tabs,
picture-in-picture and file transfer are prototype presentation only and have no
implementation.

---

## 6. Stage 6 coverage and outstanding items

Connected in the prototype (`mockups/`): Rooms, Groups, Server overview, Text
channel, Voice + camera, Remote control (target/controller presentation), Stream
pop-out, Notifications (Stage 5), Settings (Stage 5), Search, Command palette,
context menus and four dialogs (Create room, Leave server, Add friend, Block
user). Navigation is hash-routed; `Ctrl K`, `Ctrl ,` and `Esc` work; toggles,
chips and radios respond; dialog actions show a simulated toast.

Still pending implementation: Windows lock handling (approved M9), window tabs
(M11), a real second-window PiP (M12) and file transfer (M13). Camera-in-voice is
implemented as M7; persistent FTS5 search is M5b; Groups are M5c and use a
persistent text model with voice, screenshare and remote-control handoff. Games
is a separate main navigation destination. The stream viewer cap is **resolved**:
one host + two viewers, host not counted; `docs/STREAMING.md` is stale. Details
are in `stage8/M7-CAMERA-AND-PRODUCT-AMENDMENT.md` and `09-ROADMAP.md`.

Stage 6 captures were reviewed for layout on the changed screens; Add friend,
Block and most 1280 variants were captured but not visually re-inspected. The
complete status is recorded in `stage6/README.md` §5.
