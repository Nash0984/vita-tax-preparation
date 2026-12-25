import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  VITA_MIGRATION_IDS,
  discoverVitaMigrations,
} from '../../server/migrationLedger';

const MIGRATION_ID = '0007_password_minimum_length_setting';
const sql = readFileSync(
  resolve(import.meta.dirname, `../../migrations/${MIGRATION_ID}.sql`),
  'utf8',
);

describe('password minimum length migration', () => {
  it('is the last entry in the ledger and matches the files on disk', () => {
    expect(VITA_MIGRATION_IDS.at(-1)).toBe(MIGRATION_ID);
    expect(discoverVitaMigrations().map(({id}) => id)).toEqual([
      ...VITA_MIGRATION_IDS,
    ]);
  });

  it('keeps the 6 to 64 whole-number range in the database', () => {
    expect(sql).toContain('BETWEEN 6 AND 64');
    expect(sql).toContain('trunc(');
    expect(sql).toContain("jsonb_typeof(setting_value) = 'number'");
  });

  it('forces row security on a policy gated on the product id', () => {
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain(
      "current_setting('app.product_id', true) = 'jawn_vita_efile_diy'",
    );
  });

  it('grants the runtime role no delete or truncate right', () => {
    expect(sql).toContain(
      'GRANT SELECT, INSERT, UPDATE ON jawn_vita_efile_diy.product_settings',
    );
    expect(sql).not.toMatch(/GRANT[^;]*DELETE/i);
    expect(sql).not.toMatch(/GRANT[^;]*TRUNCATE/i);
  });
});
