import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  check,
  findTestFiles,
  namedTestFiles,
  testScripts,
  vitestArguments,
} from './check-test-discovery.mjs';

function repo(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'discovery-'));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

test('finds test and spec files and skips node_modules', () => {
  const root = repo({
    'a/x.test.ts': '',
    'a/y.spec.mjs': '',
    'a/node_modules/z.test.ts': '',
    'a/plain.ts': '',
  });
  assert.deepEqual(findTestFiles(root), ['a/x.test.ts', 'a/y.spec.mjs']);
});

test('reads only test and test:* scripts', () => {
  assert.deepEqual(
    testScripts({ scripts: { test: 'a', 'test:x': 'b', build: 'c', pretest: 'd' } }),
    ['a', 'b'],
  );
});

test('reads vitest arguments up to the next shell operator', () => {
  assert.deepEqual(vitestArguments('tsx --test a.test.ts && vitest run'), []);
  assert.deepEqual(vitestArguments('vitest run source extra'), ['source', 'extra']);
  assert.deepEqual(vitestArguments('vitest run source && other'), ['source']);
  assert.equal(vitestArguments('tsx --test a.test.ts'), null);
});

test('counts files named in a script and files they import', () => {
  const root = repo({
    'pkg/a.test.ts': "import './b.test';\n",
    'pkg/b.test.ts': '',
    'pkg/c.test.ts': '',
  });
  assert.deepEqual(namedTestFiles('tsx --test a.test.ts', 'pkg', root).sort(), ['pkg/a.test.ts', 'pkg/b.test.ts']);
});

test('fails on a test file no script runs', () => {
  const root = repo({
    'package.json': JSON.stringify({ scripts: { test: 'node --test a.test.mjs' } }),
    'a.test.mjs': '',
    'orphan.test.mjs': '',
  });
  const result = check(root, []);
  assert.deepEqual(result.problems, ['Not run by any test script: orphan.test.mjs']);
});

test('accepts an allowlisted file and rejects stale or reasonless entries', () => {
  const root = repo({
    'package.json': JSON.stringify({ scripts: { test: 'node --test a.test.mjs' } }),
    'a.test.mjs': '',
    'browser.spec.ts': '',
  });
  assert.deepEqual(check(root, [{ file: 'browser.spec.ts', reason: 'needs a browser' }]).problems, []);
  assert.match(check(root, [{ file: 'gone.spec.ts', reason: 'x' }]).problems.join('\n'), /does not exist: gone\.spec\.ts/);
  assert.match(check(root, [{ file: 'a.test.mjs', reason: 'x' }]).problems.join('\n'), /already runs: a\.test\.mjs/);
  assert.match(check(root, [{ file: 'browser.spec.ts', reason: ' ' }]).problems.join('\n'), /no reason/);
});
