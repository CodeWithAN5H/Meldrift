# Meldrift status

Version: `0.7.1-alpha.1` · Updated: 2026-12-09

## Completed

**M0 — Foundation**
- Tauri 2 shell, Rust core, Vite/React/TS build.
- SQLite storage with migrations, WAL, validation and cascade deletes.
- Window lifecycle (frameless, hidden until paint, custom caption buttons).
- Typed IPC layer with a documented desktop/preview duality.

**M1 — Permanent UI**
- Design system: tokens, typography, spacing, radii, motion, reduced-motion.
- Left rail, room sidebar, adaptive workspace, right context panel, voice dock.
- Screens: Home, Friends + DMs, Rooms, Room workspace, Games, Settings,
  Onboarding, command palette, modals, toasts.
- Real microphone capture with live metering, mute/deafen, push-to-talk.
- Persisted rooms, chat, DMs, friends, game library, profile and settings.

**M2 — Networking foundation**
- Self-hostable signaling service (`server/`): Bun + SQLite, single binary.
- Accounts (argon2id, opaque session tokens), rate-limited auth.
- Rooms with invite codes, join by code, live member lists.
- Room chat and friend-only DMs over a WebSocket with acknowledgements and
  heartbeats; history persisted server-side.
- Friend requests, accept/decline, removal, and presence limited to friends and
  room mates.
- Desktop client: Account settings, connection status, reconnecting channel,
  network-aware workspace actions, live member panel, request UI.
- Session persisted in local SQLite so sign-in survives a restart; sign-out
  restores the local workspace untouched.
- Protocol shared by both sides in `shared/protocol.ts`.

**M3 — Real-time voice**
- Real WebRTC/Opus voice between signed-in clients, peer-to-peer mesh, three
  participants including the host (enforced by the server).
- Voice join/leave bound to room membership, with the server rejecting
  signaling for non-members and for people not in the channel.
- `voice.join`, `voice.leave`, `voice.state`, `voice.offer`, `voice.answer`,
  `voice.ice` on the existing authenticated WebSocket; roster and participant
  state events in the other direction.
- SDP/candidate size validation, a per-socket signaling rate limit and a hard
  participant cap; voice membership is dropped on socket close and when a user
  switches rooms.
- Capture uses the real microphone with echo cancellation, noise suppression,
  automatic gain control and the persisted input-volume gain; the same processed
  stream is sent to peers.
- Mute/unmute, deafen/undeafen, push-to-talk (window focus), microphone input
  meter, microphone and output device selection, hot-plug handling, permission
  denial and microphone removal handled without fake state.
- Speaking indicators are driven by the local processed signal and by an
  analyser on each received stream; connection states come from real
  `RTCPeerConnection.connectionState` values.
- ICE server configuration comes from the server (`GET /api/voice/ice`,
  authenticated) with optional per-device overrides in Settings → Audio.
- A failed or long-disconnected voice connection is rebuilt with a fresh offer
  (new DTLS fingerprint), with growing backoff and without giving up while the
  call stays open; signaling reconnects with capped exponential backoff and
  jitter, voice rejoins after reconnect, and leave, room switch, sign-out and
  app close clean up completely.
- No duplicate peers or captures across repeated join/leave/rejoin.

**M4 — Game streaming**
- Real capture through WebView2's `getDisplayMedia` (Windows Graphics Capture):
  a selected game/application window by default, or an entire display when the
  host explicitly chooses it. Windows' own picker lists real sources; capture
  starts only after the host confirms.
- One video-only `RTCPeerConnection` per viewer, separate from voice, so audio
  negotiation and mute/deafen are untouched. The host always offers; source
  changes use `replaceTrack`, quality changes use `setParameters`, and ordinary
  adjustments never recreate peer connections.
- Server-enforced maximum of four viewers per room, one stream per room, and
  host-only start/stop/preset control. Offer/answer/ICE are relayed only between
  the current host and current viewers, with membership checks, SDP/ICE size
  limits and a per-socket signaling rate limit. Video never passes through the
  signaling service.
- `stream.start/stop/watch/unwatch/preset/sync` and viewer/state events in
  `shared/protocol.ts`; in-memory stream sessions end on host socket close,
  room leave or host disconnect, and a viewer close removes only that viewer.
- Auto/Smooth/Balanced/Quality presets with real capture caps, encoder
  degradation preferences and a stats-driven adaptive controller using loss,
  available outgoing bitrate, RTT, frame rate, dropped frames and
  `qualityLimitationReason`. Limits are 1080p, default 720p30, optional 60 fps.
- Room stage shows the real host preview or the spectator's remote video,
  connection/reconnecting/error states, frame-stall warning, a persistent LIVE
  badge, real resolution/FPS/bitrate/dropped-frame stats, and host controls
  (start, source, preset, change source, stop). Context panel reports host,
  status, capture mode, preset and viewer count; voice dock can start/stop the
  stream and shows Sharing/Watching without hiding voice controls.
- Capture and encoder resources stop on Stop, source close, room leave,
  sign-out, socket loss and app close. No frozen frame is left marked live.

**M5 — Remote control and player handoff**
- Host-approved keyboard and mouse forwarding into a host-selected running
  window, one controller at a time, with a FIFO queue capped at eight requests.
- Dedicated ordered/reliable WebRTC data channel between the approved
  controller and the host, separate from video and voice. The signaling server
  only relays SDP/ICE for the current grant; input never passes through it.
- Rust `SendInput` injection with scan code and virtual key together, relative
  mouse movement, buttons, vertical wheel, held-input tracking and release on
  every teardown path.
