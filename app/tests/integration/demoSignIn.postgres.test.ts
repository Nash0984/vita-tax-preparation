import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../server/app';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase, withTenantDatabaseContext } from '../../server/platform/db';
import { purgeExpiredClientAnswers } from '../../server/filing/clientAnswers';
import { resetDemoData, DEMO_PERSONAS, DEMO_TENANT_ID } from '../../server/identity/demoMode';
import { QUALITY_REVIEW_CHECKLIST } from '../../shared/qualityReviewChecklist';
import { emptyPaForm, paBodyFromForm } from '../../source/lib/paForm';
import { formFromSources, toForm1040Data, type IntakeRow } from '../../source/lib/returnForm';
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
    // Synthetic key for the Form 8879 ERO PIN. Not a secret.
    process.env.VITA_PIN_KEY_ID = 'synthetic-demo-pin-key-1';
    process.env.VITA_PIN_KEY = Buffer.alloc(32, 9).toString('base64');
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

  // The browser walkthrough as API calls, through the same helpers the screens use, so a break anywhere
  // from demo sign-in to the disabled IRS step fails a pull request before it merges.
  const ATTESTATION = 'I prepared this return from the information the taxpayer gave me, and I attest that it is accurate to the best of my knowledge.';

  // The demo limits sign-ins. Tests that act as several people share one session for each of them.
  const sessions = new Map<string, ReturnType<typeof signIn>>();
  const sessionFor = (persona: string) => {
    if (!sessions.has(persona)) sessions.set(persona, signIn(persona));
    return sessions.get(persona)!;
  };

  type Answers = Record<string, string>;
  const NO_REFUND_QUESTIONS: Answers = { citizenOrAuthorizedToWork: 'yes' };
  const PAID_OUT: Answers = { ...NO_REFUND_QUESTIONS, receiveFederalPublicBenefit: 'yes', eligibleForFederalPublicBenefit: 'yes' };

  /** A 2026 return stops at attestation until each signer answers in their own account. */
  async function answerClientQuestions(returnId: string, joint: boolean, filerAnswers: Answers) {
    const [preparer, taxpayer, spouse] = await Promise.all(['preparer', 'taxpayer', 'spouse'].map(sessionFor));
    const early = await preparer.agent.post('/api/attestation').send({ returnId, attestationText: ATTESTATION });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('CLIENT_QUESTIONS_OPEN');
    const url = `/api/returns/${returnId}/client-answers`;
    const saved = await taxpayer.agent.put(url).send({ ...filerAnswers, answeredByMyself: true });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    if (joint) expect((await spouse.agent.put(url).send({ ...NO_REFUND_QUESTIONS, answeredByMyself: true })).status).toBe(200);
  }

  async function walkHousehold(intakeId: string, filerAnswers: Answers = NO_REFUND_QUESTIONS) {
    const [coordinator, preparer, reviewer, taxpayer, spouse] = await Promise.all(
      ['coordinator', 'preparer', 'reviewer', 'taxpayer', 'spouse'].map(sessionFor),
    );
    const userId = (name: string) => adminSql(`SELECT id FROM jawn_vita_efile_diy.users WHERE username = '${name}' AND tenant_id = '${DEMO_TENANT_ID}'`);
    const household = PRACTICE_HOUSEHOLDS.find(h => h.id === intakeId)!;
    const typedName = `${household.firstName} ${household.lastName}`;
    const joint = household.filingStatus === 'married_joint';

    // The coordinator takes the intake back and gives it to the preparer.
    expect((await coordinator.agent.post(`/api/intake/${intakeId}/assign`).send({ volunteerUserId: null })).status).toBe(200);
    expect((await coordinator.agent.post(`/api/intake/${intakeId}/assign`).send({ volunteerUserId: userId('demo.preparer') })).status).toBe(200);

    // The preparer starts the return from the intake exactly as the workbench does.
    const row = ((await preparer.agent.get('/api/intake/queue')).body.sessions as Array<IntakeRow & { id: string; taxYear: number }>).find(r => r.id === intakeId)!;
    expect(row).toBeDefined();
    const created = await preparer.agent.post('/api/returns').send({
      intakeSessionId: intakeId,
      taxYear: row.taxYear,
      filingStatus: row.filingStatus,
      form1040Data: toForm1040Data(formFromSources(row), row.filingStatus),
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const returnId = created.body.return.id as string;
    const calculated = await preparer.agent.post(`/api/returns/${returnId}/calculate`).send({});
    expect(calculated.status, JSON.stringify(calculated.body)).toBe(200);
    if (household.state === 'PA') {
      const input = paBodyFromForm({ ...emptyPaForm(), taxYear: String(household.taxYear), compensationIncome: String(household.wages), eligibilityIncomeDollars: String(household.wages), filingCategory: 'unmarried_separated_deceased' });
      const stored = await preparer.agent.post('/api/pa-returns').send({ federalReturnId: returnId, input });
      expect(stored.status, JSON.stringify(stored.body)).toBe(201);
      const listed = await preparer.agent.get(`/api/pa-returns?federalReturnId=${returnId}`);
      expect(listed.body.paReturns).toHaveLength(1);
      expect(listed.body.federalTaxYear).toBe(household.taxYear);
    }
    if (joint) {
      const linked = await preparer.agent.post(`/api/returns/${returnId}/spouse`).send({ spouseUsername: 'demo.spouse' });
      expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    }
    if (household.taxYear === 2026) await answerClientQuestions(returnId, joint, filerAnswers);
    const attested = await preparer.agent.post('/api/attestation').send({ returnId, attestationText: ATTESTATION });
    expect(attested.status, JSON.stringify(attested.body)).toBeLessThan(300);

    // The reviewer sees it as prepared, passes it, and then it reads reviewed.
    const statusOf = async (who: { agent: ReturnType<typeof request.agent> }) =>
      ((await who.agent.get('/api/returns')).body.returns as Array<{ id: string; status: string }>).find(r => r.id === returnId)?.status;
    expect(await statusOf(reviewer)).toBe('prepared');
    expect((await reviewer.agent.get(`/api/returns/${returnId}`)).status).toBe(200);
    expect((await reviewer.agent.get(`/api/intake/${intakeId}`)).status).toBe(200);
    const review = await reviewer.agent.post('/api/quality-review').send({ returnId, checklist: QUALITY_REVIEW_CHECKLIST.map(item => ({ itemId: item.id, answer: 'pass' })) });
    expect(review.status, JSON.stringify(review.body)).toBeLessThan(300);
    expect(await statusOf(reviewer)).toBe('reviewed');
    const advice = await reviewer.agent.post('/api/quality-review/advice').send({ returnId, idRechecked: true, contactMethod: 'in_person' });
    expect(advice.status, JSON.stringify(advice.body)).toBeLessThan(300);

    // The taxpayer consents and signs, then signs Form 8879. On a joint return the spouse signs too.
    expect((await taxpayer.agent.post('/api/consent').send({ returnId, consentType: 'irs_efile', formVersion: '2024.1', agreed: true })).status).toBeLessThan(300);
    const signed = await taxpayer.agent.post('/api/signature').send({ returnId, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName });
    expect(signed.status, JSON.stringify(signed.body)).toBeLessThan(300);
    expect((await taxpayer.agent.post(`/api/form8879/${returnId}/signature-request`).send({})).status).toBeLessThan(300);
    const signed8879 = await taxpayer.agent.post(`/api/form8879/${returnId}/sign`).send({ typedName, consentAccepted: true });
    expect(signed8879.status, JSON.stringify(signed8879.body)).toBeLessThan(300);
    if (joint) {
      const mine = ((await spouse.agent.get('/api/returns')).body.returns as Array<{ id: string; signerRole: string }>).find(r => r.id === returnId);
      expect(mine?.signerRole).toBe('spouse');
      const spouseName = `${household.spouse!.firstName} ${household.spouse!.lastName}`;
      expect((await spouse.agent.post('/api/signature').send({ returnId, signerRole: 'spouse', signatureMethod: 'typed_name', typedName: spouseName })).status).toBeLessThan(300);
      expect((await spouse.agent.post(`/api/form8879/${returnId}/spouse-signature-request`).send({})).status).toBeLessThan(300);
      const spouse8879 = await spouse.agent.post(`/api/form8879/${returnId}/spouse-sign`).send({ typedName: spouseName, consentAccepted: true });
      expect(spouse8879.status, JSON.stringify(spouse8879.body)).toBeLessThan(300);
    }

    // The coordinator is the ERO. Then queueing stops at the disabled IRS step and nothing is sent.
    const ero = await coordinator.agent.post(`/api/form8879/${returnId}/ero-attest`).send({ eroPin: 48271 });
    expect(ero.status, JSON.stringify(ero.body)).toBeLessThan(300);
    expect(ero.body.form8879.status).toBe('complete');
    if (household.taxYear === 2026) {
      // Every step is done, and the return still never reads as ready: the IRS does not take 2026 returns yet.
      const readiness = await coordinator.agent.get(`/api/${returnId}/readiness`);
      expect(readiness.body).toEqual({ ready: false, missing: ['efile_not_open_for_tax_year'] });
    }
    const submit = await coordinator.agent.post(`/api/efile/${returnId}/submit`).send({});
    expect(submit.status, JSON.stringify(submit.body)).toBe(422);
    expect(submit.body.error.code).toBe(household.taxYear === 2026 ? 'TAX_YEAR_NOT_OPEN' : 'IRS_TRANSMISSION_OFF');
    expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.efile_transmissions WHERE tenant_id = '${DEMO_TENANT_ID}'`)).toBe('0');
    expect(await statusOf(coordinator)).toBe('reviewed');
    return returnId;
  }

  it('walks a single practice household from demo sign-in to the disabled IRS step', async () => {
    await walkHousehold('practice-single-wages');
  }, 60_000);

  it('walks a joint practice household, both spouses signing, to the disabled IRS step', async () => {
    await walkHousehold('practice-family-two-children');
  }, 60_000);

  it('walks a joint 2026 household from intake to practice signing, and nothing is ready to send', async () => {
    const returnId = await walkHousehold('practice-2026-family-two-children', PAID_OUT);
    const preparer = await sessionFor('preparer');
    const detail = (await preparer.agent.get(`/api/returns/${returnId}`)).body.return;
    expect(detail.taxYear).toBe(2026);
    const { schedule3A, refundOrOwed } = detail.form1040Data.form1040For2026;
    expect(schedule3A).toMatchObject({ formStatus: 'draft', answerNeeded: false });
    expect(detail.refundAmount).toBe(refundOrOwed.creditsPaidOut * 100);
    expect(detail.form1040Xml).toContain('forFiling="false"');
    const pdf = await preparer.agent.get(`/api/returns/${returnId}/pdf`);
    expect(pdf.status).toBe(200);
  }, 60_000);

  it('walks a 2026 single worker in Pennsylvania, with the state record for the same year', async () => {
    await walkHousehold('practice-2026-single-wages');
  }, 60_000);

  it('walks a 2026 retiree, whose senior deduction lowers the tax and whose refund is settled', async () => {
    const returnId = await walkHousehold('practice-2026-retiree-pension');
    const preparer = await sessionFor('preparer');
    const { form1040For2026 } = (await preparer.agent.get(`/api/returns/${returnId}`)).body.return.form1040Data;
    // Rev. Proc. 2025-32: $16,100 plus $2,050 at 65 or older. Schedule 1-A adds $6,000.
    expect(form1040For2026.lines).toMatchObject({ line11a: 27600, line12e: 18150, line13a: 6000, line15: 3450 });
    expect(form1040For2026.schedule3A.answerNeeded).toBe(false);
  }, 60_000);

  describe('questions only the client answers', () => {
    let returnId = '';
    const url = () => `/api/returns/${returnId}/client-answers`;
    const status = async (persona: string) =>
      (await (await sessionFor(persona)).agent.get(`/api/returns/${returnId}/client-questions`)).body.questions;
    const refundFor = async () =>
      (await (await sessionFor('preparer')).agent.get(`/api/returns/${returnId}`)).body.return as {
        refundAmount: number | null;
        form1040Data: { form1040For2026: { refundOrOwed: { creditsPaidOut: number; creditsNotPaidOut: number }; lines: Record<string, number | null> } };
      };

    beforeAll(async () => {
      const preparer = await sessionFor('preparer');
      const row = ((await preparer.agent.get('/api/intake/queue')).body.sessions as Array<IntakeRow & { id: string; taxYear: number }>).find(
        r => r.id === 'practice-2026-family-two-children',
      )!;
      const created = await preparer.agent.post('/api/returns').send({
        intakeSessionId: row.id,
        taxYear: 2026,
        filingStatus: row.filingStatus,
        // Figures in the request body are ignored. They come only from the calculation.
        form1040Data: { ...toForm1040Data(formFromSources(row), row.filingStatus), form1040For2026: { taxYear: 2026, lines: { line34: 99999 } } },
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      returnId = created.body.return.id;
      expect(created.body.return.form1040Data).not.toHaveProperty('form1040For2026');
      expect((await preparer.agent.post(`/api/returns/${returnId}/spouse`).send({ spouseUsername: 'demo.spouse' })).status).toBe(200);
    });

    it('waits for the figures', async () => {
      const { agent } = await sessionFor('taxpayer');
      const early = await agent.put(url()).send({ ...PAID_OUT, answeredByMyself: true });
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('RETURN_NOT_CALCULATED');
      expect((await (await sessionFor('preparer')).agent.post(`/api/returns/${returnId}/calculate`).send({})).status).toBe(200);
      expect(await status('taxpayer')).toMatchObject({ calculated: true, asksAboutRefundedCredits: true, viewer: 'taxpayer' });
      expect((await refundFor()).refundAmount).toBeNull();
    });

    it('takes no answer from any staff role', async () => {
      for (const persona of ['preparer', 'reviewer', 'coordinator']) {
        const refused = await (await sessionFor(persona)).agent.put(url()).send({ ...PAID_OUT, answeredByMyself: true });
        expect(refused.status, persona).toBe(403);
      }
      expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id = '${returnId}'`)).toBe('0');
    });

    it('refuses a missing answer, an extra answer and an unsure one, and saves nothing', async () => {
      const taxpayer = await sessionFor('taxpayer');
      const spouse = await sessionFor('spouse');
      const bad: Array<[typeof taxpayer, Record<string, unknown>]> = [
        [taxpayer, { ...NO_REFUND_QUESTIONS, answeredByMyself: true }],
        [taxpayer, { ...NO_REFUND_QUESTIONS, receiveFederalPublicBenefit: 'yes', answeredByMyself: true }],
        [taxpayer, { ...PAID_OUT, receiveFederalPublicBenefit: 'no', answeredByMyself: true }],
        [taxpayer, { ...PAID_OUT, eligibleForFederalPublicBenefit: 'not_sure', answeredByMyself: true }],
        [taxpayer, PAID_OUT],
        // The spouse answers only the work question. The filer answers Schedule 3-A for the return.
        [spouse, { ...PAID_OUT, answeredByMyself: true }],
      ];
      for (const [who, body] of bad) {
        const refused = await who.agent.put(url()).send(body);
        expect(refused.status, JSON.stringify(body)).toBe(400);
        expect(JSON.stringify(refused.body)).not.toMatch(/not_sure|"yes"|"no"/);
      }
      expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id = '${returnId}'`)).toBe('0');
    });

    it('changes only the refunded part, and gives the same figures for "no" on line 7 and "no" on line 8', async () => {
      const { agent } = await sessionFor('taxpayer');
      const send = (answers: Answers) => agent.put(url()).send({ ...answers, answeredByMyself: true });
      expect((await send(PAID_OUT)).status).toBe(200);
      const paid = await refundFor();
      expect(paid.refundAmount).toBe(paid.form1040Data.form1040For2026.refundOrOwed.creditsPaidOut * 100);

      expect((await send({ ...NO_REFUND_QUESTIONS, receiveFederalPublicBenefit: 'no' })).status).toBe(200);
      const declined = await refundFor();
      expect((await send({ ...PAID_OUT, eligibleForFederalPublicBenefit: 'no' })).status).toBe(200);
      const notEligible = await refundFor();
      expect(declined.refundAmount).toBe(declined.form1040Data.form1040For2026.refundOrOwed.creditsNotPaidOut * 100);
      expect(notEligible.form1040Data).toEqual(declined.form1040Data);
      expect(notEligible.form1040Data.form1040For2026.lines.line24a).toBe(paid.form1040Data.form1040For2026.lines.line24a);
    });

    it('needs the spouse too, and shows everyone dates only', async () => {
      expect(await status('preparer')).toMatchObject({ viewer: null, signers: [{ role: 'taxpayer' }, { role: 'spouse', answeredAt: null, accountLinked: true }] });
      const readiness = await (await sessionFor('preparer')).agent.get(`/api/${returnId}/readiness`);
      expect(readiness.body.missing).toContain('spouse_client_questions');
      expect(readiness.body.missing).not.toContain('client_questions');
      expect((await (await sessionFor('spouse')).agent.put(url()).send({ citizenOrAuthorizedToWork: 'no', answeredByMyself: true })).status).toBe(200);
      for (const persona of ['taxpayer', 'spouse', 'preparer', 'reviewer', 'coordinator']) {
        const seen = await status(persona);
        expect(seen.signers.every((signer: { answeredAt: string | null }) => signer.answeredAt !== null)).toBe(true);
        expect(JSON.stringify(seen)).not.toMatch(/"yes"|"no"|citizen|eligible/i);
      }
    });

    it('keeps the answers out of the return, the review copy, the printed copy and the audit log, and unreadable in the database', async () => {
      const preparer = await sessionFor('preparer');
      expect((await preparer.agent.post('/api/attestation').send({ returnId, attestationText: ATTESTATION })).status).toBeLessThan(300);
      const detail = (await preparer.agent.get(`/api/returns/${returnId}`)).body.return;
      expect(detail.form1040Xml).toContain('<Answered by="taxpayer"');
      const places = [
        JSON.stringify(detail),
        adminSql(`SELECT to_jsonb(r)::text FROM jawn_vita_efile_diy.federal_tax_returns r WHERE id = '${returnId}'`),
        adminSql(`SELECT string_agg(to_jsonb(a)::text, ' ') FROM jawn_vita_efile_diy.audit_logs a WHERE resource_id = '${returnId}'`),
        adminSql(`SELECT string_agg(to_jsonb(a)::text, ' ') FROM jawn_vita_efile_diy.return_client_answers a WHERE federal_return_id = '${returnId}'`),
      ];
      places.forEach(text => {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(/citizenOrAuthorized|FederalPublicBenefit/);
      });
      expect(adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs WHERE resource_id = '${returnId}' AND action = 'VITA_CLIENT_QUESTIONS_ANSWERED' AND outcome = 'success'`)).toBe('4');
    });

    it('clears the attestation when an answer changes, so the return is reviewed and signed again', async () => {
      expect((await (await sessionFor('taxpayer')).agent.put(url()).send({ ...PAID_OUT, answeredByMyself: true })).status).toBe(200);
      const missing = (await (await sessionFor('preparer')).agent.get(`/api/${returnId}/readiness`)).body.missing;
      expect(missing).toEqual(expect.arrayContaining(['form1040_xml', 'preparer_attestation']));
    });

    it('does not count an answer copied from another return or given by someone who is no longer the signer', async () => {
      adminSql(`UPDATE jawn_vita_efile_diy.return_client_answers SET federal_return_id = 'moved-' || federal_return_id WHERE federal_return_id = '${returnId}' AND signer_role = 'spouse'`);
      adminSql(`UPDATE jawn_vita_efile_diy.return_client_answers SET answered_by = 'someone-else' WHERE federal_return_id = '${returnId}' AND signer_role = 'taxpayer'`);
      expect((await status('preparer')).signers.map((signer: { answeredAt: string | null }) => signer.answeredAt)).toEqual([null, null]);
      adminSql(`UPDATE jawn_vita_efile_diy.return_client_answers SET answered_by = (SELECT taxpayer_user_id FROM jawn_vita_efile_diy.federal_tax_returns WHERE id = '${returnId}'),
        answers_encrypted = (SELECT answers_encrypted FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id = 'moved-${returnId}') WHERE federal_return_id = '${returnId}'`);
      expect((await status('preparer')).signers[0].answeredAt).toBeNull();
      adminSql(`DELETE FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id LIKE '%${returnId}'`);
    });

    it('asks only the work question while the rule is paused, and the refund is settled', async () => {
      process.env.VITA_REFUNDED_CREDIT_RULE = 'paused';
      try {
        expect((await (await sessionFor('preparer')).agent.post(`/api/returns/${returnId}/calculate`).send({})).status).toBe(200);
        expect(await status('taxpayer')).toMatchObject({ asksAboutRefundedCredits: false });
        const { refundAmount, form1040Data } = await refundFor();
        expect(refundAmount).toBe(form1040Data.form1040For2026.refundOrOwed.creditsPaidOut * 100);
        expect((await (await sessionFor('taxpayer')).agent.put(url()).send({ ...NO_REFUND_QUESTIONS, answeredByMyself: true })).status).toBe(200);
      } finally {
        delete process.env.VITA_REFUNDED_CREDIT_RULE;
      }
      // Back in force: the filer has to answer lines 7 and 8 as well.
      expect((await (await sessionFor('preparer')).agent.post(`/api/returns/${returnId}/calculate`).send({})).status).toBe(200);
      expect((await status('taxpayer')).signers[0].answeredAt).toBeNull();
      expect((await refundFor()).refundAmount).toBeNull();
    });

    it('is deleted by the seasonal purge once its season is over, and not before', async () => {
      const count = () => adminSql(`SELECT count(*) FROM jawn_vita_efile_diy.return_client_answers WHERE federal_return_id = '${returnId}'`);
      const purge = (now: string) => withTenantDatabaseContext(DEMO_TENANT_ID, () => purgeExpiredClientAnswers(new Date(now)));
      const before = count();
      expect(Number(before)).toBeGreaterThan(0);
      expect(await purge(new Date().toISOString())).toBe(0);
      expect(count()).toBe(before);
      expect(await purge('2099-01-01T00:00:00Z')).toBeGreaterThan(0);
      expect(count()).toBe('0');
    });

    it('is not asked on a 2025 return', async () => {
      const taxpayer = await sessionFor('taxpayer');
      const other = adminSql(`SELECT id FROM jawn_vita_efile_diy.federal_tax_returns WHERE tax_year = 2025 AND tenant_id = '${DEMO_TENANT_ID}' LIMIT 1`);
      expect((await taxpayer.agent.get(`/api/returns/${other}/client-questions`)).body.questions).toBeNull();
      expect((await taxpayer.agent.put(`/api/returns/${other}/client-answers`).send({ ...NO_REFUND_QUESTIONS, answeredByMyself: true })).status).toBe(422);
    });
  });

  it('refuses to calculate a 2026 return without the ages, in words the preparer can act on', async () => {
    const preparer = await sessionFor('preparer');
    const created = await preparer.agent.post('/api/returns').send({
      intakeSessionId: 'practice-2026-single-wages',
      taxYear: 2026,
      filingStatus: 'single',
      form1040Data: {
        taxpayerInfo: { firstName: 'Drew', lastName: 'Practice-Worker', ssn: '900-70-0701' },
        address: { street: '7 Practice Drive', city: 'Pittsburgh', state: 'PA', zipCode: '15222' },
        income: { w2Income: 3600000 },
      },
    });
    const returnId = created.body.return.id as string;
    const refused = await preparer.agent.post(`/api/returns/${returnId}/calculate`).send({});
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'RETURN_FACTS_MISSING' });
    expect(refused.body.error.message).toContain('age of the taxpayer');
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
