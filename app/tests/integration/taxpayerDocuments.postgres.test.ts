/**
 * Disposable PostgreSQL coverage for the taxpayer document transaction.
 * Object storage is the only mocked boundary; database, tenant transactions,
 * authentication, routes, and audit persistence are real.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const object = { name: 'uploaded-object' };
vi.mock('../../server/platform/objectStorage', () => ({
  InvalidObjectPathError: class extends Error {},
  ObjectNotFoundError: class extends Error {},
  requestUploadURL: vi.fn(async () => ({ uploadURL: 'https://upload.test', objectPath: '/objects/uploads/123e4567-e89b-12d3-a456-426614174000', uploadCapability: 'cap.ability' })),
  normalizePrivateObjectPath: (value: string) => value,
  consumeIssuedObjectCapability: vi.fn(() => true),
  getPrivateObject: vi.fn(async () => object),
  verifyPrivateObject: vi.fn(async () => ({ valid: true, checksum: 'sha256:server-derived' })),
  deletePrivateObject: vi.fn(async () => undefined),
  pipePrivateObject: vi.fn(async (_file: unknown, res: import('express').Response) => { res.status(200).send('bytes'); }),
}));

import { createApp } from '../../server/app';
import { hashPassword } from '../../server/identity/auth';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase } from '../../server/platform/db';
import { configureTestWebAuthn, verifiedAdmin as loginAdmin } from './support/verifiedAdmin';

const migrationFiles = discoverVitaMigrations();
const command = (name: string) => execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
const port = () => new Promise<number>((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const address = server.address();
    server.close(() => resolve((address as net.AddressInfo).port));
  });
});

describe('taxpayer documents on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-documents-postgres-'));
  let psql = ''; let pgctl = ''; let adminUrl = ''; let runtimeUrl = '';
  beforeAll(async () => {
    const selectedPort = await port();
    const data = path.join(root, 'data'); const socket = path.join(root, 'socket');
    psql = command('psql'); pgctl = command('pg_ctl');
    execFileSync('mkdir', ['-p', socket]);
    execFileSync(command('initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    execFileSync(pgctl, ['-D', data, '-o', `-F -p ${selectedPort} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
    const postgresUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/postgres`;
    execFileSync(psql, [postgresUrl, '-c', 'CREATE DATABASE jawn_vita_efile_diy'], { stdio: 'ignore' });
    // The one-time administrator setup from the README ("Database accounts").
    execFileSync(psql, [postgresUrl, '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;'], { stdio: 'ignore' });
    adminUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/jawn_vita_efile_diy`;
    for (const file of migrationFiles) execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', file.path], { stdio: 'ignore' });
    const password = await hashPassword('a sufficiently long password');
    execFileSync(psql, [adminUrl, '-c', `SET search_path TO jawn_vita_efile_diy,pg_catalog; INSERT INTO users(id,username,password_hash,role,tenant_id,mfa_enrolled_at) VALUES ('tax-a','tax-a','${password}','taxpayer','tenant-a',null),('tax-b','tax-b','${password}','taxpayer','tenant-a',null),('admin-a','admin-a','${password}','admin','tenant-a',now()),('admin-b','admin-b','${password}','admin','tenant-b',now());`], { stdio: 'ignore' });
    process.env.SESSION_SECRET = 'documents-test-session';
    configureTestWebAuthn();
    process.env.AUDIT_HMAC_KEY = 'documents-test-audit';
    process.env.jawn_vita_efile_diy_database_role = 'jawn_vita_efile_diy_runtime';
    runtimeUrl = `postgresql://jawn_vita_efile_diy_runtime:fixture-password@127.0.0.1:${selectedPort}/jawn_vita_efile_diy`;
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(selectedPort);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
  }, 60_000);
  afterAll(async () => {
    await closeDatabase();
    try { execFileSync(pgctl, ['-D', path.join(root, 'data'), '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }); } catch {}
    rmSync(root, { recursive: true, force: true });
  });

  async function taxpayer(username = 'tax-a') {
    const agent = request.agent(createApp({ sessionCookieSecure: false }));
    const login = await agent.post('/api/auth/login').send({ username, password: 'a sufficiently long password' });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    return agent;
  }
  async function verifiedAdmin(username = 'admin-a') {
    return loginAdmin(createApp({ sessionCookieSecure: false }), psql, adminUrl,
      username, username, username === 'admin-b' ? 'tenant-b' : 'tenant-a');
  }
  const sql = (query: string) => execFileSync(psql, [adminUrl, '-At', '-c', query], { encoding: 'utf8' }).trim();
  let objectNumber = 10;
  const registration = (agent: request.SuperAgentTest, requestId?: string) => {
    const objectPath = `/objects/uploads/123e4567-e89b-12d3-a456-4266141740${objectNumber++}`;
    return agent.post('/api/tax/documents').send({
    ...(requestId ? { requestId } : {}),
    documentType: 'w2', originalFilename: 'w2.pdf', contentType: 'application/pdf',
    byteSize: 12, objectPath, uploadCapability: 'cap.ability',
    });
  };

  it('stores exact document linkage on successful atomic fulfillment', async () => {
    const admin = await verifiedAdmin();
    const created = await admin.post('/api/tax/document-requests').send({ taxpayerUserId: 'tax-a', documentType: 'w2' });
    expect(created.status).toBe(201);
    const response = await registration(await taxpayer(), created.body.request.id);
    expect(response.status).toBe(201);
    expect(sql(`SELECT status || ':' || fulfilled_by_document_id FROM jawn_vita_efile_diy.taxpayer_document_requests WHERE id='${created.body.request.id}'`)).toMatch(/^fulfilled:/);
    expect(sql(`SELECT fulfilled_by_document_id FROM jawn_vita_efile_diy.taxpayer_document_requests WHERE id='${created.body.request.id}'`)).toBe(response.body.document.id);
  });

  it('hides wrong taxpayer/request and leaves no document row', async () => {
    const admin = await verifiedAdmin();
    const created = await admin.post('/api/tax/document-requests').send({ taxpayerUserId: 'tax-b', documentType: 'w2' });
    const before = sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents`);
    const response = await registration(await taxpayer(), created.body.request.id);
    expect(response.status).toBe(404);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents`)).toBe(before);
  });

  it('rejects an already fulfilled request without an extra document', async () => {
    const admin = await verifiedAdmin();
    const created = await admin.post('/api/tax/document-requests').send({ taxpayerUserId: 'tax-a', documentType: 'w2' });
    const agent = await taxpayer();
    const before = sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents WHERE taxpayer_user_id='tax-a'`);
    expect((await registration(agent, created.body.request.id)).status).toBe(201);
    expect((await registration(agent, created.body.request.id)).status).toBe(404);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents WHERE taxpayer_user_id='tax-a'`)).toBe(String(Number(before) + 1));
  });

  it('rolls back registration when audit INSERT is revoked', async () => {
    const admin = await verifiedAdmin();
    const created = await admin.post('/api/tax/document-requests').send({ taxpayerUserId: 'tax-a', documentType: 'w2' });
    const agent = await taxpayer();
    const before = sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents WHERE taxpayer_user_id='tax-a'`);
    execFileSync(psql, [adminUrl, '-c', 'REVOKE INSERT ON jawn_vita_efile_diy.audit_logs FROM jawn_vita_efile_diy_runtime'], { stdio: 'ignore' });
    try {
      expect((await registration(agent, created.body.request.id)).status).toBe(503);
      expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.taxpayer_tax_documents WHERE taxpayer_user_id='tax-a'`)).toBe(before);
      expect(sql(`SELECT status FROM jawn_vita_efile_diy.taxpayer_document_requests WHERE id='${created.body.request.id}'`)).toBe('requested');
    } finally {
      execFileSync(psql, [adminUrl, '-c', 'GRANT INSERT ON jawn_vita_efile_diy.audit_logs TO jawn_vita_efile_diy_runtime'], { stdio: 'ignore' });
    }
  });

  it('audits metadata and file/object reads before piping', async () => {
    const admin = await verifiedAdmin();
    const created = await admin.post('/api/tax/document-requests').send({ taxpayerUserId: 'tax-a', documentType: 'w2' });
    const agent = await taxpayer();
    const registered = await registration(agent, created.body.request.id);
    const id = registered.body.document.id;
    const storedPath = sql(`SELECT object_path FROM jawn_vita_efile_diy.taxpayer_tax_documents WHERE id='${id}'`);
    expect((await agent.get('/api/tax/documents')).status).toBe(200);
    expect((await agent.get(`/api/tax/documents/${id}/file`)).text).toBe('bytes');
    expect((await agent.get(`/api/tax${storedPath}`)).text).toBe('bytes');
    const actions = sql(`SELECT action FROM jawn_vita_efile_diy.audit_logs WHERE tenant_id='tenant-a' ORDER BY seq`).split('\n');
    expect(actions).toEqual(expect.arrayContaining(['VITA_TAX_DOCUMENT_METADATA_LIST', 'VITA_TAX_DOCUMENT_FILE_DOWNLOAD', 'VITA_TAX_DOCUMENT_OBJECT_DOWNLOAD']));
  });

  it('allows only staff in the document tenant and audits only that download', async () => {
    const registered = await registration(await taxpayer());
    expect(registered.status).toBe(201);
    const id = registered.body.document.id;
    const before = Number(sql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE action='VITA_TAX_DOCUMENT_FILE_DOWNLOAD' AND resource_id='${id}'`));

    const allowed = await (await verifiedAdmin('admin-a')).get(`/api/tax/documents/${id}/file`);
    const denied = await (await verifiedAdmin('admin-b')).get(`/api/tax/documents/${id}/file`);

    expect(allowed.status).toBe(200);
    expect(allowed.text).toBe('bytes');
    expect(denied.status).toBe(404);
    expect(denied.body).toEqual({
      error: { code: 'NOT_FOUND', message: 'Tax document not found' },
    });
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE action='VITA_TAX_DOCUMENT_FILE_DOWNLOAD' AND resource_id='${id}'`)).toBe(String(before + 1));
    expect(sql(`SELECT user_id FROM jawn_vita_efile_diy.audit_logs WHERE action='VITA_TAX_DOCUMENT_FILE_DOWNLOAD' AND resource_id='${id}' ORDER BY seq DESC LIMIT 1`)).toBe('admin-a');
  });
});
