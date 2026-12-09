#!/usr/bin/env node
/**
 * Builds artifacts/latest.json for the official Tauri updater.
 *
 * The URL must point at the public versioned GitHub Release. GitHub's
 * releases/latest alias excludes prereleases, so Meldrift publishes this same
 * manifest to a dedicated, non-versioned release tag (updater-channel). The
 * versioned release remains a normal alpha/beta prerelease.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const artifacts = join(root, 'artifacts');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const installer = join(artifacts, 'Meldrift-Setup.exe');
const signaturePath = `${installer}.sig`;
const reportPath = join(artifacts, 'build-report.json');
const notesPath = join(root, 'docs', 'releases', `${version}.md`);

for (const [path, label] of [
  [installer, 'installer'],
  [signaturePath, 'updater signature'],
  [reportPath, 'build report'],
  [notesPath, 'release notes'],
]) {
  if (!existsSync(path)) {
    console.error(`Missing ${label}: ${path}`);
    console.error('Run the build, Authenticode signing, packaging and updater signing steps first.');
    process.exit(1);
  }
}

const tag = (process.env.MELDRIFT_RELEASE_TAG || `v${version}`).trim();
if (tag !== `v${version}`) {
  console.error(`Release tag ${tag} does not match version v${version}.`);
  process.exit(1);
}

const base = (
  process.env.MELDRIFT_RELEASE_BASE_URL ||
  `https://github.com/CodeWithAN5H/Meldrift/releases/download/${tag}`
).replace(/\/+$/, '');
let baseUrl;
try {
  baseUrl = new URL(base);
} catch {
  console.error(`MELDRIFT_RELEASE_BASE_URL is not a URL: ${base}`);
  process.exit(1);
}
if (baseUrl.protocol !== 'https:') {
  console.error('The updater asset URL must use HTTPS.');
  process.exit(1);
}

const signature = readFileSync(signaturePath, 'utf8').trim();
const decoded = Buffer.from(signature, 'base64').toString('utf8');
if (!decoded.startsWith('untrusted comment:')) {
  console.error('The updater signature is not a base64 minisign signature.');
  process.exit(1);
}

const highlights = readFileSync(notesPath, 'utf8').trim();
const manifest = {
  version,
  notes: `Meldrift ${version}\n\n${highlights}`,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature,
      url: `${base}/Meldrift-Setup.exe`,
    },
  },
};

const manifestPath = join(artifacts, 'latest.json');
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

const report = JSON.parse(readFileSync(reportPath, 'utf8'));
report.releaseTag = tag;
report.updater = {
  manifest: 'latest.json',
  signature: 'Meldrift-Setup.exe.sig',
  target: 'windows-x86_64',
  url: manifest.platforms['windows-x86_64'].url,
  channelTag: (process.env.MELDRIFT_UPDATER_CHANNEL_TAG || 'updater-channel').trim(),
};
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

console.log(`Wrote ${manifestPath}`);
console.log(`  version: ${version}`);
console.log(`  asset:   ${manifest.platforms['windows-x86_64'].url}`);
console.log(`  signed:  ${report.signed ? 'Authenticode valid' : 'unsigned test build'}`);
