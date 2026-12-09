# Contributing to Meldrift

This guide is for a second developer joining the project. It covers what the
project is, how to get it running, how the repository is organised, and the
working rules that keep unrelated work safe. Read `README.md` first for the
product description and the full command list.

- Version: `0.7.1-alpha.1`
- Platform: Windows 10/11 64-bit, Tauri 2 + WebView2
- Default branch: `main`

The project is an alpha. Some features work end to end, some are deliberately
absent, and the redesign is still a design package. Nothing in this repository
should be described as working unless it actually runs.

## 1. What works today

Confirmed in `README.md` and `docs/STATUS.md`:

- The Windows desktop shell, the permanent UI and the local workspace (profile,
  rooms, room chat, DMs, friends, game library), persisted in SQLite.
- Settings for audio devices, push-to-talk, streaming, appearance and data.
- The bundled local signalling server (Bun sidecar) and Remote server mode.
- Real WebRTC voice, real game/window streaming, and host-approved remote
  keyboard/mouse control with handoff (M5).
- Persistent Groups and Server channels (M5c/M5d), and the M5a in-memory plus
  M5b persistent FTS5 search.
- The active-session UI (M6), opt-in camera in Room/Group/Server Voice (M7
  camera amendment) and the release pipeline.

Not built yet, and not to be described as working:

- Physical-camera and two-machine video verification; camera capture is tested
  with browser-simulated media only.
- Gamepad forwarding and multiple simultaneous controllers.
- Window tabs (M11), native second-window PiP (M12) and file transfer (M13);
  these are approved milestones, not shipped features.
- Message editing.
- Physical installed-app update verification (M9.1).

## 2. Prerequisites

Install before cloning:

