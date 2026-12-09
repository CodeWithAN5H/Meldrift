#!/usr/bin/env node
/**
 * Verifies that an exact Git commit is a valid release source.
 *
 * Usage:
 *   node scripts/check-release-commit.mjs <commit-or-tag> [expected-version]
 *
 * It checks the six version sources, the updater plugin, the updater public key,
 * the exact endpoint, signed-version enforcement, the NSIS bundle and the
 * release notes. It never reads signing keys or passwords.
 */
import {
  TAG_PATTERN,
  resolveCommit,
  validateSourceAtCommit,
} from './release-guards.mjs';

const ref = process.argv[2];
let expectedVersion = process.argv[3];

if (!ref) {
  console.error('Usage: node scripts/check-release-commit.mjs <commit-or-tag> [expected-version]');
  process.exit(1);
}

if (ref.startsWith('v')) {
  if (!TAG_PATTERN.test(ref)) {
    console.error(`Tag ${ref} is not a supported release tag.`);
    process.exit(1);
  }
  if (!expectedVersion) expectedVersion = ref.slice(1);
}

try {
  const commit = resolveCommit(ref);
  const result = validateSourceAtCommit(commit, expectedVersion);
  console.log(`Release commit ${commit} is valid for ${result.version}.`);
  console.log(`  updater endpoint: ${result.endpoint}`);
  console.log(`  release notes:    ${result.notesPath}`);
} catch (error) {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
}