- Server authorization: host-only enable/approve/reject/revoke/disable, grant id
  plus 192-bit token delivered only to the two participants, monotonically
  increasing sequence numbers, stale/revoked grant rejection, direction and
  target validation, SDP/ICE size limits and a per-socket signalling rate limit.
- Focus safety: approval arms the chosen window and focuses it; a 400 ms
  watchdog pauses injection and releases held input if focus leaves, and
  disarms on close/minimise. Host can resume the same grant. Emergency stop is
  available in the panel and globally as `Ctrl+Alt+F12`.
- Room stage shows a persistent control badge and a full-surface capture layer
  with pointer lock, `Esc` release, keyboard/mouse forwarding and a live
  round-trip indicator. Context panel and queue tab show host, controller, queue
  and armed window; host and spectator actions are separate.
- Every disconnect/cleanup path ends the grant and releases input: revoke,
  release, handoff, controller or host socket close, stream stop, room leave,
  sign-out, source change, target close/minimise and app exit.
- Gamepad forwarding and multiple simultaneous controllers are **not**
  implemented; see `docs/REMOTE_CONTROL.md`.

**M6 — Reliability and verification**
- Reconnect matrix exercised through the real UI: signaling restart, host and
  viewer disconnect/reconnect, sign-out, app close, stream stop/restart and
  room leave/rejoin. Both clients showed `Reconnecting…`, recovered on their
  own and never left a frozen frame marked live.
- Fixed four defects found during the review, each with a regression test:
  a stale control target after a captured window closed, voice peers surviving
  a roster change across a reconnect, ICE restart being disabled after one
  failed attempt, and endless WebSocket retries against a revoked session
  (now a slow HTTP probe signs out with “Your session expired”).
- Performance profiles for idle, voice-only, stream host, host plus spectator,
  voice plus stream plus spectator and voice plus stream plus control, with
  real video statistics and process-tree CPU/memory.
- A 35-minute soak of a voice + stream + spectator pair and an independent
  voice-only pair, restarting the stream every ten minutes, with zero defects
  detected across 34 samples.
- Installer built for the release version and exercised as an upgrade over the
  previous install; the recording is in `docs/M6_VERIFICATION.md` and the hash
  is below under Distribution.

**M6 — Active-session UI redesign (unreleased)**
- One shared `ActiveSession` shell now owns Room voice and Group Voice; a
  separate `ServerVoiceSession` owns Server Voice and never mounts streaming or
  remote control. Full microphone, deafen, leave and control actions live inside
  those surfaces.
- The legacy global bottom `VoiceDock`, the sidebar `VoiceCard` and their CSS
  were removed from the render path and deleted, rather than hidden.
- A routed `SessionDock` appears only when the user is away from the session’s
  own destination. It resolves the destination from the same room/group/server
  data as navigation, shows mute/deafen/Return/Leave, and collapses to a mini
  restore pill on Hide. Hiding never leaves voice or stops a stream.
- Navigation and tab changes no longer own session lifetime. Room/Group mounts
  select a media scope only when no stream or control session is active
  elsewhere, so visiting another room, Home, Messages or Settings preserves
  voice, hosting, viewing and approved control grants. Group Voice now enters
  its stream and control scope, enabling screenshare and consent-based control
  that were previously unavailable there.
- Stage-first layouts, real voice rosters, participant tiles and the colour
  direction use the existing Obsidian Quiet tokens only. Responsive rules cover
  1920×1080, 1280×720, 1024×768 and 940×620.
- Automated and headless-browser evidence is recorded in
  `docs/ACTIVE_SESSION_UI.md`; screenshots are under `verify-screens/m6-*`.
- Native tabs and Picture-in-Picture are **not implemented**. The app is a single
  Tauri window; the compact dock is a routed control bar, not a tab or PiP
  surface. This dependency is documented rather than faked.

**M7 — Camera (design roadmap, unreleased)**
- Camera is available in Room Voice, Group Voice and Server Voice as an explicit
  opt-in action. It is off on join, off after reconnect and never started by the
  join or restore path.
- One additional `sendrecv` video transceiver per existing voice peer; local
  enable/disable uses `replaceTrack`, so microphone audio, a screenshare peer
  and remote control are not renegotiated or stopped.
- `voice.state` and `voice.participant.state` carry an authenticated `camera`
  field. Bun defaults it to false; Cloudflare persists it with the voice roster.
- Room/Group show a camera grid when no stream is live and a compact camera strip
  while a screenshare is live. Server Voice shows camera tiles but no stage,
  screenshare or remote control.
- Permission denial, missing/busy/unplugged cameras and a late permission result
  are cleaned up and reported as camera errors while voice stays connected.
- Evidence: `tests/camera.test.ts`, camera cases in `tests/voice.test.ts`,
  Bun/Cloudflare camera-state tests and synthetic-stream layouts at 1920×1080,
  1280×720, 1024×768 and 940×620. Physical camera and two-machine video are
  **not verified**.

**M7 — Signed-release pipeline**
- Tag-driven release workflow: a `v<version>` tag is the only trigger that can
  produce a release. It validates the tag format and the six version sources
  before building, and rejects tags such as `v0.7.0` or `0.7.0-alpha.1` that do
  not match the version exactly.
- Full test gate on the tag: typecheck, the frontend, server and Rust suites and
  the packaged sidecar lifecycle test all block the build, and nothing is
  published unless every step succeeds.
- Two-stage signing path: `tauri build --no-bundle` → sign `meldrift.exe` →
  `tauri bundle --no-binary-patching` → sign the NSIS installer. Signing both
  before hashing means the checksum covers the exact signed installer and the
  installed executable keeps a valid signature.
- `scripts/package.mjs` records the real Authenticode state (status and signer)
  instead of hard-coding `signed: false`, and refuses to package when signing is
  required but the signature is not valid.
