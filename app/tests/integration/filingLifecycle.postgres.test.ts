/**
 * Release smoke: real migration command, production entrypoint, restricted pg
 * runtime, secure PostgreSQL sessions, and real HTTP filing requests. Only the
 * filing bridge is replaced by a local TLS fixture.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseStringPromise } from 'xml2js';
import { hashPassword } from '../../server/identity/auth';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { mefAcknowledgement as acknowledgement } from '../fixtures/mefAcknowledgement';
import { passingChecklist } from '../fixtures/qualityChecklist';

const cwd = path.resolve(import.meta.dirname, '../..');
const pgBin = path.dirname(execFileSync('sh', ['-c', 'command -v initdb'], {
  encoding: 'utf8',
}).trim());

async function freePort(): Promise<number> {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve, reject) =>
    socket.close(error => error ? reject(error) : resolve()));
  return address.port;
}

describe.each(['mismatched', 'accepted', 'rejected', 'transient'] as const)(
  'federal filing with a %s local TLS reply on isolated PostgreSQL',
  (reply) => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-filing-postgres-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const password = 'synthetic-filing-password';
  let adminUrl: string;
  let env: NodeJS.ProcessEnv;
  let server: ChildProcess | undefined;
  let baseUrl: string;
  let serverOutput = '';
  let postgresStarted = false;
  let mefRequests = 0;
  let outboundId = '';
  let outboundXml = '';
  let reservationSeenAtReceipt = '';
  // The transmitter only sends to an https endpoint, so the IRS stand-in
  // serves https with a throwaway certificate the server process trusts.
  const tlsKey = path.join(root, 'mef-key.pem');
  const tlsCert = path.join(root, 'mef-cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', tlsKey, '-out', tlsCert, '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { stdio: 'ignore' });
  const mef = https.createServer({
    key: readFileSync(tlsKey),
    cert: readFileSync(tlsCert),
  }, (req, res) => {
    req.setEncoding('utf8');
    let requestXml = '';
    req.on('data', chunk => { requestXml += chunk; });
    req.on('end', () => {
      mefRequests++;
      outboundXml = requestXml;
      outboundId = String(req.headers['x-mef-submission-id'] ?? '');
      if (/^[A-Za-z0-9]{20}$/.test(outboundId)) {
        reservationSeenAtReceipt = sql(`SELECT r.efile_status || ':' || t.status
          FROM jawn_vita_efile_diy.federal_tax_returns r
          JOIN jawn_vita_efile_diy.efile_transmissions t ON t.id = r.efile_transmission_id
          WHERE r.submission_id = '${outboundId}' AND t.submission_id = r.submission_id`);
      }
      if (reply === 'transient') {
        res.writeHead(503);
        res.end('Synthetic bridge unavailable');
      } else {
        const id = reply === 'mismatched' ? `${outboundId.slice(0, -1)}${outboundId.endsWith('1') ? '2' : '1'}` : outboundId;
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        res.end(acknowledgement(id, reply === 'rejected' && mefRequests === 1 ? 'Rejected' : 'Accepted', 'LOCAL-TEST', 'Synthetic rejection'));
      }
    });
  });

  function sql(statement: string): string {
    return execFileSync(path.join(pgBin, 'psql'), [
      adminUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement,
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  }

  /**
   * Starts the production bundle and resolves only when THIS child says it is
   * listening ('api-ready' over IPC). A health probe alone could be answered by
   * another process that took the port after freePort() released it.
   */
  async function start(): Promise<void> {
    serverOutput = '';
    const child = spawn(process.execPath, ['dist/server/index.js'], {
      cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    server = child;
    child.stdout!.on('data', chunk => { serverOutput += chunk; });
    child.stderr!.on('data', chunk => { serverOutput += chunk; });
    child.on('exit', (code, signal) => {
      serverOutput += `\n[server exited code=${code} signal=${signal}]\n`;
    });
    const ready = new Promise<void>((resolve, reject) => {
      child.once('message', message => message === 'api-ready'
        ? resolve()
        : reject(new Error(`Unexpected boot message: ${String(message)}`)));
      child.once('exit', () => reject(new Error(`Production boot failed: ${serverOutput}`)));
    });
    const timedOut = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`Production boot timed out: ${serverOutput}`)), 15_000).unref();
    });
    await Promise.race([ready, timedOut]);
    const health = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (!health.ok || child.exitCode !== null) {
      throw new Error(`Production server not healthy after boot: ${serverOutput}`);
    }
  }

  /** Starts the server on a fresh port, retrying when another process took the port first. */
  async function startOnFreshPort(): Promise<void> {
    const attempts = 3;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const appPort = await freePort();
      env.jawn_vita_efile_diy_port = String(appPort);
      baseUrl = `http://127.0.0.1:${appPort}`;
      try {
        await start();
        return;
      } catch (error) {
        const portTaken = /EADDRINUSE/.test(serverOutput);
        await stop();
        if (!portTaken || attempt === attempts) throw error;
      }
    }
  }

  async function stop(): Promise<void> {
    if (server && server.exitCode === null) {
      const exited = once(server, 'exit');
      server.kill('SIGTERM');
      const timeout = setTimeout(() => server?.kill('SIGKILL'), 12_000);
      try { await exited; } finally { clearTimeout(timeout); }
    }
    server = undefined;
  }

  function api(cookie?: string) {
    return {
      get: (url: string) => request(baseUrl).get(url)
        .set('X-Forwarded-Proto', 'https').set('Cookie', cookie ?? ''),
      post: (url: string) => request(baseUrl).post(url)
        .set('X-Forwarded-Proto', 'https').set('Cookie', cookie ?? ''),
      patch: (url: string) => request(baseUrl).patch(url)
        .set('X-Forwarded-Proto', 'https').set('Cookie', cookie ?? ''),
    };
  }

  async function login(username: string): Promise<string> {
    const response = await api().post('/api/auth/login').send({ username, password });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const cookies = response.headers['set-cookie'] as unknown as string[];
    expect(cookies[0]).toContain('Secure');
    expect(cookies[0]).toContain('HttpOnly');
    expect(cookies[0]).toContain('SameSite=Lax');
    return cookies[0].split(';')[0];
  }

  // Staff finish sign-in with a WebAuthn passkey (SEC-005). Bind a test
  // authenticator, then run the real password and passkey routes.
  const webauthnRpId = 'localhost';
  const webauthnOrigin = 'http://localhost';
  async function staffLogin(username: string, userId: string): Promise<string> {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    if (!jwk.x || !jwk.y) throw new Error('Test authenticator has no public coordinates');
    const credentialId = Buffer.from(randomUUID()).toString('base64url');
    // COSE EC2 / ES256 public key; the server verifies the signature.
    const coseKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      Buffer.from(jwk.x, 'base64url'),
      Buffer.from([0x22, 0x58, 0x20]),
      Buffer.from(jwk.y, 'base64url'),
    ]).toString('base64url');
    sql(`INSERT INTO jawn_vita_efile_diy.vita_webauthn_credentials
        (id, user_id, tenant_id, credential_id, public_key, counter)
      VALUES ('${randomUUID()}', '${userId}', 'smoke', '${credentialId}', '${coseKey}', 0);
      UPDATE jawn_vita_efile_diy.users SET mfa_enrolled_at = COALESCE(mfa_enrolled_at, now())
        WHERE id = '${userId}';`);

    const first = await api().post('/api/auth/login').send({ username, password });
    expect(first.status, JSON.stringify(first.body)).toBe(401);
    expect(first.body.error.code).toBe('MFA_REQUIRED');
    const pending = (first.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const options = await api(pending).get('/api/auth/mfa/authentication/options');
    expect(options.status, JSON.stringify(options.body)).toBe(200);
    const clientDataJSON = Buffer.from(JSON.stringify({
      type: 'webauthn.get', challenge: options.body.challenge, origin: webauthnOrigin,
    }));
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(1);
    const authenticatorData = Buffer.concat([
      createHash('sha256').update(webauthnRpId).digest(),
      Buffer.from([0x05]), // user presence + user verification
      counter,
    ]);
    const signature = sign('sha256', Buffer.concat([
      authenticatorData, createHash('sha256').update(clientDataJSON).digest(),
    ]), privateKey);
    const verified = await api(pending).post('/api/auth/mfa/authentication/verify').send({
      id: credentialId,
      rawId: credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
      },
      clientExtensionResults: {},
    });
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.mfaVerified).toBe(true);
    // The passkey step renews the session id (SEC-010).
    const renewed = verified.headers['set-cookie'] as unknown as string[] | undefined;
    const cookie = renewed?.[0]?.split(';')[0] ?? pending;
    expect((await api(cookie).get('/api/auth/me')).status).toBe(200);
    return cookie;
  }

  beforeAll(async () => {
    // Exercise the production bundle, not tsx's source-transformation startup.
    execFileSync('pnpm', ['run', 'build:server'], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    });
    mkdirSync(socket);
    execFileSync(path.join(pgBin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], {
      stdio: 'ignore',
    });
    const pgPort = await freePort();
    execFileSync(path.join(pgBin, 'pg_ctl'), [
      '-D', data, '-l', path.join(root, 'postgres.log'),
      '-o', `-F -p ${pgPort} -k ${socket} -c listen_addresses=127.0.0.1`,
      '-w', 'start',
    ], { stdio: 'ignore' });
    postgresStarted = true;
    adminUrl = `postgresql://postgres@127.0.0.1:${pgPort}/postgres`;
    sql('CREATE DATABASE jawn_vita_efile_diy');
    adminUrl = `postgresql://postgres@127.0.0.1:${pgPort}/jawn_vita_efile_diy`;
    // Bootstrap cluster roles separately from the product installer. No
    // workspace or production database/credentials are ever used by this test.
    sql(`CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
      CREATE ROLE jawn_vita_efile_diy_runtime LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
      GRANT CREATE ON DATABASE jawn_vita_efile_diy TO jawn_vita_efile_diy_migrations;`);
    env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      NODE_ENV: 'production',
      JAWN_VITA_EFILE_DIY_DB_HOST: '127.0.0.1',
      JAWN_VITA_EFILE_DIY_DB_PORT: String(pgPort),
      JAWN_VITA_EFILE_DIY_DB_NAME: 'jawn_vita_efile_diy',
      JAWN_VITA_EFILE_DIY_DB_USER: 'jawn_vita_efile_diy_runtime',
      JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'fixture-runtime-password',
      JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'disable',
      JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL:
        `postgresql://postgres:synthetic@127.0.0.1:${pgPort}/jawn_vita_efile_diy`,
      SESSION_SECRET: 'synthetic-postgres-release-smoke-session-key',
      jawn_vita_efile_diy_session_secret: 'synthetic-postgres-release-smoke-session-key',
      AUDIT_HMAC_KEY: 'synthetic-postgres-release-smoke-audit-key',
      jawn_vita_efile_diy_signature_key: 'synthetic-postgres-release-smoke-signature-key',
      jawn_vita_efile_diy_serve_client: '0',
      jawn_vita_efile_diy_base_path: '',
      jawn_vita_efile_diy_webauthn_rp_id: webauthnRpId,
      jawn_vita_efile_diy_webauthn_origin: webauthnOrigin,
      // Synthetic key for the Form 8879 ERO PIN. Not a secret.
      VITA_PIN_KEY_ID: 'synthetic-pin-key-1',
      VITA_PIN_KEY: Buffer.alloc(32, 7).toString('base64'),
    };
    const migrate = () => execFileSync(path.join(cwd, 'node_modules/.bin/tsx'), ['server/migrate.ts'], {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    });
    migrate();
    const ledger = sql('SELECT migration_id FROM jawn_vita_efile_diy._migration_runner_history ORDER BY migration_id');
    expect(ledger.split('\n')).toEqual(discoverVitaMigrations().map(m => m.id));
    migrate(); // An existing install must also be safe to start again.
    delete env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL; // The web process refuses to start with the owner address.
    expect(sql('SELECT migration_id FROM jawn_vita_efile_diy._migration_runner_history ORDER BY migration_id')).toBe(ledger);

    const hash = await hashPassword(password);
    sql(`INSERT INTO jawn_vita_efile_diy.users (id, username, password_hash, role, tenant_id)
      VALUES ('payer', 'payer', '${hash}', 'taxpayer', 'smoke'),
        ('preparer', 'preparer', '${hash}', 'vita_preparer', 'smoke'),
        ('reviewer', 'reviewer', '${hash}', 'vita_quality_reviewer', 'smoke'),
        ('coordinator', 'coordinator', '${hash}', 'vita_site_coordinator', 'smoke');
      INSERT INTO jawn_vita_efile_diy.volunteer_certifications
        (id, tenant_id, volunteer_user_id, level, certification_number, issued_at,
         expires_at, verification_status, verified_by_user_id, verified_at)
      VALUES ('review-cert', 'smoke', 'reviewer', 'advanced', 'SYNTHETIC',
        now() - interval '1 day', now() + interval '1 day', 'verified', 'preparer', now());`);

    mef.listen(0, '127.0.0.1');
    await once(mef, 'listening');
    const address = mef.address();
    if (!address || typeof address === 'string') throw new Error('No MeF test port');
    env.jawn_vita_efile_diy_mef_endpoint = `https://127.0.0.1:${address.port}/mef`;
    env.jawn_vita_efile_diy_mef_efin = '123456';
    env.NODE_EXTRA_CA_CERTS = tlsCert;
    await startOnFreshPort();
  }, 90_000);

  // A failed test prints what the server process said, so a refused connection
  // shows whether the server crashed, never started, or was replaced.
  afterEach(({ task }) => {
    if (task.result?.state === 'fail') {
      console.error(`[filing lifecycle ${reply}] server running=${server?.exitCode === null}\n${serverOutput}`);
    }
  });

  afterAll(async () => {
    await stop();
    if (mef.listening) await new Promise<void>(resolve => mef.close(() => resolve()));
    if (postgresStarted) execFileSync(path.join(pgBin, 'pg_ctl'), [
      '-D', data, '-m', 'immediate', '-w', 'stop',
    ], { stdio: 'ignore' });
    rmSync(root, { recursive: true, force: true });
  });

  it('persists the filing outcome across restart and requires fresh review for a rejected return’s correction', async () => {
    expect((await api().get('/api/returns')).status).toBe(401);
    const payerCookie = await login('payer');
    const preparerCookie = await staffLogin('preparer', 'preparer');
    const reviewerCookie = await staffLogin('reviewer', 'reviewer');
    const coordinatorCookie = await staffLogin('coordinator', 'coordinator');
    const payer = api(payerCookie);
    const preparer = api(preparerCookie);
    const reviewer = api(reviewerCookie);
    const coordinator = api(coordinatorCookie);
    expect(Number(sql('SELECT count(*) FROM jawn_vita_efile_diy.session'))).toBe(4);

    // Form 8879: the taxpayer signs the declaration, then the ERO (site coordinator) attests with a PIN.
    const completeCeremony = async (id: string) => {
      const opened = await payer.post(`/api/form8879/${id}/signature-request`).send({});
      expect(opened.status, JSON.stringify(opened.body)).toBe(201);
      const signed = await payer.post(`/api/form8879/${id}/sign`).send({ typedName: 'Synthetic Filer', consentAccepted: true });
      expect(signed.status, JSON.stringify(signed.body)).toBe(200);
      const attested = await coordinator.post(`/api/form8879/${id}/ero-attest`).send({ eroPin: 54321 });
      expect(attested.status, JSON.stringify(attested.body)).toBe(201);
      expect(attested.body.form8879.status).toBe('complete');
      expect(JSON.stringify(attested.body)).not.toContain('54321');
    };

    const intake = await payer.post('/api/intake').send({
      taxYear: 2025,
      household: { firstName: 'Synthetic', lastName: 'Filer', filingStatus: 'single', dependents: 0 },
      income: { wages: 45000, interest: 0, otherIncome: 0 },
    });
    expect(intake.status, JSON.stringify(intake.body)).toBe(201);
    const intakeId = intake.body.session.id as string;
    // Assignment is administrative fixture setup; intake creation and all
    // filing artifacts below must be persisted by real authenticated requests.
    expect(intakeId).toMatch(/^[A-Za-z0-9_-]+$/);
    sql(`UPDATE jawn_vita_efile_diy.vita_intake_sessions
      SET assigned_volunteer_id = 'preparer' WHERE id = '${intakeId}'`);
    const created = await preparer.post('/api/returns').send({
      intakeSessionId: intakeId, taxYear: 2025, filingStatus: 'single',
      form1040Data: {
        taxpayerInfo: { firstName: 'Synthetic', lastName: 'Filer', ssn: '900-00-5678', age: 35 },
        address: { street: '2 Test Way', city: 'Baltimore', state: 'MD', zipCode: '21202', county: 'baltimore_city' },
        income: { w2Income: 4500000 },
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    // The owner comes from the intake session, never from the request (SEC-001).
    expect(created.body.return.taxpayerUserId).toBe('payer');
    const returnId = created.body.return.id as string;
    expect(returnId).toMatch(/^[A-Za-z0-9_-]+$/);
    const calculated = await preparer.post(`/api/returns/${returnId}/calculate`).send({});
    expect(calculated.status, JSON.stringify(calculated.body)).toBe(200);
    expect(calculated.body.calculation).toBeTruthy();
    // Pennsylvania record on the real database: saved, read back, one per year.
    const paInput = {
      taxYear: 2025, compensationIncome: 30000, paWithholding: 1000, paResidentCredit: 0, federalEarnedIncomeCredit: 0,
      taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
    };
    const paCreated = await preparer.post('/api/pa-returns').send({ federalReturnId: returnId, input: paInput });
    expect(paCreated.status, JSON.stringify(paCreated.body)).toBe(201);
    expect(paCreated.body.paReturn.result.pennsylvania.paStateTax).toBe(921);
    expect((await preparer.get(`/api/pa-returns/${paCreated.body.paReturn.id}`)).status).toBe(200);
    expect((await preparer.post('/api/pa-returns').send({ federalReturnId: returnId, input: paInput })).status).toBe(409);
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.pa_tax_returns WHERE federal_return_id = '${returnId}'`)).toBe('1');
    const premature = await reviewer.post(`/api/efile/${returnId}/submit`).send({});
    expect(premature.status, JSON.stringify(premature.body)).toBe(422);
    expect(mefRequests).toBe(0);

    // Preparer attestation generates and stores the Form 1040 XML the
    // taxpayer then signs; the request body never carries return XML.
    const attestation = await preparer.post('/api/attestation').send({
      returnId, attestationText: 'Synthetic preparation attestation',
    });
    expect(attestation.status, JSON.stringify(attestation.body)).toBe(201);
    const xml = sql(`SELECT form1040_xml FROM jawn_vita_efile_diy.federal_tax_returns
      WHERE id = '${returnId}'`);
    expect(xml).toContain('IRS1040');
    expect(xml).not.toMatch(/NaN|undefined/);
    expect(xml).toContain('<WagesSalariesAndTipsAmt>45000</WagesSalariesAndTipsAmt>');
    expect(xml).toContain('<AdjustedGrossIncomeAmt>45000</AdjustedGrossIncomeAmt>');
    expect(xml).toContain('<TaxableIncomeAmt>29250</TaxableIncomeAmt>');
    expect(xml).toContain('<TaxAmt>3275</TaxAmt>');
    expect(xml).toContain('<EFIN>123456</EFIN>');
    const { Return: { ReturnData: { IRS1040: form } } } =
      await parseStringPromise(xml, { explicitArray: false });
    // F1040-066-09 (2025v3.0): on this wages-only case, line 33 consists
    // solely of withholding. No refundable credits or Schedule 3 apply.
    expect(Number(form.TotalPaymentsAmt)).toBe(Number(form.WithholdingTaxAmt ?? 0));
    expect(xml).not.toContain('<SubmissionId>');

    const consent = await payer.post('/api/consent').send({
      returnId, consentType: 'irs_efile', formVersion: '2025', agreed: true,
    });
    expect(consent.status, JSON.stringify(consent.body)).toBe(201);
    // Pub 5838 5-2 and 5-3: the quality review comes first, then the reviewer advises the taxpayer, then the taxpayer signs.
    const review = await reviewer.post('/api/quality-review').send({ returnId, checklist: passingChecklist() });
    expect(review.status, JSON.stringify(review.body)).toBe(200);
    const unadvised = await payer.post('/api/signature').send({
      returnId, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Synthetic Filer',
    });
    expect(unadvised.status, JSON.stringify(unadvised.body)).toBe(409);
    const advised = await reviewer.post('/api/quality-review/advice').send({ returnId, idRechecked: true, contactMethod: 'in_person' });
    expect(advised.status, JSON.stringify(advised.body)).toBe(201);
    const signature = await payer.post('/api/signature').send({
      returnId, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Synthetic Filer',
    });
    expect(signature.status, JSON.stringify(signature.body)).toBe(201);
    expect(sql(`SELECT document_hash FROM jawn_vita_efile_diy.signature_records
      WHERE return_id = '${returnId}'`)).toBe(
      createHash('sha256').update(xml).digest('hex'),
    );
    // Without the ceremony the return is not ready, with a readiness code that names it.
    const beforeCeremony = await reviewer.get(`/api/${returnId}/readiness`);
    expect(beforeCeremony.body.missing).toContain('form_8879_ceremony');
    await completeCeremony(returnId);
    const readiness = await reviewer.get(`/api/${returnId}/readiness`);
    expect(readiness.body.ready, JSON.stringify(readiness.body)).toBe(true);
    const submitted = await reviewer.post(`/api/efile/${returnId}/submit`).send({});
    const success = reply === 'accepted' || reply === 'transient';
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(success ? 202 : 422);
    expect(submitted.body.success).toBe(success);
    expect(mefRequests).toBe(1);
    expect(outboundXml).toBe(xml);
    expect(outboundId).toMatch(new RegExp(`^123456${new Date().getUTCFullYear()}\\d{3}[a-z0-9]{7}$`));
    expect(reservationSeenAtReceipt).toBe('queued:pending');
    const status = await payer.get(`/api/efile/${returnId}/status`);
    expect(status.status).toBe(200);
    expect(status.body.attempts).toHaveLength(1);
    expect(status.body.submissionId).toBe(outboundId);
    expect(status.body.attempts[0].submissionId).toBe(outboundId);
    expect(status.body.attempts[0].classification).toBe({
      accepted: 'accepted', rejected: 'rejected', mismatched: 'permanent_error',
      transient: 'transient_error',
    }[reply]);
    expect(status.body.status).toBe(
      reply === 'mismatched' || reply === 'transient' ? 'transmitted' : reply,
    );
    const storedId = sql(`SELECT submission_id FROM jawn_vita_efile_diy.federal_tax_returns WHERE id = '${returnId}'`);
    expect(storedId).toBe(outboundId);
    const attemptEvidence = () => sql(`SELECT submission_id || ':' || COALESCE(acknowledgement_id, '') ||
      ':' || COALESCE(acknowledgement_status, '') FROM jawn_vita_efile_diy.efile_transmissions
      WHERE return_id = '${returnId}'`);
    expect(attemptEvidence()).toBe(reply === 'accepted' || reply === 'rejected'
      ? `${outboundId}:${outboundId}:${reply}`
      : `${outboundId}::`);

    // A rejection starts the 24 hour taxpayer notice clock (Pub 5838 chapter 6). Other outcomes start none.
    const clock = sql(`SELECT COALESCE(extract(epoch FROM (reject_notice_due_at - rejected_at))::bigint::text, 'none')
      FROM jawn_vita_efile_diy.federal_tax_returns WHERE id = '${returnId}'`);
    expect(clock).toBe(reply === 'rejected' ? String(24 * 60 * 60) : 'none');
    expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.consent_records WHERE return_id = '${returnId}'`)).toBe('1');
    expect(sql(`SELECT signer_user_id FROM jawn_vita_efile_diy.signature_records WHERE return_id = '${returnId}'`)).toBe('payer');
    expect(sql(`SELECT preparer_user_id || ':' || reviewer_user_id
      FROM jawn_vita_efile_diy.ero_attestations WHERE return_id = '${returnId}'`)).toBe('preparer:reviewer');
    expect(Number(sql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs
      WHERE tenant_id = 'smoke' AND resource_id = '${returnId}'`))).toBeGreaterThan(0);
    await stop();
    await start();
    // Same signed cookies, new process and new pg pool: no memory store can
    // satisfy these assertions.
    for (const cookie of [payerCookie, preparerCookie, reviewerCookie]) {
      expect((await api(cookie).get('/api/auth/me')).status).toBe(200);
    }
    const persisted = await payer.get(`/api/returns/${returnId}`);
    expect(persisted.status).toBe(200);
    expect(persisted.body.return.intakeSessionId).toBe(intakeId);
    // The taxpayer never receives the signed XML. A preparer does, and it is the stored form1040Xml.
    expect(persisted.body.return).not.toHaveProperty('form1040Xml');
    const preparerView = await api(preparerCookie).get(`/api/returns/${returnId}`);
    expect(preparerView.status).toBe(200);
    expect(preparerView.body.return.form1040Xml).toBe(xml);
    expect((await payer.get(`/api/efile/${returnId}/status`)).body).toEqual(status.body);
    if (reply === 'mismatched' || reply === 'transient') {
      const unrelated = `${outboundId.slice(0, -1)}${outboundId.endsWith('1') ? '2' : '1'}`;
      const refused = await reviewer.post(`/api/efile/${returnId}/acknowledgement`).send({
        acknowledgementXml: acknowledgement(unrelated),
      });
      expect(refused.status).toBe(409);
      expect(refused.body.error.code).toBe('ACKNOWLEDGEMENT_MISMATCH');
      expect(attemptEvidence()).toBe(`${outboundId}::`);
      expect((await payer.get(`/api/efile/${returnId}/status`)).body.status).toBe('transmitted');
      if (reply === 'mismatched') {
        const retry = await reviewer.post(`/api/efile/${returnId}/retry`).send({});
        expect(retry.status).toBe(422);
        expect(retry.body.error.code).toBe('NOT_RETRYABLE');
      }
      const matched = await reviewer.post(`/api/efile/${returnId}/acknowledgement`).send({
        acknowledgementXml: acknowledgement(outboundId),
      });
      expect(matched.status, JSON.stringify(matched.body)).toBe(200);
      expect(matched.body).toMatchObject({ acknowledgementStatus: 'accepted', idempotent: false });
      expect(attemptEvidence()).toBe(`${outboundId}:${outboundId}:accepted`);
      expect((await payer.get(`/api/efile/${returnId}/status`)).body.status).toBe('accepted');
      expect(mefRequests).toBe(1);
    }
    if (reply === 'rejected') {
      const rejectedId = outboundId;
      expect(submitted.body).toMatchObject({
        success: false, classification: 'rejected', efileStatus: 'rejected',
      });
      expect(status.body).toMatchObject({
        rejectCode: 'LOCAL-TEST',
        rejectReason: 'Synthetic rejection',
        attempts: [{
          attempt: 1,
          status: 'rejected',
          httpStatus: 200,
          acknowledgementId: rejectedId,
          acknowledgementStatus: 'rejected',
          rejectCode: 'LOCAL-TEST',
        }],
      });
      expect(status.body.attempts[0].acknowledgedAt).toEqual(expect.any(String));
      const originalEvidence = () => sql(`SELECT concat_ws(':', r.efile_status,
        r.submission_id, r.reject_code, r.reject_reason, r.next_retry_at IS NULL,
        t.attempt, t.classification, t.http_status, t.acknowledgement_id,
        t.acknowledgement_status, t.acknowledged_at IS NOT NULL)
        FROM jawn_vita_efile_diy.federal_tax_returns r
        JOIN jawn_vita_efile_diy.efile_transmissions t ON t.id = r.efile_transmission_id
        WHERE r.id = '${returnId}' AND t.return_id = r.id AND t.submission_id = r.submission_id`);
      const rejectedEvidence =
        `rejected:${rejectedId}:LOCAL-TEST:Synthetic rejection:t:1:rejected:200:${rejectedId}:rejected:t`;
      expect(originalEvidence()).toBe(rejectedEvidence);
      expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.audit_logs
        WHERE resource_id = '${returnId}' AND action = 'VITA_MEF_TRANSMISSION'
          AND details_json->>'classification' = 'rejected'
          AND details_json->>'acknowledgementVerified' = 'true'`)).toBe('1');

      const resend = await reviewer.post(`/api/efile/${returnId}/submit`).send({});
      expect(resend.status).toBe(422);
      expect(resend.body.efileStatus).toBe('rejected');
      const retry = await reviewer.post(`/api/efile/${returnId}/retry`).send({});
      expect(retry.status).toBe(422);
      expect(retry.body.error.code).toBe('NOT_RETRYABLE');
      expect(mefRequests).toBe(1);

      const correction = await preparer.post(`/api/efile/${returnId}/correct`).send({
        reason: 'Correct the synthetic wage amount',
      });
      expect(correction.status, JSON.stringify(correction.body)).toBe(201);
      const correctionId = correction.body.amendedReturnId as string;
      expect(correctionId).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(correctionId).not.toBe(returnId);
      expect(sql(`SELECT original_return_id || ':' || efile_status
        FROM jawn_vita_efile_diy.federal_tax_returns
        WHERE id = '${correctionId}' AND submission_id IS NULL`)).toBe(`${returnId}:draft`);
      const edited = await preparer.patch(`/api/returns/${correctionId}`).send({
        form1040Data: { ...persisted.body.return.form1040Data, income: { w2Income: 4600000 } },
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect((await preparer.post(`/api/returns/${correctionId}/calculate`).send({})).status).toBe(200);
      expect((await preparer.post('/api/attestation').send({
        returnId: correctionId, attestationText: 'Synthetic correction attestation',
      })).status).toBe(201);
      expect((await payer.post('/api/consent').send({
        returnId: correctionId, consentType: 'irs_efile', formVersion: '2025', agreed: true,
      })).status).toBe(201);
      const unreviewed = await reviewer.post(`/api/efile/${correctionId}/submit`).send({});
      expect(unreviewed.status).toBe(422);
      expect(mefRequests).toBe(1);
      // The correction needs a new review and new advice before the taxpayer signs again.
      expect((await payer.post('/api/signature').send({
        returnId: correctionId, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Synthetic Filer',
      })).status).toBe(409);
      expect((await preparer.post('/api/quality-review').send({ returnId: correctionId, checklist: passingChecklist() })).status).toBe(403);
      expect((await reviewer.post('/api/quality-review').send({ returnId: correctionId, checklist: passingChecklist() })).status).toBe(200);
      expect((await reviewer.post('/api/quality-review/advice').send({ returnId: correctionId, idRechecked: true, contactMethod: 'phone' })).status).toBe(201);
      expect((await payer.post('/api/signature').send({
        returnId: correctionId, signerRole: 'taxpayer', signatureMethod: 'typed_name', typedName: 'Synthetic Filer',
      })).status).toBe(201);
      await completeCeremony(correctionId);
      const corrected = await reviewer.post(`/api/efile/${correctionId}/submit`).send({});
      expect(corrected.status, JSON.stringify(corrected.body)).toBe(202);
      expect(mefRequests).toBe(2);
      expect(outboundId).not.toBe(rejectedId);
      expect(outboundXml).toContain('<WagesSalariesAndTipsAmt>46000</WagesSalariesAndTipsAmt>');
      expect(sql(`SELECT document_hash FROM jawn_vita_efile_diy.signature_records
        WHERE return_id = '${correctionId}'`)).toBe(createHash('sha256').update(outboundXml).digest('hex'));
      const correctedStatus = await payer.get(`/api/efile/${correctionId}/status`);
      expect(correctedStatus.status).toBe(200);
      expect(correctedStatus.body).toMatchObject({
        status: 'accepted',
        submissionId: outboundId,
        attempts: [{ attempt: 1, acknowledgementId: outboundId, acknowledgementStatus: 'accepted' }],
      });
      expect((await payer.get(`/api/efile/${returnId}/status`)).body).toEqual(status.body);
      expect(originalEvidence()).toBe(rejectedEvidence);
      expect(sql(`SELECT count(*) FROM jawn_vita_efile_diy.efile_transmissions
        WHERE return_id = '${returnId}'`)).toBe('1');
    }
    expect((await payer.post('/api/auth/logout').send({})).status).toBe(200);
    expect((await payer.get('/api/auth/me')).status).toBe(401);
    expect(Number(sql('SELECT count(*) FROM jawn_vita_efile_diy.session'))).toBe(3);
  }, 60_000);
});
