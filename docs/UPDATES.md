# Meldrift updates and release engineering

This document is the operating guide for the first local release and every
release after it. The workflow never publishes the first release automatically.

## Release decision

**Recommended first alpha version: `0.7.1-alpha.1`.**

The repository already carries that version in all six metadata files. It adds
the M9 Windows-lock safety correction and the M9.1 updater. Do not publish it
until you have explicitly approved the release, installed it locally, and
completed the checks below.

Versioning policy:

- `alpha.N` is an early test channel. Expect rough edges.
- Increment the patch (`0.7.1-alpha.2`) for fixes within the same alpha line.
- Increment the minor (`0.8.0-alpha.1`) for a new milestone or a
  compatibility change.
- Increment `N` in `alpha.N` or `beta.N` for a new build of the same version.
- A version tag is **always** `v` plus the exact version, for example
  `v0.7.1-alpha.1`.
- Never move or reuse a public version tag. A correction uses a new version.
- Alpha and beta releases are GitHub prereleases. The updater feed is a separate,
  non-versioned release described below.

`package.json` is the authoritative version. Change every metadata file with
one command:

```bash
bun run version:set 0.7.1-alpha.2
node scripts/check-version.mjs
```

The command updates `package.json`, `server/package.json`,
`src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, the `meldrift` entry in
`src-tauri/Cargo.lock`, and `src/lib/version.ts`. Add
`docs/releases/<version>.md` before building.

## How the update feed works

The application uses the official Tauri 2 updater plugin and the official
minisign key mechanism.

- The public key is embedded in `src-tauri/tauri.conf.json`.
- The private key signs the final `Meldrift-Setup.exe`; it is never committed and
  never printed.
- The endpoint is:
  `https://github.com/CodeWithAN5H/Meldrift/releases/download/updater-channel/latest.json`
- A version release (`v0.7.1-alpha.1`) stays a normal prerelease and holds the
  installer, its `.sig`, and `latest.json`.
- The `updater-channel` release is a **separate, public, non-prerelease**
  pointer. It holds only the newest `latest.json`. Its manifest points at the
  immutable assets in the versioned release.
- The official GitHub `releases/latest` alias is not used because it excludes
  prereleases.
- Update checking and installation are manual and explicit. Nothing installs
  or restarts on its own.
- The release repository and its assets must be publicly readable. A private
  repository cannot serve updates to the Tauri updater without embedding a
  token, which this project does not do.

## Updater signing key

The key pair is generated once and then treated as permanent project
infrastructure.

Current local key files (ignored by Git, never upload them):

- `.local-signing/meldrift-updater.key` — private key.
- `.local-signing/meldrift-updater.key.pub` — public key; its contents are in
  `tauri.conf.json`.
- `.local-signing/meldrift-updater.key.password` — local password file created
  for this checkout. Move the password into your password manager and delete the
  local copy after you have backed it up.

**Back up the private key and password now.** Losing the private key means
installed copies cannot verify any future update from this project. Because the
public key is compiled into the app, replacing the key does not repair existing
installations; they need a manual reinstall.

Recommended backup:

1. Copy the private key and password to two encrypted offline locations (for
   example two encrypted USB disks kept separately).
2. Store the password in a password manager, not next to the key.
3. Record the public key fingerprint and the date in the release log.
4. Test a restore by signing a harmless file with the restored key and verifying
   that the signature is produced. Do not publish that test file.
5. Never put the private key in Git, a chat message, a build log, a screenshot,
   a GitHub artifact, or a release asset.

If a new key must be generated (only for a new product line, not to recover an
existing one):

```bash
bun run tauri signer generate -- -w .local-signing/new-meldrift.key
```

Tauri prints the public key. Put **only** that public key into
`plugins.updater.pubkey` in `tauri.conf.json`. Keep the private key offline.

### Required GitHub configuration

For future automated releases, add these repository secrets under
**Settings → Secrets and variables → Actions**:

| Secret | Meaning |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of the updater private key |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Password for that private key |
| `SIGN_PFX_BASE64` | Base64 of the Authenticode `.pfx` |
| `SIGN_PFX_PASSWORD` | Password for the Authenticode `.pfx` |

Add this repository variable after the first manual release:

| Variable | Value |
| --- | --- |
| `MELDRIFT_RELEASE_AUTOMATION_ENABLED` | `true` |

