#!/usr/bin/env node
/**
 * Verifies the local release assets before anything is uploaded.
 *
 * This is local artifact verification only. It does not claim that a remote
 * GitHub URL exists. Pass --check-remote (or set MELDRIFT_CHECK_REMOTE=1) to
 * fetch the public installer URL and the channel manifest after publication.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import {
  EXPECTED_CHANNEL,
  expectedChannelUrl,
  expectedInstallerUrl,
  gitState,
  isExpectedInstallerUrl,
  isReleaseBranch,
  parseTrustedComment,
  RELEASE_BRANCHES,
  trustedCommentVersion,
  validateSourceAtCommit,
} from './release-guards.mjs';

const root = resolve(import.meta.dirname, '..');
const artifacts = join(root, 'artifacts');
const installer = join(artifacts, 'Meldrift-Setup.exe');
const signaturePath = `${installer}.sig`;
const manifestPath = join(artifacts, 'latest.json');
const sumsPath = join(artifacts, 'SHA256SUMS.txt');
const reportPath = join(artifacts, 'build-report.json');
const notesPath = join(artifacts, 'RELEASE_NOTES.md');
const requireSigning = ['1', 'true'].includes(
  String(process.env.MELDRIFT_REQUIRE_SIGNING ?? '').toLowerCase(),
);
const requireUpdater = String(process.env.MELDRIFT_REQUIRE_UPDATER ?? '1').toLowerCase() !== '0';
const checkRemote =
  process.argv.includes('--check-remote') ||
  ['1', 'true'].includes(String(process.env.MELDRIFT_CHECK_REMOTE ?? '').toLowerCase());
const allowStaging = ['1', 'true'].includes(
  String(process.env.MELDRIFT_ALLOW_STAGING_URL ?? '').toLowerCase(),
);
const expectedChannel = (process.env.MELDRIFT_UPDATER_CHANNEL_TAG || EXPECTED_CHANNEL).trim();

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

for (const path of [installer, signaturePath, manifestPath, sumsPath, reportPath, notesPath]) {
  check(existsSync(path), `missing artifact: ${path}`);
}
if (failures.length > 0) {
  failures.forEach((message) => console.error(`FAIL ${message}`));
  process.exit(1);
}

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const report = JSON.parse(readFileSync(reportPath, 'utf8'));
const sums = readFileSync(sumsPath, 'utf8').trim();
const notes = readFileSync(notesPath, 'utf8');
const updaterSignature = readFileSync(signaturePath, 'utf8').trim();
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const platform = manifest?.platforms?.['windows-x86_64'];
const bytes = statSync(installer).size;
const digest = createHash('sha256').update(readFileSync(installer)).digest('hex');

const header = Buffer.alloc(2);
const fd = openSync(installer, 'r');
readSync(fd, header, 0, 2, 0);
closeSync(fd);

check(bytes >= 1024 * 1024, `installer is only ${bytes} bytes`);
check(header.toString('latin1') === 'MZ', 'installer is not a PE executable');
check(report.product === 'Meldrift', 'build report product is not Meldrift');
check(report.version === version, `build report version ${report.version} != ${version}`);
check(report.asset === 'Meldrift-Setup.exe', 'build report asset name is wrong');
check(report.bytes === bytes, `build report bytes ${report.bytes} != ${bytes}`);
check(report.sha256 === digest, 'build report sha256 does not match the installer');
check(new RegExp(`^${digest}  Meldrift-Setup\\.exe$`, 'm').test(sums), 'SHA256SUMS.txt does not match the installer');
check(notes.includes(version), 'release notes do not name the release version');
check(notes.includes(digest), 'release notes do not include the installer checksum');

const head = gitState();
const reportCommit = report.git?.commit;
check(/^[0-9a-f]{40}$/.test(reportCommit ?? ''), 'build report has no full Git commit');
check(reportCommit === head.commit, `build report commit ${reportCommit} != HEAD ${head.commit}`);
check(report.git?.dirty === false, 'build report says the working tree was dirty');
check(report.git?.dirtyFiles === 0, 'build report says dirty files were present');
check(
  isReleaseBranch(report.git?.branch, { allowDetached: true }),
  `build report branch ${report.git?.branch} is not ${RELEASE_BRANCHES.join(', ')} or HEAD`,
);
let source = null;
try {
  source = validateSourceAtCommit(reportCommit, version);
} catch (error) {
  check(false, `source commit check failed: ${error.message}`);
}
check(source?.version === version, 'source commit version is not the release version');
check(source?.endpoint === expectedChannelUrl(expectedChannel), 'source commit endpoint is wrong');
check(report.releaseTag === `v${version}`, `build report release tag ${report.releaseTag} != v${version}`);
check(report.signingRequired === requireSigning, 'build report signingRequired is wrong');
if (requireSigning) {
  check(report.releaseReady === true, 'build report is not release-ready');
  check(report.testBuild === false, 'release-ready build is marked as a test build');
  check(report.signed === true, 'release-ready build is not Authenticode-signed');
  check(report.signatureStatus === 'Valid', 'release-ready build has no valid Authenticode signature');
  check(Boolean(report.signer), 'release-ready build has no signer');
} else {
  check(report.releaseReady === false, 'unsigned test build must not be marked release-ready');
  check(report.testBuild === true, 'unsigned test build must be marked testBuild');
}

if (requireUpdater) {
  let decoded = '';
  try {
    decoded = Buffer.from(updaterSignature, 'base64').toString('utf8');
  } catch {
    // Reported below.
  }
  check(decoded.startsWith('untrusted comment:'), 'updater signature is not base64 minisign data');
  check(manifest.version === version, `updater manifest version ${manifest.version} != ${version}`);
  check(Boolean(platform), 'updater manifest has no windows-x86_64 platform');
  check(platform?.signature === updaterSignature, 'updater manifest signature does not match the .sig file');
  check(
    typeof platform?.url === 'string' && isExpectedInstallerUrl(platform.url, version, { allowStaging }),
    allowStaging
      ? 'updater URL does not exactly match MELDRIFT_RELEASE_BASE_URL/Meldrift-Setup.exe'
      : `updater URL is not the exact public URL ${expectedInstallerUrl(version)}`,
  );
  const trustedComment = parseTrustedComment(updaterSignature);
  const signedVersion = trustedCommentVersion(trustedComment);
  check(Boolean(trustedComment), 'updater signature has no trusted comment');
  check(signedVersion === version, `updater signature version ${signedVersion} != ${version}`);
  check(
    typeof manifest.pub_date === 'string' && !Number.isNaN(Date.parse(manifest.pub_date)),
    'updater manifest pub_date is missing or invalid',
  );
  check(typeof manifest.notes === 'string' && manifest.notes.includes(version), 'updater notes are missing');
  check(report.updater?.manifest === 'latest.json', 'build report has no updater manifest record');
  check(report.updater?.signature === 'Meldrift-Setup.exe.sig', 'build report has no updater signature record');
  check(report.updater?.target === 'windows-x86_64', 'build report updater target is wrong');
  check(report.updater?.url === platform.url, 'build report updater URL does not match latest.json');
  check(report.updater?.channelTag === expectedChannel, 'build report channel tag is wrong');
}

// A pwsh-based parent shell (GitHub's Windows runners) leaves PSModulePath
// pointing at PowerShell 7's modules, so Windows PowerShell 5.1 cannot autoload
// Microsoft.PowerShell.Security. Dropping the variable lets the child rebuild
// its default module path and keeps signature/version checks working in CI.
const powershellEnv = { ...process.env };
delete powershellEnv.PSModulePath;

function runPowerShell(script, path) {
  const output = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(root, 'scripts', script),
      '-Path',
      path,
    ],
    { encoding: 'utf8', env: powershellEnv },
  ).trim();
  return JSON.parse(output);
}

const signature = runPowerShell('signature-state.ps1', installer);
check(
  report.signed === (signature.status === 'Valid'),
  `build report signed=${report.signed} but Authenticode status is ${signature.status}`,
);
check(
  !report.signed || report.signer === signature.signer,
  'build report signer does not match the installer certificate',
);
if (requireSigning) {
  check(signature.status === 'Valid', `signing is required but status is ${signature.status}`);
}

const info = runPowerShell('version-info.ps1', installer);
check(
  info.productVersion === version,
  `installer product version ${info.productVersion} != ${version}`,
);
check(info.productName === 'Meldrift', `installer product name ${info.productName} != Meldrift`);

if (failures.length === 0 && checkRemote) {
  try {
    const installerResponse = await fetch(platform.url, { method: 'HEAD', redirect: 'follow' });
    check(installerResponse.ok, `remote installer URL returned HTTP ${installerResponse.status}`);
    const channelUrl = expectedChannelUrl(report.updater.channelTag);
    const channelResponse = await fetch(channelUrl, { cache: 'no-store' });
    check(channelResponse.ok, `remote channel manifest returned HTTP ${channelResponse.status}`);
    if (channelResponse.ok) {
      const remote = await channelResponse.json();
      check(remote.version === version, `remote channel version ${remote.version} != ${version}`);
      check(remote.platforms?.['windows-x86_64']?.signature === updaterSignature, 'remote channel signature is stale');
      check(remote.platforms?.['windows-x86_64']?.url === platform.url, 'remote channel URL is wrong');
    }
  } catch (error) {
    check(false, `remote check failed: ${error.message}`);
  }
}

if (failures.length > 0) {
  failures.forEach((message) => console.error(`FAIL ${message}`));
  process.exit(1);
}

console.log(`Verified ${report.asset}`);
console.log(`  version:   ${version}`);
console.log(`  commit:    ${report.git.commit} (${report.git.branch})`);
console.log(`  bytes:     ${bytes}`);
console.log(`  sha256:    ${digest}`);
console.log(`  signature: ${signature.status}${signature.signer ? ` (${signature.signer})` : ''}`);
console.log(`  updater:   ${platform.url}`);
console.log(`  notes:     ${notesPath}`);
console.log(
  checkRemote
    ? '  remote:    installer URL and channel manifest are reachable'
    : '  remote:    not checked (local artifact verification only)',
);
