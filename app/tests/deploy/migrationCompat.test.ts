import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMPAT_MARKER,
  GRANDFATHERED_MIGRATIONS,
  findIncompatibleStatements,
  hasCompatMarker,
} from '../../support/migrationCompat';
import { discoverVitaMigrations } from '../../server/migrationLedger';

const rules = (sql: string) => findIncompatibleStatements(sql).map(finding => finding.rule);

describe('findIncompatibleStatements', () => {
  it('accepts additive changes', () => {
    const sql = `
      CREATE TABLE jawn_vita_efile_diy.notes (id text PRIMARY KEY, body text NOT NULL DEFAULT '');
      ALTER TABLE jawn_vita_efile_diy.notes ADD COLUMN IF NOT EXISTS author text;
      ALTER TABLE jawn_vita_efile_diy.notes ADD COLUMN pinned boolean NOT NULL DEFAULT false;
      CREATE INDEX notes_author ON jawn_vita_efile_diy.notes (author);
      ALTER TABLE jawn_vita_efile_diy.notes ALTER COLUMN body DROP NOT NULL;
    `;
    expect(rules(sql)).toEqual([]);
  });

  it.each([
    ['DROP TABLE jawn_vita_efile_diy.notes;', 'drop_table'],
    ['ALTER TABLE t DROP COLUMN body;', 'drop_column'],
    ['ALTER TABLE t RENAME COLUMN body TO text_body;', 'rename'],
    ['ALTER TABLE t RENAME TO t2;', 'rename'],
    ['ALTER TABLE t ALTER COLUMN body TYPE integer USING body::integer;', 'alter_column_type'],
    ['ALTER TABLE t ALTER COLUMN body SET DATA TYPE text;', 'alter_column_type'],
    ['ALTER TABLE t ALTER COLUMN body SET NOT NULL;', 'set_not_null'],
    ['ALTER TABLE t ADD COLUMN owner_id text NOT NULL;', 'add_not_null_without_default'],
    ['ALTER TABLE t ADD CONSTRAINT body_len CHECK (length(body) < 10);', 'add_constraint'],
    ['CREATE UNIQUE INDEX t_body ON t (body);', 'unique_index'],
    ['TRUNCATE TABLE t;', 'truncate'],
    ['DROP TYPE jawn_vita_efile_diy.kind;', 'drop_type'],
    ['DROP SCHEMA jawn_vita_efile_diy CASCADE;', 'drop_schema'],
  ])('flags %s', (sql, rule) => {
    expect(rules(sql)).toContain(rule);
  });

  it('flags a NOT NULL column without a default even when another column in the same statement has one', () => {
    const sql = 'ALTER TABLE t ADD COLUMN a text NOT NULL DEFAULT \'x\', ADD COLUMN b text NOT NULL;';
    expect(rules(sql)).toEqual(['add_not_null_without_default']);
  });

  it('ignores the words inside comments', () => {
    const sql = '-- DROP TABLE t; renames nothing\nSELECT 1; -- RENAME COLUMN';
    expect(rules(sql)).toEqual([]);
  });

  it('reports the line of each finding', () => {
    const findings = findIncompatibleStatements('SELECT 1;\n\nDROP TABLE t;');
    expect(findings).toEqual([{ rule: 'drop_table', line: 3, text: 'DROP TABLE t' }]);
  });
});

describe('hasCompatMarker', () => {
  it('needs a reason of at least 10 characters', () => {
    expect(hasCompatMarker(`-- ${COMPAT_MARKER} old column unused since v12\nDROP TABLE t;`)).toBe(true);
    expect(hasCompatMarker(`-- ${COMPAT_MARKER} ok\nDROP TABLE t;`)).toBe(false);
    expect(hasCompatMarker('DROP TABLE t;')).toBe(false);
  });
});

describe('checked-in migrations', () => {
  const migrations = discoverVitaMigrations();

  it('lists only migrations that exist in the ledger', () => {
    const ids = new Set(migrations.map(migration => migration.id));
    for (const id of GRANDFATHERED_MIGRATIONS) expect(ids.has(id), id).toBe(true);
  });

  it('keeps every migration added after the grandfathered set backward compatible, or marked with a reason', () => {
    const added = migrations.filter(migration => !GRANDFATHERED_MIGRATIONS.has(migration.id));
    for (const migration of added) {
      const sql = readFileSync(migration.path, 'utf8');
      const findings = findIncompatibleStatements(sql);
      if (findings.length > 0) {
        expect(
          hasCompatMarker(sql),
          `${migration.filename} has ${findings.map(f => `${f.rule} (line ${f.line})`).join(', ')}. ` +
            `A migration must work with the previous app version. Split it in two releases, or add "-- ${COMPAT_MARKER} <reason>".`,
        ).toBe(true);
      }
    }
  });
});
