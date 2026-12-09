#!/usr/bin/env node
/**
 * One local, signed Windows release build. It never uploads or publishes.
 *
 * Required for a release-ready build:
 *   SIGN_PFX_PATH, SIGN_PFX_PASSWORD
 *   TAURI_SIGNING_PRIVATE_KEY_PATH (or TAURI_SIGNING_PRIVATE_KEY)
 *   TAURI_SIGNING_PRIVATE_KEY_PASSWORD
 *
 * For an internal test build only, pass --allow-unsigned-installer to skip the
 * Authenticode certificate. The Tauri updater signature is still required.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const allowUnsigned = process.argv.includes('--allow-unsigned-installer');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const notes = join(root, 'docs', 'releases', `${version}.md`);

const fail = (message) => {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
};

if (!existsSync(notes)) fail(`Missing release highlights: ${notes}`);

if (!allowUnsigned) {
  if (!process.env.SIGN_PFX_PATH?.trim() || !process.env.SIGN_PFX_PASSWORD) {
    fail(
      'Authenticode signing needs SIGN_PFX_PATH and SIGN_PFX_PASSWORD. ' +
        'Use --allow-unsigned-installer only for an internal test build.',
    );
  }
  if (!existsSync(process.env.SIGN_PFX_PATH)) fail('SIGN_PFX_PATH does not exist.');
}

// CI provides the key as content. A local checkout may use the ignored
// .local-signing key created by docs/UPDATES.md.
if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() && !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH?.trim()) {
  const localKey = join(root, '.local-signing', 'meldrift-updater.key');
  const localPassword = join(root, '.local-signing', 'meldrift-updater.key.password');
  if (existsSync(localKey)) {
    process.env.TAURI_SIGNING_PRIVATE_KEY_PATH = localKey;
    if (!process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD && existsSync(localPassword)) {
      process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD = readFileSync(localPassword, 'utf8').trim();
    }
  }
}
if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() && !process.env.TAURI_SIGNING_PRIVATE_KEY_PATH?.trim()) {
  fail('Tauri updater signing key is missing. See docs/UPDATES.md.');
}
if (!process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
  fail('TAURI_SIGNING_PRIVATE_KEY_PASSWORD is missing. See docs/UPDATES.md.');
}

process.env.MELDRIFT_REQUIRE_SIGNING = allowUnsigned ? '0' : '1';
process.env.MELDRIFT_REQUIRE_UPDATER = '1';
process.env.MELDRIFT_RELEASE_TAG = `v${version}`;

const run = (command, args, cwd = root) => {
  console.log(`\n> ${command} ${args.join(' ')}`);
  try {
    execFileSync(command, args, { cwd, env: process.env, stdio: 'inherit' });
  } catch {
    fail(`${command} ${args.join(' ')}`);
  }
};

console.log(`Meldrift local release build ${version}`);
if (allowUnsigned) {
  console.log('WARNING: --allow-unsigned-installer is set. This package is NOT release-ready.');
}

run('node', ['scripts/check-version.mjs']);
run('bun', ['run', 'typecheck']);
run('bun', ['run', 'test']);
run('bun', ['run', 'server:build']);
run('bun', ['run', 'server:test:packaged']);
run('bun', ['test'], join(root, 'server'));
run('cargo', ['test', '--manifest-path', 'src-tauri/Cargo.toml', '--locked']);

run('bun', ['run', 'tauri', 'build', '--no-bundle']);

if (!allowUnsigned) {
  run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    join(root, 'scripts', 'sign.ps1'),
    '-Path',
    join(root, 'src-tauri', 'target', 'release', 'meldrift.exe'),
    '-Require',
  ]);
} else {
  console.log('\nSkipping Authenticode signing for this internal test build.');
}

run('bun', ['run', 'tauri', 'bundle', '--no-binary-patching', '--no-sign']);

if (!allowUnsigned) {
  run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    join(root, 'scripts', 'sign.ps1'),
    '-Require',
  ]);
}

run('node', ['scripts/package.mjs']);
run('node', ['scripts/sign-updater.mjs']);
run('node', ['scripts/updater-manifest.mjs']);
run('cargo', [
  'run',
  '--manifest-path',
  'src-tauri/Cargo.toml',
  '--example',
  'verify-updater',
  '--',
  'artifacts/Meldrift-Setup.exe',
  'artifacts/Meldrift-Setup.exe.sig',
]);
run('node', ['scripts/release-notes.mjs']);
run('node', ['scripts/verify-release.mjs']);

console.log(`\nLocal build complete for ${version}. Nothing was uploaded.`);
console.log('  installer:      artifacts/Meldrift-Setup.exe');
console.log('  Authenticode:   artifacts/Meldrift-Setup.exe (verify with Get-AuthenticodeSignature)');
console.log('  updater sig:    artifacts/Meldrift-Setup.exe.sig');
console.log('  updater feed:   artifacts/latest.json');
console.log('  checksum:       artifacts/SHA256SUMS.txt');
console.log('  report:         artifacts/build-report.json');
console.log('  release notes:  artifacts/RELEASE_NOTES.md');
if (allowUnsigned) {
  console.log('\nTEST BUILD ONLY: do not upload this installer or latest.json as a public release.');
} else {
  console.log('\nNext: follow docs/UPDATES.md to create the version release and updater channel manually.');
}
