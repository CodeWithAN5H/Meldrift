# Meldrift updates and release engineering

This is the operating guide for the first local release and every release after
it. The workflow never publishes the first release automatically.

## Release decision

**Recommended first alpha version: `0.7.1-alpha.1`.**

The repository already carries that version in all six metadata files. It adds
the M9 Windows-lock safety correction and the M9.1 updater. Do not publish it
until you have explicitly approved the release and completed the checks below.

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

## Two different signatures

Meldrift uses two signatures. They protect different things.

### Tauri updater signature

- It is a minisign signature over the final `Meldrift-Setup.exe` bytes.
- The public key is embedded in `src-tauri/tauri.conf.json`.
- The private key is never committed.
- The signature is stored in `Meldrift-Setup.exe.sig` and copied into
  `latest.json` at `platforms.windows-x86_64.signature`.
- The Tauri updater checks it before installation.
- `requireSignedVersion` is enabled. The signature's trusted comment contains
  the version, and the updater rejects a manifest whose version does not match
  that signed version.
- `latest.json` itself is not signed. HTTPS and the GitHub account protect the
  manifest. The signed version stops a tampered manifest from pairing a new
  version number with an older signed installer.

### Windows Authenticode signature

- It is the Windows publisher signature on `meldrift.exe` and the final NSIS
  installer.
- It uses a password-protected `.pfx` from a publicly trusted certificate
  authority, SHA-256 and an RFC 3161 timestamp.
- Windows, SmartScreen and enterprise policy check it.
- The Tauri updater does **not** check Authenticode.
- Authenticode is **required** for a public release. It is not optional.

Signing order:

1. `tauri build --no-bundle`
2. Authenticode-sign `meldrift.exe`
3. `tauri bundle --no-binary-patching --no-sign`
4. Authenticode-sign the final installer
5. Sign the final installer with the Tauri updater key
6. Write `latest.json` and verify it

A later change to the installer bytes invalidates the Tauri signature.

## How the update feed works

- The endpoint is:
  `https://github.com/CodeWithAN5H/Meldrift/releases/download/updater-channel/latest.json`
- A version release (`v0.7.1-alpha.1`) stays a normal prerelease and holds the
  installer, its `.sig`, `latest.json`, checksum, build report and notes.
- `updater-channel` is a separate public, non-prerelease release. It holds only
  the newest `latest.json`. Its manifest points at the immutable assets in the
  versioned release.
- The official GitHub `releases/latest` alias is not used because it excludes
  prereleases.
- Direct release asset URLs work for prereleases. Alpha and beta are therefore
  not excluded.
- Update checking and installation are manual and explicit. Nothing installs
  or restarts on its own.
- The repository and assets must be publicly readable. A private repository
  cannot serve updates without a token.

Draft release assets are **not** publicly downloadable without authentication.
The updater has no token. A draft release can store files, but a local test must
serve its manifest and installer from a local or staging endpoint.

## Local signing key security

Current local key files (ignored by Git, never upload them):

- `.local-signing/meldrift-updater.key` — private key.
- `.local-signing/meldrift-updater.key.pub` — public key.
- `.local-signing/meldrift-updater.key.password` — local password file.

Do not print or copy these files into the repository. Do not put them in a
build log, screenshot, chat or release asset.

### Restrict the Windows ACLs

Run these commands in PowerShell from the repository root. They remove inherited
permissions and grant only the current Windows user full control.

```powershell
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$dir = (Resolve-Path .local-signing).Path
$key = (Resolve-Path .local-signing\meldrift-updater.key).Path
$pwdFile = (Resolve-Path .local-signing\meldrift-updater.key.password).Path

icacls $dir /inheritance:r
icacls $dir /grant:r "${me}:(OI)(CI)(F)"
icacls $key /inheritance:r
icacls $key /grant:r "${me}:(F)"
icacls $pwdFile /inheritance:r
icacls $pwdFile /grant:r "${me}:(F)"
```

Check the result:

```powershell
icacls $dir
icacls $key
icacls $pwdFile
```

Only the current user should have access. Remove `Authenticated Users`,
`Users`, `Everyone` and any other account.

### Backup

Back up the key **and** the password to two separate encrypted offline
locations. A plain ZIP is not encrypted. Use an encrypted archive or a BitLocker
USB disk. Keep the password in a password manager, not next to the key.

Example with 7-Zip. The command prompts for a password; it does not put the
password in the command line:

```powershell
7z a -t7z -mhe=on -p meldrift-updater-backup.7z `
  .local-signing\meldrift-updater.key `
  .local-signing\meldrift-updater.key.password
```