- `scripts/verify-release.mjs` re-checks the PE header and size, the PE product
  version, `SHA256SUMS.txt`, the build report, the signature state and the
  release notes before upload.
- `scripts/release-notes.mjs` generates deterministic notes from
  `docs/releases/<version>.md` and the verified build report. Unsigned builds
  say they are unsigned; signed builds name the publisher and show how to
  verify.
- Publication is two-phase: the verified assets are attached to a **draft**
  release first, and that same draft is published only after every upload
  succeeded. A failed upload therefore leaves a draft, never an incomplete
  public release. A manual run with `publish: false` performs the entire build,
  test and verification path without creating any release.
- Signing credentials: no Authenticode certificate is configured in this
  repository or on this PC. The Tauri updater key pair was generated locally
  under ignored `.local-signing/`; the public half is embedded in
  `tauri.conf.json`. A public release remains **blocked** until the Authenticode
  certificate and all four GitHub secrets exist. See `docs/UPDATES.md`.
- Neutral profile copy: onboarding and account fields no longer use the
  maintainer's personal name as a placeholder. `src/lib/profileText.ts` holds
  neutral `Display name` / `username` constants, existing saved profiles are
  untouched, and no display name is derived from the Windows account.
  `tests/profile-defaults.test.ts` scans shipped code and fixtures so a personal
  name cannot quietly return.

**M9.1 — Release engineering and signed updater (unreleased)**
- One authoritative version command (`bun run version:set <version>`) updates all
  six metadata files; `scripts/check-version.mjs` verifies the tag matches.
- `bun run release:local` is the first-release process: full checks, release
  executable, Authenticode signing, NSIS installer, Tauri updater signature,
  `latest.json`, checksum, build report and release notes. It never uploads.
- The updater uses the official Tauri 2 plugin, a committed public minisign key,
  an embedded HTTPS GitHub Releases endpoint, `requireSignedVersion` and the
  passive NSIS install mode. The private key and passwords are never committed
  or printed.
- The updater feed is a non-versioned public `updater-channel` release holding
  the newest `latest.json`; version releases stay alpha/beta prereleases. The
  first release and the channel must be created manually and approved.
- Settings → About has a manual Check for Updates action with version, release
  notes, progress, explicit install confirmation and separate offline, error,
  signature-failure, ready and installed states. It never checks, installs or
  restarts silently.
- Not verified: an actual installed-app upgrade. No first signed release has
  been installed and no newer release has been downloaded through the UI. The
  Authenticode certificate is not available on this machine.

**M9.1.1 — Release pipeline hardening (unreleased)**
- First-release tagging now requires an explicit commit. The release scripts
  reject a tag or commit without the updater plugin, updater public key, exact
  endpoint, `requireSignedVersion`, passive NSIS mode and matching version in
  all six metadata files. The documented path creates and verifies the tag
  before any upload, never uses the default branch and never overwrites a tag.
- `bun run release:local` requires a release branch (`main` or
  `deepseek/redesign`, overridable with `MELDRIFT_RELEASE_BRANCHES`) and a clean tree. Dirty
  means any tracked, staged or non-ignored untracked path. It records the exact
  commit, branch and dirty state in `build-report.json`, re-checks them after
  the executable build, keeps the unsigned test path explicitly labelled and
  refuses release-ready output without Authenticode and updater credentials.
- The workflow is split into a read-only build job and a write-only publish
  job. Signing secrets are exposed only to their signing steps, the PFX is
  imported into `Cert:\CurrentUser\My` and removed in `finally`, the decoded
  PFX is deleted from `RUNNER_TEMP`, and the password is not passed on the
  `signtool` command line. Actions, Bun and Rust are pinned.
- Publication attaches assets to a draft, checks all six names, then publishes.
  A failure before publication cannot create an incomplete public release.
- `verify-release` now checks the trusted-comment version, exact repository and
  versioned asset URL, source commit updater config, recorded Git state and
  metadata consistency. `--check-remote` additionally fetches the public
  installer URL and channel manifest; local mode does not claim remote access.
- Key guidance now includes Windows ACL restrictions, encrypted offline backup,
  a harmless recovery test and the impact of losing the updater private key.
  No key or password file was read, printed or modified.

**P0 — Signaling server deployment**
- Root cause of the unusable `127.0.0.1:8787`: the installer shipped no
  signaling server and launched no process. The UI only prefilled the address.
- Local mode (default): the existing Bun service is compiled to
  `meldrift-server.exe` and bundled as a Tauri `externalBin` sidecar. Rust owns
  port selection (`127.0.0.1:8787–8796`), spawn, a real `/api/health` readiness
  gate, crash detection with up to three restarts, log capture to a separate
  `logs/signaling.log`, and process-group shutdown on close.
- Local database lives at `<app data>/server/meldrift.db`, so accounts, rooms,
  friends and messages survive app restarts and upgrades. Existing local
  workspace databases are untouched.
- Remote mode: explicit opt-in in Settings → Account. The local sidecar is
  stopped, the configured URL is used verbatim, and public plain-http is
  rejected (loopback/private LAN http remains available for testing). A stored
  session on the old loopback port is rebound only in local mode.
- Settings shows mode, readiness, server URL/port, startup error, log path and
  a connection test. Account controls stay disabled until the local server is
  ready.
- Packaged sidecar verification: health identity, account + room creation,
  restart persistence, duplicate-port rejection and port release on shutdown
  (9 checks). Rust unit tests cover health parsing, loopback URLs and the
  camelCase UI contract; frontend tests cover settings, URL safety and session
  rebinding.

