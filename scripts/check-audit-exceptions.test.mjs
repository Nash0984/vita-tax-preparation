import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, ignoredGhsas } from './check-audit-exceptions.mjs';

const ID = 'GHSA-mrhx-c7xc-m3w5';
const entry = (patch = {}) => ({ id: ID, expires: '2027-01-24', reason: 'because', ...patch });

test('reads ignored advisory ids from the workspace file', () => {
  const yaml = `packages:\n  - app\n\nauditConfig:\n  ignoreGhsas:\n    - ${ID}  # note\n    - GHSA-aaaa-bbbb-cccc\n\nother: 1\n`;
  assert.deepEqual(ignoredGhsas(yaml), [ID, 'GHSA-aaaa-bbbb-cccc']);
  assert.deepEqual(ignoredGhsas('packages:\n  - app\n'), []);
});

test('passes while the exception is in date', () => {
  assert.deepEqual(evaluate([ID], [entry()], '2026-12-25'), []);
  assert.deepEqual(evaluate([ID], [entry()], '2027-01-24'), []);
});

test('fails the day after the expiry date', () => {
  assert.match(evaluate([ID], [entry()], '2027-01-25').join('\n'), /expired on 2027-01-24/);
});

test('fails when an expiry is more than 45 days out', () => {
  assert.match(evaluate([ID], [entry({ expires: '2027-03-01' })], '2026-12-25').join('\n'), /longest allowed is 45/);
});

test('fails when ignore list and entries disagree', () => {
  assert.match(evaluate([ID], [], '2026-12-25').join('\n'), /no entry/);
  assert.match(evaluate([], [entry()], '2026-12-25').join('\n'), /not ignored/);
});

test('fails on a missing reason, a bad date and a bad id', () => {
  assert.match(evaluate([ID], [entry({ reason: ' ' })], '2026-12-25').join('\n'), /no reason/);
  assert.match(evaluate([ID], [entry({ expires: 'soon' })], '2026-12-25').join('\n'), /valid expiry/);
  assert.match(evaluate(['not-an-id'], [], '2026-12-25').join('\n'), /Not an advisory id/);
});