Store two copies in separate places. Record the public key fingerprint and the
date. After the backup is verified, delete the plaintext password file and set
the password through the environment when you build:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<from your password manager>"
```

Restore only into a temporary folder, never over an existing key:

```powershell
New-Item -ItemType Directory -Path $env:TEMP\meldrift-key-restore -Force | Out-Null
7z x meldrift-updater-backup.7z -o"$env:TEMP\meldrift-key-restore"
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls "$env:TEMP\meldrift-key-restore" /inheritance:r
icacls "$env:TEMP\meldrift-key-restore" /grant:r "${me}:(OI)(CI)(F)"
```

The archive prompts for its password. Compare the restored public key with the
one in `src-tauri/tauri.conf.json` before using it.

### Recovery test

Do not use a production release for this test.

1. Restore the key and password to a temporary folder outside the repository.
2. Restrict that folder to the current user.
3. Set `TAURI_SIGNING_PRIVATE_KEY_PATH` to the restored key.
4. Set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` from the password manager.
5. Create a harmless file and sign it:
   ```powershell
   bun run tauri signer sign --app-version 0.7.1-alpha.1 .\harmless-test.bin
   ```
6. Verify the signature with the public key example:
   ```powershell
   cargo run --manifest-path src-tauri/Cargo.toml --example verify-updater -- .\harmless-test.bin .\harmless-test.bin.sig
   ```
7. Delete the test files and the temporary folder. Never upload them.

If recovery fails, stop. Do not publish.

### Why key loss is serious

The public key is compiled into every installed copy. Existing installations
trust only signatures from the matching private key. If the private key is lost
or replaced, existing users cannot verify a new update. They need a manual
reinstall. Treat key loss as a release incident.

## Required GitHub configuration

For future automated releases, add these repository secrets under
**Settings → Secrets and variables → Actions**:

| Secret | Meaning |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of the updater private key |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Password for that updater key |
| `SIGN_PFX_BASE64` | Base64 of the Authenticode `.pfx` |
| `SIGN_PFX_PASSWORD` | Password for the Authenticode `.pfx` |

Add this repository variable **after** the first manual release and the
`updater-channel` release exist:

| Variable | Value |
| --- | --- |
| `MELDRIFT_RELEASE_AUTOMATION_ENABLED` | `true` |

Optional variable: `MELDRIFT_UPDATER_CHANNEL_TAG` defaults to
`updater-channel`.

The workflow no longer checks all secrets in one early step. Each secret is
exposed only to the signing step that uses it. A missing secret fails that step,
before anything becomes public.

## Prerequisites for a release-ready local build

- Windows 10/11 64-bit.
- Bun 1.2 or newer.
- Rust stable with the MSVC toolchain and Visual Studio 2022 C++ build tools.
- Windows SDK `signtool.exe`.
- A publicly trusted Authenticode code-signing certificate as a
  password-protected `.pfx`.
- The updater private key and password.
- A release branch: `main` or `deepseek/redesign` by default
  (override with `MELDRIFT_RELEASE_BRANCHES`, comma-separated).
- A completely clean working tree.
- `docs/releases/<version>.md`.

The first release must be signed. A build without Authenticode is only an
internal test build.

## Local release safeguards

`bun run release:local` refuses to run unless all of these are true:

- The current branch is one of the release branches (`main` or
  `deepseek/redesign` unless `MELDRIFT_RELEASE_BRANCHES` says otherwise).
- The working tree is clean.
- The updater plugin, public key, endpoint, `requireSignedVersion` and NSIS
  settings exist in the exact commit being built.
- All six version sources agree.
- `docs/releases/<version>.md` exists.
- The Authenticode certificate path and password are set and the certificate is
  outside the repository.
- The updater signing key and password are available.

Clean means no tracked modification, no staged change and no untracked file that
is not ignored. Ignored paths such as `artifacts/` and `.local-signing/` do not
count. A screenshot or notes file outside `.gitignore` counts as dirty.

The build records the exact commit, branch and dirty state in
`artifacts/build-report.json`. It checks again after the executable build. If
the tree becomes dirty or `HEAD` changes, the build stops.

### Internal unsigned test build

Use this only for local validation:

```powershell
bun run release:local:test
```

It still requires the updater key and still requires a clean tree. It skips only
Authenticode. Its build report says `releaseReady: false` and
`testBuild: true`, and its notes say it is unsigned. It must never be uploaded
as a public release.

## First release: local build and manual upload

### 1. Build and verify locally

```powershell
$env:SIGN_PFX_PATH = "C:\certs\meldrift.pfx"
$env:SIGN_PFX_PASSWORD = "<password>"
bun run release:local
```

Expected files:

