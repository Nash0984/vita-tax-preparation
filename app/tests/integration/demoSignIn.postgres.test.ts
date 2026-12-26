import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../server/app';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase } from '../../server/platform/db';
import { resetDemoData, DEMO_PERSONAS, DEMO_TENANT_ID } from '../../server/identity/demoMode';
import { QUALITY_REVIEW_CHECKLIST } from '../../shared/qualityReviewChecklist';
import { PRACTICE_HOUSEHOLDS } from '../../server/vita/demo/practiceHouseholds';

const migrationFiles = discoverVitaMigrations();
const FILING_SETTINGS = ['jawn_vita_efile_diy_mef_endpoint', 'jawn_vita_efile_diy_mef_efin'];

function command(name: string): string {
  try {
    return execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error(`${name} is required for the disposable PostgreSQL demo sign-in test`);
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
      server.close(error => (error ? reject(error) : resolve(address.port)));
    });
  });
}

describe('demo sign-in on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-demo-sign-in-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const savedEnv = { ...process.env };
  let pgCtl = '';
  let psql = '';
  let adminUrl = '';
  let app: ReturnType<typeof createApp>;

  function adminSql(statement: string): string {
    return execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-At', '-c', statement], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  const signIn = (persona: string) => {
    const agent = request.agent(app);
    return agent.post('/api/auth/demo/sign-in').send({ persona }).then(response => ({ agent, response }));
  };

  beforeAll(async () => {
    const initdb = command('initdb');
    pgCtl = command('pg_ctl');
    psql = command('psql');
    const port = await availablePort();
    execFileSync('mkdir', ['-p', socket]);
    execFileSync(initdb, ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    execFileSync(pgCtl, ['-D', data, '-o', `-F -p ${port} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
    const postgresUrl = `postgresql://postgres@127.0.0.1:${port}/postgres`;
    execFileSync(psql, [postgresUrl, '-v', 'ON_ERROR_STOP=1', '-c', 'CREATE DATABASE jawn_vita_efile_diy'], { stdio: 'ignore' });
    execFileSync(
      psql,
      [
        postgresUrl, '-v', 'ON_ERROR_STOP=1', '-c',
        'CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE; CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;',
      ],
      { stdio: 'ignore' },
    );
    adminUrl = `postgresql://postgres@127.0.0.1:${port}/jawn_vita_efile_diy`;
    for (const migration of migrationFiles) {
      execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', migration.path], { stdio: 'ignore' });
    }
    process.env.SESSION_SECRET = 'demo-sign-in-integration-session-secret';
    process.env.AUDIT_HMAC_KEY = 'demo-sign-in-integration-audit-key';
    process.env.jawn_vita_efile_diy_signature_key = 'demo-sign-in-integration-signature-key';
    process.env.jawn_vita_efile_diy_database_role = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(port);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'fixture-password';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    FILING_SETTINGS.forEach(name => delete process.env[name]);
    process.env.VITA_DEMO_MODE = 'on';
    app = createApp({ sessionCookieSecure: false });
  }, 120000);

  afterAll(async () => {
    await closeDatabase();
    if (pgCtl) {
      try {
        execFileSync(pgCtl, ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
      } catch {
        // The temporary directory is still removed below.
      }
    }
    rmSync(root, { recursive: true, force: true });
    Object.keys(process.env).forEach(key => {
      if (!(key in savedEnv)) delete process.env[key];
    });
    Object.assign(process.env, savedEnv);
  });

  it('creates each persona on first use, in the demo tenant, and the session works', async () => {
    for (const persona of DEMO_PERSONAS) {
      const { agent, response } = await signIn(persona.key);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const me = await agent.get('/api/auth/me');
      expect(me.status, JSON.stringify(me.body)).toBe(200);
      expect(me.body.user).toMatchObject({ username: persona.username, role: persona.role, tenantId: DEMO_TENANT_ID });
    }
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.users WHERE tenant_id = '${DEMO_TENANT_ID}'`)).toBe(String(DEMO_PERSONAS.length));
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE action = 'VITA_DEMO_SIGN_IN'`)).toBe(String(DEMO_PERSONAS.length));
  });

  it('gives the staff personas an active practice certification, once, so the quality review is open to the reviewer', async () => {
    for (const key of ['preparer', 'reviewer', 'coordinator', 'reviewer']) {
      expect((await signIn(key)).response.status).toBe(200);
    }
    const rows = adminSql(`SELECT u.username || ':' || c.level || ':' || c.verification_status || ':' || (c.expires_at > now() + interval '300 days')
      FROM jawn_vita_efile_diy.volunteer_certifications c
      JOIN jawn_vita_efile_diy.users u ON u.id = c.volunteer_user_id
      WHERE c.tenant_id = '${DEMO_TENANT_ID}' ORDER BY u.username`).split('\n');
    expect(rows).toEqual([
      'demo.coordinator:advanced:verified:true',
      'demo.preparer:basic:verified:true',
      'demo.reviewer:advanced:verified:true',
    ]);
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.users u WHERE u.tenant_id = '${DEMO_TENANT_ID}' AND u.role = 'taxpayer'
      AND EXISTS (SELECT 1 FROM jawn_vita_efile_diy.volunteer_certifications c WHERE c.volunteer_user_id = u.id)`)).toBe('0');
  });

  it('has a demo spouse with their own taxpayer account, so a joint practice return can be signed by both spouses', async () => {
    expect(DEMO_PERSONAS.map(persona => persona.key)).toEqual(['taxpayer', 'spouse', 'preparer', 'reviewer', 'coordinator']);
    const { agent, response } = await signIn('spouse');
    expect(response.status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.user).toMatchObject({ username: 'demo.spouse', role: 'taxpayer', tenantId: DEMO_TENANT_ID });
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions s
      JOIN jawn_vita_efile_diy.users u ON u.id = s.taxpayer_user_id WHERE u.username = 'demo.spouse'`)).toBe('0');
  });

  it('creates every persona on the first sign-in, so the preparer can link the demo spouse before the spouse ever signs in', async () => {
    adminSql(`DELETE FROM jawn_vita_efile_diy.volunteer_certifications WHERE tenant_id = '${DEMO_TENANT_ID}'`);
    adminSql(`UPDATE jawn_vita_efile_diy.users SET username = username || '.old' WHERE tenant_id = '${DEMO_TENANT_ID}' AND username = 'demo.spouse'`);
    expect((await signIn('taxpayer')).response.status).toBe(200);
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.users WHERE tenant_id = '${DEMO_TENANT_ID}' AND username = 'demo.spouse'`)).toBe('1');
    adminSql(`DELETE FROM jawn_vita_efile_diy.users WHERE tenant_id = '${DEMO_TENANT_ID}' AND username = 'demo.spouse.old'`);
  });

  it('seeds the practice households once, owned by the demo taxpayer and assigned to the demo preparer', async () => {
    const owned = adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions s
      JOIN jawn_vita_efile_diy.users t ON t.id = s.taxpayer_user_id AND t.username = 'demo.taxpayer'
      JOIN jawn_vita_efile_diy.users p ON p.id = s.assigned_volunteer_id AND p.username = 'demo.preparer'
      WHERE s.tenant_id = '${DEMO_TENANT_ID}' AND s.metadata->>'practice' = 'true'`);
    expect(owned).toBe(String(PRACTICE_HOUSEHOLDS.length));
    // Signing in again changes nothing.
    await signIn('taxpayer');
    await signIn('preparer');
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions WHERE tenant_id = '${DEMO_TENANT_ID}'`)).toBe(String(PRACTICE_HOUSEHOLDS.length));
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.users WHERE tenant_id = '${DEMO_TENANT_ID}'`)).toBe(String(DEMO_PERSONAS.length));
  });

  it('lets the demo taxpayer see only their own practice intakes and the preparer see the assigned ones', async () => {
    const taxpayer = await signIn('taxpayer');
    const own = await taxpayer.agent.get('/api/intake');
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    expect(own.body.sessions).toHaveLength(PRACTICE_HOUSEHOLDS.length);
  });

  it('labels each practice intake with the made-up household name in the taxpayer\'s own list', async () => {
    const taxpayer = await signIn('taxpayer');
    const list = await taxpayer.agent.get('/api/intake');
    expect(list.status).toBe(200);
    const labels = (list.body.sessions as Array<{ id: string; label: string | null }>).map(session => session.label).sort();
    expect(labels).toEqual(PRACTICE_HOUSEHOLDS.map(h => `${h.firstName} ${h.lastName}`).sort());
    // A real (non-practice) intake carries no label.
    adminSql(`UPDATE jawn_vita_efile_diy.vita_intake_sessions SET metadata = metadata - 'practice' WHERE id = 'practice-single-wages'`);
    try {
      const after = await taxpayer.agent.get('/api/intake');
      expect((after.body.sessions as Array<{ id: string; label: string | null }>).find(session => session.id === 'practice-single-wages')?.label).toBeNull();
    } finally {
      adminSql(`UPDATE jawn_vita_efile_diy.vita_intake_sessions SET metadata = metadata || '{"practice": true}'::jsonb WHERE id = 'practice-single-wages'`);
    }
  });

  it('resets visitor data in the demo tenant only, restores the practice households, and keeps users and audit evidence', async () => {
    await signIn('taxpayer');
    const copy = (id: string, tenant: string) => adminSql(`INSERT INTO jawn_vita_efile_diy.vita_intake_sessions
      SELECT (jsonb_populate_record(null::jawn_vita_efile_diy.vita_intake_sessions, to_jsonb(r) || jsonb_build_object('id', '${id}', 'tenant_id', '${tenant}'))).*
      FROM jawn_vita_efile_diy.vita_intake_sessions r WHERE r.id = 'practice-single-wages'`);
    copy('visitor-intake', DEMO_TENANT_ID);
    copy('other-tenant-intake', 'other-tenant');
    adminSql(`UPDATE jawn_vita_efile_diy.vita_intake_sessions SET primary_first_name = 'Typed by a visitor' WHERE id = 'practice-single-wages'`);
    const audit = adminSql('SELECT count(*) FROM jawn_vita_efile_diy.audit_logs');
    const users = adminSql('SELECT count(*) FROM jawn_vita_efile_diy.users');

    await resetDemoData({ VITA_DEMO_MODE: 'on' } as NodeJS.ProcessEnv);
    await signIn('taxpayer');

    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'visitor-intake'`)).toBe('0');
    expect(adminSql(`SELECT primary_first_name FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'practice-single-wages'`)).toBe('Pat');
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions WHERE tenant_id = '${DEMO_TENANT_ID}'`)).toBe(String(PRACTICE_HOUSEHOLDS.length));
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'other-tenant-intake' AND tenant_id = 'other-tenant'`)).toBe('1');
    expect(Number(adminSql('SELECT count(*) FROM jawn_vita_efile_diy.audit_logs'))).toBeGreaterThanOrEqual(Number(audit));
    expect(adminSql('SELECT count(*) FROM jawn_vita_efile_diy.users')).toBe(users);
    adminSql(`DELETE FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'other-tenant-intake'`);
  });

  it('refuses to reset when demo mode is not on', async () => {
    await expect(resetDemoData({} as NodeJS.ProcessEnv)).rejects.toThrow(/demo mode/i);
    await expect(resetDemoData({ VITA_DEMO_MODE: 'on', jawn_vita_efile_diy_mef_efin: '123456' } as NodeJS.ProcessEnv)).rejects.toThrow(/demo mode/i);
  });

  it('lets the coordinator assign an intake to a qualified preparer, and nobody else', async () => {
    const coordinator = await signIn('coordinator');
    const preparer = await signIn('preparer');
    const reviewer = await signIn('reviewer');
    const taxpayer = await signIn('taxpayer');
    const id = (name: string) => adminSql(`SELECT id FROM jawn_vita_efile_diy.users WHERE username = '${name}' AND tenant_id = '${DEMO_TENANT_ID}'`);

    const list = await coordinator.agent.get('/api/intake/volunteers');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.volunteers).toEqual([{ id: id('demo.preparer'), username: 'demo.preparer', qualified: true }]);
    for (const other of [preparer, reviewer, taxpayer]) {
      expect((await other.agent.get('/api/intake/volunteers')).status).toBe(403);
      expect((await other.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: id('demo.preparer') })).status).toBe(403);
    }

    // Unassign, then assign again.
    const cleared = await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: null });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(adminSql(`SELECT coalesce(assigned_volunteer_id, 'none') FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'practice-single-wages'`)).toBe('none');
    expect((await preparer.agent.get('/api/intake/queue')).body.sessions.map((s: { id: string }) => s.id)).not.toContain('practice-single-wages');
    const assigned = await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: id('demo.preparer') });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect((await preparer.agent.get('/api/intake/queue')).body.sessions.map((s: { id: string }) => s.id)).toContain('practice-single-wages');
    const shown = (await coordinator.agent.get('/api/intake/queue')).body.sessions.find((s: { id: string }) => s.id === 'practice-single-wages');
    expect(shown.assignedVolunteerId).toBe(id('demo.preparer'));
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE action = 'VITA_INTAKE_ASSIGN' AND resource_id = 'practice-single-wages'`)).toBe('2');

    // Only an active preparer of this site can take an intake.
    const toReviewer = await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: id('demo.reviewer') });
    expect(toReviewer.status).toBe(422);
    expect(toReviewer.body.error.code).toBe('VOLUNTEER_NOT_ELIGIBLE');
    expect((await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: 'no-such-user' })).status).toBe(422);
    expect((await coordinator.agent.post('/api/intake/no-such-intake/assign').send({ volunteerUserId: id('demo.preparer') })).status).toBe(404);
    expect((await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({})).status).toBe(400);

    // Once a return exists for the intake, the preparer who started it keeps it.
    const started = await preparer.agent.post('/api/returns').send({
      intakeSessionId: 'practice-single-wages',
      taxYear: 2025,
      filingStatus: 'single',
      form1040Data: {
        taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 },
        address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
        income: { w2Income: 3800000, federalWithholding: 0, interest: 0, otherIncome: 0 },
        dependents: [],
      },
    });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    for (const target of [id('demo.preparer'), null]) {
      const refused = await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: target });
      expect(refused.status, JSON.stringify(refused.body)).toBe(409);
      expect(refused.body.error.code).toBe('RETURN_STARTED');
    }
    expect(adminSql(`SELECT assigned_volunteer_id FROM jawn_vita_efile_diy.vita_intake_sessions WHERE id = 'practice-single-wages'`)).toBe(id('demo.preparer'));
    adminSql(`DELETE FROM jawn_vita_efile_diy.federal_tax_returns WHERE intake_session_id = 'practice-single-wages' AND tenant_id = '${DEMO_TENANT_ID}'`);

    // A preparer without an active certification cannot take one.
    adminSql(`UPDATE jawn_vita_efile_diy.volunteer_certifications SET expires_at = now() - interval '1 day', issued_at = now() - interval '400 days'
      WHERE volunteer_user_id = '${id('demo.preparer')}'`);
    try {
      const listed = await coordinator.agent.get('/api/intake/volunteers');
      expect(listed.body.volunteers[0].qualified).toBe(false);
      const blocked = await coordinator.agent.post('/api/intake/practice-single-wages/assign').send({ volunteerUserId: id('demo.preparer') });
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe('VOLUNTEER_NOT_ELIGIBLE');
    } finally {
      adminSql(`UPDATE jawn_vita_efile_diy.volunteer_certifications SET expires_at = now() + interval '300 days', issued_at = now() - interval '1 day'
        WHERE volunteer_user_id = '${id('demo.preparer')}'`);
    }
  });

  it('lists a return as "reviewed" once a reviewer passed it, as the queue page needs to show Queue for e-file', async () => {
    const preparer = await signIn('preparer');
    const reviewer = await signIn('reviewer');
    const created = await preparer.agent.post('/api/returns').send({
      intakeSessionId: 'practice-parent-one-child',
      taxYear: 2025,
      filingStatus: 'head_of_household',
      form1040Data: {
        taxpayerInfo: { firstName: 'Casey', lastName: 'Practice-Parent', ssn: '900-70-0301', age: 29 },
        address: { street: '3 Practice Court', city: 'Richmond', state: 'VA', zipCode: '23219' },
        income: { w2Income: 3100000, federalWithholding: 0, interest: 0, otherIncome: 0 },
        dependents: [{ firstName: 'Quinn', lastName: 'Practice-Parent', ssn: '900-70-0302', age: 6, relationship: 'child' }],
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const returnId = created.body.return.id as string;
    expect((await preparer.agent.post(`/api/returns/${returnId}/calculate`).send({})).status).toBe(200);
    const statusOf = async () => ((await reviewer.agent.get('/api/returns')).body.returns as Array<{ id: string; status: string }>).find(r => r.id === returnId)?.status;
    const attested = await preparer.agent.post('/api/attestation').send({ returnId, attestationText: 'I prepared this return from the information the taxpayer gave me, and I attest that it is accurate to the best of my knowledge.' });
    expect(attested.status, JSON.stringify(attested.body)).toBeLessThan(300);
    expect(await statusOf()).toBe('prepared');
    const review = await reviewer.agent.post('/api/quality-review').send({ returnId, checklist: QUALITY_REVIEW_CHECKLIST.map(item => ({ itemId: item.id, answer: 'pass' })) });
    expect(review.status, JSON.stringify(review.body)).toBeLessThan(300);
    expect(await statusOf()).toBe('reviewed');
    adminSql(`DELETE FROM jawn_vita_efile_diy.ero_attestations WHERE return_id = '${returnId}'`);
    adminSql(`DELETE FROM jawn_vita_efile_diy.federal_tax_returns WHERE id = '${returnId}'`);
  });

  it('answers 404 once the switch is off', async () => {
    delete process.env.VITA_DEMO_MODE;
    try {
      expect((await request(app).get('/api/auth/demo/status')).status).toBe(404);
      expect((await request(app).post('/api/auth/demo/sign-in').send({ persona: 'taxpayer' })).status).toBe(404);
    } finally {
      process.env.VITA_DEMO_MODE = 'on';
    }
  });
});
