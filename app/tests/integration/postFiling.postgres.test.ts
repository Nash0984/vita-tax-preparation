/**
 * Focused disposable-PostgreSQL proof for the post-filing aggregate.  This is
 * intentionally not a fakeDb test: it exercises the restricted role, RLS,
 * append-only history, route contract, and rollback behavior.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { hashPassword } from '../../server/identity/auth';
import { closeDatabase } from '../../server/platform/db';
import { runRehearsal } from '../../scripts/post-filing-backup-rehearsal';
import { configureTestWebAuthn, verifiedAdmin as loginAdmin, verifiedStaff } from './support/verifiedAdmin';

const root = mkdtempSync(path.join(os.tmpdir(), 'vita-post-filing-'));
const command = (name: string) => execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
const port = () => new Promise<number>((resolve, reject) => { const s=net.createServer(); s.listen(0,'127.0.0.1',()=>{const a=s.address();s.close(()=>resolve((a as net.AddressInfo).port));});s.on('error',reject); });

describe('post-filing aggregate on restricted disposable PostgreSQL', () => {
  let psql = ''; let pgctl = ''; let url = ''; let runtime = '';
  beforeAll(async () => {
    const p = await port(); const data=path.join(root,'data'); const socket=path.join(root,'socket');
    psql=command('psql'); pgctl=command('pg_ctl'); execFileSync('mkdir',['-p',socket]);
    execFileSync(command('initdb'),['-D',data,'-A','trust','-U','postgres'],{stdio:'ignore'});
    execFileSync(pgctl,['-D',data,'-o',`-F -p ${p} -k ${socket} -c listen_addresses=127.0.0.1`,'-w','start'],{stdio:'ignore'});
    const admin=`postgresql://postgres@127.0.0.1:${p}/postgres`;
    execFileSync(psql,[admin,'-c','CREATE DATABASE jawn_vita_efile_diy'],{stdio:'ignore'});
    url=`postgresql://postgres@127.0.0.1:${p}/jawn_vita_efile_diy`;
    // The one-time administrator setup from the README ("Database accounts");
    // the cluster superuser stands in for the database administrator. The
    // product's own runner then applies every migration as the migration login.
    execFileSync(psql,[url,'-v','ON_ERROR_STOP=1','-c',
      `CREATE SCHEMA IF NOT EXISTS pgvector_ext;
       CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext;
       GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;
       CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE;
       CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
       CREATE ROLE jawn_vita_efile_diy_migration_login LOGIN NOSUPERUSER NOBYPASSRLS IN ROLE jawn_vita_efile_diy_migrations;
       GRANT CREATE ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrations;`],{stdio:'ignore'});
    execFileSync(process.execPath,['--import','tsx/esm','server/migrate.ts'],{
      cwd: path.resolve(import.meta.dirname,'../..'),
      env: { ...process.env, JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: `postgresql://jawn_vita_efile_diy_migration_login:migration-fixture@127.0.0.1:${p}/jawn_vita_efile_diy` },
      stdio: 'ignore',
    });
    const password = await hashPassword('a sufficiently long password');
    execFileSync(
      psql,
      [
        url,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `SET search_path TO jawn_vita_efile_diy,pg_catalog;
         INSERT INTO users
           (id,username,password_hash,role,tenant_id,active,mfa_enrolled_at,created_at,updated_at)
         VALUES
           ('admin-a','admin-a','${password}','admin','tenant-a',true,now(),now(),now()),
           ('tax-a','tax-a','${password}','taxpayer','tenant-a',true,null,now(),now()),
           ('tax-b','tax-b','${password}','taxpayer','tenant-b',true,null,now(),now()),
           ('pre-a','pre-a','${password}','vita_preparer','tenant-a',true,null,now(),now()),
           ('review-a','review-a','${password}','vita_quality_reviewer','tenant-a',true,null,now(),now());
         INSERT INTO federal_tax_returns
           (id,tenant_id,taxpayer_user_id,tax_year,efile_status,retry_count,is_amended,created_at,updated_at)
         VALUES ('return-a','tenant-a','tax-a',2024,'draft',0,false,now(),now());`,
      ],
      { stdio: 'ignore' },
    );
    process.env.SESSION_SECRET='post-filing-test-session'; process.env.AUDIT_HMAC_KEY='post-filing-test-audit';
    configureTestWebAuthn();
    process.env.jawn_vita_efile_diy_database_role='jawn_vita_efile_diy_runtime';
    runtime=`postgresql://jawn_vita_efile_diy_runtime:fixture-password@127.0.0.1:${p}/jawn_vita_efile_diy`;
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST='127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT=String(p);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME='jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER='jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD='fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE='disable';
  }, 60_000);
  afterAll(async () => { await closeDatabase(); if(pgctl) try { execFileSync(pgctl,['-D',path.join(root,'data'),'-m','fast','-w','stop'],{stdio:'ignore'}); } catch {} rmSync(root,{recursive:true,force:true}); });

  async function verifiedAdmin() {
    return loginAdmin(createApp({sessionCookieSecure:false}),psql,url,'admin-a','admin-a','tenant-a');
  }

  it('enforces contract, ownership, role gates, RLS, and append-only events', async () => {
    const app=createApp({sessionCookieSecure:false}); const taxpayer=request.agent(app);
    expect((await taxpayer.post('/api/auth/login').send({username:'tax-a',password:'a sufficiently long password'})).status).toBe(200);
    const unlinked=await taxpayer.post('/api/post-filing/cases').send({category:'other',taxpayerUserId:'tax-b',summary:'Self-owned unlinked'});
    expect(unlinked.status).toBe(201);
    expect(unlinked.body.taxpayerUserId).toBe('tax-a');
    expect((await taxpayer.get('/api/post-filing/cases')).body.cases).toEqual(expect.arrayContaining([
      expect.objectContaining({id:unlinked.body.id,taxpayerUserId:'tax-a'}),
    ]));
    expect((await taxpayer.get(`/api/post-filing/cases/${unlinked.body.id}`)).body.case.taxpayerUserId).toBe('tax-a');
    const created=await taxpayer.post('/api/post-filing/cases').send({returnId:'return-a',category:'refund_delay',summary:'Refund delayed',description:'Contact IRS',languageCode:'en'});
    expect(created.status).toBe(201); expect(created.body.federalReturnId).toBe('return-a');
    expect((await taxpayer.get('/api/post-filing/cases')).body).toMatchObject({cases:expect.any(Array),summary:expect.any(Object)});
    expect((await taxpayer.get(`/api/post-filing/cases/${created.body.id}`)).body).toMatchObject({case:expect.objectContaining({returnId:'return-a',summary:'Refund delayed'}),events:expect.any(Array),assignees:[]});
    expect((await taxpayer.post(`/api/post-filing/cases/${created.body.id}/notes`).send({note:'Please check',visibility:'public'})).status).toBe(201);
    // Free text refuses taxpayer IDs, email and phone, and never echoes the text.
    const refusedNote=await taxpayer.post(`/api/post-filing/cases/${created.body.id}/notes`).send({note:'My SSN is 900-70-1234',visibility:'public'});
    expect(refusedNote.status).toBe(400); expect(refusedNote.body.error.code).toBe('PERSONAL_DETAILS'); expect(JSON.stringify(refusedNote.body)).not.toContain('900-70-1234');
    expect((await taxpayer.post('/api/post-filing/cases').send({category:'other',summary:'Call me at (555) 123-4567'})).body.error.code).toBe('PERSONAL_DETAILS');
    expect((await taxpayer.post('/api/post-filing/cases').send({category:'other',summary:'Fine summary',description:'email me at pat@example.org'})).body.error.code).toBe('PERSONAL_DETAILS');
    expect((await taxpayer.patch(`/api/post-filing/cases/${created.body.id}`).send({status:'resolved'})).body.error.code).toBe('FORBIDDEN');
    const preparer=await verifiedStaff(app,psql,url,'pre-a','pre-a','tenant-a','vita_preparer');
    // The return exists, but is not assigned to this preparer: do not disclose it.
    const preparerDenied=await preparer.post('/api/post-filing/cases').send({returnId:'return-a',category:'other',summary:'not allowed'});
    expect(preparerDenied.status).toBe(404);
    expect(preparerDenied.body.error.code).toBe('NOT_FOUND');
    const reviewer=await verifiedStaff(app,psql,url,'review-a','review-a','tenant-a','vita_quality_reviewer');
    const reviewerDenied=await reviewer.post('/api/post-filing/cases').send({returnId:'return-a',category:'other',summary:'not allowed'});
    // Reviewers can see tenant returns but lack the role to open a return-linked case.
    expect(reviewerDenied.status).toBe(403);
    expect(reviewerDenied.body.error.code).toBe('FORBIDDEN');
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({status:'in_review'})).status).toBe(404);
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({assignedToUserId:'pre-a'})).status).toBe(404);
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({status:'escalated',escalationReason:'x'})).status).toBe(404);
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({legalHold:true})).status).toBe(404);
    const admin=await verifiedAdmin();
    expect((await admin.patch(`/api/post-filing/cases/${created.body.id}`).send({assignedToUserId:'pre-a',dueAt:'2026-12-31T00:00:00Z'})).status).toBe(200);
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({summary:'preparer overwrite'})).status).toBe(403);
    expect((await preparer.patch(`/api/post-filing/cases/${created.body.id}`).send({safeSummary:'alias overwrite'})).status).toBe(400);
    expect((await admin.get(`/api/post-filing/cases/${created.body.id}`)).body.case.summary).toBe('Refund delayed');
    expect((await admin.patch(`/api/post-filing/cases/${created.body.id}`).send({summary:'Coordinator update'})).status).toBe(200);
    expect((await admin.get(`/api/post-filing/cases/${created.body.id}`)).body.case.summary).toBe('Coordinator update');
    expect((await admin.patch(`/api/post-filing/cases/${created.body.id}`).send({status:'escalated',escalationReason:'Deadline risk'})).status).toBe(200);
    expect((await admin.patch(`/api/post-filing/cases/${created.body.id}`).send({assignedToUserId:'review-a'})).status).toBe(200);
    expect((await reviewer.patch(`/api/post-filing/cases/${created.body.id}`).send({summary:'reviewer overwrite'})).status).toBe(403);
    expect((await reviewer.patch(`/api/post-filing/cases/${created.body.id}`).send({safeSummary:'alias overwrite'})).status).toBe(400);
    expect((await admin.get(`/api/post-filing/cases/${created.body.id}`)).body.case.summary).toBe('Coordinator update');
    expect((await reviewer.patch(`/api/post-filing/cases/${created.body.id}`).send({status:'resolved',resolutionCode:'referred_out',resolutionSummary:'Resolved'})).status).toBe(200);
    const detail=await admin.get(`/api/post-filing/cases/${created.body.id}`);
    expect(detail.body.events).toEqual(expect.arrayContaining([
      expect.objectContaining({eventType:'created'}),
      expect.objectContaining({eventType:'updated'}),
    ]));
    expect((await admin.get('/api/post-filing/report')).body).not.toHaveProperty('taxpayerUserId');
    expect((await taxpayer.get('/api/post-filing/cases/nonexistent')).status).toBe(404);
    expect(() => execFileSync(psql,[runtime,'-c',`DELETE FROM jawn_vita_efile_diy.post_filing_case_events`],{stdio:'ignore'})).toThrow();
  });

  it('fails closed for readiness until every independent gate passes', async () => {
    const app=createApp({sessionCookieSecure:false}); const admin=await verifiedAdmin();
    const initial=await admin.get('/api/post-filing/readiness');
    expect(initial.body.ready).toBe(false);
    expect(Object.values(initial.body.gates)).toContain('unknown');
    for (const kind of ['code','database','irs_authorization','backup_restore','retention_authority','accessibility','security']) {
      execFileSync(psql,[url,'-v','ON_ERROR_STOP=1','-c',`SET search_path TO jawn_vita_efile_diy,pg_catalog; INSERT INTO operational_evidence(id,tenant_id,kind,observed_at,expires_at,result,reference,digest,created_by_user_id) VALUES ('e-${kind}','tenant-a','${kind}',now(),now()+interval '1 day','pass','operator-record','digest-${kind}','admin-a')`],{stdio:'ignore'});
    }
    expect((await admin.get('/api/post-filing/readiness')).body.ready).toBe(false);
    expect((await admin.get('/api/post-filing/readiness')).body.gates.irs_authorization).toBe('blocked_external_verification_required');
    execFileSync(psql,[url,'-v','ON_ERROR_STOP=1','-c',`SET search_path TO jawn_vita_efile_diy,pg_catalog; INSERT INTO operational_evidence(id,tenant_id,kind,observed_at,expires_at,result,reference,digest,created_by_user_id) VALUES ('e-security-expired','tenant-a','security',now(),timestamp '2000-01-01','pass','operator-record','digest-expired','admin-a')`],{stdio:'ignore'});
    expect((await admin.get('/api/post-filing/readiness')).body.ready).toBe(false);
  });

  it('keeps RLS tenant-local and prevents event mutation under the runtime role', () => {
    const own = execFileSync(psql,[runtime,'-At','-c',`BEGIN; SELECT set_config('app.tenant_id','tenant-a',true); SELECT count(*) FROM jawn_vita_efile_diy.post_filing_cases; ROLLBACK;`],{encoding:'utf8'}).trim();
    expect(Number(own.split('\n').at(-2))).toBeGreaterThan(0);
    expect(() => execFileSync(psql,[runtime,'-c','DELETE FROM jawn_vita_efile_diy.post_filing_case_events'],{stdio:'ignore'})).toThrow();
  });

  it('rolls back a mutation when required audit persistence is revoked', async () => {
    const app=createApp({sessionCookieSecure:false}); const taxpayer=request.agent(app);
    await taxpayer.post('/api/auth/login').send({username:'tax-a',password:'a sufficiently long password'});
    const before=Number(execFileSync(psql,[url,'-At','-c',`SELECT count(*) FROM jawn_vita_efile_diy.post_filing_cases WHERE tenant_id='tenant-a'`],{encoding:'utf8'}).trim());
    execFileSync(psql,[url,'-c','REVOKE INSERT ON jawn_vita_efile_diy.audit_logs FROM jawn_vita_efile_diy_runtime'],{stdio:'ignore'});
    try {
      const response=await taxpayer.post('/api/post-filing/cases').send({category:'other',summary:'audit rollback'});
      expect(response.status).toBe(503);
      const after=Number(execFileSync(psql,[url,'-At','-c',`SELECT count(*) FROM jawn_vita_efile_diy.post_filing_cases WHERE tenant_id='tenant-a'`],{encoding:'utf8'}).trim());
      expect(after).toBe(before);
    } finally {
      execFileSync(psql,[url,'-c','GRANT INSERT ON jawn_vita_efile_diy.audit_logs TO jawn_vita_efile_diy_runtime'],{stdio:'ignore'});
    }
  });

  it('performs a custom-format dump and metadata-only disposable restore rehearsal', async () => {
    const dump = path.join(root, 'post-filing.dump');
    execFileSync('pg_dump', ['--format=custom', '--file', dump, url], { stdio: 'ignore' });
    expect(fs.existsSync(dump)).toBe(true);
    const result = await runRehearsal([dump, `postgresql://postgres@127.0.0.1:${new URL(url).port}/vita_disposable_recovery`]);
    expect(result).toMatchObject({
      ok: true,
      schemaVerified: true,
      catalogChecks: {
        migration_runner_history: true,
        composite_fks: true,
        rls_forced: true,
        append_only_trigger: true,
        related_return_user: true,
        audit_hashes: true,
      },
    });
    expect(result.tables).toEqual(expect.arrayContaining([
      expect.objectContaining({ table_name: 'users' }),
      expect.objectContaining({ table_name: 'federal_tax_returns' }),
      expect.objectContaining({ table_name: 'post_filing_cases' }),
      expect.objectContaining({ table_name: 'post_filing_case_events' }),
      expect.objectContaining({ table_name: 'operational_evidence' }),
      expect.objectContaining({ table_name: 'audit_logs' }),
    ]));
    expect((result.tables as Array<{ table_name: string; count: number }>).find((x) => x.table_name === 'users')!.count).toBeGreaterThan(0);
    expect((result.tables as Array<{ table_name: string; count: number }>).find((x) => x.table_name === 'federal_tax_returns')!.count).toBeGreaterThan(0);
    expect((result.tables as Array<{ table_name: string; count: number }>).find((x) => x.table_name === 'audit_logs')!.count).toBeGreaterThan(0);
  });

  it('db:baseline-checksum:update moves an existing database from the old baseline fingerprint once, and refuses any other', () => {
    const previous = '0a37ba86ed46e332424569dc2cf132cdc20be79b9d791bff4d2f195518de57e7';
    const current = createHash('sha256')
      .update(fs.readFileSync(path.resolve(import.meta.dirname, '../../migrations/0000_jawn_vita_efile_diy_baseline.sql')))
      .digest('hex');
    const migrationUrl = new URL(url);
    migrationUrl.username = 'jawn_vita_efile_diy_migration_login';
    migrationUrl.password = 'migration-fixture';
    const run = (script: string) => spawnSync(process.execPath, ['--import', 'tsx/esm', script], {
      cwd: path.resolve(import.meta.dirname, '../..'),
      env: { ...process.env, JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: migrationUrl.toString() },
      encoding: 'utf8',
      timeout: 30_000,
    });
    const history = () => execFileSync(psql, [url, '-At', '-c',
      'SELECT migration_id, checksum, applied_at FROM jawn_vita_efile_diy._migration_runner_history ORDER BY migration_id'],
    { encoding: 'utf8' });
    const setStored = (checksum: string) => execFileSync(psql, [url, '-v', 'ON_ERROR_STOP=1', '-c',
      `UPDATE jawn_vita_efile_diy._migration_runner_history SET checksum = '${checksum}' WHERE migration_id = '0000_jawn_vita_efile_diy_baseline'`],
    { stdio: 'ignore' });
    const original = history();
    try {
      // An existing database recorded the baseline before its account
      // statements moved to the README's administrator setup.
      setStored(previous);
      const before = history();
      const refused = run('server/migrate.ts');
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain('0000_jawn_vita_efile_diy_baseline checksum does not exactly match checked-in SQL');

      const updated = run('server/update-baseline-checksum.ts');
      expect(updated.status, `${updated.stdout}${updated.stderr}`).toBe(0);
      expect(updated.stdout).toContain(`fingerprint updated from ${previous} to ${current}`);
      expect(history()).toBe(before.replace(previous, current));
      expect(history()).toBe(original);

      const repeated = run('server/update-baseline-checksum.ts');
      expect(repeated.status, `${repeated.stdout}${repeated.stderr}`).toBe(0);
      expect(repeated.stdout).toContain('fingerprint is already current; nothing changed');
      expect(history()).toBe(original);
      const migrated = run('server/migrate.ts');
      expect(migrated.status, `${migrated.stdout}${migrated.stderr}`).toBe(0);

      const unknown = 'f'.repeat(64);
      setStored(unknown);
      const rejected = run('server/update-baseline-checksum.ts');
      expect(rejected.status).toBe(1);
      expect(rejected.stderr).toContain(`Refusing update: the stored 0000_jawn_vita_efile_diy_baseline fingerprint is ${unknown}`);
      expect(history()).toBe(original.replace(current, unknown));
    } finally {
      setStored(current);
    }
  }, 60_000);
});