**Distribution**
- NSIS installer packaged as `artifacts/Meldrift-Setup.exe` for
  `0.7.0-alpha.1`, unsigned. It contains the compiled signaling server sidecar
  (82.1 MiB with the local Bun 1.4.2, 110.1 MiB in the published CI build with
  Bun 1.4.5; LZMA-compressed, so the installer is roughly 31–42 MiB instead of
  1.8 MB). The
  size and SHA-256 of the published asset are generated by the release job from
  the exact uploaded file and reported in `SHA256SUMS.txt`, `build-report.json`
  and the release notes; they are not duplicated here, where any rebuild would
  make them stale.
- `scripts/package.mjs` and `scripts/verify-release.mjs` pass on the exact
  artifact (PE header, product version, size, checksum and build report).
- Installed over `0.6.0-alpha.2` on this machine and verified with 11 checks:
  the bundled sidecar started on `127.0.0.1:8787`, health reported
  `meldrift-signaling` at `0.7.0-alpha.1`, account and room creation worked,
  a forced app kill left no orphaned server, the database survived, the account
  and room survived a restart, and a graceful close stopped the server and
  released the port. Voice, streaming, remote control and the settings UI were
  **not re-exercised in this installed run**.
- Installer upgrade verified on this machine: a fresh 0.5.0 install showed
  first-run onboarding, saved a profile and reported `0.5.0-alpha.1` in About;
  running the 0.6.0 installer over it replaced the binary, skipped onboarding on
  next launch, kept the same profile and database, and reported
  `0.6.0-alpha.1`. Uninstall was not exercised in this run.
- `0.6.0-alpha.2` was installed over `0.6.0-alpha.1` with the default app-data
  directory: the binary was replaced, the app opened with a visible 1456×909
  window (`WS_VISIBLE`, `WS_EX_APPWINDOW`), and About reported
  `0.6.0-alpha.2`.
- Version consistency guard, SHA-256 manifest and build report scripts.
- CI (typecheck, Vitest, Rust tests) and tag-driven release workflow that blocks
  publishing on any failed check. Authenticode signing is required for a public
  release; unsigned builds are internal test builds only.

## Verified on the development machine (2026-11-24)

Automated:

- `bun run typecheck` — clean.
- `bun run test` — **92 tests passing** across 8 files. M6 added 5 regression
  tests: control target selection (live id, closed id, captured-title and
  first-visible fallbacks) and voice mesh roster retention plus a repeat ICE
  restart after a failed attempt. The M5 group covers physical key mapping and
  blocked shortcuts, input frame validation, mouse coalescing and key ordering,
  held-input release, grant-token and sequence gating, mouse-only rate limiting
  that still passes key transitions, controller offer/hello/ICE/ack behaviour,
  host answer/activation/ack ordering, channel close, wrong channel labels and
  the injection pump.
- `cd server && bun test` — **45 integration tests passing** against a real
  HTTP + WebSocket server. M5 adds 10 control tests: stream/host/membership
  authorization, FIFO queue with deduplication and cap, approval/handoff with
  immediate revocation of the previous controller, host-only revoke, controller
  release, disconnect/stream-stop/host-close cleanup, signalling direction,
  stale/oversized/flood rejection and replayed grants after handoff.
- `cargo test` — **14 tests passing, 1 ignored** (migrations, invite codes,
  room/message flows, scope rejection, cascade deletes, session round-trip,
  control batch validation) plus the ignored native `SendInput` test.
- `bun run build` — 463 kB JS / 72 kB CSS.
- `bun run app:build` — release `meldrift.exe` and NSIS installer built
  successfully.

Native two-client run (same PC, two independent release instances, separate
WebView2 profiles and app-data folders, one fresh signaling database):

- Both accounts signed in; both joined the same room and the same voice channel.
- Real capture opened on both clients. The machine only exposes virtual
  microphones (WO Mic, NVIDIA Broadcast) and neither produced input, so the real
  microphone path carried silence (`totalAudioEnergy` ≈ 1e-8).
- To verify actual decoded audio rather than a connection flag, each client's
  `getUserMedia` was replaced with a synthetic oscillator (A = 440 Hz,
  B = 660 Hz) while everything else — capture graph, gain, mute, Opus, ICE,
  peer connections, audio elements — stayed the app's real code.
- Measured on the receiving remote track: **A received 662 Hz, B received
  439 Hz**, with audio energy rising ~0.028 per 1.2 s on both sides. Bidirectional
  audio was therefore decoded and audible-ready at both endpoints.
- Mute disabled the mic and outbound tracks: the peer's inbound energy fell to
  2.5e-8 and its speaking indicator went false. Unmute restored energy (0.0358,
  level 0.15) and the indicator.
- Deafen set the remote `<audio>` element to muted while inbound RTP continued;
  undeafen restored it.
- Remote speaking indicators tracked the actual received level on both clients.
- Leaving voice closed the peer and removed the participant on the other client;
  rejoining produced exactly one live peer connection per side, two participants
  and audio again.
- Signaling was killed and restarted: both clients showed `Reconnecting…`, then
  reconnected, rejoined voice and resumed bidirectional audio (662/439 Hz).
  Re-establishing ICE took roughly 10 seconds on this machine.
- Connection stats while connected: 475 packets each way, ~1 ms selected-pair
  RTT, 0–1 ms jitter.

**Not verified:** real microphone → speaker audio between two physical machines,
and human listening. That requires a second PC with a working physical
microphone; see the limitations below.

### M5 native control run (same PC, three independent release instances)

Three native release clients ran against a fresh signaling database: host
`m5host`, controllers `m5guest` and `m5guest2`, in room `M5 Control`. Each had
its own `MELDRIFT_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`. Sessions were
seeded through the app's own `save_session` IPC; the rest of the run drove the
real UI and browser input through WebView2 DevTools (DOM clicks,
`Input.dispatchKeyEvent`, `Input.dispatchMouseEvent`), so transport and Rust
injection were the production code paths.

