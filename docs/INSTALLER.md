# Custom installer and uninstaller

Meldrift ships a custom setup and uninstaller in the Obsidian Pulse style. They
are separate from the NSIS release path in [`RELEASING.md`](RELEASING.md): the
custom setup is for local builds and testing, and it does not use the network
updater.

## Build

```bash
bun run installer:build              # full build: app, sidecar, setup
node scripts/build-installer.mjs --skip-app   # reuse the last app build
```

Output: `artifacts/Meldrift-Custom-Setup.exe` and its `.sha256` file. The
release artifacts (`Meldrift-Setup.exe`, `SHA256SUMS.txt`, `build-report.json`)
stay reserved for the NSIS release build.

The setup embeds three real binaries: the release app (`meldrift.exe`), the
bundled signaling sidecar (`meldrift-server.exe`) and the uninstaller
(`Meldrift-Uninstall.exe`). The uninstaller is built first so the setup can
embed it. The setup UI is in `installer/ui/` and needs no bundler.

## Setup

- Detects an existing install from
  `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Meldrift`, then from
  `%LOCALAPPDATA%\Programs\Meldrift` and `%LOCALAPPDATA%\Meldrift`.
- With no install it runs the fresh install flow. With an install it runs the
  same flow as an update: the existing folder is reused, the version is shown
  (`v0.7.1-alpha.1 → v0.8.0`), and the local workspace is kept.
- Stops `meldrift.exe` and `meldrift-server.exe` before replacing files.
- Writes `meldrift.exe`, `meldrift-server.exe`, `Meldrift-Uninstall.exe` and
  `install.json` into the chosen folder (default
  `%LOCALAPPDATA%\Programs\Meldrift`).
- Creates the Desktop and Start Menu shortcuts when the toggles are on, and
  removes them when they are off.
- Registers the Windows uninstall entry with the real version, install folder,
  icon, uninstaller path and installed size.
- `Run in Background` hides the window; the setup launches Meldrift and exits
  when the install finishes.

The version shown in the UI and written to the registry comes from
`package.json` at build time.

## Uninstaller

Installed as `Meldrift-Uninstall.exe` next to the app and registered as the
Windows uninstaller.

- Keeps the local workspace and SQLite history by default
  (`%APPDATA%\com.meldrift.desktop`).
- The coral switch is an explicit opt-in to delete that database and the
  diagnostic logs. Turning it on turns "keep" off, and the other way round.
- Stops the app and the signaling sidecar, removes the app files, shortcuts and
  the uninstall entry, then deletes itself and the empty folder after the window
  closes.

## Signing

The setup shows `Signed Build` only when its own Authenticode signature is
valid; otherwise it shows `Local Build`. Sign the final
`artifacts/Meldrift-Setup.exe` after the build. No Tauri updater `.sig` is
created, because this setup is not published through the updater.