| Path | Purpose |
| --- | --- |
| `artifacts/Meldrift-Setup.exe` | Final signed NSIS installer |
| `artifacts/Meldrift-Setup.exe.sig` | Tauri updater signature |
| `artifacts/latest.json` | Tauri updater manifest |
| `artifacts/SHA256SUMS.txt` | SHA-256 of the installer |
| `artifacts/build-report.json` | Version, commit, dirty state, signatures and URL |
| `artifacts/RELEASE_NOTES.md` | Release page body |

Check the result:

```powershell
Get-AuthenticodeSignature .\artifacts\Meldrift-Setup.exe | Format-List Status, SignerCertificate
Get-FileHash .\artifacts\Meldrift-Setup.exe -Algorithm SHA256
node scripts/verify-release.mjs
cargo run --manifest-path src-tauri/Cargo.toml --example verify-updater -- artifacts/Meldrift-Setup.exe artifacts/Meldrift-Setup.exe.sig
```

`verify-release` checks local artifacts only. It does not fetch a remote URL. Add
`--check-remote` after publication to fetch the installer URL and channel
manifest.

The `verify-updater` example checks the `.sig` against the embedded public key.
It does not prove an installed-app upgrade.

### 2. Create the tag on the exact commit

Do this only after you approve the release. Do not use the default branch.

```powershell
$version = "0.7.1-alpha.1"
$tag = "v$version"
$releaseCommit = (Get-Content artifacts/build-report.json | ConvertFrom-Json).git.commit
if ($releaseCommit -ne (git rev-parse HEAD)) {
  throw "The build report commit does not match HEAD. Rebuild from the exact commit."
}

# The source guard must pass before a tag exists.
node scripts/check-release-commit.mjs $releaseCommit $version

# This fails if the local tag already exists.
git tag -a $tag $releaseCommit -m "Meldrift $tag"
git push origin $tag

# Confirm the remote tag points at the exact commit.
git ls-remote --tags origin "refs/tags/$tag"
node scripts/check-release-commit.mjs $tag $version
```

`gh release create` without `--target` creates a tag from the default branch.
That is unsafe. This procedure creates and verifies the tag first. It never uses
the default branch. It never overwrites an existing tag.

Creating the tag can start the release workflow. It fails at the automation
guard until `MELDRIFT_RELEASE_AUTOMATION_ENABLED` is set. That is expected and
publishes nothing.

### 3. Create the versioned GitHub Release

The tag must already exist. `--verify-tag` aborts if it does not.

```powershell
gh release create $tag `
  --verify-tag `
  --title "Meldrift $tag" `
  --notes-file artifacts/RELEASE_NOTES.md `
  --prerelease `
  artifacts/Meldrift-Setup.exe `
  artifacts/Meldrift-Setup.exe.sig `
  artifacts/latest.json `
  artifacts/SHA256SUMS.txt `
  artifacts/build-report.json `
  artifacts/RELEASE_NOTES.md
```

This creates one public prerelease with six assets. Do not use `--target` here;
the verified tag already exists.

### 4. Create the updater-channel release

Create one permanent, public, non-prerelease release. Use the release commit as
the target so the tag does not depend on the default branch.

```powershell
$releaseCommit = (Get-Content artifacts/build-report.json | ConvertFrom-Json).git.commit
if ($releaseCommit -ne (git rev-parse HEAD)) {
  throw "The build report commit does not match HEAD. Do not create the channel from the wrong commit."
}
gh release create updater-channel `
  --target $releaseCommit `
  --title "Meldrift update channel" `
  --notes "This release holds the signed updater manifest. It is not an app release." `
  --latest=false
gh release upload updater-channel artifacts/latest.json --clobber
```

If `updater-channel` already exists, stop. Do not recreate or move it.

### 5. Enable future automation

Only after the first release and channel exist, set
`MELDRIFT_RELEASE_AUTOMATION_ENABLED` to `true`.

## Future releases: tag-driven GitHub Actions

1. Apply the new version:
   ```bash
   bun run version:set 0.7.1-alpha.2
   ```
2. Add `docs/releases/0.7.1-alpha.2.md`.
3. Run the local checks.
4. Commit and push the release branch (`main` once the redesign is merged).
5. Create the tag on the exact release commit:
   ```bash
   git tag -a v0.7.1-alpha.2 <release-commit> -m "Meldrift v0.7.1-alpha.2"
   git push origin v0.7.1-alpha.2
   node scripts/check-release-commit.mjs v0.7.1-alpha.2
   ```