- Windows 10/11 64-bit
- [Bun](https://bun.sh) 1.2 or newer
- Rust stable with the MSVC toolchain, plus the Visual Studio 2022 C++ build
  tools (needed for the Tauri build)
- WebView2 runtime (preinstalled on Windows 11; the installer bootstraps it on
  Windows 10)

## 3. Clone and set up

```bash
git clone https://github.com/CodeWithAN5H/Meldrift.git
cd Meldrift
git switch main
bun install
cd server && bun install && cd ..
```

The repository is private unless stated otherwise. If you cannot clone it, ask
the owner to invite your GitHub account under **Settings → Collaborators**; do
not change repository visibility to work around access.

## 4. Run it

Full desktop app (builds the bundled signalling sidecar):

```bash
bun run app:dev
```

Frontend-only loop (no Rust rebuild, data in localStorage, no local server):

```bash
bun run dev          # http://127.0.0.1:1420
```

Other useful commands:

| Command | What it does |
| --- | --- |
| `bun run typecheck` | TypeScript check |
| `bun run test` | Vitest suite |
| `bun run build` | Typecheck + production frontend build |
| `bun run server:build` | Build the signalling sidecar |
| `bun run server:test:packaged` | Sidecar lifecycle test |
| `cd server && bun test` | Server integration tests |
| `cd cloudflare && bun test` | Cloudflare adapter tests |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Rust tests |
| `bun run app:package` | Build the installer into `artifacts/` |
| `bun run release:local` | Signed local release build; never uploads |
| `bun run release:local:test` | Internal test build without Authenticode |
| `bun run release:verify` | Verify installer, updater signature and manifest |
| `bun run version:set <version>` | Set one version in every metadata file |

See `README.md` for Remote server mode, TURN configuration, the Cloudflare
adapter and release builds.

## 5. Repository map

| Path | What lives there |
| --- | --- |
| `src/` | React app: shell, features, state, design tokens |
| `src-tauri/` | Rust/Tauri host: window, input injection, capture, SQLite |
| `server/` | Bun signalling service (accounts, rooms, chat, presence) |
| `cloudflare/` | Same server contract on Workers + Durable Objects + D1 |
| `shared/` | Contract and protocol shared by client and servers |
| `tests/` | Frontend Vitest tests |
| `docs/` | Architecture, status, networking, voice, streaming, remote control, releasing |
| `design-concepts/` | The Obsidian Quiet design package and prototype (no production code) |
| `scripts/` | Build, packaging and version checks |
| `.github/workflows/` | CI and the tag-driven release workflow |

Read `docs/ARCHITECTURE.md` before changing anything across modules, and
`docs/STATUS.md` for the current state, known bugs and measured results.

## 6. Working rules

These rules exist because the working tree can contain unfinished work. Follow
them on every change.

1. **Inspect Git first.** Run `git status` and `git diff` before editing. Never
   reset, clean, stash or discard changes you did not make.
2. **Branch for your work.** `main` is shared and must stay usable. Create a
   feature branch (`git switch -c <area>/<short-description>`), keep commits
   small, and open a pull request. Do not force-push and do not rewrite history.
3. **One concern per change.** Do not mix a UI change with a database, media or
   protocol change in one commit. Each milestone or fix should be separately
   revertible.
4. **No secrets.** Never commit `.env`, tokens, keys, certificates or private
   configuration. `.env` and `.env.*` are ignored except `.env.example`. Check
   the staged diff before committing.
5. **Do not commit unrelated work.** Stage only the files for your change.
   Generated output (`artifacts/`, `dist/`, `node_modules/`, `verify-screens/`,
   `design-concepts/board.html`) stays out unless there is a specific reason.
6. **Keep versions consistent.** Run `node scripts/check-version.mjs` after
   changing the version; CI fails when `package.json`, Tauri and the server
   disagree.
7. **Run the relevant checks.** At minimum `bun run typecheck` and
   `bun run test`; add the server, Rust or sidecar tests when your change touches
   those areas. Report what passed and what did not run.
8. **Do not claim unverified behavior.** A build passing is not a feature
   working. Say what you ran and what you could not run.

Commit messages in this repository are short and descriptive, for example
`feat: ...`, `fix: ...`, `docs: ...`, `chore: ...`. Describe why the change was
made, not only what changed.

## 7. Design work

The design package lives in `design-concepts/`; production work lives in `src/`,
`server/`, `cloudflare/` and `src-tauri/` on the approved branch.

- Read `design-concepts/00-README.md` first, then
  `design-concepts/stage8/FINAL-REVIEW.md` for the consolidated decisions,
  dependencies, roadmap and risks, and
  `design-concepts/stage8/M7-CAMERA-AND-PRODUCT-AMENDMENT.md` for the
  2026-12-07 approvals.
- Approved for implementation: Concept A "Obsidian Quiet", the M5a/M5b/M5c/M5d
  amendments, the M6 active-session UI, M7 camera, M9 Windows lock, Games as a
  separate destination, and M11/M12/M13 window tabs, PiP and file transfer.
  Implementation status is recorded in `design-concepts/09-ROADMAP.md`; an
  approved milestone is not a shipped feature.
- Still proposed, not approved: message editing, recording, gamepad forwarding
  and the rest of the remaining list in `FINAL-REVIEW.md` section C.
- Do not silently make a product decision. Rooms remain provisional, and Servers,
  Groups and Rooms stay distinct.
- A design-only change stays under `design-concepts/`; a product change follows
  the roadmap and includes tests. Do not create a second branch for one feature.
- Screens in the prototype use fixture data and simulated actions; they are
  labelled as such and must not be presented as connected.

## 8. Uncommitted work you may find

At the time this guide was written, the owner's working tree also contained
uncommitted changes: 22 modified files under `src/` and `tests/` (responsive and
scaling work), plus untracked assets and verification captures. That work is
**not** part of the design package and is not in this repository's history yet.
If you receive a working copy with those changes, inspect them and keep them; do
not discard them. If you cloned from GitHub, you will only receive committed
history.

## 9. CI and releases

`.github/workflows/ci.yml` runs on Windows: version consistency, typecheck,
Vitest, frontend build, the sidecar lifecycle test, server tests and Rust tests.
The first release is built locally and uploaded manually. Future releases are
tag-driven and require Authenticode plus the official Tauri updater signing
secrets; see `docs/UPDATES.md` and `docs/RELEASING.md`.

## 10. Licence and bundled assets

Source is provided for the Meldrift project. Bundled dependencies keep their own
licences (Tauri, React, SQLite, Lucide). The design specifies Manrope and IBM
Plex Mono under the SIL Open Font License 1.1, with their copyright notices; if
you add the font files, ship the licence text and do not rename or sell the
fonts.

## 11. Getting help

- Product and current state: `README.md`, `docs/STATUS.md`
- Architecture and data flow: `docs/ARCHITECTURE.md`
- Server contract: `docs/SERVER_CONTRACT.md`, `shared/`
- Deployment: `docs/DEPLOYMENT.md`, `cloudflare/README.md`
- Design: `design-concepts/00-README.md`,
  `design-concepts/stage8/FINAL-REVIEW.md`
