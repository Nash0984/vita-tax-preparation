/**
 * Disposable PostgreSQL coverage for returning-client carryforward.
 * Database, row-level security, constraints, rotation and the retention purge are real.
 * Keys are fake and made up for this test.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase, withTenantDatabaseContext } from '../../server/platform/db';
import { createBlindIndexKeyring } from '../../server/vita/carryforward/blindIndexKeys';
import { createCarryforwardService, type CarryforwardActor } from '../../server/vita/carryforward/carryforward.service';
import { createPgCarryforwardStore, purgeExpiredCarryforward } from '../../server/vita/carryforward/pgStore';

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

const keyA = Buffer.alloc(32, 11);
const keyB = Buffer.alloc(32, 22);
const SSN = '900-70-1234';
let clock = new Date('2026-02-01T12:00:00Z');
let counter = 0;

const build = (keys: [string, Buffer][], current: string, maxLookups?: number) =>
  createCarryforwardService({
    store: createPgCarryforwardStore(),
    keys: createBlindIndexKeyring({ currentKeyId: current, keys: new Map(keys) }),
    now: () => clock,
    newId: () => `cf_${counter++}`,
    retainUntil: () => new Date('2026-12-31T23:59:59Z'),
    maxLookups,
  });
const actor = (tenantId: string, userId = 'prep-1'): CarryforwardActor => ({ userId, tenantId, role: 'vita_preparer' });

describe('returning-client carryforward on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-carryforward-postgres-'));
  let psql = '';
  let pgctl = '';
  let adminUrl = '';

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
    process.env.jawn_vita_efile_diy_database_role = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(selectedPort);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
  }, 60_000);

  afterAll(async () => {
    await closeDatabase();
    try {
      execFileSync(pgctl, ['-D', path.join(root, 'data'), '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
    } catch {
      /* already stopped */
    }
    rmSync(root, { recursive: true, force: true });
  });

  const sql = (query: string) => execFileSync(psql, [adminUrl, '-At', '-c', query], { encoding: 'utf8' }).trim();
  const adminFails = (query: string) => {
    try {
      execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', query], { stdio: 'pipe' });
      return false;
    } catch {
      return true;
    }
  };
  const session = (id: string, tenantId: string, taxYear: number) =>
    sql(`INSERT INTO jawn_vita_efile_diy.vita_intake_sessions (id, tenant_id, tax_year) VALUES ('${id}', '${tenantId}', ${taxYear})`);
  const hex = 'a'.repeat(64);

  it('applied migration 0009 in the ledger', () => {
    expect(migrationFiles.map((m) => m.id)).toContain('0009_ssn_blind_index');
    expect(
      sql(`SELECT count(*) FROM information_schema.tables WHERE table_schema='jawn_vita_efile_diy' AND table_name IN ('vita_ssn_blind_index','vita_carryforward_lookups')`),
    ).toBe('2');
  });

  it('stores a blind index, finds it next year and never stores the SSN', async () => {
    session('s-a-2024', 'tenant-a', 2024);
    const service = build([['k1', keyA]], 'k1');
    await withTenantDatabaseContext('tenant-a', async () => {
      expect(await service.recordIndex(actor('tenant-a'), { sessionId: 's-a-2024', taxYear: 2024, ssn: SSN })).toEqual({ ok: true, keyId: 'k1' });
      expect(await service.lookup(actor('tenant-a'), { taxYear: 2025, ssn: SSN })).toEqual({ status: 'match', priorSessionId: 's-a-2024' });
      expect((await service.lookup(actor('tenant-a'), { taxYear: 2025, ssn: '900-70-9999' })).status).toBe('no_match');
    });
    const everything = sql(`SELECT row_to_json(t)::text FROM jawn_vita_efile_diy.vita_ssn_blind_index t`) +
      sql(`SELECT row_to_json(t)::text FROM jawn_vita_efile_diy.vita_carryforward_lookups t`);
    expect(everything).not.toContain('900701234');
    expect(everything).not.toContain('70-1234');
    expect(sql(`SELECT key_id || ':' || length(blind_index) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-a-2024'`)).toBe('k1:64');
  });

  it('keeps tenants apart: another site sees nothing and writes nothing into this one', async () => {
    const service = build([['k1', keyA]], 'k1');
    await withTenantDatabaseContext('tenant-b', async () => {
      expect((await service.lookup(actor('tenant-b'), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
    });
    // The stored index is also different per tenant for the same SSN.
    session('s-b-2024', 'tenant-b', 2024);
    await withTenantDatabaseContext('tenant-b', async () => {
      await service.recordIndex(actor('tenant-b'), { sessionId: 's-b-2024', taxYear: 2024, ssn: SSN });
    });
    expect(
      sql(`SELECT count(DISTINCT blind_index) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id IN ('s-a-2024','s-b-2024')`),
    ).toBe('2');
    // A tenant-b request cannot write a tenant-a row.
    await withTenantDatabaseContext('tenant-b', async () => {
      await expect(
        createPgCarryforwardStore().upsertIndex({
          id: 'x', tenantId: 'tenant-a', sessionId: 's-a-2024', taxYear: 2024, keyId: 'k1', blindIndex: hex, retainUntil: new Date('2027-01-01'),
        }),
      ).rejects.toThrow();
    });
  });

  it('shows no rows to a context without a tenant', async () => {
    const store = createPgCarryforwardStore();
    await withTenantDatabaseContext('tenant-zzz', async () => {
      expect(await store.findMatches({ tenantId: 'tenant-a', taxYear: 2024, candidates: [{ keyId: 'k1', blindIndex: hex }], now: clock })).toEqual([]);
    });
  });

  it('finds rows written under the old key after rotation, and loses them when the old key is dropped', async () => {
    session('s-c-2024', 'tenant-c', 2024);
    await withTenantDatabaseContext('tenant-c', async () => {
      await build([['k1', keyA]], 'k1').recordIndex(actor('tenant-c'), { sessionId: 's-c-2024', taxYear: 2024, ssn: SSN });
      const rotated = build([['k2', keyB], ['k1', keyA]], 'k2');
      expect(await rotated.lookup(actor('tenant-c', 'prep-2'), { taxYear: 2025, ssn: SSN })).toEqual({ status: 'match', priorSessionId: 's-c-2024' });
      expect(await rotated.recordIndex(actor('tenant-c'), { sessionId: 's-c-2024', taxYear: 2024, ssn: SSN })).toEqual({ ok: true, keyId: 'k2' });
      expect((await build([['k2', keyB]], 'k2').lookup(actor('tenant-c', 'prep-3'), { taxYear: 2025, ssn: SSN })).status).toBe('match');
      expect((await build([['k1', keyA]], 'k1').lookup(actor('tenant-c', 'prep-4'), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
    });
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-c-2024'`)).toBe('1');
    expect(sql(`SELECT key_id FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-c-2024'`)).toBe('k2');
  });

  it('limits lookups per person using the stored lookup rows', async () => {
    const service = build([['k1', keyA]], 'k1', 2);
    await withTenantDatabaseContext('tenant-a', async () => {
      const who = actor('tenant-a', 'limited-user');
      expect((await service.lookup(who, { taxYear: 2025, ssn: '900-70-1111' })).status).toBe('no_match');
      expect((await service.lookup(who, { taxYear: 2025, ssn: '900-70-2222' })).status).toBe('no_match');
      expect((await service.lookup(who, { taxYear: 2025, ssn: '900-70-3333' })).status).toBe('rate_limited');
      expect((await service.lookup(actor('tenant-a', 'other-user'), { taxYear: 2025, ssn: '900-70-3333' })).status).toBe('no_match');
    });
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_carryforward_lookups WHERE actor_user_id='limited-user'`)).toBe('2');
  });

  it('opens the prior-year read only after a match by the same person', async () => {
    const service = build([['k1', keyA]], 'k1');
    await withTenantDatabaseContext('tenant-a', async () => {
      const who = actor('tenant-a', 'reader');
      expect(await service.mayReadPriorYear(who, 's-a-2024')).toBe(false);
      await service.lookup(who, { taxYear: 2025, ssn: SSN });
      expect(await service.mayReadPriorYear(who, 's-a-2024')).toBe(true);
      expect(await service.mayReadPriorYear(actor('tenant-a', 'someone-else'), 's-a-2024')).toBe(false);
    });
  });

  it('refuses a malformed index, a second index for one session and an unknown session', () => {
    expect(adminFails(`INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until) VALUES ('bad1','tenant-a','s-a-2024',2024,'k1','900701234','2027-01-01')`)).toBe(true);
    expect(adminFails(`INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until) VALUES ('bad2','tenant-a','s-a-2024',2024,'k1','${hex}','2027-01-01')`)).toBe(true);
    expect(adminFails(`INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until) VALUES ('bad3','tenant-a','no-such-session',2024,'k1','${'b'.repeat(64)}','2027-01-01')`)).toBe(true);
    expect(adminFails(`INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until) VALUES ('bad4','tenant-a','s-a-2024',2024,' ','${'c'.repeat(64)}','2027-01-01')`)).toBe(true);
  });

  it('removes the index with its intake session', () => {
    session('s-d-2024', 'tenant-d', 2024);
    sql(`INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until) VALUES ('cascade1','tenant-d','s-d-2024',2024,'k1','${'d'.repeat(64)}','2027-01-01')`);
    sql(`DELETE FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id='s-d-2024'`);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE id='cascade1'`)).toBe('0');
  });

  it('purges only rows past their retention date, in the tenant context given', async () => {
    sql(`UPDATE jawn_vita_efile_diy.vita_ssn_blind_index SET retain_until = '2026-06-01' WHERE intake_session_id='s-a-2024'`);
    sql(`UPDATE jawn_vita_efile_diy.vita_carryforward_lookups SET retain_until = '2026-06-01' WHERE tenant_id='tenant-a' AND actor_user_id='limited-user'`);
    const other = await withTenantDatabaseContext('tenant-c', () => purgeExpiredCarryforward(new Date('2026-07-01T00:00:00Z')));
    expect(other).toEqual({ indexes: 0, lookups: 0 });
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-a-2024'`)).toBe('1');
    const result = await withTenantDatabaseContext('tenant-a', () => purgeExpiredCarryforward(new Date('2026-07-01T00:00:00Z')));
    expect(result.indexes).toBe(1);
    expect(result.lookups).toBe(2);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-a-2024'`)).toBe('0');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE intake_session_id='s-c-2024'`)).toBe('1');
    const service = build([['k1', keyA]], 'k1');
    await withTenantDatabaseContext('tenant-a', async () => {
      expect((await service.lookup(actor('tenant-a', 'after-purge'), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
    });
  });
});