Optional variable: `MELDRIFT_UPDATER_CHANNEL_TAG` defaults to
`updater-channel`.

The workflow checks for every secret before it builds. It never prints a secret,
and it only prints whether each one is configured.

## Prerequisites for the first local build

- Windows 10/11 64-bit.
- Bun 1.2 or newer.
- Rust stable with the MSVC toolchain and Visual Studio 2022 C++ build tools.
- Windows SDK `signtool.exe` for Authenticode.
- An Authenticode code-signing certificate exported as a password-protected
  `.pfx` (publicly trusted CA for a public release).
- The updater key in `.local-signing/` or supplied through environment
  variables.

The first release must be signed. A build without an Authenticode certificate is
only an internal test build and must not be uploaded as a public release.

## First release: local build, manual upload

### 1. Build and verify locally

Set the Authenticode certificate path and password in your shell. Do not put
them in a file in the repository.

```powershell
$env:SIGN_PFX_PATH = "C:\certs\meldrift.pfx"
$env:SIGN_PFX_PASSWORD = "<password>"
bun run release:local
```

The script uses the local updater key by default. For an internal unsigned test
build only:

```powershell
bun run release:local:test
```

The script runs the version check, typecheck, frontend tests, sidecar build and
lifecycle test, server tests, Rust tests, the release executable build, both
Authenticode signing stages, packaging, the Tauri updater signature, the
updater manifest, notes and verification. It never uploads.

Expected files:

| Path | Purpose |
| --- | --- |
| `artifacts/Meldrift-Setup.exe` | Final signed NSIS installer |
| `artifacts/Meldrift-Setup.exe.sig` | Tauri updater signature for that exact installer |
| `artifacts/latest.json` | Tauri updater manifest for `windows-x86_64` |
| `artifacts/SHA256SUMS.txt` | SHA-256 of the installer |
| `artifacts/build-report.json` | Version, signature state, updater URL and release tag |
| `artifacts/RELEASE_NOTES.md` | Release page body |

Check the result:

```powershell
Get-AuthenticodeSignature .\artifacts\Meldrift-Setup.exe | Format-List Status, SignerCertificate
Get-FileHash .\artifacts\Meldrift-Setup.exe -Algorithm SHA256
node scripts/verify-release.mjs
cargo run --manifest-path src-tauri/Cargo.toml --example verify-updater -- artifacts/Meldrift-Setup.exe artifacts/Meldrift-Setup.exe.sig
node -e "const m=require('./artifacts/latest.json'); console.log(m.version, m.platforms['windows-x86_64'].url)"
```

The `verify-updater` example checks the `.sig` against the public key embedded
in `tauri.conf.json`, using the same minisign verification library as the
updater. It is not a substitute for an installed-app upgrade, but it proves that
the published signature matches the installer.

The installer version, manifest version and tag must all be
`0.7.1-alpha.1` / `v0.7.1-alpha.1`.

### 2. Create the versioned GitHub Release manually

Do this only after you approve the release. The release is a prerelease and
must not use an existing tag.

```bash
git status
git push origin deepseek/redesign
gh release create v0.7.1-alpha.1 \
  --title "Meldrift v0.7.1-alpha.1" \
  --notes-file artifacts/RELEASE_NOTES.md \
  --prerelease \
  artifacts/Meldrift-Setup.exe \
  artifacts/Meldrift-Setup.exe.sig \
  artifacts/latest.json \
  artifacts/SHA256SUMS.txt \
  artifacts/build-report.json \
  artifacts/RELEASE_NOTES.md
```

Use the exact commit you built. If you use the GitHub web UI, create the tag
`v0.7.1-alpha.1` on that commit, mark the release as a prerelease, and upload
all six files. Creating the tag can start the release workflow; it fails at the
automation guard until `MELDRIFT_RELEASE_AUTOMATION_ENABLED` is set. That is
expected and publishes nothing.

### 3. Create the updater-channel release

Create one permanent, public, non-prerelease release. It is not a version
release and its tag is never moved.

```bash
gh release create updater-channel \
  --title "Meldrift update channel" \
  --notes "This release holds the signed updater manifest. It is not an app release." \
  --latest=false
gh release upload updater-channel artifacts/latest.json --clobber
```

The app can now find `latest.json`. The manifest URL points at the assets in
`v0.7.1-alpha.1`.

