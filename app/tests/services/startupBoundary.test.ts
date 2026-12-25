import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  assertVitaRuntimeEvidence,
  assertVitaSchemaEvidence,
  type VitaStartupEvidence,
} from '../../server/platform/db';
import { runStartupBoundaryChecks } from '../../server/platform/startupGate';
import {
  discoverVitaMigrations,
  VITA_MIGRATION_IDS,
} from '../../server/migrationLedger';

const databaseSource = readFileSync(
  new URL('../../server/platform/db.ts', import.meta.url),
  'utf8',
);
const migrationRunnerSource = readFileSync(
  new URL('../../server/migrate.ts', import.meta.url),
  'utf8',
);
const backupRehearsalSource = readFileSync(
  new URL('../../scripts/post-filing-backup-rehearsal.ts', import.meta.url),
  'utf8',
);

const completeEvidence: VitaStartupEvidence = {
  current_user: 'jawn_vita_efile_diy_runtime',
  session_user: 'jawn_vita_efile_diy_runtime',
  database_identity: 'jawn_vita_efile_diy',
  schema_identity: 'jawn_vita_efile_diy',
  search_path: 'jawn_vita_efile_diy, pg_catalog',
  rolsuper: false,
  rolbypassrls: false,
  rolcreaterole: false,
  rolcreatedb: false,
  nspname: 'jawn_vita_efile_diy',
  has_schema_usage: true,
  has_schema_create: false,
  owns_vita_objects: false,
};

const requiredTables = [
  'users',
  'vita_intake_sessions',
  'federal_tax_returns',
  'maryland_tax_returns',
  'efile_transmissions',
  'consent_records',
  'signature_records',
  'ero_attestations',
  'audit_logs',
  'fti_access_logs',
  'documents',
  'document_chunks',
] as const;

const completeSchemaEvidence = {
  schema_name: 'jawn_vita_efile_diy',
  migration_ready: true,
  audit_ready: true,
  audit_owned_by_migration_role: true,
  audit_rls_ready: true,
  audit_policy_ready: true,
};

const completeCoverage = requiredTables.map((relname) => ({
  relname,
  relrowsecurity: true,
  relforcerowsecurity: true,
  policyname: 'vita_tenant_isolation',
}));

describe('jawn_vita_efile_diy startup boundary contract', () => {
  it('keeps a closed current migration catalog in ordered source parity', () => {
    expect(discoverVitaMigrations().map((migration) => migration.id)).toEqual([
      ...VITA_MIGRATION_IDS,
    ]);
    expect(migrationRunnerSource).toContain('validateAppliedMigrationPrefix');
    expect(migrationRunnerSource).not.toContain('forward-only-');
    expect(migrationRunnerSource).not.toContain('migration_history');
  });

  it('uses only the checksum runner ledger for startup and backup readiness', () => {
    expect(databaseSource).toContain('_migration_runner_history');
    expect(databaseSource).toContain('VITA_MIGRATION_IDS');
    expect(databaseSource).not.toContain('jawn_vita_efile_diy.migration_history');
    expect(backupRehearsalSource).toContain('_migration_runner_history');
    expect(backupRehearsalSource).toContain('validateAppliedMigrationPrefix');
    expect(backupRehearsalSource).not.toContain('jawn_vita_efile_diy.migration_history');
  });

  it('accepts complete product-scoped identity evidence', () => {
    expect(() => assertVitaRuntimeEvidence(completeEvidence)).not.toThrow();
  });

  for (const field of [
    'current_user',
    'session_user',
    'database_identity',
    'schema_identity',
    'search_path',
    'nspname',
  ] as const) {
    it(`rejects missing or mismatched ${field}`, () => {
      expect(() =>
        assertVitaRuntimeEvidence({ ...completeEvidence, [field]: null }),
      ).toThrow();
    });
  }

  for (const field of [
    'migration_ready',
    'audit_ready',
    'audit_owned_by_migration_role',
    'audit_rls_ready',
    'audit_policy_ready',
  ] as const) {
    it(`rejects incomplete ${field} evidence`, () => {
      expect(() =>
        assertVitaSchemaEvidence(
          { ...completeSchemaEvidence, [field]: false },
          completeCoverage,
        ),
      ).toThrow(/migration\/audit state is incomplete/);
    });
  }

  it('rejects a missing or non-forced-RLS table', () => {
    const rows = completeCoverage.map((row) =>
      row.relname === 'documents'
        ? { ...row, relforcerowsecurity: false }
        : row,
    );
    expect(() =>
      assertVitaSchemaEvidence(completeSchemaEvidence, rows),
    ).toThrow(/documents/);
  });

  for (const field of [
    'rolsuper',
    'rolbypassrls',
    'rolcreaterole',
    'rolcreatedb',
    'has_schema_usage',
    'has_schema_create',
    'owns_vita_objects',
  ] as const) {
    it(`rejects unsafe ${field}`, () => {
      expect(() =>
        assertVitaRuntimeEvidence({
          ...completeEvidence,
          [field]: field === 'has_schema_usage' ? false : true,
        }),
      ).toThrow();
    });
  }

  it('rejects a tenant table without its required isolation policy', () => {
    const rows = completeCoverage.map((row) =>
      row.relname === 'documents' ? { ...row, policyname: null } : row,
    );
    expect(() =>
      assertVitaSchemaEvidence(completeSchemaEvidence, rows),
    ).toThrow(/documents/);
  });

  it('does not attempt to listen when the migration ledger is incomplete', async () => {
    let listened = false;
    await expect(
      runStartupBoundaryChecks(
        [
          () => {
            throw new Error('missing jawn_vita_efile_diy migration ledger');
          },
        ],
        () => {
          listened = true;
        },
      ),
    ).rejects.toThrow(/missing jawn_vita_efile_diy migration ledger/);
    expect(listened).toBe(false);
  });
});
