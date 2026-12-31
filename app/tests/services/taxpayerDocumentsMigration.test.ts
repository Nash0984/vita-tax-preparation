import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverVitaMigrations } from '../../server/migrationLedger';

const migration = readFileSync(
  resolve(
    import.meta.dirname,
    '../../migrations/0000_jawn_vita_efile_diy_baseline.sql',
  ),
  'utf8',
);

describe('taxpayer document extraction migration upgrade', () => {
  it('discovers the baseline and forward migrations in deterministic order', () => {
    const migrations = discoverVitaMigrations();
    expect(migrations.map(({ filename }) => filename)).toEqual([
      '0000_jawn_vita_efile_diy_baseline.sql',
      '0001_require_explicit_human_tenant.sql',
      '0002_drop_tenant_id_defaults.sql',
      '0003_vita_role_identifier_rename.sql',
      '0004_taxpayer_consent_details.sql',
      '0005_reviewed_return_hash.sql',
      '0006_unique_federal_submission_id.sql',
      '0007_password_minimum_length_setting.sql',
      '0008_form8879_ceremony.sql',
      '0009_ssn_blind_index.sql',
      '0010_pa_tax_returns.sql',
      '0011_reject_notice_clock.sql',
      '0012_return_spouse_user.sql',
      '0013_form8879_spouse.sql',
      '0014_return_client_answers.sql',
      '0015_site_season_end.sql',
      '0016_postgres_rls_perf_grants_and_indexes.sql',
      '0017_account_invitations.sql',
      '0018_vita_knowledge_chunks_pgvector.sql',
      '0019_client_notifications_and_diy_pins.sql',
    ]);
    expect(
      migration.indexOf(
        '-- BEGIN FORMER MIGRATION 0002_vita_site_operations.sql',
      ),
    ).toBeGreaterThan(
      migration.indexOf(
        '-- END FORMER MIGRATION 0001_vita_boundary_evidence.sql',
      ),
    );
    expect(
      migration.indexOf(
        '-- BEGIN FORMER MIGRATION 0011_benefits_consent_artifact.sql',
      ),
    ).toBeGreaterThan(
      migration.indexOf(
        '-- END FORMER MIGRATION 0010_tax_screener_authority.sql',
      ),
    );
  });

  it('converts legacy unavailable rows before adding the new constraint', () => {
    const updateRows = migration.indexOf(
      "SET extraction_status = 'review_required'",
    );
    const addConstraint = migration.indexOf(
      'ADD CONSTRAINT taxpayer_tax_documents_extraction',
    );

    expect(updateRows).toBeGreaterThan(-1);
    expect(addConstraint).toBeGreaterThan(updateRows);
    expect(migration).toContain("WHERE extraction_status = 'unavailable'");
  });

  it('sets the review-required default and permits only explicit lifecycle states', () => {
    expect(migration).toContain(
      "ALTER COLUMN extraction_status SET DEFAULT 'review_required'",
    );
    expect(migration).toContain(
      "CHECK (extraction_status IN ('review_required', 'completed', 'failed'))",
    );
  });
});
