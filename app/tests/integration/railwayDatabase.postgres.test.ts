/**
 * Runs the pre-deploy and start commands of docs/2026-12-26-railway-demo-settings.md
 * against a database set up like Railway's Postgres template: a superuser owner,
 * a database named `railway`, encrypted connections only, and a certificate from
 * its own authority. Disposable PostgreSQL, no Railway account.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverVitaMigrations } from '../../server/migrationLedger';

const app = path.resolve(import.meta.dirname, '../..');
const repository = path.resolve(app, '..');
const settings = readFileSync(path.join(repository, 'docs/2026-12-26-railway-demo-settings.md'), 'utf8');
const [preDeploy, start] = [...settings.matchAll(/```sh\n(.+)\n```/g)].map(match => match[1]);
const pgBin = path.dirname(execFileSync('sh', ['-c', 'command -v initdb'], { encoding: 'utf8' }).trim());
const HOST = 'postgres.railway.internal';
const ownerPassword = 'railway-owner-fixture-password';
const runtimePassword = 'railway-runtime-fixture-password-0123456789';

async function freePort(): Promise<number> {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve, reject) => probe.close(error => (error ? reject(error) : resolve())));
  return port;
}

describe('the Railway commands against a Railway-style database', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-railway-db-'));
  const data = path.join(root, 'data');
  const resolver = path.join(root, 'private-dns.mjs');
  let port = 0;
  let started = false;

  const psql = (database: string, sql: string) =>
    execFileSync(path.join(pgBin, 'psql'), ['-h', root, '-p', String(port), '-U', 'postgres', '-d', database, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
  const environment = (host = HOST) => ({
    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
    NODE_OPTIONS: `--import ${resolver}`,
    JAWN_VITA_EFILE_DIY_DB_HOST: host,
    JAWN_VITA_EFILE_DIY_DB_PORT: String(port),
    JAWN_VITA_EFILE_DIY_DB_NAME: 'jawn_vita_efile_diy',
    JAWN_VITA_EFILE_DIY_DB_USER: 'jawn_vita_efile_diy_runtime',
    JAWN_VITA_EFILE_DIY_DB_PASSWORD: runtimePassword,
    JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: `postgresql://postgres:${ownerPassword}@${host}:${port}/railway`,
  });
  const run = (command: string, env: NodeJS.ProcessEnv) =>
    spawnSync('/bin/bash', ['-c', command], { cwd: repository, encoding: 'utf8', timeout: 120_000, env });

  beforeAll(async () => {
    mkdirSync(path.join(root, 'certs'));
    const cert = (name: string) => path.join(root, 'certs', name);
    const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' });
    const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:secp384r1', '-nodes'];
    openssl('req', '-new', '-x509', ...key, '-days', '2', '-subj', '/CN=root-ca', '-keyout', cert('root.key'), '-out', cert('root.crt'));
    openssl('req', '-new', ...key, '-subj', '/CN=localhost', '-keyout', cert('server.key'), '-out', cert('server.csr'));
    openssl('x509', '-req', '-in', cert('server.csr'), '-days', '2', '-CA', cert('root.crt'), '-CAkey', cert('root.key'), '-CAcreateserial', '-out', cert('server.crt'));
    // Stands in for Railway's private DNS: any `.railway.internal` or `.example` name is this machine.
    writeFileSync(resolver, `import dns from 'node:dns';
const lookup = dns.lookup;
dns.lookup = (host, options, done) => lookup(/\\.(railway\\.internal|example)$/.test(host) ? '127.0.0.1' : host, options, done);
`);
    execFileSync(path.join(pgBin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    writeFileSync(path.join(data, 'pg_hba.conf'), 'local all all trust\nhostssl all all 127.0.0.1/32 scram-sha-256\n');
    appendFileSync(path.join(data, 'postgresql.conf'), `ssl = on\nssl_cert_file = '${cert('server.crt')}'\nssl_key_file = '${cert('server.key')}'\n`);
    port = await freePort();
    execFileSync(path.join(pgBin, 'pg_ctl'), ['-D', data, '-l', path.join(root, 'postgres.log'), '-o', `-F -p ${port} -k ${root} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
    started = true;
    psql('postgres', `ALTER ROLE postgres PASSWORD '${ownerPassword}'`);
    psql('postgres', 'CREATE DATABASE railway');
  }, 120_000);

  afterAll(() => {
    if (started) {
      try {
        execFileSync(path.join(pgBin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
      } catch {
        // The directory is removed below.
      }
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('refuses the same database under any other host name, because its certificate cannot be verified', () => {
    const env = environment('postgres.example');
    const result = run(preDeploy, { ...env, JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: `${env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL}?sslmode=verify-full` });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/certificate/);
    expect(psql('postgres', `SELECT count(*) FROM pg_roles WHERE rolname LIKE 'jawn_%'`)).toBe('0');
  });

  it('prepares the database as a superuser, twice, and leaves both app roles restricted', () => {
    for (let deploy = 0; deploy < 2; deploy += 1) {
      const result = run(preDeploy, environment());
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('[provision] runtime role ready');
      expect(result.stdout).toContain('migrations complete');
    }
    expect(psql('jawn_vita_efile_diy', 'SELECT count(*) FROM jawn_vita_efile_diy._migration_runner_history')).toBe(String(discoverVitaMigrations().length));
    expect(psql('postgres', `SELECT count(*) FROM pg_roles WHERE rolname LIKE 'jawn_%' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)`)).toBe('0');
    expect(psql('postgres', `SELECT count(*) FROM pg_auth_members WHERE member = 'jawn_vita_efile_diy_runtime'::regrole`)).toBe('0');
  }, 240_000);

  it('passes the startup checks over an encrypted connection as the restricted login', () => {
    const script = `
      const db = await import('./server/platform/db.ts');
      await db.assertRestrictedDatabaseRole();
      await db.assertTenantRlsCoverage();
      const { rows } = await db.getPool().query('SELECT ssl, usename FROM pg_stat_ssl JOIN pg_stat_activity USING (pid) WHERE pid = pg_backend_pid()');
      console.log('CONNECTION ' + JSON.stringify(rows[0]));
      await db.closeDatabase();`;
    const { JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: _owner, ...env } = environment();
    const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { cwd: app, encoding: 'utf8', timeout: 60_000, env });
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('CONNECTION {"ssl":true,"usename":"jawn_vita_efile_diy_runtime"}');
  }, 90_000);

  it('starts the web process without the owner address', () => {
    const command = start.replace('node dist/server/index.js', `node -p 'JSON.stringify([Object.values(process.env).some(value => value.includes(\\"${ownerPassword}\\")), process.cwd()])'`);
    expect(command).not.toBe(start);
    const result = run(command, environment());
    expect(JSON.parse(result.stdout)).toEqual([false, app]);
  });

  it('refuses to start the web process with the owner address still set', () => {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: app, encoding: 'utf8', timeout: 60_000,
      env: { ...environment(), SESSION_SECRET: 'fixture-session-secret', AUDIT_HMAC_KEY: 'fixture-audit-key' },
    });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain('is set in the web process');
    expect(result.stdout + result.stderr).not.toContain(ownerPassword);
  }, 90_000);
});
