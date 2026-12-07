   # Technical feasibility report — Obsidian Quiet

   This report answers one question for every part of the design: **can the existing
   application implement this without contradicting the planning PDF, without replacing
   working systems, and without measurable harm?** It is based on the codebase and the
   milestone records, not on assumption.

   Sources: `README.md`, `docs/ARCHITECTURE.md`, `docs/STATUS.md`,
   `docs/M6_VERIFICATION.md`, `docs/VOICE.md`, `docs/STREAMING.md`,
   `docs/REMOTE_CONTROL.md`, `package.json`, `src-tauri/tauri.conf.json`,
   `src/app/App.tsx`, `src/state/ui.ts`, `src/design/tokens.css`.

   Verdicts: **Feasible** (fits the stack as designed), **Feasible with work**
   (needs new code but no new architecture), **Needs a decision** (product or PDF
   decision required), **Not feasible in scope** (documented limitation, not hidden).

   ---

   ## 1. What the design asks of the stack

   | Design need | Existing capability | Verdict |
   | --- | --- | --- |
   | Single desktop app, Windows-first | Tauri 2 + WebView2 | Feasible; no change |
   | React tree with one shell | React 19 + `App.tsx` mounts one shell | Feasible; the shell is replaced, not the framework |
   | Typed UI state, history, palette, toasts | `src/state/ui.ts` (Zustand) already holds `View`, `ModalKind`, `Toast`, history, palette and toasts | Feasible with work: extend types, don't replace the store |
   | Hand-written CSS with tokens | `src/design/tokens.css`, `base.css`, CSS modules/plain CSS | Feasible; token values change, structure stays |
   | Icons | Lucide | Feasible; the set is already used |
   | Local persistence | SQLite via rusqlite | Feasible; the design adds no new persisted data except view preferences |
   | Voice | WebView2 WebRTC mesh, Opus 48kbps, ≤8, TURN config on server | Feasible; the design only restyles |
   | Game streaming | `getDisplayMedia`, separate video peers, server-enforced 2 viewers | Feasible; restyle only |
   | Remote control | Tauri `SendInput`, approval grants, single controller, `Ctrl+Alt+F12` | Feasible; the redesign adds richer states and a countdown, all client-side |
   | Providers / server contract | provider-independent, Bun + Cloudflare adapters, WebSocket protocol in `shared/protocol.ts` | Feasible; nothing in the design is server-specific |
   | Fonts | — | Feasible with work: bundle WOFF2 locally (see §4) |
   | Window tabs | **Single window today** | Proposed presentation; excluded from the initial release unless approved (`06` §6.5) |
   | Sidebar resizing | Not present | Feasible with work: client-only width state |
   | Multi-tier DND / notification filters | Not present | Feasible with work: client-only setting |
   | Picture-in-picture stream window | Not present | Proposed second Tauri window; not implemented, excluded from the initial release unless approved (`06` §6.5) |