6. The workflow:
   - validates the tag format and all six version files,
   - runs `check-release-commit` against the tag commit,
   - refuses to overwrite a public release,
   - verifies `updater-channel` is public and not a prerelease,
   - builds in a read-only job and uploads verified artifacts,
   - publishes in a separate write job only after all assets are in a draft,
   - verifies the draft has all six assets,
   - publishes the draft,
   - promotes `latest.json` to `updater-channel`,
   - fetches the public installer and channel manifest for a final check.

The build job has `contents: read`. Only the publish job has
`contents: write`. Signing secrets are scoped to the signing steps. Third-party
actions and the Bun/Rust toolchains are pinned.

Run **Actions → Release → Run workflow** with `publish: false` to test the full
build and signing path without creating a release. It still requires signing
secrets.

## Signing certificate handling in CI

- `SIGN_PFX_BASE64` is exposed only to the decode step.
- `SIGN_PFX_PASSWORD` is exposed only to the two Authenticode signing steps.
- The updater key and password are exposed only to the updater-signing step.
- `sign.ps1` imports the PFX into `Cert:\CurrentUser\My`, signs by thumbprint,
  and removes the certificate in a `finally` block.
- The password is not passed on the `signtool` command line.
- A cleanup step removes the decoded PFX from `RUNNER_TEMP` even after failure.

## In-app update flow

Settings → About shows the installed version. **Check for updates** is manual.
The UI:

- shows the available version, date and release notes,
- downloads only after a button press and shows real progress,
- verifies the Tauri signature before offering installation,
- requires a second confirmation before starting the installer,
- reports offline, signature failure and other errors as separate states,
- never installs or restarts silently.

On Windows the installer closes Meldrift. Tauri's default restart behavior asks
the installer to reopen the app. This flow has **not** been verified with a real
installed upgrade.

## Testing a real update without a public release

Use Windows Sandbox or a separate VM. Do not install test builds over your normal
Meldrift install.

1. Build test version A (`0.7.1-alpha.1`) with a test-only endpoint override
   pointing at a local HTTPS feed. Use `tauri build --config` for the override.
   Do not change the production endpoint.
2. Build test version B (`0.7.1-alpha.2`) in a temporary worktree or copy. Do
   not change the committed version.
3. Sign both installers with the updater key.
4. Create a local `latest.json` for B that points at the local B installer.
5. Serve the manifest and installer over local HTTPS. For a test-only HTTP
   loopback feed, enable `dangerousInsecureTransportProtocol` only in the test
   build.
6. Install A in the Sandbox.
7. Open Settings → About, check for updates, confirm B is offered, download it,
   confirm the signature passes, install it, and confirm the app reopens as B.
8. Check that profile, rooms, messages, friends, games, settings and the sidecar
   database still exist under `%APPDATA%\com.meldrift.desktop`.
9. Test failure states: corrupt the signature, stop the feed, and use the same
   version. Confirm signature failure, offline and current states.

A draft GitHub release is not publicly downloadable. Do not point the updater at
draft assets unless a local server or authenticated proxy supplies them. Do not
publish a public release just to complete the test.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| “Release builds must run on one of: …” | Switch to a release branch, or set `MELDRIFT_RELEASE_BRANCHES`. |
| “Working tree is dirty” | Commit, stash or remove the listed paths. Ignored `artifacts/` and `.local-signing/` do not count. |
| “Release commit ... has no plugins.updater” | The tag points at a commit without the updater. Create the tag on the correct commit. |
| Endpoint returns 404 | The repository and `updater-channel` must be public, and `latest.json` must be uploaded there. |
| No update is offered | The manifest version must be greater than the installed version. |
| Signature check fails | Bytes changed after signing, wrong key, or stale manifest. Rebuild, Authenticode-sign, then re-sign the final installer. Never bypass verification. |
| Installer starts but the app does not reopen | Check Windows installer logs. This path is not verified yet. |
| Channel promotion failed | The version release is public but not advertised. Upload `artifacts/latest.json` to `updater-channel`. |

## Rollback and roll-forward limits

- Tauri updater does not allow downgrades by default. Fix a bad release with a
  higher version.
- Do not replace assets on a public version tag.
- If a release must be withdrawn, mark it as a draft or delete it. Installed apps
  keep their current version. A withdrawn channel manifest makes checks fail
  closed.
- Changing the updater key breaks update continuity. Existing users must
  reinstall manually.
- User data in `%APPDATA%\com.meldrift.desktop` is not removed by install,
  uninstall or update. Back it up before testing an upgrade.

## Upgrade verification status

Automated checks cover the build, Authenticode state, updater signature format,
signed version, exact URL, source commit, manifest shape and version consistency.
They do **not** prove an installed-app upgrade. That needs the Sandbox or VM test
above with a first signed installer and a newer signed test release. Until that
test passes, do not claim the installed update process is verified.
