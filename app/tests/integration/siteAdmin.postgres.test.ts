import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../server/app';
import { hashPassword } from '../../server/identity/auth';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase } from '../../server/platform/db';
import { configureTestWebAuthn, verifiedAdmin, verifiedStaff } from './support/verifiedAdmin';

const migrationFiles = discoverVitaMigrations();

// Certifications have to be current today, whatever today is.
const dayFromToday = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const ISSUED_ON = dayFromToday(-30);
const EXPIRES_ON = dayFromToday(300);

function command(name: string): string {
  try {
    return execFileSync('sh', ['-c', `command -v ${name}`], {
      encoding: 'utf8',
    }).trim();
  } catch {
    throw new Error(
      `${name} is required for the disposable PostgreSQL site-administration integration test`,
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
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

describe('site administration with restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-site-admin-postgres-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  let pgCtl = '';
  let psql = '';
  let adminUrl = '';
  let runtimeUrl = '';
  let postgresUrl = '';
  let initialAdminStatuses: number[] = [];
  let initialAdminLoginStatus = 0;

  async function verifiedAdminAgent(app: ReturnType<typeof createApp>) {
    return verifiedAdmin(
      app,
      psql,
      adminUrl,
      'admin-a',
      'admin-a',
      'tenant-a',
      'admin-password',
    );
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
      { stdio: 'ignore' },
    );

    postgresUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    execFileSync(
      psql,
      [
        postgresUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'CREATE DATABASE jawn_vita_efile_diy',
      ],
      { stdio: 'ignore' },
    );
    // The one-time administrator setup from the README ("Database accounts").
    execFileSync(
      psql,
      [
        postgresUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;',
      ],
      { stdio: 'ignore' },
    );
    adminUrl = `postgresql://postgres@127.0.0.1:${port}/jawn_vita_efile_diy`;
    for (const migration of migrationFiles) {
      if (migration.id === '0003_vita_role_identifier_rename') {
        const legacyRoleHash = await hashPassword('legacy-role-migration-password');
        const legacyRoles = `
          INSERT INTO jawn_vita_efile_diy.users
            (id, username, password_hash, role, tenant_id)
          VALUES
            ('role-rename-preparer', 'role-rename-preparer', '${legacyRoleHash}', 'volunteer_preparer', 'role-migration-tenant'),
            ('role-rename-reviewer', 'role-rename-reviewer', '${legacyRoleHash}', 'quality_reviewer', 'role-migration-tenant'),
            ('role-rename-coordinator', 'role-rename-coordinator', '${legacyRoleHash}', 'site_coordinator', 'role-migration-tenant');
          INSERT INTO jawn_vita_efile_diy.vita_sponsors
            (id, tenant_id, name)
          VALUES
            ('role-migration-sponsor', 'role-migration-tenant', 'Role migration test sponsor');
          INSERT INTO jawn_vita_efile_diy.vita_sites
            (id, tenant_id, sponsor_id, name, address_line1, city, state, postal_code)
          VALUES
            ('role-migration-site', 'role-migration-tenant', 'role-migration-sponsor', 'Role migration test site', '1 Test Way', 'Testville', 'MD', '00000');
          INSERT INTO jawn_vita_efile_diy.volunteer_site_assignments
            (id, tenant_id, volunteer_user_id, site_id, role, starts_at)
          VALUES
            ('role-rename-assignment-preparer', 'role-migration-tenant', 'role-rename-preparer', 'role-migration-site', 'volunteer_preparer', now()),
            ('role-rename-assignment-reviewer', 'role-migration-tenant', 'role-rename-reviewer', 'role-migration-site', 'quality_reviewer', now()),
            ('role-rename-assignment-coordinator', 'role-migration-tenant', 'role-rename-coordinator', 'role-migration-site', 'site_coordinator', now());
        `;
        execFileSync(
          psql,
          [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', legacyRoles],
          { stdio: 'ignore' },
        );
      }
      if (migration.id === '0004_taxpayer_consent_details') {
        // A bare consent to use, as the API stored it before 0004, on a
        // return taxpayer-a owns, so the test below can revoke it.
        execFileSync(
          psql,
          [
            adminUrl,
            '-v',
            'ON_ERROR_STOP=1',
            '-c',
            `INSERT INTO jawn_vita_efile_diy.consent_records
               (id, tenant_id, return_id, user_id, consent_type, form_version)
             VALUES
               ('legacy-use-consent', 'tenant-a', 'consent-return-a', 'taxpayer-a', 'use', '2024')`,
          ],
          { stdio: 'ignore' },
        );
      }
      execFileSync(
        psql,
        [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', migration.path],
        {
          stdio: 'ignore',
        },
      );
    }

    process.env.SESSION_SECRET = 'site-admin-integration-session-secret';
    configureTestWebAuthn();
    process.env.AUDIT_HMAC_KEY = 'site-admin-integration-audit-key';
    process.env.jawn_vita_efile_diy_signature_key =
      'site-admin-integration-signature-key';
    process.env.jawn_vita_efile_diy_database_role =
      'jawn_vita_efile_diy_runtime';
    runtimeUrl =
      `postgresql://jawn_vita_efile_diy_runtime:fixture-password@127.0.0.1:${port}/jawn_vita_efile_diy`;
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(port);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    process.env.jawn_vita_efile_diy_authority_registrar_key =
      'operator-only-registrar-key';

    const bootstrapApp = createApp({ sessionCookieSecure: false });
    const approvalReference = 'irs-vita-tenant-appointment-001';
    const approvalDigest = crypto
      .createHash('sha256')
      .update(`bootstrap-tenant:first-admin:${approvalReference}`)
      .digest('hex');
    const initialAdminRequests = await Promise.all([
      request(bootstrapApp)
        .post('/api/auth/authority/appointments')
        .set('X-VITA-Authority-Registrar-Key', 'operator-only-registrar-key')
        .send({
          username: 'first-admin',
          tenantId: 'bootstrap-tenant',
          approvalReference,
          approvalDigest,
          appointedBy: 'irs-vita-registrar',
        }),
      request(bootstrapApp)
        .post('/api/auth/authority/appointments')
        .set('X-VITA-Authority-Registrar-Key', 'operator-only-registrar-key')
        .send({
          username: 'second-admin',
          tenantId: 'bootstrap-tenant',
          approvalReference: `${approvalReference}-2`,
          approvalDigest: crypto
            .createHash('sha256')
            .update(`bootstrap-tenant:second-admin:${approvalReference}-2`)
            .digest('hex'),
          appointedBy: 'irs-vita-registrar',
        }),
    ]);
    initialAdminStatuses = initialAdminRequests
      .map((response) => response.status)
      .sort();
    initialAdminLoginStatus = (
      await request(bootstrapApp).get('/api/auth/initial-admin/status')
    ).status;

    const adminHash = await hashPassword('admin-password');
    const preparerHash = await hashPassword('preparer-password');
    const seedSql = `
      SET search_path TO jawn_vita_efile_diy, pg_catalog;
      INSERT INTO users
        (id, username, password_hash, role, tenant_id, mfa_enrolled_at)
      VALUES
        ('admin-a', 'admin-a', '${adminHash}', 'admin', 'tenant-a', now()),
        ('preparer-a', 'preparer-a', '${preparerHash}', 'vita_preparer', 'tenant-a', null),
        ('reviewer-a', 'reviewer-a', '${preparerHash}', 'vita_quality_reviewer', 'tenant-a', null),
        ('reviewer-basic', 'reviewer-basic', '${preparerHash}', 'vita_quality_reviewer', 'tenant-a', null),
        ('admin-b', 'admin-b', '${adminHash}', 'admin', 'tenant-b', now()),
        ('taxpayer-a', 'taxpayer-a', '${preparerHash}', 'taxpayer', 'tenant-a', null);
      INSERT INTO federal_tax_returns
        (id, tenant_id, taxpayer_user_id, tax_year, efile_status, retry_count, is_amended, created_at, updated_at)
      VALUES ('consent-return-a', 'tenant-a', 'taxpayer-a', 2025, 'draft', 0, false, now(), now());
      INSERT INTO vita_sponsors
        (id, tenant_id, name)
      VALUES ('sponsor-b', 'tenant-b', 'Other tenant sponsor');
      INSERT INTO vita_intake_sessions
        (id, tenant_id, workflow_state, primary_first_name, primary_last_name, updated_at)
      VALUES
        ('queue-a', 'tenant-a', 'review_ready_for_qr', 'Private', 'Taxpayer', now() - interval '20 minutes'),
        ('queue-b', 'tenant-b', 'review_ready_for_qr', 'Other', 'Tenant', now() - interval '1 hour');
      INSERT INTO efile_transmissions
        (id, tenant_id, return_id, status, created_at)
      VALUES
        ('accepted-a', 'tenant-a', 'return-a', 'accepted', now()),
        ('rejected-a', 'tenant-a', 'return-b', 'rejected', now()),
        ('accepted-b', 'tenant-b', 'return-c', 'accepted', now());
      INSERT INTO ero_attestations
        (id, tenant_id, return_id, preparer_user_id, attested_at, reviewed_at)
      VALUES
        ('review-a', 'tenant-a', 'return-a', 'preparer-a', now() - interval '10 minutes', now()),
        ('review-b', 'tenant-b', 'return-c', 'preparer-b', now() - interval '30 minutes', now());
    `;
    execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-c', seedSql], {
      stdio: 'ignore',
    });
  }, 60_000);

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
    rmSync(root, { recursive: true, force: true });
    delete process.env.JAWN_VITA_EFILE_DIY_DB_HOST;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_PORT;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_NAME;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_USER;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD;
    delete process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE;
    delete process.env.jawn_vita_efile_diy_database_role;
    delete process.env.jawn_vita_efile_diy_authority_registrar_key;
  });

  it('creates exactly one first administrator and permits login', () => {
    expect(initialAdminStatuses).toEqual([201, 409]);
    expect(initialAdminLoginStatus).toBe(410);
  });

  it('renames existing role and assignment rows and invalidates renamed user sessions', () => {
    const users = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT id || ':' || role || ':' || session_version
         FROM jawn_vita_efile_diy.users
         WHERE id LIKE 'role-rename-%'
         ORDER BY id`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(users.split('\n')).toEqual([
      'role-rename-coordinator:vita_site_coordinator:1',
      'role-rename-preparer:vita_preparer:1',
      'role-rename-reviewer:vita_quality_reviewer:1',
    ]);

    const assignments = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT id || ':' || role || ':' || tenant_id || ':' || status
         FROM jawn_vita_efile_diy.volunteer_site_assignments
         WHERE id LIKE 'role-rename-assignment-%'
         ORDER BY id`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(assignments.split('\n')).toEqual([
      'role-rename-assignment-coordinator:vita_site_coordinator:role-migration-tenant:active',
      'role-rename-assignment-preparer:vita_preparer:role-migration-tenant:active',
      'role-rename-assignment-reviewer:vita_quality_reviewer:role-migration-tenant:active',
    ]);

    expect(() =>
      execFileSync(
        psql,
        [
          adminUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `INSERT INTO jawn_vita_efile_diy.volunteer_site_assignments
             (id, tenant_id, volunteer_user_id, site_id, role, starts_at)
           VALUES
             ('role-rename-rejected', 'role-migration-tenant', 'role-rename-preparer', 'role-migration-site', 'volunteer_preparer', now())`,
        ],
        { stdio: 'ignore' },
      ),
    ).toThrow();
  });

  const consentColumns =
    '(id, tenant_id, return_id, user_id, consent_type, form_version, preparer_name, purpose, recipient_name, information_covered, expires_at, signed_name, copy_given_at)';
  function insertConsent(values: string): void {
    execFileSync(
      psql,
      [
        adminUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `INSERT INTO jawn_vita_efile_diy.consent_records ${consentColumns} VALUES ${values}`,
      ],
      { stdio: 'ignore' },
    );
  }

  it('adds IRC 7216 consent details to an existing database and keeps older rows', () => {
    const legacy = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT consent_type || ':' || coalesce(preparer_name, 'null') || ':' || coalesce(expires_at::text, 'null')
           FROM jawn_vita_efile_diy.consent_records WHERE id = 'legacy-use-consent'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(legacy).toBe('use:null:null');

    const later = "now() + interval '1 year'";
    // Bare use, use without a typed name, disclosure without a recipient,
    // use naming a recipient, and an end date before signing are refused.
    for (const values of [
      `('bare-use', 'tenant-a', 'r', 'u', 'use', 'v', null, null, null, null, null, null, null)`,
      `('no-name', 'tenant-a', 'r', 'u', 'use', 'v', 'Site', 'Purpose', null, 'Income', ${later}, '  ', now())`,
      `('no-recipient', 'tenant-a', 'r', 'u', 'disclosure', 'v', 'Site', 'Purpose', null, 'Income', ${later}, 'Name', now())`,
      `('use-recipient', 'tenant-a', 'r', 'u', 'use', 'v', 'Site', 'Purpose', 'Office', 'Income', ${later}, 'Name', now())`,
      `('past-end', 'tenant-a', 'r', 'u', 'use', 'v', 'Site', 'Purpose', null, 'Income', now() - interval '1 day', 'Name', now())`,
    ]) {
      expect(() => insertConsent(values), values).toThrow();
    }
    insertConsent(
      `('full-use', 'tenant-a', 'r', 'u', 'use', 'v', 'Site', 'Purpose', null, 'Income', ${later}, 'Name', now()),
       ('full-disclose', 'tenant-a', 'r', 'u', 'disclosure', 'v', 'Site', 'Purpose', 'Office', 'Income', ${later}, 'Name', now()),
       ('efile-bare', 'tenant-a', 'r', 'u', 'irs_efile', 'v', null, null, null, null, null, null, null)`,
    );
    const checks = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT conname || ':' || convalidated FROM pg_constraint
          WHERE conrelid = 'jawn_vita_efile_diy.consent_records'::regclass AND contype = 'c'
          ORDER BY conname`,
      ],
      { encoding: 'utf8' },
    ).trim();
    // Pre-0004 rows meet the checks, so the migration validates them.
    expect(checks.split('\n')).toEqual([
      'consent_records_disclosure_recipient:true',
      'consent_records_recipient_only_on_disclosure:true',
      'consent_records_taxpayer_consent_details:true',
    ]);
  });

  it('applies every migration, 0004 included, to a fresh database', () => {
    execFileSync(
      psql,
      [
        postgresUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'CREATE DATABASE jawn_vita_efile_diy_fresh',
      ],
      { stdio: 'ignore' },
    );
    const freshUrl = postgresUrl.replace(
      /\/postgres$/,
      '/jawn_vita_efile_diy_fresh',
    );
    for (const migration of migrationFiles) {
      execFileSync(
        psql,
        [freshUrl, '-v', 'ON_ERROR_STOP=1', '-f', migration.path],
        {
          stdio: 'ignore',
        },
      );
    }
    const columns = execFileSync(
      psql,
      [
        freshUrl,
        '-At',
        '-c',
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'jawn_vita_efile_diy' AND table_name = 'consent_records'
            AND column_name IN ('preparer_name','purpose','recipient_name','information_covered','expires_at','signed_name','copy_given_at')
          ORDER BY column_name`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(columns.split('\n')).toEqual([
      'copy_given_at',
      'expires_at',
      'information_covered',
      'preparer_name',
      'purpose',
      'recipient_name',
      'signed_name',
    ]);
    expect(() =>
      execFileSync(
        psql,
        [
          freshUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `INSERT INTO jawn_vita_efile_diy.consent_records (id, tenant_id, consent_type, form_version)
           VALUES ('fresh-bare-use', 'tenant-a', 'use', 'v')`,
        ],
        { stdio: 'ignore' },
      ),
    ).toThrow();
  });

  it('stores and revokes a taxpayer consent to use through the runtime role', async () => {
    const app = createApp({ sessionCookieSecure: false });
    const taxpayer = request.agent(app);
    expect(
      (
        await taxpayer
          .post('/api/auth/login')
          .send({ username: 'taxpayer-a', password: 'preparer-password' })
      ).status,
    ).toBe(200);
    const created = await taxpayer.post('/api/consent/use').send({
      returnId: 'consent-return-a',
      preparerName: 'Eastside VITA Site',
      purpose: 'Check for other benefits',
      informationCovered: 'Household size and total income',
      signedName: 'Pat Taxpayer',
      agreed: true,
    });
    expect(created.status).toBe(201);
    const id = created.body.consent.id as string;
    const revoked = await taxpayer.post(`/api/consent/${id}/revoke`);
    expect(revoked.status).toBe(200);
    const stored = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT signed_name || ':' || (expires_at > granted_at + interval '364 days') || ':' || (revoked_at IS NOT NULL)
           FROM jawn_vita_efile_diy.consent_records WHERE id = '${id}'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(stored).toBe('Pat Taxpayer:true:true');
    const audits = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT action FROM jawn_vita_efile_diy.audit_logs
          WHERE tenant_id = 'tenant-a' AND action IN ('VITA_CONSENT_CAPTURED','VITA_CONSENT_REVOKED')
          ORDER BY seq`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(audits.split('\n')).toEqual([
      'VITA_CONSENT_CAPTURED',
      'VITA_CONSENT_REVOKED',
    ]);
  });

  it('lists and revokes a consent stored before 0004 through the runtime role', async () => {
    const app = createApp({ sessionCookieSecure: false });
    const taxpayer = request.agent(app);
    await taxpayer
      .post('/api/auth/login')
      .send({ username: 'taxpayer-a', password: 'preparer-password' });
    const list = await taxpayer
      .get('/api/consent')
      .query({ returnId: 'consent-return-a' });
    expect(list.status).toBe(200);
    const legacy = list.body.consents.find(
      (c: { id: string }) => c.id === 'legacy-use-consent',
    );
    // No end date was stored: one year after signing (301.7216-3(b)(5)).
    const end = new Date(legacy.signedAt);
    end.setUTCFullYear(end.getUTCFullYear() + 1);
    expect(legacy).toMatchObject({
      consentType: 'use',
      purpose: null,
      expiresAt: end.toISOString(),
      revokedAt: null,
    });
    const revoked = await taxpayer.post(
      '/api/consent/legacy-use-consent/revoke',
    );
    expect(revoked.status).toBe(200);
    const stored = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT (revoked_at IS NOT NULL) || ':' || coalesce(expires_at::text, 'null')
           FROM jawn_vita_efile_diy.consent_records WHERE id = 'legacy-use-consent'`,
      ],
      { encoding: 'utf8' },
    ).trim();
    expect(stored).toBe('true:null');
  });

  it('serves tenant-local operational metrics to an administrator', async () => {
    const app = createApp({ sessionCookieSecure: false });
    const agent = await verifiedAdminAgent(app);

    const response = await agent.get('/api/admin/site/dashboard');
    expect(response.status).toBe(200);
    expect(response.body.volunteers.volunteers).toHaveLength(3);
    expect(response.body.volunteers.volunteers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'preparer-a' }),
        expect.objectContaining({ name: 'reviewer-a' }),
        expect.objectContaining({ name: 'reviewer-basic' }),
      ]),
    );
    expect(response.body.pendingQr.items).toEqual([
      expect.objectContaining({
        id: 'queue-a',
        status: 'review_ready_for_qr',
      }),
    ]);
    expect(JSON.stringify(response.body)).not.toContain('Private');
    expect(JSON.stringify(response.body)).not.toContain('queue-b');
    expect(response.body.throughput7).toMatchObject({
      acceptedCount: 1,
      rejectedCount: 1,
      acceptanceRatePct: 50,
      reviewedCount: 1,
      averageReviewSeconds: 600,
    });
  });

  it('denies preparers and unauthenticated callers', async () => {
    const app = createApp({ sessionCookieSecure: false });
    // A preparer password alone does not sign in.
    const passwordOnly = request.agent(app);
    const login = await passwordOnly
      .post('/api/auth/login')
      .send({ username: 'preparer-a', password: 'preparer-password' });
    expect(login.status).toBe(401);
    expect(['MFA_REQUIRED', 'MFA_ENROLLMENT_REQUIRED']).toContain(login.body.error.code);
    expect((await passwordOnly.get('/api/admin/site/dashboard')).status).toBe(401);
    // With a verified passkey the preparer is signed in but still not an admin.
    const preparer = await verifiedStaff(
      app, psql, adminUrl, 'preparer-a', 'preparer-a', 'tenant-a', 'vita_preparer', 'preparer-password',
    );
    expect((await preparer.get('/api/admin/site/dashboard')).status).toBe(403);
    expect((await request(app).get('/api/admin/site/dashboard')).status).toBe(
      401,
    );
  });

  it('persists cross-tenant denial evidence after rolling back the request', async () => {
    const app = createApp({ sessionCookieSecure: false });
    const admin = await verifiedAdminAgent(app);

    const denied = await admin.get('/api/intake/queue-b');
    expect(denied.status).toBe(404);

    const count = Number(
      execFileSync(
        psql,
        [
          adminUrl,
          '-At',
          '-c',
          `SELECT count(*) FROM jawn_vita_efile_diy.audit_logs
           WHERE tenant_id = 'tenant-a'
             AND action = 'VITA_INTAKE_ACCESS_DENIED'
             AND resource_id = 'queue-b'
             AND outcome = 'denied'`,
        ],
        { encoding: 'utf8' },
      ).trim(),
    );
    expect(count).toBe(1);
  });

  it('does not elevate a privileged session during password login', async () => {
    execFileSync(
      psql,
      [
        adminUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'REVOKE INSERT ON jawn_vita_efile_diy.audit_logs FROM jawn_vita_efile_diy_runtime',
      ],
      { stdio: 'ignore' },
    );
    try {
      const app = createApp({ sessionCookieSecure: false });
      const agent = request.agent(app);
      const login = await agent
        .post('/api/auth/login')
        .send({ username: 'admin-a', password: 'admin-password' });
      expect(login.status).toBe(401);
      expect(login.body.error.code).toBe('MFA_REQUIRED');
      expect((await agent.get('/api/auth/me')).status).toBe(401);
    } finally {
      execFileSync(
        psql,
        [
          adminUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          'GRANT INSERT ON jawn_vita_efile_diy.audit_logs TO jawn_vita_efile_diy_runtime',
        ],
        { stdio: 'ignore' },
      );
    }
  });

  it('manages tenant-local sites, certifications, hours, assignments, capacity, and audit evidence', async () => {
    const app = createApp({ sessionCookieSecure: false });
    const admin = await verifiedAdminAgent(app);

    const sponsor = await admin.post('/api/admin/sponsors').send({
      name: 'Community Action Sponsor',
      contactName: 'Site Operations',
      contactEmail: 'operations@example.test',
      active: true,
    });
    expect(sponsor.status).toBe(201);
    const duplicateSponsor = await admin.post('/api/admin/sponsors').send({
      name: 'Community Action Sponsor',
      active: true,
    });
    expect(duplicateSponsor.status).toBe(409);
    expect(duplicateSponsor.body.error.code).toBe('CONFLICT');

    const site = await admin.post('/api/admin/sites').send({
      sponsorId: sponsor.body.id,
      name: 'North Library VITA',
      addressLine1: '100 Main Street',
      city: 'Baltimore',
      state: 'MD',
      postalCode: '21201',
      appointmentCapacity: 12,
      concurrentCapacity: 1,
      active: true,
    });
    expect(site.status).toBe(201);

    const crossTenant = await admin
      .patch('/api/admin/sponsors/sponsor-b')
      .send({
        name: 'Not allowed',
      });
    expect(crossTenant.status).toBe(404);

    const unverified = await admin.post('/api/admin/certifications').send({
      volunteerUserId: 'preparer-a',
      level: 'advanced',
      certificationNumber: 'CERT-A-2026',
      issuedAt: ISSUED_ON,
      expiresAt: EXPIRES_ON,
      verificationStatus: 'pending',
    });
    expect(unverified.status).toBe(201);
    expect(
      (
        await admin.post('/api/admin/certifications').send({
          volunteerUserId: 'preparer-a',
          level: 'site_coordinator',
          certificationNumber: 'INVALID-CERT-LEVEL',
          issuedAt: ISSUED_ON,
          expiresAt: EXPIRES_ON,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin.post('/api/admin/assignments').send({
          volunteerUserId: 'preparer-a',
          siteId: site.body.id,
          role: 'vita_preparer',
          startsAt: '2026-09-01',
          weeklyCapacityHours: 12,
        })
      ).status,
    ).toBe(409);

    expect(
      (
        await admin
          .patch(`/api/admin/certifications/${unverified.body.id}`)
          .send({
            verificationStatus: 'verified',
          })
      ).status,
    ).toBe(200);
    expect(
      (
        await admin
          .patch(`/api/admin/certifications/${unverified.body.id}`)
          .send({
            volunteerUserId: 'admin-a',
          })
      ).status,
    ).toBe(404);
    const assignment = await admin.post('/api/admin/assignments').send({
      volunteerUserId: 'preparer-a',
      siteId: site.body.id,
      role: 'vita_preparer',
      startsAt: '2026-09-01',
      weeklyCapacityHours: 12,
    });
    expect(assignment.status).toBe(201);
    const blockedCertificationRejection = await admin
      .patch(`/api/admin/certifications/${unverified.body.id}`)
      .send({ verificationStatus: 'rejected' });
    expect(blockedCertificationRejection.status).toBe(409);
    expect(blockedCertificationRejection.body.error.message).toContain(
      'supports an active assignment',
    );
    expect(
      (await admin.delete(`/api/admin/certifications/${unverified.body.id}`))
        .status,
    ).toBe(409);
    const roleMismatch = await admin.post('/api/admin/assignments').send({
      volunteerUserId: 'preparer-a',
      siteId: site.body.id,
      role: 'vita_quality_reviewer',
      startsAt: '2026-09-01',
      weeklyCapacityHours: 8,
    });
    expect(roleMismatch.status).toBe(409);
    expect(roleMismatch.body.error.message).toContain('role does not qualify');

    const basicReviewerCertification = await admin
      .post('/api/admin/certifications')
      .send({
        volunteerUserId: 'reviewer-basic',
        level: 'basic',
        certificationNumber: 'CERT-BASIC-QR-2026',
        issuedAt: ISSUED_ON,
        expiresAt: EXPIRES_ON,
        verificationStatus: 'verified',
      });
    expect(basicReviewerCertification.status).toBe(201);
    const basicReviewerAssignment = await admin
      .post('/api/admin/assignments')
      .send({
        volunteerUserId: 'reviewer-basic',
        siteId: site.body.id,
        role: 'vita_quality_reviewer',
        startsAt: '2026-09-01',
        weeklyCapacityHours: 8,
      });
    expect(basicReviewerAssignment.status).toBe(409);
    expect(basicReviewerAssignment.body.error.message).toContain(
      'advanced certification',
    );

    const reviewerCertification = await admin
      .post('/api/admin/certifications')
      .send({
        volunteerUserId: 'reviewer-a',
        level: 'advanced',
        certificationNumber: 'CERT-QR-2026',
        issuedAt: ISSUED_ON,
        expiresAt: EXPIRES_ON,
        verificationStatus: 'verified',
      });
    expect(reviewerCertification.status).toBe(201);
    expect(reviewerCertification.body.verifiedByUserId).toBe('admin-a');
    const qualifiedDashboard = await admin.get('/api/admin/site/dashboard');
    expect(qualifiedDashboard.status).toBe(200);
    expect(qualifiedDashboard.body.volunteers.volunteers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'reviewer-a',
          certLevel: 'advanced',
          canPerformQr: true,
          ptin: 'CERT-QR-2026',
        }),
        expect.objectContaining({
          id: 'reviewer-basic',
          certLevel: 'basic',
          canPerformQr: false,
        }),
      ]),
    );
    expect(
      (
        await admin.post('/api/admin/assignments').send({
          volunteerUserId: 'reviewer-a',
          siteId: site.body.id,
          role: 'vita_quality_reviewer',
          startsAt: '2026-09-01',
          weeklyCapacityHours: 8,
        })
      ).status,
    ).toBe(409);

    const overflowSiteA = await admin.post('/api/admin/sites').send({
      sponsorId: sponsor.body.id,
      name: 'East Library VITA',
      addressLine1: '200 Main Street',
      city: 'Baltimore',
      state: 'MD',
      postalCode: '21201',
      appointmentCapacity: 12,
      concurrentCapacity: 2,
      active: true,
    });
    const overflowSiteB = await admin.post('/api/admin/sites').send({
      sponsorId: sponsor.body.id,
      name: 'West Library VITA',
      addressLine1: '300 Main Street',
      city: 'Baltimore',
      state: 'MD',
      postalCode: '21201',
      appointmentCapacity: 12,
      concurrentCapacity: 2,
      active: true,
    });
    expect(overflowSiteA.status).toBe(201);
    expect(overflowSiteB.status).toBe(201);
    const concurrentCapacityResults = await Promise.all([
      admin.post('/api/admin/assignments').send({
        volunteerUserId: 'preparer-a',
        siteId: overflowSiteA.body.id,
        role: 'vita_preparer',
        startsAt: '2026-09-01',
        weeklyCapacityHours: 100,
      }),
      admin.post('/api/admin/assignments').send({
        volunteerUserId: 'preparer-a',
        siteId: overflowSiteB.body.id,
        role: 'vita_preparer',
        startsAt: '2026-09-01',
        weeklyCapacityHours: 100,
      }),
    ]);
    expect(
      concurrentCapacityResults.map((result) => result.status).sort(),
    ).toEqual([201, 409]);
    const occupiedOverflowSite = concurrentCapacityResults.find(
      (result) => result.status === 201,
    )!.body.siteId;
    const capacityEditRace = await Promise.all([
      admin.patch(`/api/admin/sites/${occupiedOverflowSite}`).send({
        concurrentCapacity: 1,
      }),
      admin.post('/api/admin/assignments').send({
        volunteerUserId: 'reviewer-a',
        siteId: occupiedOverflowSite,
        role: 'vita_quality_reviewer',
        startsAt: '2026-09-01',
        weeklyCapacityHours: 8,
      }),
    ]);
    expect(
      capacityEditRace.filter((result) => result.status === 409),
    ).toHaveLength(1);
    expect(
      capacityEditRace.filter(
        (result) => result.status >= 200 && result.status < 300,
      ),
    ).toHaveLength(1);

    const hours = await admin.post('/api/admin/site-hours').send({
      siteId: site.body.id,
      weekday: 1,
      openTime: '09:00',
      closeTime: '17:00',
      closed: false,
    });
    expect(hours.status).toBe(201);
    expect(
      (
        await admin.patch(`/api/admin/site-hours/${hours.body.id}`).send({
          openTime: '10:00',
          closeTime: '18:00',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await admin.patch(`/api/admin/site-hours/${hours.body.id}`).send({
          siteId: 'site-from-another-tenant',
        })
      ).status,
    ).toBe(404);

    execFileSync(
      psql,
      [
        adminUrl,
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        `UPDATE jawn_vita_efile_diy.volunteer_certifications
         SET issued_at = now() - interval '2 days',
             expires_at = now() - interval '1 day'
         WHERE id = '${unverified.body.id}'`,
      ],
      { stdio: 'ignore' },
    );
    const operations = await admin.get('/api/admin/site/operations');
    expect(operations.status).toBe(200);
    expect(operations.body.sponsors).toEqual([
      expect.objectContaining({ id: sponsor.body.id }),
    ]);
    expect(operations.body.sites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: site.body.id, concurrentCapacity: 1 }),
      ]),
    );
    expect(operations.body.assignments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: assignment.body.id,
          effectiveStatus: 'inactive_unqualified',
        }),
      ]),
    );
    expect(JSON.stringify(operations.body)).not.toContain('sponsor-b');

    const auditCount = Number(
      execFileSync(
        psql,
        [
          adminUrl,
          '-At',
          '-c',
          `SELECT count(*) FROM jawn_vita_efile_diy.audit_logs
         WHERE tenant_id = 'tenant-a'
           AND action IN ('vita_sponsor.created','vita_site.created',
             'volunteer_certification.created','volunteer_certification.updated',
             'volunteer_site_assignment.created','vita_site_hours.created')`,
        ],
        { encoding: 'utf8' },
      ).trim(),
    );
    expect(auditCount).toBeGreaterThanOrEqual(6);
    const failureAuditStatuses = execFileSync(
      psql,
      [
        adminUrl,
        '-At',
        '-c',
        `SELECT DISTINCT details_json->>'status'
         FROM jawn_vita_efile_diy.audit_logs
         WHERE tenant_id = 'tenant-a'
           AND action = 'vita_site_operation.failed'
         ORDER BY 1`,
      ],
      { encoding: 'utf8' },
    )
      .trim()
      .split('\n');
    expect(failureAuditStatuses).toEqual(
      expect.arrayContaining(['400', '404', '409', '500']),
    );
    expect(() =>
      execFileSync(
        psql,
        [
          runtimeUrl,
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `BEGIN;
           SELECT set_config('app.tenant_id', 'tenant-a', true);
           UPDATE jawn_vita_efile_diy.audit_logs
             SET action = 'tampered'
             WHERE tenant_id = 'tenant-a';
           COMMIT;`,
        ],
        { stdio: 'ignore' },
      ),
    ).toThrow();

    expect(
      (
        await admin.patch(`/api/admin/assignments/${assignment.body.id}`).send({
          status: 'ended',
          endsAt: '2026-12-31',
        })
      ).status,
    ).toBe(200);
    expect(
      (await admin.delete(`/api/admin/sites/${site.body.id}`)).status,
    ).toBe(409);
    expect(
      (await admin.delete(`/api/admin/site-hours/${hours.body.id}`)).status,
    ).toBe(204);
    expect(
      (await admin.delete(`/api/admin/assignments/${assignment.body.id}`))
        .status,
    ).toBe(204);
  });
});
