import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {createApp} from '../../server/app';
import {hashPassword} from '../../server/identity/auth';
import {discoverVitaMigrations} from '../../server/migrationLedger';
import {closeDatabase} from '../../server/platform/db';
import {configureTestWebAuthn, verifiedAdmin} from './support/verifiedAdmin';

const migrationFiles = discoverVitaMigrations();
const PASSWORD = 'Valid-Long-Enough-Password-2026!';
const CREATE = '/api/auth/authority/account-invitations';
const ACTIVATE = '/api/auth/account-invitations/activate';

function command(name: string): string {
  try {
    return execFileSync('sh', ['-c', `command -v ${name}`], {
      encoding: 'utf8',
    }).trim();
  } catch {
    throw new Error(
      `${name} is required for the disposable PostgreSQL password policy integration test`,
    );
  }
}

async function availablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a PostgreSQL test port'));
        return;
      }
      const port = address.port;
      server.close(error => (error ? reject(error) : resolve(port)));
    });
  });
}

describe('account invitations with restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-account-invitations-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  let pgCtl = '';
  let psql = '';
  let adminUrl = '';
  let runtimeUrl = '';
  let app: ReturnType<typeof createApp>;
  let admin: request.SuperAgentTest;

  function adminSql(statement: string): string {
    return execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement],
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  }

  const invite = async (username: string, role: string) => {
    const res = await admin.post(CREATE).send({username, role});
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.invitation.invitation as string;
  };
  let caller = 0;
  // Each call comes from its own address, so the per-address limit is not what is being tested.
  const activate = (invitation: string, password = PASSWORD) =>
    request(app).post(ACTIVATE).set('X-Forwarded-For', `203.0.113.${++caller}`).send({invitation, password});

  beforeAll(async () => {
    const initdb = command('initdb');
    pgCtl = command('pg_ctl');
    psql = command('psql');
    const port = await availablePort();

    execFileSync('mkdir', ['-p', socket]);
    execFileSync(initdb, ['-D', data, '-A', 'trust', '-U', 'postgres'], {
      stdio: 'ignore',
    });
    execFileSync(
      pgCtl,
      [
        '-D',
        data,
        '-o',
        `-F -p ${port} -k ${socket} -c listen_addresses=127.0.0.1`,
        '-w',
        'start',
      ],
      {stdio: 'ignore'},
    );

    const postgresUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    execFileSync(
      psql,
      [
        postgresUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'CREATE DATABASE jawn_vita_efile_diy',
      ],
      {stdio: 'ignore'},
    );
    execFileSync(
      psql,
      [
        postgresUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;',
      ],
      {stdio: 'ignore'},
    );
    adminUrl = `postgresql://postgres@127.0.0.1:${port}/jawn_vita_efile_diy`;
    runtimeUrl = `postgresql://jawn_vita_efile_diy_runtime:fixture-password@127.0.0.1:${port}/jawn_vita_efile_diy`;
    for (const migration of migrationFiles) {
      execFileSync(
        psql,
        [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', migration.path],
        {stdio: 'ignore'},
      );
    }

    process.env.SESSION_SECRET = 'password-policy-integration-session-secret';
    configureTestWebAuthn();
    process.env.AUDIT_HMAC_KEY = 'password-policy-integration-audit-key';
    process.env.jawn_vita_efile_diy_signature_key =
      'password-policy-integration-signature-key';
    process.env.jawn_vita_efile_diy_database_role =
      'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(port);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    process.env.jawn_vita_efile_diy_authority_registrar_key =
      'operator-only-registrar-key';

    const hash = await hashPassword('admin-password');
    adminSql(`
      INSERT INTO jawn_vita_efile_diy.users (id, username, password_hash, role, tenant_id, mfa_enrolled_at)
      VALUES ('admin-a', 'admin-a', '${hash}', 'admin', 'tenant-a', now()),
             ('admin-b', 'admin-b', '${hash}', 'admin', 'tenant-b', now())
    `);
    app = createApp({sessionCookieSecure: false});
    admin = await verifiedAdmin(app, psql, adminUrl, 'admin-a', 'admin-a', 'tenant-a', 'admin-password');
  }, 120_000);

  afterAll(async () => {
    await closeDatabase();
    if (pgCtl) {
      try {
        execFileSync(pgCtl, ['-D', data, '-m', 'fast', '-w', 'stop'], {
          stdio: 'ignore',
        });
      } catch {
        // The temporary directory is still removed below.
      }
    }
    rmSync(root, {recursive: true, force: true});
    delete process.env.JAWN_VITA_EFILE_DIY_DB_HOST;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_PORT;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_NAME;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_USER;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE;
  });

  it('lets a taxpayer activate and sign in, once', async () => {
    const token = await invite('pat.filer', 'taxpayer');
    expect(adminSql("SELECT count(*) FROM jawn_vita_efile_diy.vita_account_invitations WHERE token_digest = '" + token + "'")).toBe('0');
    const res = await activate(token);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.user).toMatchObject({username: 'pat.filer', role: 'taxpayer', tenantId: 'tenant-a'});
    expect(res.body.passkeyRequired).toBe(false);
    const login = await request(app).post('/api/auth/login').send({username: 'pat.filer', password: PASSWORD});
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const again = await activate(token);
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('INVITATION_UNAVAILABLE');
  });

  it('requires a volunteer to add a passkey before signing in', async () => {
    const res = await activate(await invite('val.preparer', 'vita_preparer'));
    expect(res.body.passkeyRequired).toBe(true);
    const login = await request(app).post('/api/auth/login').send({username: 'val.preparer', password: PASSWORD});
    expect(login.status).toBe(401);
    expect(login.body.error.code).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('records who invited and who activated', () => {
    const actions = adminSql("SELECT action FROM jawn_vita_efile_diy.audit_logs WHERE action LIKE 'VITA_ACCOUNT_%' AND tenant_id = 'tenant-a'");
    expect(actions).toContain('VITA_ACCOUNT_INVITED');
    expect(actions).toContain('VITA_ACCOUNT_ACTIVATED');
  });

  it('replaces an earlier unused invitation for the same username', async () => {
    const first = await invite('sam.reissue', 'taxpayer');
    const second = await invite('sam.reissue', 'taxpayer');
    expect((await activate(first)).status).toBe(404);
    expect((await activate(second)).status).toBe(201);
  });

  it('refuses a username that already exists, even in another organization', async () => {
    const mine = await admin.post(CREATE).send({username: 'pat.filer', role: 'taxpayer'});
    expect(mine.status).toBe(409);
    expect(mine.body.error.code).toBe('USERNAME_TAKEN');
    const theirs = await admin.post(CREATE).send({username: 'admin-b', role: 'taxpayer'});
    expect(theirs.status).toBe(409);
    // A name taken after the invitation was issued is refused at activation.
    const token = await invite('late.taken', 'taxpayer');
    adminSql("INSERT INTO jawn_vita_efile_diy.users (id, username, password_hash, role, tenant_id) VALUES ('other-late', 'late.taken', 'x', 'taxpayer', 'tenant-b')");
    const late = await activate(token);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('never invites an administrator', async () => {
    const res = await admin.post(CREATE).send({username: 'second.admin', role: 'admin'});
    expect(res.status).toBe(400);
  });

  it('is closed to visitors and to non-administrators', async () => {
    expect((await request(app).post(CREATE).send({username: 'x.user', role: 'taxpayer'})).status).toBe(401);
    const taxpayer = request.agent(app);
    await taxpayer.post('/api/auth/login').send({username: 'pat.filer', password: PASSWORD});
    expect((await taxpayer.post(CREATE).send({username: 'x.user', role: 'taxpayer'})).status).toBe(403);
  });

  it('stops after five weak passwords, and after expiry', async () => {
    const weak = await invite('lee.weak', 'taxpayer');
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await activate(weak, 'short');
      expect(res.status, `attempt ${attempt}`).toBe(400);
      expect(res.body.error.code).toBe('WEAK_PASSWORD');
    }
    expect((await activate(weak)).status).toBe(404);
    const stale = await invite('kim.stale', 'taxpayer');
    adminSql("UPDATE jawn_vita_efile_diy.vita_account_invitations SET expires_at = now() - interval '1 minute' WHERE username = 'kim.stale'");
    expect((await activate(stale)).status).toBe(404);
  });
});
