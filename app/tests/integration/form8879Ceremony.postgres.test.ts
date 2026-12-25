/**
 * Disposable PostgreSQL coverage for the Form 8879 ceremony adapters.
 * Database, row-level security, constraints and the retention purge are real.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase, withTenantDatabaseContext } from '../../server/platform/db';
import { createForm8879Service } from '../../server/vita/ceremony/form8879';
import { createPinCipher } from '../../server/vita/ceremony/pinCipher';
import {
  createPgForm8879Store,
  createPgSignatureAdapter,
  purgeExpiredCeremonies,
} from '../../server/vita/ceremony/pgAdapters';
import type { Form8879ReturnRecord } from '../../server/vita/ceremony/ports';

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

const macKey = { keyId: 'm1', secret: randomBytes(32) };
const cipher = createPinCipher({ currentKeyId: 'p1', getKey: (id) => (id === 'p1' ? Buffer.alloc(32, 7) : null) });
let clock = new Date('2026-01-21T09:00:00Z');
const now = () => clock;

const returns = new Map<string, Form8879ReturnRecord>();
const practiceReturn = (id: string, tenantId: string, overrides: Partial<Form8879ReturnRecord> = {}): Form8879ReturnRecord => ({
  id,
  userId: 'taxpayer-1',
  tenantId,
  taxYear: 2025,
  totalTax: 240,
  isAmended: false,
  ...overrides,
});

function ceremony(tenantId: string) {
  const store = createPgForm8879Store({ loadReturn: async (id) => returns.get(id) ?? null });
  const signatures = createPgSignatureAdapter({ macKey, now });
  let n = 0;
  const service = createForm8879Service({
    store,
    signatures,
    secretBox: cipher,
    logger: { info() {}, warn() {}, error() {} },
    now,
    newAttestationId: () => `ero_${tenantId}_${Date.now()}_${n++}`,
    eroEfin: () => '123456',
  });
  return { service, store, signatures };
}

describe('Form 8879 ceremony on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-8879-postgres-'));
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

  async function runCeremony(tenant: string, returnId: string, pin = 54321) {
    returns.set(returnId, practiceReturn(returnId, tenant));
    return withTenantDatabaseContext(tenant, async () => {
      const { service, signatures } = ceremony(tenant);
      const started = await service.createTaxpayerSignatureRequest(returnId, 't@example.test', 'Practice Taxpayer', 'taxpayer-1', tenant);
      const signed = await signatures.recordTaxpayerSignature({
        requestId: started.signatureRequestId,
        signerId: 'taxpayer-1',
        typedName: 'Practice Taxpayer',
        consentText: started.consentText,
        consentAccepted: true,
      });
      expect(signed.signed).toBe(true);
      const attested = await service.recordEroAttestation({ returnId, eroPin: pin, preparerUserId: 'ero-1', preparerName: 'Practice ERO' });
      return { service, started, attested };
    });
  }

  it('applied migration 0008 in the ledger', () => {
    expect(migrationFiles.map((m) => m.id)).toContain('0008_form8879_ceremony');
    expect(sql(`SELECT count(*) FROM information_schema.tables WHERE table_schema='jawn_vita_efile_diy' AND table_name IN ('form8879_ceremonies','form8879_signature_requests')`)).toBe('2');
  });

  it('runs the whole ceremony against PostgreSQL and stores the PIN only encrypted', async () => {
    const { service, attested } = await runCeremony('tenant-a', 'ret-a1');
    expect(attested.success).toBe(true);
    await withTenantDatabaseContext('tenant-a', async () => {
      expect(await ceremony('tenant-a').service.isForm8879Complete('ret-a1')).toBe(true);
      expect((await ceremony('tenant-a').service.getEroAttestationForXml('ret-a1'))?.eroPin).toBe('54321');
    });
    expect(service).toBeTruthy();
    const stored = sql(`SELECT ero_pin_encrypted::text FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a1'`);
    expect(stored).toContain('aes-256-gcm');
    expect(stored).not.toContain('54321');
    expect(sql(`SELECT status || ':' || preparer_attestation FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a1'`)).toBe('complete:true');
  });

  describe('joint return', () => {
    const jointReturn = (id: string, tenant = 'tenant-a') =>
      practiceReturn(id, tenant, { filingStatus: 'married_joint', spouseUserId: 'spouse-1' });
    const sign = (signatures: ReturnType<typeof ceremony>['signatures'], requestId: string, signerId: string, typedName: string, consentText: string) =>
      signatures.recordTaxpayerSignature({ requestId, signerId, typedName, consentText, consentAccepted: true });

    it('needs both signatures before the ERO and before the gate opens, and stores the spouse columns', async () => {
      returns.set('ret-j1', jointReturn('ret-j1'));
      await withTenantDatabaseContext('tenant-a', async () => {
        const { service, signatures } = ceremony('tenant-a');
        const t = await service.createTaxpayerSignatureRequest('ret-j1', 'e', 'n', 'taxpayer-1', 'tenant-a');
        expect((await sign(signatures, t.signatureRequestId, 'taxpayer-1', 'Practice Taxpayer', t.consentText)).signed).toBe(true);
        const early = await service.recordEroAttestation({ returnId: 'ret-j1', eroPin: 54321, preparerUserId: 'ero-1', preparerName: 'Practice ERO' });
        expect(early.success).toBe(false);
        expect(early.error).toMatch(/spouse/i);
        // The taxpayer cannot sign the spouse's request, and the spouse cannot open it for someone else.
        await expect(service.createSpouseSignatureRequest('ret-j1', 'e', 'n', 'taxpayer-1', 'tenant-a')).rejects.toThrow(/spouse/i);
        const s = await service.createSpouseSignatureRequest('ret-j1', 'e', 'n', 'spouse-1', 'tenant-a');
        expect((await sign(signatures, s.signatureRequestId, 'taxpayer-1', 'Practice Taxpayer', s.consentText)).signed).toBe(false);
        expect((await sign(signatures, s.signatureRequestId, 'spouse-1', 'Practice Spouse', s.consentText)).signed).toBe(true);
        expect(await service.isForm8879Complete('ret-j1')).toBe(false);
        const done = await service.recordEroAttestation({ returnId: 'ret-j1', eroPin: 54321, preparerUserId: 'ero-1', preparerName: 'Practice ERO' });
        expect(done.success, done.error).toBe(true);
        expect(await service.isForm8879Complete('ret-j1')).toBe(true);
        expect((await service.getEroAttestationForXml('ret-j1'))?.spouseTypedName).toBe('Practice Spouse');
      });
      expect(sql(`SELECT spouse_typed_name || ':' || (spouse_signed_at IS NOT NULL)::text || ':' || (spouse_signature_request_id IS NOT NULL)::text FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-j1'`)).toBe('Practice Spouse:true:true');
    });

    it('fails the gate when the spouse signature row is edited after signing', async () => {
      returns.set('ret-j2', jointReturn('ret-j2'));
      await withTenantDatabaseContext('tenant-a', async () => {
        const { service, signatures } = ceremony('tenant-a');
        const t = await service.createTaxpayerSignatureRequest('ret-j2', 'e', 'n', 'taxpayer-1', 'tenant-a');
        await sign(signatures, t.signatureRequestId, 'taxpayer-1', 'Practice Taxpayer', t.consentText);
        const s = await service.createSpouseSignatureRequest('ret-j2', 'e', 'n', 'spouse-1', 'tenant-a');
        await sign(signatures, s.signatureRequestId, 'spouse-1', 'Practice Spouse', s.consentText);
        await service.recordEroAttestation({ returnId: 'ret-j2', eroPin: 54321, preparerUserId: 'ero-1', preparerName: 'Practice ERO' });
        expect(await service.isForm8879Complete('ret-j2')).toBe(true);
      });
      sql(`UPDATE jawn_vita_efile_diy.form8879_signature_requests SET typed_name='Someone Else' WHERE id = (SELECT spouse_signature_request_id FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-j2')`);
      await withTenantDatabaseContext('tenant-a', async () => {
        expect(await ceremony('tenant-a').service.isForm8879Complete('ret-j2')).toBe(false);
      });
    });

    it('purges the spouse signature request together with the ceremony', async () => {
      sql(`UPDATE jawn_vita_efile_diy.form8879_ceremonies SET retain_until = '2026-06-01' WHERE federal_return_id='ret-j2'`);
      sql(`UPDATE jawn_vita_efile_diy.form8879_signature_requests SET retain_until = '2026-06-01' WHERE federal_return_id='ret-j2'`);
      const result = await withTenantDatabaseContext('tenant-a', () => purgeExpiredCeremonies(new Date('2026-07-01T00:00:00Z')));
      expect(result.ceremonies).toBe(1);
      expect(result.signatureRequests).toBe(2);
      expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_signature_requests WHERE federal_return_id='ret-j2'`)).toBe('0');
    });
  });

  it('sets retain_until to the end of the next year', () => {
    expect(sql(`SELECT retain_until::date FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a1'`)).toBe('2027-12-31');
  });

  it('refuses the ERO when the ERO is the taxpayer', async () => {
    returns.set('ret-a2', practiceReturn('ret-a2', 'tenant-a'));
    await withTenantDatabaseContext('tenant-a', async () => {
      const { service, signatures } = ceremony('tenant-a');
      const s = await service.createTaxpayerSignatureRequest('ret-a2', 'e', 'n', 'taxpayer-1', 'tenant-a');
      await signatures.recordTaxpayerSignature({ requestId: s.signatureRequestId, signerId: 'taxpayer-1', typedName: 'P', consentText: s.consentText, consentAccepted: true });
      const r = await service.recordEroAttestation({ returnId: 'ret-a2', eroPin: 12345, preparerUserId: 'taxpayer-1', preparerName: 'Same Person' });
      expect(r.success).toBe(false);
    });
    expect(sql(`SELECT status FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a2'`)).not.toBe('complete');
  });

  it('fails the gate when a signed row is edited after signing', async () => {
    await runCeremony('tenant-a', 'ret-a3');
    await withTenantDatabaseContext('tenant-a', async () => {
      expect(await ceremony('tenant-a').service.isForm8879Complete('ret-a3')).toBe(true);
    });
    sql(`UPDATE jawn_vita_efile_diy.form8879_signature_requests SET typed_name='Someone Else' WHERE federal_return_id='ret-a3'`);
    await withTenantDatabaseContext('tenant-a', async () => {
      expect(await ceremony('tenant-a').service.isForm8879Complete('ret-a3')).toBe(false);
    });
  });

  it('fails the gate when the return changes after signing', async () => {
    await runCeremony('tenant-a', 'ret-a4');
    returns.set('ret-a4', practiceReturn('ret-a4', 'tenant-a', { totalTax: 999 }));
    await withTenantDatabaseContext('tenant-a', async () => {
      expect(await ceremony('tenant-a').service.isForm8879Complete('ret-a4')).toBe(false);
    });
  });

  it('keeps a tenant from reading another tenant ceremony', async () => {
    await withTenantDatabaseContext('tenant-b', async () => {
      const { store } = ceremony('tenant-b');
      expect(await store.getAttestation('ret-a1')).toBeNull();
      expect(await store.updateAttestationIfStatus('ret-a1', ['complete'], { updatedAt: now() })).toBe(false);
    });
  });

  it('refuses a row written for another tenant', async () => {
    // The refusal aborts the transaction, so it gets its own tenant context.
    await expect(
      withTenantDatabaseContext('tenant-b', () =>
        ceremony('tenant-b').store.insertAttestation({
          id: 'ero_cross',
          federalReturnId: 'ret-cross',
          tenantId: 'tenant-a',
          status: 'pending_taxpayer',
          taxpayerSignatureRequestId: null,
          taxpayerSignedAt: null,
          taxpayerTypedName: null,
          spouseSignatureRequestId: null,
          spouseSignedAt: null,
          spouseTypedName: null,
          eroPinEncrypted: null,
          preparerAttestation: false,
          preparerUserId: null,
          preparerName: null,
          attestedAt: null,
          createdAt: now(),
          updatedAt: now(),
        }),
      ),
    ).rejects.toThrow();
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE id='ero_cross'`)).toBe('0');
  });

  it('lets only one of two racing attestations win', async () => {
    returns.set('ret-a5', practiceReturn('ret-a5', 'tenant-a'));
    let started!: { signatureRequestId: string; consentText: string };
    await withTenantDatabaseContext('tenant-a', async () => {
      const { service, signatures } = ceremony('tenant-a');
      started = await service.createTaxpayerSignatureRequest('ret-a5', 'e', 'n', 'taxpayer-1', 'tenant-a');
      await signatures.recordTaxpayerSignature({ requestId: started.signatureRequestId, signerId: 'taxpayer-1', typedName: 'P', consentText: started.consentText, consentAccepted: true });
    });
    const attempt = (ero: string, pin: number) =>
      withTenantDatabaseContext('tenant-a', () =>
        ceremony('tenant-a').service.recordEroAttestation({ returnId: 'ret-a5', eroPin: pin, preparerUserId: ero, preparerName: ero }),
      );
    const results = await Promise.all([attempt('ero-1', 11111), attempt('ero-2', 22222)]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a5' AND status='complete'`)).toBe('1');
  });

  describe('database constraints', () => {
    it('allows one ceremony per return', () => {
      expect(
        adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_ceremonies (id,tenant_id,federal_return_id,retain_until) VALUES ('dup','tenant-a','ret-a1', now())`),
      ).toBe(true);
    });
    it('refuses a complete ceremony without an encrypted PIN', () => {
      expect(
        adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_ceremonies (id,tenant_id,federal_return_id,status,preparer_attestation,preparer_user_id,preparer_name,attested_at,retain_until) VALUES ('nopin','tenant-a','ret-x1','complete',true,'e','E',now(),now())`),
      ).toBe(true);
    });
    it('refuses a PIN before the ceremony is complete', () => {
      expect(
        adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_ceremonies (id,tenant_id,federal_return_id,status,ero_pin_encrypted,retain_until) VALUES ('early','tenant-a','ret-x2','pending_ero','{"v":1}',now())`),
      ).toBe(true);
    });
    it('refuses a blank ERO name on a complete ceremony', () => {
      expect(
        adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_ceremonies (id,tenant_id,federal_return_id,status,preparer_attestation,preparer_user_id,preparer_name,ero_pin_encrypted,attested_at,retain_until) VALUES ('blank','tenant-a','ret-x3','complete',true,'e','  ','{"v":1}',now(),now())`),
      ).toBe(true);
    });
    it('refuses an unknown status and a malformed hash', () => {
      expect(adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_ceremonies (id,tenant_id,federal_return_id,status,retain_until) VALUES ('s','tenant-a','ret-x4','weird',now())`)).toBe(true);
      expect(adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_signature_requests (id,tenant_id,federal_return_id,document_id,document_type,document_hash,signer_id,expires_at,retain_until) VALUES ('h','tenant-a','r','d','t','nothex','s',now(),now())`)).toBe(true);
    });
    it('refuses a signed request with no typed name or consent', () => {
      expect(
        adminFails(`INSERT INTO jawn_vita_efile_diy.form8879_signature_requests (id,tenant_id,federal_return_id,document_id,document_type,document_hash,signer_id,status,signed_at,expires_at,retain_until) VALUES ('u','tenant-a','r','d','t','${'a'.repeat(64)}','s','signed',now(),now(),now())`),
      ).toBe(true);
    });
  });

  it('leaves ero_attestations unchanged by this migration', () => {
    const migration = migrationFiles.find((m) => m.id === '0008_form8879_ceremony')!;
    const text = readFileSync(migration.path, 'utf8').replace(/--[^\n]*/g, '');
    expect(text).not.toMatch(/ero_attestations/);
  });

  it('purges only rows past their retention date', async () => {
    sql(`UPDATE jawn_vita_efile_diy.form8879_ceremonies SET retain_until = '2026-06-01' WHERE federal_return_id='ret-a3'`);
    sql(`UPDATE jawn_vita_efile_diy.form8879_signature_requests SET retain_until = '2026-06-01' WHERE federal_return_id='ret-a3'`);
    const result = await withTenantDatabaseContext('tenant-a', () => purgeExpiredCeremonies(new Date('2026-07-01T00:00:00Z')));
    expect(result.ceremonies).toBe(1);
    expect(result.signatureRequests).toBe(1);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a3'`)).toBe('0');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-a1'`)).toBe('1');
  });

  it('purge in one tenant leaves another tenant rows alone', async () => {
    await runCeremony('tenant-b', 'ret-b1');
    sql(`UPDATE jawn_vita_efile_diy.form8879_ceremonies SET retain_until = '2026-06-01' WHERE federal_return_id='ret-b1'`);
    const result = await withTenantDatabaseContext('tenant-a', () => purgeExpiredCeremonies(new Date('2026-07-01T00:00:00Z')));
    expect(result.ceremonies).toBe(0);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id='ret-b1'`)).toBe('1');
  });

  it('expires a pending signature request after its window', async () => {
    returns.set('ret-a6', practiceReturn('ret-a6', 'tenant-a'));
    clock = new Date('2026-01-21T09:00:00Z');
    const id = await withTenantDatabaseContext('tenant-a', async () => {
      const { service } = ceremony('tenant-a');
      return (await service.createTaxpayerSignatureRequest('ret-a6', 'e', 'n', 'taxpayer-1', 'tenant-a')).signatureRequestId;
    });
    clock = new Date('2026-01-25T09:00:00Z'); // 4 days later, window is 72 hours
    await withTenantDatabaseContext('tenant-a', async () => {
      const { signatures } = ceremony('tenant-a');
      expect((await signatures.getSignatureRequest(id))?.status).toBe('expired');
      expect((await signatures.recordTaxpayerSignature({ requestId: id, signerId: 'taxpayer-1', typedName: 'P', consentText: 'x', consentAccepted: true })).signed).toBe(false);
    });
  });
});
