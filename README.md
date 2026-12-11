# Meldrift

**Your game. Everyone's turn.**

A free Windows desktop app where friends gather in rooms, talk over voice, watch a
host's game live and take turns controlling it. No subscriptions, no ads, no
premium tier.

> **Status: `0.7.1-alpha.1`** — the permanent interface, the local workspace, the
> self-hostable networking service, **real WebRTC voice**, **opt-in camera in
> Room/Group/Server Voice**, **live game/window streaming**, **host-approved
> remote keyboard/mouse control with player handoff**, the **M6 reliability
> pass**, the **M7 release pipeline**, the **M9 Windows lock safety work**, the
> **M9.1 signed in-app updater**, and the **P0 signaling deployment fix** (a
> bundled local server that starts with the app, plus an explicit remote-server
> mode) are working. Camera hardware has not been physically verified; gamepad
> forwarding and multiple simultaneous controllers are future milestones.
> Window tabs, PiP and file transfer are approved but not implemented. Anything
> absent is visibly marked as such in the app.

---

## What works today

| Area | State |
| --- | --- |
| Windows desktop shell (Tauri 2 + WebView2) | Working: frameless window, custom chrome, resize, fullscreen |
| Permanent UI (rail, sidebar, workspace, context panel, voice dock) | Working |
| Local workspace: profile, rooms, room chat, DMs, friends, game library | Working, persisted in SQLite |
| Settings (audio devices, PTT, stream prefs, appearance, data) | Working, persisted |
| Local signaling server | Working: bundled Bun sidecar starts with the app on a loopback port, health-checked before account controls unlock, restarted after a crash and stopped on exit |
| Accounts, rooms, chat, DMs, friends, presence across PCs | Working in Remote mode against the same self-hosted signaling server (M2) |
| Server contract | Provider-independent (`shared/contract.ts`): capabilities handshake, protocol version check at sign-in *and* at the WebSocket, effective limits read from the server, stable error codes. Two adapters implement it — the Bun service below and the Cloudflare one. See `docs/SERVER_CONTRACT.md`. |
| Group size | A group is **3 people including the host**, enforced by the server on membership (and therefore on voice, spectators and control). Configurable per deployment. |
| Room voice (M3) | Working WebRTC/Opus mesh for the whole group (3 people): real capture, mute/deafen, push-to-talk, mic and output selection, input meter, real speaking and connection states, ICE restart and signaling reconnection |
| Camera in voice (M7 camera amendment) | Implemented opt-in camera for Room, Group and Server Voice: off by default and after reconnect, one video transceiver on the existing voice peer, no second peer connection, independent of screenshare, camera tiles separate from the stream stage, permission/device errors leave voice connected. Tested with simulated media; physical camera and two-machine video are not yet verified. |
| Game/window streaming (M4) | Working real capture through WebView2 + Windows Graphics Capture, live WebRTC video to up to 2 viewers (the rest of a 3-person group), window or entire-display source, adaptive Auto/Smooth/Balanced/Quality presets, real encoder/viewer stats, voice unaffected |
| Cloudflare backend | Working adapter in `cloudflare/`: Workers + two Durable Object classes (one `SessionHub` per user, one `RoomHub` per room; hibernating sockets) + D1 with versioned migrations, short-lived session and TURN credentials, PBKDF2-SHA256 passwords, rate limiting, and a TURN budget gate that can read real egress from Cloudflare analytics. Verified under workerd and on a personal `workers.dev` deployment (manual `wrangler deploy`; see `docs/STATUS.md`). |
| Remote input and control handoff (M5) | Working: real Win32 `SendInput` for keyboard, mouse buttons, movement and wheel; host-selected target window, one controller at a time with a FIFO queue, explicit approval, instant revoke/retake, emergency stop (`Ctrl+Alt+F12`), automatic release on every disconnect/stream-stop/app-exit path. Focus-based, not a security sandbox. |
| Reliability and soak (M6) | Working: reconnect matrix, stream/voice/control lifecycle cleanup, revoked-session detection, 35-minute two-pair soak, CPU/memory profiles and an installer upgrade test. Results and limitations in `docs/M6_VERIFICATION.md`. |
| Gamepad forwarding | **Not built** — requires a privileged virtual-gamepad driver; documented future work |
| Window tabs, PiP and file transfer | **Not built** — approved as M11, M12 and M13; no tab container, second window or transfer code exists |
| Release pipeline (M7/M9.1) | Working: one authoritative version command, local signed release build, tag-driven GitHub Actions, version/tag validation, full test gates, Authenticode plus official Tauri updater signing, `latest.json`, checksum and signature verification, generated notes and draft-then-publish GitHub Releases. The first release is manual; future releases require all signing secrets. |
| In-app updates (M9.1) | Settings → About shows the installed version, checks the signed GitHub Releases feed on request, shows release notes and download progress, verifies the Tauri signature, and requires explicit confirmation before install/restart. Installing a real upgrade has not yet been physically verified. |

