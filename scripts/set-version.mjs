#!/usr/bin/env node
/**
 * One version change for every metadata file. package.json is the
 * authoritative source; this script writes the same value everywhere so a
 * release cannot be assembled from mixed versions.
 *
 * Usage: node scripts/set-version.mjs 0.7.1-alpha.2
 *        node scripts/set-version.mjs --check
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const files = {
  package: 'package.json',
  server: 'server/package.json',
  tauri: 'src-tauri/tauri.conf.json',
  cargo: 'src-tauri/Cargo.toml',
  lock: 'src-tauri/Cargo.lock',
  version: 'src/lib/version.ts',
  installerTauri: 'installer/tauri.conf.json',
  installerCargo: 'installer/Cargo.toml',
  installerLock: 'installer/Cargo.lock',
};
const read = (path) => readFileSync(join(root, path), 'utf8');
const write = (path, text) => writeFileSync(join(root, path), text, 'utf8');

const requested = process.argv[2];
const current = JSON.parse(read(files.package)).version;
if (!requested || requested === '--check') {
  if (requested === '--check') {
    console.log(`Authoritative version: ${current}`);
    process.exit(0);
  }
  console.error('Usage: node scripts/set-version.mjs <version> | --check');
  process.exit(1);
}

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-(?:alpha|beta)\.\d+)?$/;
if (!VERSION_PATTERN.test(requested)) {
  console.error(`Invalid version "${requested}". Use X.Y.Z or X.Y.Z-alpha.N / -beta.N.`);
  process.exit(1);
}

function replaceJsonVersion(path, version) {
  const before = read(path);
  const pattern = /("version"\s*:\s*")[^"]+(")/;
  if (!pattern.test(before)) throw new Error(`No version field in ${path}`);
  const after = before.replace(pattern, `$1${version}$2`);
  write(path, after);
}

replaceJsonVersion(files.package, requested);
replaceJsonVersion(files.server, requested);
replaceJsonVersion(files.tauri, requested);
replaceJsonVersion(files.installerTauri, requested);

const cargoBefore = read(files.cargo);
if (!/^version\s*=\s*"[^"]+"/m.test(cargoBefore)) throw new Error('No version in Cargo.toml');
write(files.cargo, cargoBefore.replace(/^version\s*=\s*"[^"]+"/m, `version = "${requested}"`));

const installerCargoBefore = read(files.installerCargo);
if (!/^version\s*=\s*"[^"]+"/m.test(installerCargoBefore)) {
  throw new Error('No version in installer/Cargo.toml');
}
write(
  files.installerCargo,
  installerCargoBefore.replace(/^version\s*=\s*"[^"]+"/m, `version = "${requested}"`),
);

const lockBefore = read(files.lock);
const lockPattern = /(\[\[package\]\]\s*\nname = "meldrift"\s*\nversion = ")[^"]+(")/;
if (!lockPattern.test(lockBefore)) throw new Error('No meldrift package in Cargo.lock');
write(files.lock, lockBefore.replace(lockPattern, `$1${requested}$2`));

const installerLockBefore = read(files.installerLock);
const installerLockPattern =
  /(\[\[package\]\]\s*\nname = "meldrift-setup"\s*\nversion = ")[^"]+(")/;
if (!installerLockPattern.test(installerLockBefore)) {
  throw new Error('No meldrift-setup package in installer/Cargo.lock');
}
write(
  files.installerLock,
  installerLockBefore.replace(installerLockPattern, `$1${requested}$2`),
);

const versionBefore = read(files.version);
if (!/APP_VERSION\s*=\s*'[^']+'/.test(versionBefore)) throw new Error('No APP_VERSION in version.ts');
write(files.version, versionBefore.replace(/APP_VERSION\s*=\s*'[^']+'/, `APP_VERSION = '${requested}'`));

console.log(`Version set to ${requested} in ${Object.values(files).length} files.`);
