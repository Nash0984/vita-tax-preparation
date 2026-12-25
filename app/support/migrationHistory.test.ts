import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateAppliedMigrationPrefix,
  type AppliedMigrationRecord,
  type SourceMigration,
} from './migrationHistory';

const migrations: SourceMigration[] = [
  { id: '0000_baseline', checksum: 'a'.repeat(64) },
  { id: '0001_forward', checksum: 'b'.repeat(64) },
  { id: '0002_forward', checksum: 'c'.repeat(64) },
];

function row(id: string, checksum: string): AppliedMigrationRecord {
  return { migration_id: id, checksum };
}

test('accepts only exact ordered migration prefixes', () => {
  assert.deepEqual(
    validateAppliedMigrationPrefix('jawn_test', migrations, [
      row('0000_baseline', 'a'.repeat(64)),
      row('0001_forward', 'b'.repeat(64)),
    ]),
    ['0000_baseline', '0001_forward'],
  );
});

test('rejects empty, unknown, or extra migration history', () => {
  assert.throws(
    () => validateAppliedMigrationPrefix('jawn_test', migrations, []),
    /history is empty/u,
  );
  assert.throws(
    () =>
      validateAppliedMigrationPrefix('jawn_test', migrations, [
        row('0000_baseline', 'a'.repeat(64)),
        row('0001_retired', 'b'.repeat(64)),
      ]),
    /unknown jawn_test history row 0001_retired/u,
  );
  assert.throws(
    () =>
      validateAppliedMigrationPrefix('jawn_test', migrations, [
        ...migrations.map((migration) => row(migration.id, migration.checksum)),
        row('0003_extra', 'd'.repeat(64)),
      ]),
    /more rows than current SQL/u,
  );
});

test('rejects gaps, reordered history, and non-SHA historical markers', () => {
  assert.throws(
    () =>
      validateAppliedMigrationPrefix('jawn_test', migrations, [
        row('0000_baseline', 'a'.repeat(64)),
        row('0002_forward', 'c'.repeat(64)),
      ]),
    /ordered migration prefix/u,
  );
  assert.throws(
    () =>
      validateAppliedMigrationPrefix('jawn_test', migrations, [
        row('0000_baseline', 'a'.repeat(64)),
        row('0001_forward', 'forward-only-marker'),
      ]),
    /checksum does not exactly match/u,
  );
});

test('rejects source checksum changes even when a row is a SHA-256 digest', () => {
  assert.throws(
    () =>
      validateAppliedMigrationPrefix('jawn_test', migrations, [
        row('0000_baseline', 'd'.repeat(64)),
      ]),
    /checksum does not exactly match/u,
  );
});