Meldrift does not show fake peers, fake latency or a fake "connected" state. A
voice participant is only shown as connected when their actual WebRTC peer
connection reports `connected`, and a speaking ring only lights when received
audio (or the local processed microphone signal) is above the speech threshold.
Streaming shows the real captured surface, encoder resolution, frame rate,
bitrate and dropped frames from WebRTC statistics; if frames stop, it says so
instead of leaving a frozen picture marked live.

## Requirements

- Windows 10/11 64-bit
- [Bun](https://bun.sh) 1.2+
- Rust (stable, MSVC toolchain) + Visual Studio 2022 C++ build tools
- WebView2 runtime (preinstalled on Windows 11; the installer bootstraps it on 10)

## Run it

```bash
bun install
bun run app:dev      # full desktop app; builds the bundled signaling sidecar
```

On launch, the desktop app starts its bundled signaling server on
`127.0.0.1:8787` (or the next free port), waits for a real health check, and only
then enables account controls. Rooms, accounts, friends and chat work on this PC
without internet. The server database lives in the app-data directory and
survives updates. Settings → Account shows readiness, errors and the server log.

Frontend-only loop (no Rust rebuild, data in localStorage, no local server):

```bash
bun run dev          # http://127.0.0.1:1420
```

## Online play (Remote server mode)

Cross-PC play uses one shared server. Run the signaling service on a reachable
machine:

```bash
cd server && bun install
MELDRIFT_HOST=0.0.0.0 MELDRIFT_DATA=/var/lib/meldrift/meldrift.db \
  MELDRIFT_TRUST_PROXY=1 bun run start
```

Put it behind HTTPS (Caddy, nginx, Cloudflare Tunnel); the client switches to
`wss://` automatically. Then choose **Settings → Account → Remote server**, enter
the same `https://` address on every PC, and use **Test connection**. Remote mode
stops the local sidecar and never falls back to localhost. Plain http is only
accepted for loopback and private LAN addresses.

Voice is peer-to-peer audio, but peers still need STUN and often TURN. The
service serves STUN defaults and optional TURN credentials to signed-in clients:

```bash
MELDRIFT_TURN_URLS="turn:turn.example.com:3478?transport=udp" \
MELDRIFT_TURN_USERNAME="meldrift" \
MELDRIFT_TURN_CREDENTIAL="change-me" \
MELDRIFT_DATA=/var/lib/meldrift/meldrift.db bun run start
```

TURN relays media and consumes bandwidth. See `docs/DEPLOYMENT.md` for Docker,
reverse-proxy HTTPS/WSS, ports, persistence, backups, TURN and troubleshooting;
`docs/VOICE.md` covers relay sizing and `server/README.md` the service.

### Cloudflare instead of a server

If you would rather not run a machine, `cloudflare/` is the same server contract
on Workers + per-user and per-room Durable Objects + D1, with optional Realtime
TURN as a relay fallback. Nothing in the desktop app changes: choose Remote server and enter the
Worker address. It is not deployed for you, and TURN is off by default because
relay traffic is billed. Steps, secrets, migrations, limits and safeguards are
in `cloudflare/README.md`.

## Streaming

In a room, the host chooses **Share game window** or **Share entire display**.
Windows' own picker selects the real surface; capture never starts before that
explicit choice. Video is sent peer-to-peer on one video-only WebRTC connection
per viewer, while voice keeps its separate connections. Up to **two viewers**
are allowed, because a group is at most three people and the host uploads one
encoded stream per viewer (roughly 3–8 Mbps each at the presets); larger
audiences need an SFU, which is not part of M4.

Quality presets are real: Auto adapts bitrate and resolution to loss, available
bitrate and RTT; Smooth protects frame rate; Quality protects resolution.
See `docs/STREAMING.md` for capture architecture, codecs, bandwidth, WebView2
limits and troubleshooting. Native verification results are in `docs/STATUS.md`.

## Remote control

With a stream live, the host can enable **Remote control**, choose the window to
control, and approve one queued player at a time. The controller clicks **Start
controlling**; its keyboard, mouse movement, buttons and wheel then go over a
dedicated WebRTC data channel and are injected on the host with Windows
`SendInput`. The host can revoke, retake or use **Emergency stop**
(`Ctrl+Alt+F12`) instantly, and every disconnect/teardown path releases held
input. Control is off by default, one controller at a time, and no host input is
captured or sent anywhere.

This is focus-based injection, not a security sandbox: elevated games and
kernel anti-cheat may reject synthetic input, and gamepad forwarding is not
implemented. See `docs/REMOTE_CONTROL.md` for architecture, security, limits and
troubleshooting.

## Build the installer

```bash
bun run app:package
```

Output: `artifacts/Meldrift-Setup.exe` (unsigned unless signing is configured —
see `docs/RELEASING.md`).

For a complete release build, use `bun run release:local`. It runs every check,
Authenticode-signs the executable and installer, signs the final installer with
the Tauri updater key, writes `latest.json`, verifies all artifacts and stops
without uploading. The first release is uploaded manually; future tags use the
tag-driven workflow. See `docs/UPDATES.md` for the first-release runbook,
updater key backup, GitHub Secrets, troubleshooting and rollback limits.

## Tests

```bash
bun run typecheck
bun run test                              # Vitest: model, persistence, networking, voice logic
cd server && bun test                     # real HTTP + WebSocket integration tests
cd cloudflare && bun test                 # Workers adapter: hashing and TURN gates
# same contract suite against either adapter:
# MELDRIFT_CONTRACT_URL=http://127.0.0.1:8788 bun test server/test/contract.test.ts
cargo test --manifest-path src-tauri/Cargo.toml
bun run server:build && bun run server:test:packaged  # real sidecar lifecycle
```

## Documentation

- `docs/ARCHITECTURE.md` — modules, data flow, performance and security decisions
- `docs/SERVER_CONTRACT.md` — provider-independent contract, versioning, P2P/TURN, quotas
- `docs/DEPLOYMENT.md` — local sidecar lifecycle, self-hosted and Cloudflare remote deployment
- `cloudflare/README.md` — Cloudflare Workers/Durable Object/D1 deployment runner
- `docs/NETWORKING.md` — signaling service, wire protocol, client behaviour, limits
- `docs/VOICE.md` — voice architecture, signaling flow, STUN/TURN, ports, costs, limits
- `docs/REMOTE_CONTROL.md` — input transport, Win32 injection, consent, safety, limits
- `docs/STATUS.md` — completed work, known bugs, measured results, next steps
- `docs/RELEASING.md` — versioning, installer, signing and GitHub Releases
- `docs/UPDATES.md` — first local release, updater channel, key backup, in-app updates and rollback
- `CONTRIBUTING.md` — setup, branch, commit and design-work rules for collaborators
- `design-concepts/00-README.md` — the approved design package (specification, not production code)
- `design-concepts/stage8/FINAL-REVIEW.md` — final design review, decisions and implementation readiness

## Licence

Source is provided for the Meldrift project. Bundled dependencies keep their own
licences (Tauri, React, SQLite, Lucide).
