#!/usr/bin/env node
/**
 * Sign the final, Authenticode-signed installer with the official Tauri
 * updater key. This must run AFTER Authenticode signing: any later change to
 * the installer bytes would invalidate this signature.
 *
 * TAURI_SIGNING_PRIVATE_KEY / TAURI_SIGNING_PRIVATE_KEY_PATH and
 * TAURI_SIGNING_PRIVATE_KEY_PASSWORD must be present in the environment. The
 * values are passed through to the Tauri CLI and are never printed here.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const installer = join(root, 'artifacts', 'Meldrift-Setup.exe');
const signature = `${installer}.sig`;
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

const hasKey = Boolean(
  process.env.TAURI_SIGNING_PRIVATE_KEY?.trim() ||
    process.env.TAURI_SIGNING_PRIVATE_KEY_PATH?.trim(),
);
if (!hasKey) {
  console.error(
    'Updater signing key is missing. Set TAURI_SIGNING_PRIVATE_KEY (content or path) and ' +
      'TAURI_SIGNING_PRIVATE_KEY_PASSWORD, or use the local .local-signing key.',
  );
  process.exit(1);
}
if (!existsSync(installer)) {
  console.error(`Missing installer: ${installer}`);
  process.exit(1);
}

// The Tauri CLI reads the key content from TAURI_SIGNING_PRIVATE_KEY, not a
// path. Convert the local-path form without printing the key. The password
// stays in the child environment and is never passed on the command line.
if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
  const keyPath = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  if (!keyPath || !existsSync(keyPath)) {
    console.error('TAURI_SIGNING_PRIVATE_KEY_PATH does not point at an existing key.');
    process.exit(1);
  }
  process.env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyPath, 'utf8');
}

if (existsSync(signature)) unlinkSync(signature);

try {
  execFileSync(
    'bun',
    [
      'run',
      'tauri',
      'signer',
      'sign',
      '--app-version',
      version,
      installer,
    ],
    {
      cwd: root,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    },
  );
} catch (error) {
  const stderr = String(error?.stderr ?? '').trim();
  console.error('Tauri updater signing failed.');
  if (stderr) console.error(stderr);
  process.exit(1);
}

if (!existsSync(signature)) {
  console.error(`The signer did not write ${signature}.`);
  process.exit(1);
}

const encoded = readFileSync(signature, 'utf8').trim();
let decoded = '';
try {
  decoded = Buffer.from(encoded, 'base64').toString('utf8');
} catch {
  // Handled by the format check below.
}
if (!decoded.startsWith('untrusted comment:')) {
  console.error('The updater signature is not a valid base64 minisign signature.');
  process.exit(1);
}

console.log(`Signed ${installer}`);
console.log(`  signature: ${signature}`);
console.log(`  version:   ${version}`);