- **Stream + control:** host captured the real display (`screen:0:0:live`), with
  one and then two viewers. Remote control was enabled for the harmless
  `Meldrift Input Target — powershell.exe` window, never a game with anti-cheat.
- **Keyboard:** forwarded keys appeared in the target's TextBox; after the guest
  rounds it contained `wwwwwqz` (the host's keyboard layout produced exactly the
  forwarded characters). The controller HUD reported **3 ms** send→inject→ack
  round trip.
- **Mouse:** wheel produced `wheel:120`, left clicks produced
  `mousedown:Left`/`mouseup:Left`, and right clicks produced `mousedown:Right`.
  Pointer lock was granted and forwarded movement moved the host cursor from
  `(968,541)` to `(1268,741)`, exactly the +300/+200 deltas sent.
- **Revoke:** the host revoked while the controller had a button held; the
  controller's surface disappeared and a key sent afterwards did not reach the
  target (its text stayed `wwwww`).
- **Handoff:** the host approved `m5guest2` while `m5guest` held the grant; the
  first grant was revoked, the second controller started, and its `q` reached the
  target (`wwwwwq`).
- **Emergency stop:** `Ctrl+Alt+F12` sent globally turned control off, revoked
  the controller and cleared the armed window.
- **Controller disconnect:** closing the controller app made the host show
  nobody controlling, cleared the armed target and removed its video.
- **Stream stop:** stopping the stream with an active grant disabled remote
  control on both sides while the two clients stayed in voice.
- **Host shutdown:** closing the host ended the stream, revoked the grant and
  cleared control on the remaining client.
