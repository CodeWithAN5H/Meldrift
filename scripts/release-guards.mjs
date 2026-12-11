/**
 * Shared guards for the local and CI release paths.
 *
 * These checks read Git objects, never the signing key or password files.
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
/**
 * Branches a release may be built from. `main` is included so the guard keeps
 * working after the redesign branch merges; `MELDRIFT_RELEASE_BRANCHES`
 * (comma-separated) overrides the list without editing scripts.
 */
export const RELEASE_BRANCHES = (process.env.MELDRIFT_RELEASE_BRANCHES ?? 'main,deepseek/redesign')
  .split(',')
  .map((branch) => branch.trim())
  .filter(Boolean);
/** @deprecated Use RELEASE_BRANCHES. Kept for existing imports. */
export const EXPECTED_BRANCH = RELEASE_BRANCHES[0];

/** True for an allowed release branch, or a detached tag checkout (`HEAD`). */
export function isReleaseBranch(branch, { allowDetached = false } = {}) {
  if (allowDetached && branch === 'HEAD') return true;
  return RELEASE_BRANCHES.includes(branch);
}
export const EXPECTED_REPO = 'CodeWithAN5H/Meldrift';
export const EXPECTED_CHANNEL = 'updater-channel';
export const EXPECTED_ENDPOINT = `https://github.com/${EXPECTED_REPO}/releases/download/${EXPECTED_CHANNEL}/latest.json`;
export const VERSION_PATTERN = /^\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$/;
export const TAG_PATTERN = /^v\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$/;

export function git(args, cwd = ROOT) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

export function resolveCommit(ref) {
  try {
    return git(['rev-parse', '--verify', `${ref}^{commit}`]);
  } catch {
    throw new Error(`Git ref not found: ${ref}`);
  }
}

export function readAtCommit(commit, path) {
  try {
    return git(['show', `${commit}:${path}`]);
  } catch {
    throw new Error(`Missing ${path} at commit ${commit}`);
  }
}

export function gitState() {
  const commit = git(['rev-parse', 'HEAD']);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  const status = git(['status', '--porcelain=v1', '--untracked-files=normal']);
  const dirtyFiles = status ? status.split(/\r?\n/).filter(Boolean).length : 0;
  return { commit, branch, dirty: dirtyFiles > 0, dirtyFiles };
}

export function assertBranch(state = gitState()) {
  if (!isReleaseBranch(state.branch)) {
    throw new Error(
      `Release builds must run on one of: ${RELEASE_BRANCHES.join(', ')}. Current branch: ${state.branch}.`,
    );
  }
}

export function assertClean(state = gitState()) {
  if (state.dirty) {
    throw new Error(
      `Working tree is dirty (${state.dirtyFiles} path(s)). A release build requires a clean tree. ` +
        'Dirty means any tracked modification, staged change, or untracked file that is not ignored. ' +
        'Ignored paths such as artifacts/ and .local-signing/ do not count. Commit or remove the listed paths first.',
    );
  }
}

function parseVersionFiles(commit) {
  const pkg = JSON.parse(readAtCommit(commit, 'package.json'));
  const server = JSON.parse(readAtCommit(commit, 'server/package.json'));
  const tauri = JSON.parse(readAtCommit(commit, 'src-tauri/tauri.conf.json'));
  const cargo = readAtCommit(commit, 'src-tauri/Cargo.toml').match(
    /^version\s*=\s*"([^"]+)"/m,
  )?.[1];
  const lock = readAtCommit(commit, 'src-tauri/Cargo.lock').match(
    /\[\[package\]\]\s*\nname = "meldrift"\s*\nversion = "([^"]+)"/,
  )?.[1];
  const ts = readAtCommit(commit, 'src/lib/version.ts').match(
    /APP_VERSION\s*=\s*'([^']+)'/,
  )?.[1];
  return {
    pkg,
    server,
    tauri,
    versions: {
      'package.json': pkg.version,
      'server/package.json': server.version,
      'tauri.conf.json': tauri.version,
      'Cargo.toml': cargo,
      'Cargo.lock': lock,
      'version.ts': ts,
    },
  };
}

/**
 * Validates the source at an exact commit. This is the guard that stops a tag
 * on the default branch from publishing a build without the updater.
 */
