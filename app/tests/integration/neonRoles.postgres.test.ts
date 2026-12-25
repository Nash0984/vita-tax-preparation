/**
 * The owner pastes deploy/neon-roles.sql into Neon's SQL editor. This test runs
 * the same file on a disposable PostgreSQL with a limited owner role (as Neon's
 * default owner is: it can create roles and databases, it is not a superuser),
 * then runs the real migration command through the migration login and checks
 * that the runtime login passes the app's boot checks.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverVitaMigrations } from '../../server/migrationLedger';

const cwd = path.resolve(import.meta.dirname, '../..');
const pgBin = path.dirname(execFileSync('sh', ['-c', 'command -v initdb'], { encoding: 'utf8' }).trim());
const rolesSql = readFileSync(path.resolve(cwd, '../deploy/neon-roles.sql'), 'utf8');

async function freePort(): Promise<number> {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve, reject) => probe.close(error => (error ? reject(error) : resolve())));
  return address.port;
}

describe('deploy/neon-roles.sql on a limited owner role', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-neon-roles-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const migrationPassword = 'synthetic-migration-fixture-pw';
  const runtimePassword = 'synthetic-runtime-fixture-pw';
  let port = 0;
  let started = false;
  const psql = (user: string, database: string, sql: string) =>
    execFileSync(path.join(pgBin, 'psql'), [
      `postgresql://${user}@127.0.0.1:${port}/${database}`,
      '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql,
    ], { encoding: 'utf8', env: { ...process.env, PGPASSWORD: '' } }).trim();
  const migrate = () =>
    execFileSync(path.join(cwd, 'node_modules/.bin/tsx'), ['server/migrate.ts'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL:
          `postgresql://jawn_vita_efile_diy_migrate:${migrationPassword}@127.0.0.1:${port}/jawn_vita_efile_diy`,
      },
    });

  beforeAll(async () => {
    mkdirSync(socket);
    execFileSync(path.join(pgBin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    port = await freePort();
    execFileSync(path.join(pgBin, 'pg_ctl'), [
      '-D', data, '-l', path.join(root, 'postgres.log'),
      '-o', `-F -p ${port} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start',
    ], { stdio: 'ignore' });
    started = true;
    // Stand-in for neondb_owner: can create roles and databases, is no superuser.
    psql('postgres', 'postgres', 'CREATE ROLE neondb_owner LOGIN CREATEROLE CREATEDB NOSUPERUSER');
    psql('neondb_owner', 'postgres', 'CREATE DATABASE jawn_vita_efile_diy');
    const script = rolesSql
      .replace('<MIGRATION_PASSWORD>', migrationPassword)
      .replace('<RUNTIME_PASSWORD>', runtimePassword);
    execFileSync(path.join(pgBin, 'psql'), [
      `postgresql://neondb_owner@127.0.0.1:${port}/jawn_vita_efile_diy`,
      '-X', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '-',
    ], { input: script, stdio: ['pipe', 'ignore', 'pipe'] });
  }, 120_000);

  afterAll(() => {
    if (started) {
      try {
        execFileSync(path.join(pgBin, 'pg_ctl'), ['-D', data, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' });
      } catch {
        // The temporary directory is still removed below.
      }
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('has the placeholders the doc tells the owner to replace', () => {
    expect(rolesSql).toContain('<MIGRATION_PASSWORD>');
    expect(rolesSql).toContain('<RUNTIME_PASSWORD>');
  });

  it('creates three roles with no cluster powers', () => {
    const rows = psql('postgres', 'postgres', `
      SELECT rolname || ':' || rolcanlogin || ':' || rolsuper || ':' || rolbypassrls || ':' || rolcreatedb || ':' || rolcreaterole || ':' || rolinherit
        FROM pg_roles WHERE rolname LIKE 'jawn_vita_efile_diy_%' ORDER BY rolname`).split('\n');
    expect(rows).toEqual([
      'jawn_vita_efile_diy_migrate:true:false:false:false:false:true',
      'jawn_vita_efile_diy_migrations:false:false:false:false:false:false',
      'jawn_vita_efile_diy_runtime:true:false:false:false:false:false',
    ]);
  });

  it('migrates through the migration login, twice, and records every migration', () => {
    migrate();
    const ledger = psql('postgres', 'jawn_vita_efile_diy',
      'SELECT migration_id FROM jawn_vita_efile_diy._migration_runner_history ORDER BY migration_id');
    expect(ledger.split('\n')).toEqual(discoverVitaMigrations().map(migration => migration.id));
    migrate();
    expect(psql('postgres', 'jawn_vita_efile_diy',
      'SELECT count(*) FROM jawn_vita_efile_diy._migration_runner_history')).toBe(String(discoverVitaMigrations().length));
  }, 180_000);

  it('lets the runtime login pass the boot checks and read rows, but not change the schema', async () => {
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(port);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = runtimePassword;
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    const db = await import('../../server/platform/db');
    try {
      await db.assertRestrictedDatabaseRole();
      await db.assertTenantRlsCoverage();
    } finally {
      await db.closeDatabase();
    }
  }, 60_000);
});