### 4. Enable future automation

Only after the first release and channel exist, set the repository variable
`MELDRIFT_RELEASE_AUTOMATION_ENABLED` to `true`. A tag push before this point
fails the workflow before it builds or publishes anything.

## Future releases: tag-driven GitHub Actions

1. Pick and apply the new version:
   ```bash
   bun run version:set 0.7.1-alpha.2
   ```
2. Add `docs/releases/0.7.1-alpha.2.md`.
3. Run the checks locally:
   ```bash
   bun run typecheck && bun run test
   bun run server:build && bun run server:test:packaged
   cd server && bun test && cd ..
   cargo test --manifest-path src-tauri/Cargo.toml --locked
   ```
4. Commit and push the branch. Merge is a separate, approved action; this
   workflow does not merge branches.
5. Create and push the tag on the exact release commit:
   ```bash
   git tag v0.7.1-alpha.2
   git push origin v0.7.1-alpha.2
   ```
6. `.github/workflows/release.yml`:
   - validates that the tag equals the version in all six files,
   - refuses to overwrite a public release tag,
   - requires the automation variable and all signing secrets,
   - verifies the `updater-channel` release exists,
   - installs dependencies and runs typecheck, tests, frontend build and Rust
     tests,
   - builds and Authenticode-signs the executable, bundles the installer,
   - Authenticode-signs the installer,
   - signs the final installer with the Tauri updater key,
   - writes and verifies `latest.json`, the checksum and the build report,
   - attaches six assets to a draft, publishes the draft, then promotes
     `latest.json` to `updater-channel`.
7. If any step fails before publication, no release is created. If promotion
   fails after publication, the version release exists but clients still see the
   previous `latest.json`; fix the channel release and re-run the promotion step.

Run **Actions → Release → Run workflow** with `publish: false` to test the full
build and signing path without creating a release. This validation path also
requires the signing secrets.

## In-app update flow

Settings → About shows the installed version. **Check for updates** is always
available in the desktop app. The UI:

- shows the available version, date and release notes,
- downloads only after a button press and shows real progress,
- verifies the Tauri signature before offering installation,
- requires a second confirmation before starting the installer,
- reports offline, signature failure and other errors as separate states,
- never installs or restarts silently.

On Windows the installer closes Meldrift during installation. A successful
install is followed by the installer reopening the app.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| “Update checks are not configured” | You are in the browser preview, or the build has no updater public key. Use an installed signed release. |
| Endpoint returns 404 | The repository and `updater-channel` release must be public, and `latest.json` must be uploaded there. |
| No update is offered | The manifest version must be greater than the installed version. A prerelease-only `releases/latest` URL is not used. |
| Signature check fails | The installer bytes changed after signing, the public key does not match the private key, or the manifest signature is stale. Rebuild, Authenticode-sign, then re-sign the final installer. Never bypass verification. |
| Installer starts but the app does not reopen | Check Windows installer logs and the per-user install location. The updater cannot install a lower version. |
| Channel promotion failed | The version release is public but not advertised. Upload `artifacts/latest.json` to `updater-channel` with `gh release upload --clobber`. |

## Rollback and roll-forward limits

- Tauri updater does not allow downgrades by default. A bad release is fixed by
  publishing a higher version, not by moving users backwards.
- Do not replace assets on a public version tag. Publish a new version.
- If a release must be withdrawn, mark the release as a draft or delete it, but
  remember that installed apps keep their current version. The next check uses
  the channel manifest; a withdrawn manifest makes checks fail closed rather than
  installing an unverified file.
- Changing the updater key breaks update continuity. Existing users must
  reinstall manually. Treat key loss as a release incident.
- User data in `%APPDATA%\com.meldrift.desktop` is not removed by install,
  uninstall or update. Back it up before testing an upgrade.

## Upgrade verification status

This repository's automated checks cover the build, Authenticode state, updater
signature format, manifest shape, version and tag consistency. They do **not**
prove an installed-app upgrade. That needs a Windows machine with the first
signed installer installed, a signed newer test release, and a real download and
install.

A safe test can use a **draft** version release and a local/staging
`latest.json` endpoint. Do not publish a public release just to complete the
test. After the test, verify that the profile, rooms, messages, friends, games,
settings and the sidecar database still exist under
`%APPDATA%\com.meldrift.desktop`.
