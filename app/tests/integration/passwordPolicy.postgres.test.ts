import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import request from 'supertest';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {createApp} from '../../server/app';
import {hashPassword} from '../../server/identity/auth';
import {discoverVitaMigrations} from '../../server/migrationLedger';
import {closeDatabase} from '../../server/platform/db';
import {configureTestWebAuthn, verifiedAdmin} from './support/verifiedAdmin';

const migrationFiles = discoverVitaMigrations();
const AUDIT_ACTION = 'VITA_PASSWORD_MINIMUM_LENGTH_CHANGED';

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

describe('owner-editable password minimum with restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-password-policy-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  let pgCtl = '';
  let psql = '';
  let adminUrl = '';
  let runtimeUrl = '';
  let app: ReturnType<typeof createApp>;
  let owner: request.SuperAgentTest;
  let secondAdmin: request.SuperAgentTest;

  /** Run SQL as the database administrator, which bypasses row security. */
  function adminSql(statement: string): string {
    return execFileSync(
      psql,
      [adminUrl, '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement],
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']},
    ).trim();
  }

  /** Run SQL as the restricted runtime role. */
  function runtimeSql(statement: string): string {
    return execFileSync(
      psql,
      [runtimeUrl, '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement],
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']},
    ).trim();
  }

  function storedMinimum(): string {
    return adminSql(
      "SELECT setting_value::text FROM jawn_vita_efile_diy.product_settings WHERE setting_key = 'password_minimum_length'",
    );
  }

  function auditRows(): string[] {
    const output = adminSql(
      `SELECT user_id || '|' || (details_json->>'oldValue') || '|' || (details_json->>'newValue') FROM jawn_vita_efile_diy.audit_logs WHERE action = '${AUDIT_ACTION}' ORDER BY seq`,
    );
    return output === '' ? [] : output.split('\n');
  }

  /** Appoint and activate a new tenant administrator with `password`. */
  async function activateTenantAdmin(tenant: string, password: string) {
    const username = `${tenant}-admin`;
    const approvalReference = `${tenant}-approval-reference`;
    const approvalDigest = crypto
      .createHash('sha256')
      .update(`${tenant}:${username}:${approvalReference}`)
      .digest('hex');
    const appointment = await request(app)
      .post('/api/auth/authority/appointments')
      .set('X-VITA-Authority-Registrar-Key', 'operator-only-registrar-key')
      .send({
        tenantId: tenant,
        username,
        approvalReference,
        approvalDigest,
        appointedBy: 'irs-vita-registrar',
      });
    expect(appointment.status, JSON.stringify(appointment.body)).toBe(201);
    return request(app)
      .post('/api/auth/authority/invitations/activate')
      .send({invitation: appointment.body.appointment.invitation, password});
  }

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

    // The owner is the earliest-created active admin, so seed it first.
    const adminHash = await hashPassword('admin-password');
    const taxpayerHash = await hashPassword('short-pw!');
    adminSql(`
      INSERT INTO jawn_vita_efile_diy.users
        (id, username, password_hash, role, tenant_id, mfa_enrolled_at, created_at)
      VALUES
        ('owner-admin', 'owner-admin', '${adminHash}', 'admin', 'tenant-a', now(), '2020-01-01'),
        ('second-admin', 'second-admin', '${adminHash}', 'admin', 'tenant-b', now(), '2021-01-01'),
        ('legacy-taxpayer', 'legacy-taxpayer', '${taxpayerHash}', 'taxpayer', 'tenant-a', null, '2022-01-01')
    `);

    app = createApp({sessionCookieSecure: false});
    owner = await verifiedAdmin(
      app,
      psql,
      adminUrl,
      'owner-admin',
      'owner-admin',
      'tenant-a',
      'admin-password',
    );
    secondAdmin = await verifiedAdmin(
      app,
      psql,
      adminUrl,
      'second-admin',
      'second-admin',
      'tenant-b',
      'admin-password',
    );
  }, 120000);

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

  it('serves the default of 8 with no sign-in while no row exists', async () => {
    expect(storedMinimum()).toBe('');
    const response = await request(app).get('/api/auth/password-policy');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      minimumLength: 8,
      maximumLength: 128,
      defaultMinimumLength: 8,
      hardFloor: 6,
      ceiling: 64,
    });
  });

  it('lets only the earliest-created admin edit, and shows that to the card', async () => {
    const ownerView = await owner.get('/api/auth/password-policy/manage');
    const secondView = await secondAdmin.get(
      '/api/auth/password-policy/manage',
    );
    expect(ownerView.body.canEdit).toBe(true);
    expect(secondView.body.canEdit).toBe(false);

    const refused = await secondAdmin
      .put('/api/auth/password-policy')
      .send({minimumLength: 10});
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('NOT_PLATFORM_OWNER');
    expect(storedMinimum()).toBe('');
    expect(auditRows()).toEqual([]);
  });

  it('refuses a change with no sign-in', async () => {
    const response = await request(app)
      .put('/api/auth/password-policy')
      .send({minimumLength: 10});
    expect(response.status).toBe(401);
    expect(storedMinimum()).toBe('');
  });

  it('rejects values below the floor of 6 and above the ceiling of 64', async () => {
    for (const minimumLength of [5, 0, 65, 8.5, '10']) {
      const response = await owner
        .put('/api/auth/password-policy')
        .send({minimumLength});
      expect(response.status, String(minimumLength)).toBe(400);
      expect(response.body.error.code).toBe('INVALID_VALUE');
    }
    expect(storedMinimum()).toBe('');
  });

  it('saves the owner change, serves it to everyone, and audits old value, new value and actor', async () => {
    const response = await owner
      .put('/api/auth/password-policy')
      .send({minimumLength: 12});
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body).toMatchObject({
      minimumLength: 12,
      previousValue: 8,
      newValue: 12,
      changed: true,
    });
    expect(storedMinimum()).toBe('12');
    const publicView = await request(app).get('/api/auth/password-policy');
    expect(publicView.body.minimumLength).toBe(12);
    expect(auditRows()).toEqual(['owner-admin|8|12']);
  });

  it('applies the new minimum to new passwords only', async () => {
    const tooShort = await activateTenantAdmin('activation-a', 'k7Rq-m2Zp');
    expect(tooShort.status, JSON.stringify(tooShort.body)).toBe(400);
    expect(JSON.stringify(tooShort.body)).toContain('at least 12 characters');

    // Raise the minimum above every stored password: no existing user is locked out.
    const raise = await owner
      .put('/api/auth/password-policy')
      .send({minimumLength: 64});
    expect(raise.status).toBe(200);
    const login = await request(app)
      .post('/api/auth/login')
      .send({username: 'legacy-taxpayer', password: 'short-pw!'});
    expect(login.status, JSON.stringify(login.body)).toBe(200);

    const lowered = await owner
      .put('/api/auth/password-policy')
      .send({minimumLength: 6});
    expect(lowered.status).toBe(200);
    const atFloor = await activateTenantAdmin('activation-b', 'q7Zk-m');
    expect(atFloor.status, JSON.stringify(atFloor.body)).toBe(201);
    expect(auditRows()).toEqual([
      'owner-admin|8|12',
      'owner-admin|12|64',
      'owner-admin|64|6',
    ]);
  });

  it('keeps the range and the row-security gate in the database itself', () => {
    for (const bad of ['5', '65', '8.5', '"8"', 'null']) {
      expect(
        () =>
          adminSql(
            `INSERT INTO jawn_vita_efile_diy.product_settings (setting_key, setting_value) VALUES ('password_minimum_length', '${bad}') ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`,
          ),
        bad,
      ).toThrow();
    }
    expect(() =>
      adminSql(
        "INSERT INTO jawn_vita_efile_diy.product_settings (setting_key, setting_value) VALUES ('another_setting', '1')",
      ),
    ).toThrow();
    expect(storedMinimum()).toBe('6');

    // The runtime role sees no row until the product id is set, and cannot delete.
    expect(
      runtimeSql('SELECT count(*) FROM jawn_vita_efile_diy.product_settings'),
    ).toBe('0');
    expect(() =>
      runtimeSql('DELETE FROM jawn_vita_efile_diy.product_settings'),
    ).toThrow();
  });

  it('saves nothing when the audit entry cannot be written', async () => {
    adminSql(`
      CREATE FUNCTION jawn_vita_efile_diy.test_block_policy_audit() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit blocked for test'; END $$;
      CREATE TRIGGER test_block_policy_audit BEFORE INSERT ON jawn_vita_efile_diy.audit_logs
        FOR EACH ROW WHEN (NEW.action = '${AUDIT_ACTION}')
        EXECUTE FUNCTION jawn_vita_efile_diy.test_block_policy_audit();
    `);
    try {
      const response = await owner
        .put('/api/auth/password-policy')
        .send({minimumLength: 20});
      expect(response.status, JSON.stringify(response.body)).toBe(503);
      expect(response.body.error.code).toBe('AUDIT_FAILED');
      expect(storedMinimum()).toBe('6');
      expect(auditRows()).toHaveLength(3);
    } finally {
      adminSql(
        'DROP TRIGGER test_block_policy_audit ON jawn_vita_efile_diy.audit_logs; DROP FUNCTION jawn_vita_efile_diy.test_block_policy_audit();',
      );
    }
    const retry = await owner
      .put('/api/auth/password-policy')
      .send({minimumLength: 20});
    expect(retry.status).toBe(200);
    expect(storedMinimum()).toBe('20');
  });

  it('locks out an authority invitation after 5 failed weak-password attempts', async () => {
    const tenant = 'activation-lockout';
    const username = `${tenant}-admin`;
    const approvalReference = `${tenant}-approval-reference`;
    const approvalDigest = crypto
      .createHash('sha256')
      .update(`${tenant}:${username}:${approvalReference}`)
      .digest('hex');
    const appointment = await request(app)
      .post('/api/auth/authority/appointments')
      .set('X-VITA-Authority-Registrar-Key', 'operator-only-registrar-key')
      .send({
        tenantId: tenant,
        username,
        approvalReference,
        approvalDigest,
        appointedBy: 'irs-vita-registrar',
      });
    expect(appointment.status, JSON.stringify(appointment.body)).toBe(201);
    const invitation = appointment.body.appointment.invitation as string;

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const failed = await request(app)
        .post('/api/auth/authority/invitations/activate')
        .send({ invitation, password: 'short' });
      expect(failed.status, `attempt ${attempt}`).toBe(400);
      expect(failed.body.error.code).toBe('WEAK_PASSWORD');
    }

    const attempts = adminSql(
      `SELECT attempts FROM jawn_vita_efile_diy.vita_authority_invitations WHERE tenant_id = '${tenant}'`,
    );
    expect(attempts).toBe('5');

    const locked = await request(app)
      .post('/api/auth/authority/invitations/activate')
      .send({ invitation, password: 'Valid-Long-Enough-Password-2026!' });
    expect(locked.status, JSON.stringify(locked.body)).toBe(404);
    expect(locked.body.error.code).toBe('INVITATION_UNAVAILABLE');
  });
});
