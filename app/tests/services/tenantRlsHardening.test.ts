import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isSameTenant,
  requireProductTenantId,
} from '../../server/platform/tenantContext';
import { intakeAuthContextFromRequest } from '../../server/intake/intakeAccess';
import { authContextFromRequest } from '../../server/filing/returnAccess';

const migration = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    '../../migrations/0000_jawn_vita_efile_diy_baseline.sql',
  ),
  'utf8',
);
const explicitTenantMigration = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    '../../migrations/0001_require_explicit_human_tenant.sql',
  ),
  'utf8',
);
const dropTenantDefaultsMigration = fs.readFileSync(
  path.resolve(
    import.meta.dirname,
    '../../migrations/0002_drop_tenant_id_defaults.sql',
  ),
  'utf8',
);
const executableMigration = migration.replace(/^--.*$/gm, '');

describe('tenant database hardening', () => {
  it('checks in schema-qualified force-RLS coverage for every tenant-bearing VITA table', () => {
    for (const table of [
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
    ]) {
      expect(migration).toContain(
        `CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.${table}`,
      );
    }
    expect(migration).toContain(
      'ALTER TABLE jawn_vita_efile_diy.users FORCE ROW LEVEL SECURITY',
    );
    expect(migration).toContain(
      'ALTER TABLE jawn_vita_efile_diy.document_chunks FORCE ROW LEVEL SECURITY',
    );
    expect(migration).toContain(
      'CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.document_chunks',
    );
    expect(migration).toContain(
      'ALTER TABLE jawn_vita_efile_diy.%I FORCE ROW LEVEL SECURITY',
    );
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain("current_setting(''app.tenant_id'', true)");
  });

  it('does not alter or create objects in public', () => {
    expect(executableMigration).not.toMatch(
      /\b(?:ALTER|CREATE|GRANT|DROP)\s+(?:TABLE|SCHEMA|POLICY|INDEX|SEQUENCE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?public\b/i,
    );
    expect(executableMigration).not.toContain('public.');
    expect(executableMigration).not.toContain('ON SCHEMA public');
  });

  it('does not treat a missing resource tenant as another tenant', () => {
    const req = { tenant: { tenantId: 'clinic-a' } } as never;
    expect(isSameTenant(req, 'clinic-a')).toBe(true);
    expect(isSameTenant(req, 'clinic-b')).toBe(false);
    expect(isSameTenant(req, undefined)).toBe(false);
    expect(isSameTenant(req, '')).toBe(false);
  });

  it('requires an explicit product tenant for every authenticated context', () => {
    expect(requireProductTenantId('clinic-a')).toBe('clinic-a');
    expect(() => requireProductTenantId(undefined)).toThrowError(
      expect.objectContaining({ code: 'TENANT_CONTEXT_REQUIRED' }),
    );

    const user = { id: 'user-a', role: 'taxpayer' };
    expect(() =>
      intakeAuthContextFromRequest({ user } as never),
    ).toThrowError(expect.objectContaining({ code: 'TENANT_CONTEXT_REQUIRED' }));
    expect(() =>
      authContextFromRequest({ user } as never),
    ).toThrowError(expect.objectContaining({ code: 'TENANT_CONTEXT_REQUIRED' }));
  });

  it('removes database defaults that could assign human records to a placeholder tenant', () => {
    for (const table of ['users', 'vita_intake_sessions', 'federal_tax_returns']) {
      expect(explicitTenantMigration).toContain(
        `ALTER TABLE jawn_vita_efile_diy.${table}\n  ALTER COLUMN tenant_id DROP DEFAULT`,
      );
    }
    expect(explicitTenantMigration).not.toMatch(/\b(?:DELETE|UPDATE)\b/i);
  });

  it('drops every remaining tenant_id default without touching row values or unrelated defaults', () => {
    expect(dropTenantDefaultsMigration).toContain(
      "c.table_schema = 'jawn_vita_efile_diy'",
    );
    expect(dropTenantDefaultsMigration).toContain(
      "c.column_name = 'tenant_id'",
    );
    expect(dropTenantDefaultsMigration).toContain(
      "t.table_type = 'BASE TABLE'",
    );
    expect(dropTenantDefaultsMigration).toContain(
      'ALTER COLUMN tenant_id DROP DEFAULT',
    );
    expect(dropTenantDefaultsMigration).not.toMatch(
      /\b(?:DELETE|UPDATE|INSERT)\b/i,
    );
    expect(dropTenantDefaultsMigration).not.toMatch(
      /ALTER COLUMN\s+(?!tenant_id\b)/i,
    );
    expect(migration).toContain("role varchar(40) NOT NULL DEFAULT 'taxpayer'");

    const baselineTenantDefaultTables = [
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
      'vita_sponsors',
      'vita_sites',
      'volunteer_certifications',
      'volunteer_site_assignments',
      'vita_site_hours',
      'post_filing_cases',
      'post_filing_case_events',
      'operational_evidence',
      'taxpayer_tax_documents',
      'taxpayer_document_requests',
    ];
    const baselineTenantDefaults = [
      ...migration.matchAll(
        /CREATE TABLE(?: IF NOT EXISTS)? jawn_vita_efile_diy\.([a-z0-9_]+)\s*\(([\s\S]*?)\n\);/gi,
      ),
    ]
      .filter((match) => /tenant_id[^,\n]*DEFAULT/i.test(match[2]))
      .map((match) => match[1]);
    expect(baselineTenantDefaults.sort()).toEqual(
      baselineTenantDefaultTables.sort(),
    );
  });
});
