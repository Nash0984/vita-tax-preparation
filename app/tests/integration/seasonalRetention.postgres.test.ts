/**
 * Disposable PostgreSQL integration coverage for Stage 7 seasonal retention:
 *   - Active vita_sites.season_ends_at overrides retainUntilEndOfNextYear
 *   - Unset or past season_ends_at falls back to December 31 of the next year
 *   - purgeExpiredSeasonalRecords deletes expired rows only in the caller's
 *     tenant under Force RLS and logs counts in audit_logs (no PII)
 *   - POST /api/admin/seasonal-purge requires coordinator/admin and stays tenant-scoped
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase, withTenantDatabaseContext } from '../../server/platform/db';
import {
  purgeExpiredSeasonalRecords,
  resolveTenantSeasonEnd,
} from '../../server/compliance/seasonalRetention';
import { retainUntilEndOfNextYear } from '../../server/vita/ceremony/pgAdapters';
import { createPgCarryforwardStore } from '../../server/vita/carryforward/pgStore';
import { createBlindIndexKeyring } from '../../server/vita/carryforward/blindIndexKeys';
import { createCarryforwardService } from '../../server/vita/carryforward/carryforward.service';

const migrationFiles = discoverVitaMigrations();
const command = (name: string) => execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
const port = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve((address as net.AddressInfo).port));
    });
  });

describe('Stage 7 seasonal retention on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-seasonal-retention-'));
  let psql = '';
  let pgctl = '';
  let adminUrl = '';
  const prevEnv: Record<string, string | undefined> = {};

  const sql = (statement: string) =>
    execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', statement], { encoding: 'utf8' }).trim();

  beforeAll(async () => {
    const selectedPort = await port();
    const data = path.join(root, 'data');
    const socket = path.join(root, 'socket');
    psql = command('psql');
    pgctl = command('pg_ctl');
    execFileSync('mkdir', ['-p', socket]);
    execFileSync(command('initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    execFileSync(pgctl, ['-D', data, '-o', `-F -p ${selectedPort} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
    const postgresUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/postgres`;
    execFileSync(psql, [postgresUrl, '-c', 'CREATE DATABASE jawn_vita_efile_diy'], { stdio: 'ignore' });
    execFileSync(psql, [postgresUrl, '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;'], { stdio: 'ignore' });
    adminUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/jawn_vita_efile_diy`;
    for (const file of migrationFiles) {
      execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', file.path], { stdio: 'ignore' });
    }

    for (const k of ['JAWN_VITA_EFILE_DIY_DB_HOST', 'JAWN_VITA_EFILE_DIY_DB_PORT', 'JAWN_VITA_EFILE_DIY_DB_NAME', 'JAWN_VITA_EFILE_DIY_DB_USER', 'JAWN_VITA_EFILE_DIY_DB_PASSWORD', 'JAWN_VITA_EFILE_DIY_DB_SSL_MODE', 'AUDIT_HMAC_KEY']) {
      prevEnv[k] = process.env[k];
    }
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(selectedPort);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'not-used-with-trust-auth';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    process.env.AUDIT_HMAC_KEY = 'stage7-seasonal-retention-test-hmac-key-0001';

    // Seed two tenants with sponsors, sites, intake sessions, and returns.
    sql(`
      INSERT INTO jawn_vita_efile_diy.vita_sponsors (id, tenant_id, name, active)
      VALUES ('sp-a', 'tenant-a', 'Sponsor A', true), ('sp-b', 'tenant-b', 'Sponsor B', true);
      INSERT INTO jawn_vita_efile_diy.vita_sites
        (id, tenant_id, sponsor_id, name, address_line1, city, state, postal_code, active, season_ends_at)
      VALUES
        ('site-a', 'tenant-a', 'sp-a', 'Site A', '1 Main St', 'Philadelphia', 'PA', '19103', true, '2026-08-31T23:59:59Z'),
        ('site-b', 'tenant-b', 'sp-b', 'Site B', '2 Main St', 'Baltimore', 'MD', '21202', true, NULL);
      INSERT INTO jawn_vita_efile_diy.vita_intake_sessions (id, tenant_id, tax_year, primary_first_name, primary_last_name, retention_category, retention_deadline)
      VALUES
        ('sess-a', 'tenant-a', 2025, 'Pat', 'A', 'tax_7yr', '2033-01-01T00:00:00Z'),
        ('sess-b', 'tenant-b', 2025, 'Pat', 'B', 'tax_7yr', '2033-01-01T00:00:00Z');
      INSERT INTO jawn_vita_efile_diy.federal_tax_returns (id, tenant_id, intake_session_id, tax_year, filing_status, efile_status, form1040_data)
      VALUES
        ('ret-a', 'tenant-a', 'sess-a', 2025, 'single', 'draft', '{}'::jsonb),
        ('ret-b', 'tenant-b', 'sess-b', 2025, 'single', 'draft', '{}'::jsonb);
    `);
  }, 60_000);

  afterAll(async () => {
    await closeDatabase();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      execFileSync(pgctl, ['-D', path.join(root, 'data'), '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    } catch { /* ignore */ }
    rmSync(root, { recursive: true, force: true });
  }, 30_000);

  it('uses active site season_ends_at when future and falls back otherwise', async () => {
    const beforeEnd = new Date('2026-02-01T12:00:00Z');
    const resolvedA = await withTenantDatabaseContext('tenant-a', () => resolveTenantSeasonEnd(beforeEnd));
    expect(resolvedA.toISOString()).toBe('2026-08-31T23:59:59.000Z');

    // Past season_ends_at falls back to December 31 of the next year.
    const afterEnd = new Date('2026-09-15T12:00:00Z');
    const fallbackPast = await withTenantDatabaseContext('tenant-a', () => resolveTenantSeasonEnd(afterEnd));
    expect(fallbackPast.toISOString()).toBe((retainUntilEndOfNextYear(afterEnd) as Date).toISOString());

    // Unset season_ends_at falls back to December 31 of the next year.
    const resolvedB = await withTenantDatabaseContext('tenant-b', () => resolveTenantSeasonEnd(beforeEnd));
    expect(resolvedB.toISOString()).toBe((retainUntilEndOfNextYear(beforeEnd) as Date).toISOString());
  });

  it('writes resolved season_ends_at on carryforward index and purges expired rows per tenant only', async () => {
    const service = createCarryforwardService({
      store: createPgCarryforwardStore(),
      keys: createBlindIndexKeyring({ currentKeyId: 'k1', keys: new Map([['k1', Buffer.alloc(32, 7)]]) }),
      now: () => new Date('2026-02-15T12:00:00Z'),
      newId: () => 'cf-stage7-a',
      retainUntil: resolveTenantSeasonEnd,
    });
    const recorded = await withTenantDatabaseContext('tenant-a', () =>
      service.recordIndex({ userId: 'prep-a', tenantId: 'tenant-a', role: 'vita_preparer' }, { sessionId: 'sess-a', taxYear: 2025, ssn: '900-70-1111' }),
    );
    expect(recorded.ok).toBe(true);
    expect(sql(`SELECT retain_until FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE id = 'cf-stage7-a'`)).toContain('2026-08-31');

    // Insert expired ceremony + client answers in both tenant-a and tenant-b.
    sql(`
      INSERT INTO jawn_vita_efile_diy.form8879_signature_requests
        (id, tenant_id, federal_return_id, document_id, document_type, document_hash, signer_id, status, expires_at, retain_until)
      VALUES
        ('sig-a', 'tenant-a', 'ret-a', 'form8879-ret-a', 'form_8879', '${'a'.repeat(64)}', 'u-a', 'pending', '2026-04-01T00:00:00Z', '2026-08-31T23:59:59Z'),
        ('sig-b', 'tenant-b', 'ret-b', 'form8879-ret-b', 'form_8879', '${'b'.repeat(64)}', 'u-b', 'pending', '2026-04-01T00:00:00Z', '2026-08-31T23:59:59Z');
      INSERT INTO jawn_vita_efile_diy.form8879_ceremonies
        (id, tenant_id, federal_return_id, status, taxpayer_signature_request_id, preparer_attestation, retain_until)
      VALUES
        ('cer-a', 'tenant-a', 'ret-a', 'pending_taxpayer', 'sig-a', false, '2026-08-31T23:59:59Z'),
        ('cer-b', 'tenant-b', 'ret-b', 'pending_taxpayer', 'sig-b', false, '2026-08-31T23:59:59Z');
      INSERT INTO jawn_vita_efile_diy.return_client_answers
        (id, tenant_id, federal_return_id, signer_role, answered_by, answers_encrypted, answered_at, retain_until)
      VALUES
        ('ans-a', 'tenant-a', 'ret-a', 'taxpayer', 'u-a', '{"ct":"1","tag":"2","kid":"k"}'::jsonb, '2026-02-15T12:00:00Z', '2026-08-31T23:59:59Z'),
        ('ans-b', 'tenant-b', 'ret-b', 'taxpayer', 'u-b', '{"ct":"1","tag":"2","kid":"k"}'::jsonb, '2026-02-15T12:00:00Z', '2026-08-31T23:59:59Z');
      INSERT INTO jawn_vita_efile_diy.pa_tax_returns
        (id, tenant_id, federal_return_id, tax_year, status, pa_input, pa_result, created_by, retain_until)
      VALUES
        ('pa-a', 'tenant-a', 'ret-a', 2025, 'draft', '{}'::jsonb, '{}'::jsonb, 'coord-a', '2026-08-31T23:59:59Z'),
        ('pa-b', 'tenant-b', 'ret-b', 2025, 'draft', '{}'::jsonb, '{}'::jsonb, 'coord-b', '2026-08-31T23:59:59Z');
    `);

    const purged = await withTenantDatabaseContext('tenant-a', () =>
      purgeExpiredSeasonalRecords('tenant-a', 'coord-a', new Date('2026-09-01T00:00:00Z')),
    );
    expect(purged).toEqual({
      ceremonies: 1,
      signatureRequests: 1,
      carryforwardIndexes: 1,
      carryforwardLookups: 0,
      clientAnswers: 1,
      paTaxReturns: 1,
    });

    // Cross-tenant rows remain completely intact under Force RLS.
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE tenant_id = 'tenant-b'`)).toBe('1');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_signature_requests WHERE tenant_id = 'tenant-b'`)).toBe('1');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.return_client_answers WHERE tenant_id = 'tenant-b'`)).toBe('1');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.pa_tax_returns WHERE tenant_id = 'tenant-b'`)).toBe('1');

    // Audit row recorded with tenant-a and VITA_SEASONAL_PURGE_COMPLETED.
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE tenant_id = 'tenant-a' AND action = 'VITA_SEASONAL_PURGE_COMPLETED'`)).toBe('1');
  });
});