| Windows lock handling | **No session/lock notification exists** | Control revoke/release on lock is not implemented. Needs a gated Rust milestone M9 with a Windows session-notification plan (`06` §6.4); unverified |

   The redesign lives almost entirely in the **presentation layer**. The voice,
   streaming and control planes (`src/lib/voice`, `src/lib/stream`, the Rust
   `control.rs`, the server contract) are untouched by the visual identity, except
   where the design must show a state they already publish.

   ## 2. Feasibility per screen

   | Screen | Data it shows | Backend source | Feasible? |
   | --- | --- | --- | --- |
   | Home (continue / activity / favourites) | Rooms, games, recent conversations | Existing rooms, games and history tables | Yes; the current Home already has a landing surface |
   | Friends list + filters | Friends, requests, blocked | Existing friends API | Yes; "Pending" and "Blocked" may need existing status fields confirmed |
   | Add friend dialog | Search by handle | Existing friend request path | Yes |
   | DMs | Messages, typing, calls | Existing messaging + voice | Yes |
   | Groups | Member lists, invite, ownership | **Implemented as the approved M5c amendment** | Private invitation-only groups, persistent text and Group Voice, screenshare and remote control. See `stage8/M5C-GROUPS-AMENDMENT.md` |
   | Rooms browser | Capacity, filters, join | Existing rooms | Yes |
   | Server workspace | Channels, members, presence | **No server/channel schema existed** | Amendment approved: M5d adds servers, members, channels and reads (`stage8/M5D-SERVERS-AMENDMENT.md`) |
   | Server overview | Channels, members, counts | M5d tables | Yes, after M5d |
   | Text channels | Messages, unread, mentions | M5d tables + `messages.scope_type = channel` | Yes, after M5d; replies deferred |
   | Voice channels | Participants, states | Existing voice plane + M5d channel membership | Yes, after M5d; streaming stays Room-only |
   | Voice + camera | Camera tiles ≤3 | **Audio-only today** | Not present. A real media-plane change: new video transceiver on voice peers, ≤3, own gated milestone M7 with tests and rollback (`06` §6.3); needs approval |
   | Streaming host / pop-out | LIVE, stats, viewers | Existing M4 | Yes; "paused" is new UI over the same track |
   | Remote control | Requests, grants, keys | Existing M5 | Yes; countdown and key chips are client-side |
   | Notifications | All kinds, filters | Existing notification events (client-side) | Yes |
   | Settings | Every category | Existing settings; appearance/voice/mic test exist or are scoped | Feasible with work |
   | Search | Messages, people, rooms | **No index existed before M5a** | Stage A in-memory conversation index is implemented as M5a (`stage8/M5A-SEARCH-AMENDMENT.md`); Stage B persistent FTS5 search is implemented as M5b (`stage8/M5B-SEARCH-PERSISTENCE.md`) |
   | Command palette | Commands | Client-side | Yes |
   | Context menus / dialogs | — | Client-side | Yes |
   | States board / shortcuts sheet | — | Design-only | Yes |

   ---

   ## 3. What must not change

   1. **Tauri desktop architecture.** The design assumes a native window with
      Windows integration (drag regions, `SendInput`, capture picker). An Electron or
      browser-only rewrite would invalidate the remote-control and capture decisions.
   2. **SQLite data and schema.** The redesign adds only UI preferences by default.
      M5b FTS5 is approved and implemented; the approved M5c Groups and M5d server
      amendment adds servers, members, channels and reads plus `channel` as a
      message scope. No Room or DM row is migrated, merged or renamed; see
      `stage8/M5D-SERVERS-AMENDMENT.md`.
   3. **Server contract.** The WebSocket protocol, provider flexibility (Bun,
      Cloudflare) and the in-memory voice/stream/control membership model stay as
      they are. The design is not a reason to add a database of streams or grants.
   4. **P2P-first media.** No relay is introduced by the redesign, and no paid
      service becomes mandatory.
   5. **Windows-first behaviour.** Camera-start-off, mic-muted, no auto-join, one
      controller, revocation on lock: these are product rules the UI must reflect,
      not reinterpret.

   ---

   ## 4. Fonts — bundling, licensing and size

   - **Verified 2026-12-03: no font file is present in the repository** (no
   WOFF2/OTF/TTF tracked or under `src/design/`); bundling is M1 work.
