import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'verify.sh');

test('verify.sh is executable', () => {
  accessSync(scriptPath, constants.X_OK);
});

test('verify.sh --help prints usage and exits 0', () => {
  const result = spawnSync('bash', [scriptPath, '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage: \.\/scripts\/verify\.sh \[--fast\]/);
});

test('verify.sh rejects unknown flags with exit code 1', () => {
  const result = spawnSync('bash', [scriptPath, '--not-a-flag'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unknown option: --not-a-flag/);
});
