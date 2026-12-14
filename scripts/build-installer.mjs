#!/usr/bin/env node
/**
 * Builds the custom Meldrift setup and uninstaller executables.
 *
 * The setup executable embeds three real binaries: the release app
 * (`meldrift.exe`), the bundled signaling sidecar and the uninstaller. The
 * uninstaller is built first so the setup can embed it.
 *
 * Usage:
 *   node scripts/build-installer.mjs              # full build (app + setup)
 *   node scripts/build-installer.mjs --skip-app   # reuse the last app build
 *
 * Output: artifacts/Meldrift-Setup.exe
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const installerDir = join(root, 'installer');
const manifest = join(installerDir, 'Cargo.toml');
const targetDir = join(installerDir, 'target', 'release');
const appExe = join(root, 'src-tauri', 'target', 'release', 'meldrift.exe');
const serverExe = join(
  root,
  'src-tauri',
  'binaries',
  'meldrift-server-x86_64-pc-windows-msvc.exe',
);
const uninstallerExe = join(targetDir, 'meldrift-uninstall.exe');
const setupExe = join(targetDir, 'meldrift-setup.exe');
const artifactsDir = join(root, 'artifacts');
// A separate name keeps the release artifacts (Meldrift-Setup.exe,
// SHA256SUMS.txt, build-report.json) describing the NSIS installer only.
const outputName = 'Meldrift-Custom-Setup.exe';
const output = join(artifactsDir, outputName);

const skipApp = process.argv.includes('--skip-app');

const fail = (message) => {
  console.error(`FAILED: ${message}`);
  process.exit(1);
};

const run = (command, args, env = {}) => {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
};

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

if (!skipApp) {
  // Builds the frontend, the sidecar and the release app exe, but no NSIS
  // installer: the custom setup replaces it.
  run('bun', ['x', 'tauri', 'build', '--no-bundle']);
} else if (!existsSync(appExe)) {
  fail(`Missing ${appExe}. Run without --skip-app first.`);
}

if (!existsSync(serverExe)) {
  fail(`Missing ${serverExe}. Run "bun run server:build" first.`);
}

// 1. The uninstaller carries no payload, so it stays small.
run('cargo', [
  'build',
  '--release',
  '--manifest-path',
  manifest,
  '--bin',
  'meldrift-uninstall',
  '--features',
  'custom-protocol',
]);
if (!existsSync(uninstallerExe)) fail(`Missing ${uninstallerExe} after the build.`);

// 2. The setup embeds the app, the sidecar and the uninstaller.
run(
  'cargo',
  [
    'build',
    '--release',
    '--manifest-path',
    manifest,
    '--bin',
    'meldrift-setup',
    '--features',
    'custom-protocol',
  ],
  {
    MELDRIFT_PAYLOAD_DIR: join(root, 'src-tauri', 'target', 'release'),
    MELDRIFT_UNINSTALLER_EXE: uninstallerExe,
  },
);
if (!existsSync(setupExe)) fail(`Missing ${setupExe} after the build.`);

mkdirSync(artifactsDir, { recursive: true });
copyFileSync(setupExe, output);
const digest = createHash('sha256').update(readFileSync(output)).digest('hex');
writeFileSync(`${output}.sha256`, `${digest}  ${outputName}\n`, 'utf8');

console.log('\nCustom setup ready');
console.log(`  setup:       ${output} (${mb(statSync(output).size)})`);
console.log(`  sha256:      ${digest}`);
console.log(`  uninstaller: ${uninstallerExe} (${mb(statSync(uninstallerExe).size)})`);
console.log('  The setup installs the uninstaller as Meldrift-Uninstall.exe next to the app.');