export function validateSourceAtCommit(commit, expectedVersion) {
  const { pkg, tauri, versions } = parseVersionFiles(commit);
  const unique = new Set(Object.values(versions));
  if (unique.size !== 1) {
    const detail = Object.entries(versions)
      .map(([file, value]) => `${file}=${value ?? 'missing'}`)
      .join(', ');
    throw new Error(`Version mismatch at ${commit}: ${detail}`);
  }

  const version = pkg.version;
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`Version ${version} is not a supported release version.`);
  }
  if (expectedVersion && version !== expectedVersion) {
    throw new Error(`Commit ${commit} has version ${version}, not ${expectedVersion}.`);
  }

  const updater = tauri.plugins?.updater;
  if (!updater || typeof updater !== 'object') {
    throw new Error(`Commit ${commit} has no plugins.updater configuration.`);
  }
  if (typeof updater.pubkey !== 'string' || !updater.pubkey.trim()) {
    throw new Error(`Commit ${commit} has no updater public key.`);
  }
  let publicKeyText = '';
  try {
    publicKeyText = Buffer.from(updater.pubkey.trim(), 'base64').toString('utf8');
  } catch {
    // Reported below.
  }
  if (!publicKeyText.startsWith('untrusted comment:')) {
    throw new Error(`Commit ${commit} has an invalid updater public key.`);
  }
  if (!Array.isArray(updater.endpoints) || !updater.endpoints.includes(EXPECTED_ENDPOINT)) {
    throw new Error(`Commit ${commit} does not use the expected updater endpoint.`);
  }
  if (updater.requireSignedVersion !== true) {
    throw new Error(`Commit ${commit} does not require a signed version.`);
  }
  if (updater.windows?.installMode !== 'passive') {
    throw new Error(`Commit ${commit} does not use the passive updater install mode.`);
  }
  if (tauri.bundle?.createUpdaterArtifacts !== false) {
    throw new Error(`Commit ${commit} must leave createUpdaterArtifacts false for manual signing.`);
  }
  if (!Array.isArray(tauri.bundle?.targets) || !tauri.bundle.targets.includes('nsis')) {
    throw new Error(`Commit ${commit} does not bundle an NSIS installer.`);
  }

  const cargoToml = readAtCommit(commit, 'src-tauri/Cargo.toml');
  if (!/^\s*tauri-plugin-updater\s*=/m.test(cargoToml)) {
    throw new Error(`Commit ${commit} does not depend on tauri-plugin-updater.`);
  }
  const libRs = readAtCommit(commit, 'src-tauri/src/lib.rs');
  if (!/tauri_plugin_updater::Builder/.test(libRs)) {
    throw new Error(`Commit ${commit} does not register the updater plugin.`);
  }
  const capabilities = JSON.parse(
    readAtCommit(commit, 'src-tauri/capabilities/default.json'),
  );
  if (!Array.isArray(capabilities.permissions) || !capabilities.permissions.includes('updater:default')) {
    throw new Error(`Commit ${commit} does not grant updater:default.`);
  }

  const notesPath = `docs/releases/${version}.md`;
  readAtCommit(commit, notesPath);

  return {
    commit,
    version,
    versions,
    endpoint: EXPECTED_ENDPOINT,
    notesPath,
  };
}

export function expectedInstallerUrl(version) {
  return `https://github.com/${EXPECTED_REPO}/releases/download/v${version}/Meldrift-Setup.exe`;
}

export function expectedChannelUrl(channel = EXPECTED_CHANNEL) {
  return `https://github.com/${EXPECTED_REPO}/releases/download/${channel}/latest.json`;
}

export function isExpectedInstallerUrl(url, version, { allowStaging = false } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    return false;
  }
  if (allowStaging) {
    const base = process.env.MELDRIFT_RELEASE_BASE_URL?.replace(/\/+$/, '');
    return Boolean(base) && url === `${base}/Meldrift-Setup.exe`;
  }
  return url === expectedInstallerUrl(version);
}

export function parseTrustedComment(signatureBase64) {
  let decoded = '';
  try {
    decoded = Buffer.from(signatureBase64.trim(), 'base64').toString('utf8');
  } catch {
    return null;
  }
  const line = decoded
    .split(/\r?\n/)
    .find((entry) => entry.startsWith('trusted comment:'));
  return line ? line.slice('trusted comment:'.length).trim() : null;
}

export function trustedCommentVersion(comment) {
  const match = /(?:^|\t)version:([^\t]+)/.exec(comment ?? '');
  return match?.[1]?.trim() ?? null;
}
