# Releasing Meldrift

The full operating guide — first local release, manual upload, updater key
backup, GitHub Secrets, future tag releases, update troubleshooting and rollback
— is **[`docs/UPDATES.md`](UPDATES.md)**. This page is the short release
overview.

## Current status

- Recommended first alpha: **`0.7.1-alpha.1`**.
- It is **not published**. The first release is built locally and uploaded by
  hand after the owner's explicit approval.
- Automated tag releases are blocked by
  `MELDRIFT_RELEASE_AUTOMATION_ENABLED` until the first release and the
  `updater-channel` release exist.
- Releases use Authenticode plus the official Tauri updater signature.
- The updater public key is in `src-tauri/tauri.conf.json`. The private key is
  never committed.

## Version authority

`package.json` is authoritative. Use:

```bash
bun run version:set 0.7.1-alpha.2
node scripts/check-version.mjs
```

This keeps `package.json`, `server/package.json`, `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src/lib/version.ts` equal.
Every release also needs `docs/releases/<version>.md`.

Tags are exactly `v<version>`: `v0.7.1-alpha.1`, `v0.7.1-alpha.2`,
`v0.7.1-beta.1`. Alpha and beta versions are GitHub prereleases. Never move a
public tag; a correction is a new version.

## First release

1. Back up the updater private key and password. See `docs/UPDATES.md`.
2. Set `SIGN_PFX_PATH` and `SIGN_PFX_PASSWORD`.
3. Run:
   ```powershell
   bun run release:local
   ```
4. Inspect `artifacts/Meldrift-Setup.exe`, `artifacts/Meldrift-Setup.exe.sig`,
   `artifacts/latest.json`, `artifacts/SHA256SUMS.txt`,
   `artifacts/build-report.json` and `artifacts/RELEASE_NOTES.md`.
5. After explicit approval, create and verify the version tag on the exact
   release commit, then upload every asset to that tag. Never let
   `gh release create` target the default branch.
6. Create the public `updater-channel` release and upload `latest.json`.
7. Set the repository variable `MELDRIFT_RELEASE_AUTOMATION_ENABLED=true`.

Exact commands, including `git tag` and `--verify-tag`, are in
[`UPDATES.md`](UPDATES.md).

## Future releases

Future releases run automatically after a version tag is pushed on the exact
release commit **and** the automation variable is enabled:

```bash
git tag -a v0.7.1-alpha.2 <release-commit> -m "Meldrift v0.7.1-alpha.2"
git push origin v0.7.1-alpha.2
node scripts/check-release-commit.mjs v0.7.1-alpha.2
```

The workflow checks the tag commit for all six version files, the updater plugin
and config, and rejects a commit without them. It refuses to replace a public
release, requires the `updater-channel` release, runs all checks, builds and
signs the installer and updater artifact, verifies `latest.json`, drafts the
version release, checks all six assets, publishes it, then promotes the manifest
to `updater-channel` and checks the public URLs.

A manual `Actions → Release → Run workflow` with `publish: false` performs the
whole validation and signing path without creating a release. It still requires
the signing secrets.

## Signing

### Authenticode

1. `src-tauri/target/release/meldrift.exe` is signed after
   `tauri build --no-bundle`.
2. The NSIS installer is bundled with `--no-binary-patching --no-sign`.
3. The final installer is Authenticode-signed.
4. Only then is the Tauri updater `.sig` created over the final installer bytes.

The order matters. Signing after the Tauri signature would invalidate it.

Certificate requirements:

- Authenticode code-signing certificate from a publicly trusted CA.
- Password-protected `.pfx` containing the private key.
- SHA-256 digest and RFC 3161 timestamp (`http://timestamp.digicert.com`).

Authenticode is **required** for a public release. It is not optional. An
unsigned installer is an internal test build only. The Tauri updater signature
is separate and does not replace Authenticode.

Required repository secrets:

| Secret | Value |
| --- | --- |
| `SIGN_PFX_BASE64` | Base64 of the `.pfx` |
| `SIGN_PFX_PASSWORD` | `.pfx` password |
| `TAURI_SIGNING_PRIVATE_KEY` | Full updater private-key contents |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Updater key password |

Create the base64 value without printing it:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\certs\meldrift.pfx")) |
  Set-Clipboard
```

Paste it into the secret field and clear the clipboard. Never commit a
certificate, a password, a private key or a base64 value. The workflow exposes
`SIGN_PFX_BASE64` only to the decode step, imports the PFX into
`Cert:\CurrentUser\My`, signs by thumbprint, and removes the certificate and the
decoded file afterwards. The password is not placed on a command line.

### Tauri updater

The official `@tauri-apps/plugin-updater` and Tauri minisign key are used. The
workflow and local script sign `artifacts/Meldrift-Setup.exe` after Authenticode
signing and write `artifacts/Meldrift-Setup.exe.sig`. `requireSignedVersion` is
enabled, so a manifest cannot pair a new version with an older signature.

The public endpoint is:
`https://github.com/CodeWithAN5H/Meldrift/releases/download/updater-channel/latest.json`

`latest.json` points at the versioned release asset, not at the channel release.
See `docs/UPDATES.md` for key backup and the channel design.

## Release assets

| Asset | Purpose |
| --- | --- |
| `Meldrift-Setup.exe` | NSIS per-user installer |
| `Meldrift-Setup.exe.sig` | Tauri updater signature for that installer |
| `latest.json` | Official Tauri updater manifest |
| `SHA256SUMS.txt` | SHA-256 of the installer |
| `build-report.json` | Version, size, checksum, Authenticode and updater state |
| `RELEASE_NOTES.md` | GitHub Release body and in-app notes source |

## Checksums

`SHA256SUMS.txt` contains:

```
<sha256>  Meldrift-Setup.exe
```

Users can verify with `Get-FileHash .\Meldrift-Setup.exe -Algorithm SHA256` or
`certutil -hashfile Meldrift-Setup.exe SHA256`.

## Unsigned test builds

`bun run release:local:test` is for internal validation only. It still requires
the updater key but skips Authenticode. It prints a warning and must not be
uploaded as a public release. The release workflow always requires Authenticode.

## Failed releases and rollback

- **Before publication:** nothing is public. Fix the cause and re-run.
- **A wrong draft:** fix it, or delete the draft. Do not publish an incomplete
  release.
- **A wrong public version:** do not replace its assets or move its tag. Publish
  a higher version. Installed apps cannot be silently downgraded.
- **Updater promotion failed:** the version release is public but not advertised.
  Upload `latest.json` to `updater-channel` and check the endpoint.
- **Signature failure:** never disable verification. Rebuild, Authenticode-sign
  and re-sign in that order with the matching key.

## Pre-tag checklist

- [ ] Version and tag match exactly.
- [ ] `docs/releases/<version>.md` exists.
- [ ] All frontend, server, sidecar and Rust tests pass.
- [ ] Typecheck and production frontend build pass.
- [ ] Authenticode status is `Valid` and the publisher is expected.
- [ ] `SHA256SUMS.txt` matches the installer.
- [ ] `latest.json` version, URL and signature match the installer.
- [ ] Expected data survives an in-place upgrade:
      `%APPDATA%\com.meldrift.desktop`.
- [ ] The updater private key and password are backed up offline.