- **Voice coexistence:** host and second controller joined voice ("2 in
  channel") while video was live and the second controller was actively
  controlling. The available microphone was NVIDIA Broadcast, so audio content
  was not judged; this checks coexistence and signaling, not audio quality.

**Not verified natively:** two physical PCs on a real network, physical
keyboards/mice (browser-level input events were used), a game with raw-input or
anti-cheat behaviour, target-window close/minimise (covered by the watchdog and
unit tests but not exercised in this run), and CPU use isolated from the game
and browser processes. The target's WinForms TextBox swallowed one right-button
release while its context menu opened; the controller had sent both transitions
and Meldrift releases held buttons on teardown.

### M6 reliability run (2026-11-25)

The full record, including the cross-PC checks that were not run, is in
`docs/M6_VERIFICATION.md`. Automated verification on the changed tree:

- `bun run typecheck` — clean.
- `bun run test` — **92 tests passing** across 8 files.
- `cd server && bun test` — **45 integration tests passing**.
- `cargo test` — **14 tests passing, 1 ignored** (the native `SendInput` test).
- `bun run app:build` / `bun run app:package` — release binary and NSIS
  installer built for `0.6.0-alpha.1`.

Two or three independent release instances ran against one production signaling
service on loopback. Each had its own app-data directory and WebView2 profile
and was driven through WebView2 DevTools with real mouse and key events.

- **Reconnect:** killing and restarting signaling made both clients show
  `Reconnecting…`, reconnect automatically, end the stream without a frozen
  frame or LIVE badge, and rejoin voice with a live remote audio element.
- **Lifecycle:** host close, viewer close, host sign-out and room leave/rejoin
  each cleaned up the other side; a relaunched viewer decoded video again and a
  relaunched host streamed again. Stopping a stream removed every `<video>` and
  the LIVE badge on both sides.
- **Remote-control target:** minimising and then closing the controlled window
  ended the grant, cleared the armed target and told the controller
  (“The game window was minimised.” / “The game window closed.”).
- **Profiles:** idle 0.4%/439 MB host and 0.1%/430 MB viewer; voice-only
  16.7%/505 MB and 14.8%/493 MB; host + spectator 42.8%/625 MB and
  15.8%/526 MB at 1280×720 · 29 fps; voice + stream + spectator 55.9%/639 MB
  and 29.1%/534 MB. The encoder dominated host CPU and Chromium chose software
  encoding.
- **Soak:** a voice + stream + spectator pair and an independent voice-only pair
  ran for **35.4 minutes / 34 samples** with the stream restarted every ten
  minutes. Video was still decoding at the end (1280×720, 8 fps, ~81 kbps),
  one remote audio element was present on each side, both clients stayed
  connected, memory stayed flat (host 608 MB, viewer 537 MB, voice peers
  ~496–502 MB) and zero defects were detected.
- **Limitation:** all clients ran on one PC over loopback with synthetic
  microphone input; two physical machines, real NAT/TURN, physical input devices
  and a Windows 10 clean install were not available. Those checks remain the
  manual checklist in `docs/M6_VERIFICATION.md`.

### M6 active-session UI pass (2026-12-07)

Changed tree, frontend only:

- `bun run typecheck` — clean.
- `bun run test` — **163 tests passing** across 17 files. This includes the new
  `tests/session-routing.test.ts` (8 cases) for Room, Group and Server
  destination ownership and the stale/empty scope cases.
- `bun run build` — production build succeeds.
- No Rust, Bun server or Cloudflare code changed, so those suites were not
  required for this pass.

Headless Chrome at 1920×1080, 1280×720, 1024×768 and 940×620 drove the running
Vite app with the production stores. Room and Group were shown with voice,
sharing/spectating and control state; Server Voice was shown with four tiles and
no stream surface. The away-from-session run asserted that the compact dock was
present while the full session and both legacy controls were absent, that Hide
kept the same voice room and restored from the mini pill, that mute toggled and
restored, and that Return restored the Room while keeping voice, stream room and
hosting state. The video surface was a canvas `MediaStream`, so this verifies
layout and route-state ownership, not WebRTC media.

Screenshots: `verify-screens/m6-1920-room-stream.png`,
`verify-screens/m6-1280-group-stream.png`,
`verify-screens/m6-1024-server-voice.png` and
`verify-screens/m6-940-compact-dock.png`.

### M4 native streaming run (same PC, separate WebView2 profiles)

Three native release clients ran against one fresh signaling database:
host `m4host`, spectators `m4guest` and `m4guest2`, signed into distinct
accounts. Two viewers were connected for the multi-spectator measurement.

- **Window capture:** WebView2 returned a real window track labelled
  `window:1051560:0` (Cyberpunk 2077), `displaySurface: window`,
  1280×720 at 30 fps. The host preview played; a 1-second frame sample had
  mean luma 20.4 and frame difference 2.19, proving moving game content, not a
  still image.
- **Spectator playback:** the guest's remote video track was live at
  1280×720, advanced from 6.7 s to 24.8 s, and `getVideoPlaybackQuality()`
  reported 430 frames with 0 dropped. Its overlay showed real
  `1280×720 · 18 fps · 463 kbps`; the host summed both viewers at
  `1280×720 · 17 fps · 958 kbps`.
- **Multiple spectators:** both guest clients watched the same stream; the
  session reported `2/4 watching`, each with live 1280×720 video and roughly
  0.46 Mbps received per viewer.
- **Desktop capture:** after an explicit **Share entire display**, the track was
  `screen:0:0`, `displaySurface: monitor`, 1280×720 at 30 fps, and the UI badge
  said `LIVE · Display`. Spectators decoded 1280×720 at ~29 fps (~0.9 Mbps),
  with frame diff 1.75 and 659 decoded frames / 4 dropped.
- **Voice coexistence:** with the window stream live, both clients joined voice
  using the M3 synthetic-input method (host 440 Hz, guest 660 Hz). The host
  received a 656 Hz peak and the guest 445 Hz, both at RMS ≈0.177, while video
  continued playing. Voice was not interrupted by starting, stopping or
  restarting video.
- **Stop/restart and source switch:** Stop removed every `<video>` element on
  both sides while voice stayed connected; restart brought video back. Changing
  source kept the existing viewer connection alive, replaced the track and
  resumed moving frames (frame diff 50.2 after the switch).
- **Leave/rejoin:** a spectator left the stream (0 videos, still in voice and
  room) and re-watched successfully.
- **Disconnect and app close:** killing signaling stopped host capture with a
  clear message and removed spectator video; the host auto-reconnected when the
  service returned. In a clean sign-in run a spectator also auto-reconnected
  and showed no video because the stream had ended. Closing the host app during
  an active stream removed the spectator video. No frozen frame remained in any
  of these cases.
- **Resources with two viewers and a 1280×720 desktop stream:** host ~4.9% CPU
  (all 16 hardware threads) and ~621 MB RSS across its WebView2 process tree;
  each spectator ~1.8–2.0% CPU and ~481–486 MB RSS; GPU engine counters ~1.6%
  host and ~0.8% spectator. The encoder was software (`libvpx`) on this run,
  which explains the modest frame rates; the browser is free to pick a hardware
  encoder when available.

**Not verified natively:** two physical PCs (or a real network with TURN);
closing the captured game window while it is the active source (the user's game
was left running); a host explicitly leaving the room or signing out mid-stream
(code paths implemented and unit-covered, but not exercised in this run);
multiple simultaneous voice peers plus video beyond two clients; and human
visual/audio judgement. The three native processes shared one Tauri app-data
SQLite file (Tauri's known-folder path ignores `APPDATA`), although each had a
separate WebView2 profile and a distinct account. This caused local session
interference between test clients, so it is not equivalent to the required
separate app-data directories or two machines.

**M8 — provider-independent networking (unreleased)**
- `shared/contract.ts` defines the contract every backend implements:
  required operations, capabilities (`GET /api/capabilities`), stable error
  codes, protocol version negotiation at sign-in and at the WebSocket, and the
  behaviour both adapters must preserve.
- The Bun service is the first adapter and is still the bundled sidecar for
  local mode; its internals were not rewritten, only wrapped in the contract.
- `cloudflare/` is the second adapter: Workers + two Durable Object classes +
  D1 with versioned migrations and indexes. `SessionHub` (one per user) owns
  sockets and presence with the WebSocket hibernation API; `RoomHub` (one per
  room) owns the voice roster, the single stream and the single control grant.
  Room events cross one object hop instead of landing on a single global object,
  so rooms do not queue behind each other. Passwords use PBKDF2-SHA256
  (documented deviation from Argon2id, since Workers has no native Argon2),
  session tokens are stored as digests, and auth is throttled in D1.
- TURN is off by default and issues short-lived Cloudflare credentials per
  request. The byte budget is read from Cloudflare's GraphQL analytics
  (`callsTurnUsageAdaptiveGroups`, egress bytes) in `analytics` mode, or from an
  operator-recorded total in `manual` mode; both fail closed when the reading is
  stale, missing, or a truncated page. That dataset is adaptively sampled, so a
  measurement is an estimate of billed traffic, not an invoice. The default
  `unmeasured` mode enforces only the daily credential count and says so in
  capabilities. Credentials already issued stay valid until they expire — stopping
  issuance is not revocation — so this is a spending brake, not a billing cap.
- Group size is now three people including the host, enforced server-side by
  both adapters and configurable per deployment. Voice, spectators and control
  are bounded by the same cap.
- Bun can also mint short-lived HMAC TURN credentials (`MELDRIFT_TURN_SECRET`)
  instead of a static pair; the client refreshes before `expiresAt`.
- Automated: 60 Bun server tests (13 of them the shared contract suite), 103
  client tests, 57 Cloudflare adapter unit tests, and the same 13 contract tests
  run against the Worker's per-room objects under `wrangler dev`. The adapter
  suite now includes a Durable Object lifecycle set: presence and attachments
  across an instance swap, storage-backed restoration of voice/stream/control
  state, stale sockets not evicting a newer seat, room-chat fan-out, a failed
  object-to-object call, and room deletion.
- **Deployed and verified:** the Cloudflare adapter runs on a real account's
  `workers.dev` address (D1 `meldrift`, Durable Object migration `v1`). The 13
  contract tests and 23 targeted live checks pass against that deployment, and
  the same suite still passes locally under `wrangler dev`.
- **Not verified:** no real TURN relay traffic (TURN stays off), no real GraphQL
  analytics query against an account, no custom domain, and no two-network
  NAT/TURN test. Durable Object hibernation and eviction are **simulated** in
  tests (instance discarded, storage and sockets retained), not observed in
  workerd. Real cross-machine media behaviour is still unmeasured for every
  adapter.

## In progress

- The M6 active-session UI is implemented on the `deepseek/redesign` branch and
  is not merged. Its screenshots use a synthetic canvas video surface; real
  two-client media was not re-run for the UI-only pass. Native tabs and PiP
  remain future work, as documented in `docs/ACTIVE_SESSION_UI.md`.
- M7's unsigned path is complete and `v0.7.0-alpha.1` is published from it as
  an **unsigned GitHub prerelease** for cross-machine testing. Signing remains
  blocked on a certificate and repository secrets. Gamepad forwarding, multiple
  simultaneous controllers, TURN deployment and two-machine verification remain
  future work and are not presented as available.
- The Cloudflare adapter is deployed from a developer machine to a personal
  account. Nothing is deployed automatically by this repository; redeploying is
  the manual `wrangler deploy` in `cloudflare/README.md`.

## Fixed after the 0.6.0-alpha.1 tag

- **Invisible startup (`0.6.0-alpha.2`).** The installed alpha.1 app stayed
  running with no window, taskbar entry or error. Reproduced with the installed
  build: the process, its `Tauri Window` (1456×909, on-screen) and WebView2 were
  all alive, the page-load hook fired and rendered the interface, but the window
  had `WS_VISIBLE` unset. `Builder::on_page_load` hands the callback a
  `tauri::Webview`, and `Webview::show()` only shows the embedded WebView2
  controller — it never shows the OS window. The reveal now goes through
  `tauri::Window` (typed so the wrong call cannot compile back in), and a
  five-second watchdog shows the window with an explicit failure title if no
  page loads. Startup diagnostics are written to `meldrift-startup.log` next to
  the database. Regression tests cover the watchdog; the window path is fixed
  at the type level and verified natively.

  Verified on the bundled release and the installed build: three consecutive
  launch/close cycles, launch after a hard kill, launch maximised, and launch
  after the alpha.1 → alpha.2 upgrade all produced a visible, on-screen
  `Tauri Window` with a taskbar-eligible extended style. The page-load hook ran
  within ~20 ms of process start and `window visible after reveal: true` was
  logged every time. Two instances launched together also both received visible
  windows; Meldrift still has no single-instance guard (a pre-existing
  limitation, not the cause of this bug). See `docs/M6_VERIFICATION.md`.

## Known bugs

- None confirmed in the voice paths above. The tests caught and fixed an earlier
  rejoin case where a stale peer could suppress the new offer; the current mesh
  closes previous peers on a rejoin acknowledgement and always has the later
  joiner offer.
- Manual Windows testing is limited to this development machine; the installer
  has not been run on a clean Windows 10 image.

## Technical limitations (honest)

- **Voice is a mesh, capped at three people including the host.** Each
  participant encodes one Opus stream per peer, and the same three-person cap
  bounds cameras. Larger calls need an SFU, which is not built.
- **Camera is not physically verified.** Capture, track replacement and fallback
  states are tested with fake media; a physical camera and a two-machine video
  call remain manual checks. Camera device selection is not implemented.
- **TURN is not included.** The service ships a public STUN default and optional
  TURN settings. Two peers behind strict/symmetric NATs will not connect without
  a TURN server; no claim is made that P2P works on every network. Hosting TURN
  is the operator's bandwidth cost (documented in `docs/VOICE.md`).
- **The bidirectional audio test used synthetic input**, clearly distinguished
  from a real microphone. Real capture was exercised but the available
  microphones were virtual and silent. Both clients ran on one physical machine
  as independent native processes; two physical machines were not available.
- **Speaking indicators use thresholds and hysteresis**, not a speech model.
  Loud fans or music can light them; very quiet speech may not. The remote
  indicator measures received audio, so deafening does not hide who is speaking.
- **Push-to-talk needs window focus.** A global keyboard hook is M5 work.
- **No per-participant volume**, no noise gate beyond the WebView2 noise
  suppression toggle, no manual Opus complexity/FEC controls, no recording.
- **Microphone permission** is WebView2's own prompt, shown on the first join.
  Denying it leaves voice unjoined with a real error; there is no custom
  pre-prompt.
- **Output device selection** depends on `HTMLAudioElement.setSinkId` in
  WebView2; where it is unavailable the system default is used.
- **Reconnect is automatic with no manual retry button.** Media can take several
  seconds to re-establish after a signaling restart; the dock says
  `Reconnecting…` until peers are actually connected. Account settings exposes a
  manual Reconnect if the socket remains down.
- **Streaming is a host→viewer mesh capped at four viewers.** The host uploads
  one encoded video stream per viewer (~3–8 Mbps each depending on preset), so
  four viewers can mean 12–32 Mbps upstream. TURN relaying roughly doubles the
  operator's bandwidth per viewer. An SFU is required beyond this shape and is
  not built.
- **No game/system audio capture.** M4 streams video; voice remains the audio
  channel. Adding game audio would need an explicit capture path and mix.
- **The capture picker is WebView2/Windows'**, not a custom Meldrift source list.
  Protected content, some exclusive-fullscreen games and DRM surfaces cannot be
  captured and are reported, not bypassed. Minimised windows may stop producing
  frames; the UI shows a waiting-for-frames warning.
- **Video uses the browser's codec choice.** No codec is forced and no hardware
  encoder is assumed; the actual encoder/codec comes from WebRTC statistics.
- **Host disconnect/server restart ends the stream by design.** There is no
  media-server failover; the host must start a new stream after reconnecting.
- **No native two-machine verification.** All native clients ran on one PC with
  one GPU and virtual microphones; the synthetic-voice and shared-app-data
  limitations above still apply.
- **Remote control injects at the OS foreground**, not inside the chosen
  window. `SendInput` targets whatever is foreground; Meldrift arms the selected
  window and pauses/releases input when focus leaves, but a brief race or another
  process stealing focus is possible. Elevated games need Meldrift at the same
  integrity level (UIPI), and games with kernel anti-cheat may ignore or flag
  synthetic input. This is documented, not bypassed.
- **One remote controller at a time.** The queue is capped at eight; multiple
  simultaneous controllers are not implemented.
- **Gamepads are not forwarded.** A reliable path needs a virtual gamepad driver
  installed with administrator rights; M5 does not install one.
- **Pointer lock and `Esc`:** releasing control with `Esc` also delivers that
  key-down to the game (usually opening its pause menu).
- **Native control verification used browser-level input events and one PC.**
  The full transport and real `SendInput` were exercised, but not physical
  keyboards on two machines, and remote control has only been measured on a
  loopback LAN path.
- **Remote cross-PC operation is NOT VERIFIED in this P0 pass.** No second
  physical PC or public deployment was available. Local mode was exercised on
  the installed build; Remote mode is covered by URL/mode tests and documented
  deployment, not by a two-machine run.
- **Voice, streaming and remote control were not re-exercised on the installed
  P0 build.** Account creation, sign-in, room creation/listing, messaging,
  crash cleanup, restart persistence and shutdown were verified over HTTP
  against the installed app's own server. The media planes are unchanged.
- **Clean-Windows installation is NOT VERIFIED.** The sidecar was tested on this
  Windows machine, including a first launch from the NSIS install; a fresh VM
  without this machine's runtimes was not used.
- **Local ports are fixed to 8787–8796.** If every port is occupied by a
  non-Meldrift process, local mode fails with a diagnostic rather than binding
  elsewhere. A reused Meldrift server from another app instance is healthy but
  is not restarted by this process.
- **Server rooms can be deleted by their host** (permanent, with member
  notification and invite-code retirement). Rename and leave are still local-only.
- **Game launch** starts the executable path the user saved; Meldrift does not
  scan for installations. Window capture still goes through Windows' picker, so
  a specific window cannot be preselected from the Games library.
- **About** shows the version compiled into the running bundle and derives its
  channel (Alpha/Beta/Stable) from that version.
- **Presence** is online/idle/offline with no inactivity timer.
- **Delivery is live-only.** Messages sent while both people are offline are
  stored and appear when the conversation is opened next.
- **Session tokens** are stored plaintext in local SQLite; DPAPI wrapping is
  planned before beta.
- **CSP** allows `http:`/`https:`/`ws:`/`wss:` connections for self-hosted
  servers; scripts remain restricted to `'self'`.
- **Installer is unsigned only for internal test builds.** A public release
  requires a valid Authenticode certificate; the release scripts refuse
  release-ready output without one.
- **No native tabs or Picture-in-Picture.** Meldrift remains a single Tauri
  window. Window tabs (M11) and PiP (M12) are approved but not implemented. The
  compact session dock is a routed control bar; it is not a tab container and it
  does not create a PiP window.
- **Camera is not physically verified.** The camera capture/transceiver path and
  all fallback states are implemented and tested with fake media. There is no
  camera device picker. Windows lock/sleep handling (M9) stops the camera like
  the microphone, but has not been exercised on a physical lock.
- **File transfer (M13) is approved but not implemented.** No transfer protocol,
  storage or UI exists yet.
- **Accessibility** covers focus, labels and reduced motion, but has not been
  audited with a screen reader.
- **Idle resource numbers** are not profiled; nothing is claimed.

## Next steps

1. **Two-machine verification**: the manual checklist in `docs/M6_VERIFICATION.md`
   (register/friend/chat, real microphone and speakers, physical keyboard and
   mouse through remote control, host network loss, sign-out and app close on a
   real LAN, then STUN-only internet and a TURN relay).
2. **M5 follow-ups**: elevated-game and raw-input compatibility matrix, a native
   synthetic-keyboard delivery re-run, virtual-gamepad driver design (needs
   explicit approval).
3. **M4 follow-ups**: captured-window-close test, hardware-encoder measurement,
   optional SFU experiment for more than four viewers.
4. **M3 follow-ups**: per-participant volume, TURN deployment guide validation
   against coturn.
5. **M7 camera**: run a physical-camera, two-machine video call and a camera +
   screenshare + remote-control pass, including a real Windows lock and sleep
   while all three are active.
6. **M7 release pipeline**: signed releases on GitHub Releases.
