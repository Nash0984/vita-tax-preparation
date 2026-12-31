/**
 * The authoritative VITA migration ledger.
 *
 * Runtime migration application and disposable PostgreSQL integration tests
 * must discover the same ordered SQL set. Keeping discovery here prevents a
 * newly-added migration from being silently omitted by one installation path.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * The migrations folder sits beside the product's package.json. Finding it
 * from package.json gives the same folder when this module runs from source
 * and when esbuild bundles it into dist/server/index.js; a path relative to
 * this source file pointed at dist/migrations in the bundle.
 * Node.js module.findPackageJSON (added v22.14.0 and v23.2.0).
 */
function findMigrationsDirectory(): string {
  const productPackageJson = findPackageJSON(import.meta.url);
  if (!productPackageJson) {
    throw new Error(
      `No package.json found above ${import.meta.url}; the VITA migrations folder cannot be located.`,
    );
  }
  return join(dirname(productPackageJson), 'migrations');
}

export interface VitaMigration {
  id: string;
  filename: string;
  path: string;
  checksum: string;
}

export const VITA_MIGRATION_IDS = [
  '0000_jawn_vita_efile_diy_baseline',
  '0001_require_explicit_human_tenant',
  '0002_drop_tenant_id_defaults',
  '0003_vita_role_identifier_rename',
  '0004_taxpayer_consent_details',
  '0005_reviewed_return_hash',
  '0006_unique_federal_submission_id',
  '0007_password_minimum_length_setting',
  '0008_form8879_ceremony',
  '0009_ssn_blind_index',
  '0010_pa_tax_returns',
  '0011_reject_notice_clock',
  '0012_return_spouse_user',
  '0013_form8879_spouse',
  '0014_return_client_answers',
  '0015_site_season_end',
  '0016_postgres_rls_perf_grants_and_indexes',
  '0017_account_invitations',
  '0018_vita_knowledge_chunks_pgvector',
  '0019_client_notifications_and_diy_pins',
] as const;

const MIGRATION_FILE_EXTENSION = '.sql';

/**
 * Accepts a numbered SQL file name, for example "0007_password_minimum_length_setting.sql".
 * Rejects a file with no number prefix, for example "notes.sql", and a non-SQL
 * file, for example "0007_notes.md".
 * Tester: https://regex101.com/?regex=%5E%5Cd%2B_.%2B%5C.sql%24&testString=0007_password_minimum_length_setting.sql
 */
const MIGRATION_FILE_PATTERN = /^\d+_.+\.sql$/;

export function discoverVitaMigrations(): VitaMigration[] {
  const migrationsDir = findMigrationsDirectory();
  return readdirSync(migrationsDir)
    .filter((entry) => MIGRATION_FILE_PATTERN.test(entry))
    .sort()
    .map((filename) => {
      const migrationPath = join(migrationsDir, filename);
      return {
        id: filename.slice(0, -MIGRATION_FILE_EXTENSION.length),
        filename,
        path: migrationPath,
        checksum: createHash('sha256')
          .update(readFileSync(migrationPath))
          .digest('hex'),
      };
    });
}