- Manrope and IBM Plex Mono are both SIL Open Font License 1.1: bundling is
   permitted, renaming is not required, and the licence file must ship with the
   exact notices: "Copyright 2018 The Manrope Project Authors
   (github.com/googlefonts/manrope)" and "Copyright © 2017 IBM Corp. with
   Reserved Font Name 'Plex'". The fonts may not be sold on their own.
   - Manrope ships as a variable font; a single WOFF2 (Latin subset) is expected
   around 25–40 KB, a second subset (Latin extended) only if needed.
   - IBM Plex Mono ships as static weights; two WOFF2 files (400, 500) are expected
   around 20–35 KB each.
   - Total font budget: **≤ 150 KB** WOFF2, preloaded from the local bundle. No
   Google Fonts request, because the application must start offline and Windows
   may be on a metered connection.
   - Fallback chain: Segoe UI Variable → Segoe UI → system-ui. If the bundle fails
   to load, layout must not shift materially (metrics-compatible fallback is not
   guaranteed; the design tolerates one-line jumps only in the display heading).

   **Risk:** the fallback metrics differ, so the greeting and message lines can
   reflow once when the font loads. Mitigation: `font-display: swap`, the font files
   are local (load in the first frame in practice), and text is measured for the
   bundled font. This is a visual approximation, not a blocking defect.

   ## 5. Decisions required (product-level, not minor)

   These are the places where the design would make a product decision; each is
   proposed, not applied, and needs approval with the rest of the package.

   | # | Question | Proposal | Why it needs approval |
   | --- | --- | --- | --- |
   | 1 | Window tabs (multiple conversations in one window) | Approved as M11: adopt the strip as navigation; each tab is a saved route, not a separate process; closing a tab never leaves a session | New interaction model and new navigation state; not implemented yet |
   | 2 | Groups as a third conversation kind | Approved and implemented as M5c: invitation-only list inside Messages, with persistent text, one Group Voice room, screenshare and remote control (`stage8/M5C-GROUPS-AMENDMENT.md`) | Was backend work, not a restyle; delivered in its own approved milestone |
   | 3 | Picture-in-picture stream window | Approved as M12: a real separate Tauri window, movable/resizable, optional always-on-top, only while live; closing it never stops the stream or leaves voice. Not implemented yet (§6.5) | New window management and multi-window lifecycle |
   | 4 | Games as a Rooms filter, not a rail destination | **Approved 2026-12-07:** Games is a separate main navigation destination, not a Rooms filter | Navigation decision recorded; existing library stays the data source |
   | 5 | Camera video during voice | **Approved and implemented as M7:** one video transceiver on each existing voice peer for ≤3 cameras, opt-in, Room/Group/Server Voice; tests and rollback in §6.3 | Real media-plane work; physical-camera verification is still pending |
   | 6 | Rejoin-voice prompt after restore | Restore the channel as text, offer a one-click “Rejoin voice” banner, never auto-join | Matches the PDF's strongest rule; the UI must not hide the channel |
   | 7 | Sidebar width persistence | Persist width per window state in local settings | Adds a local preference; harmless but new |
   | 8 | Search indexing | Stage A in-memory conversation index is approved and implemented as M5a (no migration; 200-result cap); Stage B SQLite FTS5 persistent index with schema migration, rebuild and rollback is approved and implemented (M5b) — see §6.2 | Stage B changes the database; migration and rollback are implemented |
   | 9 | Viewer cap: two or four | **Two viewers, host not counted** (one host + two viewers). Code already does this: `STREAM_MAX_VIEWERS = ROOM_MAX_MEMBERS - 1 = 2`, `maxStreamViewers = min(2, members - 1)`. `docs/STREAMING.md`'s “four-viewer cap” is stale and contradicts the PDF, README and code | A product cap must be one number; docs-only fix in M0 |
   | 10 | Who owns "Games" data | Existing game library remains the source; the Home card reads it | No new data, but confirm the library stays |

   If 1–3 are rejected, the design still works: the window tabs can be dropped in
   favour of the rail, Groups can be dropped from Messages, and PiP can be dropped
   from the stream bar. Each is isolated in the component library.

   ## 6. Areas that need code beyond styling

   | Area | What is missing today | Size estimate |
   | --- | --- | --- |
   | Camera in voice | Voice peers carry audio only; camera needs a video transceiver, a second capture stream, ≤3 enforcement, camera-on state broadcast | Medium; media-plane work, not visual |
   | Group model | No group entity, membership or invite | Medium; data + API |
   | Search index | No local index over messages; only per-screen filtering | Medium; local SQLite FTS or in-memory index |
   | Window tabs / window state | Single-window shell | Medium; UI state and window lifecycle |
   | PiP window | No second window | Small–medium; Tauri window + shared stage component |
   | Sidebar resize | Fixed sidebar width | Small; client-only |
   | Notification filters / DND tiers | Single DND flag | Small; client-only |
   | Mic test dialog | Device selection exists? The plan lists it | Small; `getUserMedia` test + level meter |
   | Remote-control countdown / key chips | Exists as states, not as this presentation | Small; UI only |
   | Stream pause/resume | Host capture track pause | Small; `track.enabled` toggle + state broadcast |
   | Localisation of labels | UI text lives in components | Out of scope; the redesign keeps English |

   None of these require replacing Tauri, the database, the provider abstraction or
   the P2P media model.

   ### 6.1 Groups — approved M5c amendment

   **Status: approved and implemented.** `stage8/M5C-GROUPS-AMENDMENT.md` is the
   authority. It corrects this plan where it differed: Group Voice is not Room-only
   and reuses screenshare and remote control; ownership lives on `groups.owner_id`
   with no role table; invitations are stored only as SHA-256 hashes; and Group
   text reuses `messages.scope_type = 'group'`. The sketch below is kept as the
   original proposal.

   - Data: `groups(id, name, owner_id, created_at)`,
     `group_members(group_id, user_id, role, joined_at)`,
     `group_invites(token, group_id, created_by, expires_at, used_at)`. A group is
     not a server and grants no channels.
   - Protocol: `group.create`, `group.invite`, `group.join`, `group.leave`,
     `group.kick`, `group.rename`; each authenticated and membership-checked;
     invites are single-use and expire.
   - API: server routes mirroring the protocol; the owner is never client-supplied.
   - Migration: additive tables behind a feature flag; existing rooms and DMs are
     untouched; a down migration drops only the new tables.
   - Tests: invite/join/leave/kick/rename, expiry, permission denial, migration
     up and down.
   - Rollback: disable the flag and ship the UI without Groups; data stays inert.

   ### 6.2 Search — index plan (two gated stages)

   - **Stage A (M5a, no migration) — approved and implemented:** bounded
     in-memory per-session index over authorized DMs, Groups, Server text
     channels and Rooms; read-only warm-up yields between conversations; 200
     returned rows; no persistence. Permissions are checked when indexing and
     on every query. See `stage8/M5A-SEARCH-AMENDMENT.md`; rollback is reverting
     the client-only files.
   - **Stage B (M5b, approved and implemented):** `messages_fts` FTS5 table with
     insert/update/delete triggers, a backfill in migration v3, a Bun backup
     before upgrade and a down migration. D1 uses the same FTS5 shape in
     `0006_search.sql`; its export limitation for virtual tables is documented.
     Tests: all scopes, trigger upkeep, restart persistence, membership SQL,
     migration up/down and D1 local execution. Rollback: drop only the FTS table
     and keep Stage A/M5a usable. See `stage8/M5B-SEARCH-PERSISTENCE.md`.

   ### 6.3 Camera in voice — implemented M7 (2026-12-07)

   - **Status:** implemented on `deepseek/redesign`. One video transceiver per
     voice peer; capture starts only on an explicit camera toggle; tracks stop
     on leave, stop and reconnect. Reconnect never re-enables the camera.
   - The three-person voice cap is also the camera cap, so no fourth camera seat
     or fourth-toggle path exists. Camera and screenshare are independent.
   - Server Voice gains camera but still has no screenshare or remote control.
     Group Voice retains screenshare and consent-based control.
   - Tests: fake-capture lifecycle, video-transceiver/track replacement, camera
     state on Bun/Cloudflare, opt-out and reconnect. CPU/memory has **not** been
     measured; do not infer it from voice-only numbers.
   - Rollback: remove the camera transceiver and `camera` protocol field; voice
     returns to the existing audio plane.

   ### 6.4 Windows lock — approved M9, not implemented

   No lock/session notification is registered yet; the focus watchdog pauses
   injection but does not revoke the grant. The behavior below is approved for
   M9 and must not be described as shipped.

   - Rust: register `WTSRegisterSessionNotification` on the target window and
     handle `WM_WTSSESSION_CHANGE` (lock/unlock); on lock revoke the control
     grant, release held keys/buttons and stop camera capture.
   - Voice and stream sessions continue (audio), as proposed in `03` §11 row 4;
     this product point needs approval.
   - Tests: lock/unlock on Windows 11, grant revoked, input released, no silent
     restore; plus a manual two-PC check.
   - Rollback: remove the handler; the PDF rule stays unimplemented and must be
     reported as a known limitation, never claimed.

   ### 6.5 Proposed presentation extras (not implemented)

   Window tabs, picture-in-picture and file transfer appear in the prototype
   only. There is no tab state, no second Tauri window and no transfer code
   today. Each needs explicit approval and its own milestone (tabs: window state;
   PiP: second window; transfer: peer protocol and disk handling); otherwise they
   are excluded from the initial release. No simulated surface may be described
   as working.

   ---

   ## 7. Risk register

   Likelihood/impact are for implementing the full design.

   | # | Risk | Likelihood | Impact | Mitigation |
   | --- | --- | --- | --- | --- |
   | R1 | Buttoned-down 1920 layout does not actually fit 1280 (hidden truncation) | Medium | Medium | Capture every new screen at 1280 first-class, per `05-RESPONSIVE.md`; test the 1024 minimum |
   | R2 | Hairline-only borders fail non-text contrast, making states invisible | Medium | High | Never rely on a border alone; selected rows use accent inset + background; focus ring at 7.9:1 |
   | R3 | Bundled fonts reflow the greeting on first paint | Medium | Low | Local WOFF2 + `font-display: swap`; measure with the bundled font |
   | R4 | Dense UI raises CPU during encoding (host at 55.9% already) | Medium | High | No blur, no glow, no row animation, virtualised lists, and re-measure after implementation against §07 budgets |
   | R5 | Camera tiles push host CPU over budget in voice+stream | High | High | Cap 3 cameras, pause sender on hidden tile, never send camera while streaming without a user choice; measure |
   | R6 | Stream viewer cap docs still say four | Medium (code already 2) | High | Correct `docs/STREAMING.md`, `STATUS.md` and `ARCHITECTURE.md` in M0; no server change expected |
   | R7 | Remote-control UI misrepresents revocation or held input | Low | Critical | Keep M5 verified teardown paths untouched; UI states mirror existing server events; no new teardown code |
   | R8 | Window tabs / PiP introduce lifecycle bugs (orphaned sessions) | Medium | High | Tabs share one media session per window; PiP is a view over the existing stage; closing either follows the existing leave/stop path |
   | R9 | Search index grows local DB and slows startup | Medium | Medium | Index only messages, debounce, cap rendered rows; measure startup |
   | R10 | Group model duplicates rooms and fragments messaging | Medium | High | Model groups inside Messages as the PDF describes, or reuse room membership with a flag; decide before implementing |
   | R11 | Simulated prototype is mistaken for a working backend | Medium | Medium | Every simulated surface carries its label; the final QA checklist keeps this |
   | R12 | Settings surface expands faster than the backend (half-working controls) | Medium | Medium | Only controls with real behaviour ship enabled; others show as future with a disabled state |
   | R13 | DPI/multi-monitor regressions in the title bar drag region | Low | Medium | Test 100–200% on two displays; no fixed physical sizes |
   | R14 | Dark-only design conflicts with a Windows light theme user | Low | Low | Documented scope: no light theme in the initial release |
   | R15 | A "premium" redesign bloats the bundle and slows startup | Medium | Medium | Budget the CSS/JS in §07; no UI framework added; no icon set duplicated |
   | R16 | The PDF lock rule is claimed but not implemented | High | Critical | Gate M9; keep the UI state honest (“control ended”), never claim the rule works until tested |
   | R17 | Camera-in-voice exhausts CPU/memory while encoding | High | High | Gate M7; cap 3 cameras; pause hidden senders; measure on the M6 hardware before shipping |
   | R18 | Groups schema migration loses or duplicates membership | Medium | High | Additive tables, feature flag, up/down tests and a backup before migration |
   | R19 | FTS5 index grows the database and slows startup | Medium | Medium | Stage B only after approval; measure rebuild and startup; keep Stage A fallback |

   ---

   ## 8. Performance feasibility summary

   Measured baseline (M6, one host + one viewer on loopback, release build,
   1280×720 capture, synthetic microphone) already costs:

   - Voice only: 16.7% host CPU / 505 MB.
   - Voice + stream + spectator: 55.9% host CPU / 639 MB.
   - The worst measured state leaves little room for added UI cost while encoding.

   The redesign is therefore budgeted, not estimated. The canonical limits and
   the measurement method are in `07-PERFORMANCE.md` §1/§4/§7: idle CPU ≤ 0.6%
   (baseline 0.4%), idle memory ≤ 470 MB, worst-case streaming memory ≤ 679 MB
   (+40 MB), frame time ≤ 2 ms at rest and ≤ 4 ms with stage + chat (95th
   percentile over 60 s). Camera-in-voice is **not in the M6 baseline** and needs
   its own measurement in M7. The design's own choices support the budget:

   - No `backdrop-filter`, no glow, no shadows on rows.
   - At most three continuous animations, none running while idle.
   - Only colour/opacity transitions; no layout animations.
   - Virtualised lists above 200 rows.

   These are targets until measured after implementation. This report does **not**
   claim the redesign improves performance; it claims it should not measurably harm
   it, and lists how to check.

   ## 9. Architecture review: is a change justified?

   The PDF's "lighter than Discord, without unnecessary complexity" goal is already
   met by the current architecture: Tauri 2 keeps the shell native and small,
   WebView2 owns WebRTC so there is one media stack, signalling is a small Bun
   service with in-memory state, and SQLite is local. The redesign adds no process,
   no service and no dependency.

   The only architecture questions the design raises are the product decisions in
   §5 (tabs, groups, PiP, Games) plus adding video to voice (§6.3), a Windows
   lock handler (§6.4) and the FTS5 search stage (§6.2). Each is isolated,
   independently revertible, and gated unless already approved. Keeping the current Tauri/React/WebRTC/SQLite architecture is
   the default; a change is proposed only where evidence shows a missing
   capability, and each is revertible. **No architecture replacement is proposed
   in this package.**

   ## 10. What remains genuinely unresolved

   1. Viewer cap — **resolved by code evidence**: two viewers, host not counted.
      Docs are stale; fix in M0. No product decision remains.
   2. Window tabs — proposed; needs approval; optional presentation only.
   3. Groups — approved and implemented as M5c; see
      `stage8/M5C-GROUPS-AMENDMENT.md`.
   4. PiP — proposed; needs approval; second Tauri window, not implemented.
   5. Games — keep as a Rooms filter and Home card; needs approval; no new data.
   6. Camera in voice — needs approval; real media-plane milestone M7 (§6.3),
      separate tests and rollback; not in the M6 baseline.
   7. Message editing (`Up`) — unbound; no edit support is evidenced.
   8. Windows lock handling — **not implemented**; needs approval of the intended
      behaviour and a gated Rust milestone M9 (§6.4).
   9. File transfer — proposed only; no code; excluded unless approved.
   10. Search — Stage A in-memory (M5a), then Stage B FTS5 migration (M5b);
       both are approved and implemented.
   11. Font bundling — confirmed absent from the repository; M1 work.

   Items 2–5 remain presentation/product decisions; 3, 6, 8, 10 are real backend
   or media/Rust work. Implemented items are named in the text above; the rest
   are gated outside the visual restyle. None is silently decided by the design.

   ## 11. Conclusion

   The design is feasible on the existing stack for every visible screen and state.
   It requires no new framework, no new service and no paid dependency. It does
   require: (a) local font bundling; (b) client-side presentation work (resize,
   filters); (c) the product decisions in §5; (d) separately gated backend,
   media-plane and Rust milestones for camera-in-voice and Windows lock
   (§6.1–6.4), plus the implemented Groups and Search (FTS5) work; and (e) the measured verification plan in
   `07-PERFORMANCE.md`. The interactive prototype is not evidence that any gated
   milestone is implemented. Nothing in the design contradicts the PDF's
   non-negotiables; where the PDF is silent, the design's proposals are clearly
   marked as decisions.
