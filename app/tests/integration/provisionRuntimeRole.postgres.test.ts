/**
 * The deploy runs db:provision, then db:migrate, with the Neon owner connection
 * and a generated runtime password. This test runs both on a disposable
 * PostgreSQL with a limited owner (as Neon's default owner is), twice, and then
 * runs the app's startup role checks as the runtime login.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverVitaMigrations } from '../../server/migrationLedger';

const cwd = path.resolve(import.meta.dirname, '../..');
const pgBin = path.dirname(execFileSync('sh', ['-c', 'command -v initdb'], { encoding: 'utf8' }).trim());

async function freePort(): Promise<number> {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve, reject) => probe.close(error => (error ? reject(error) : resolve())));
  return address.port;
}

describe('deploy provisioning on a limited owner role', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-provision-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const ownerPassword = 'synthetic-owner-fixture-pw';
  let runtimePassword = 'synthetic-runtime-fixture-password-one';
  let port = 0;
  let started = false;
  const psql = (user: string, database: string, sql: string) =>
    execFileSync(path.join(pgBin, 'psql'), [
      `postgresql://${user}@127.0.0.1:${port}/${database}`, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql,
    ], { encoding: 'utf8' }).trim();
  const run = (script: string) =>
    execFileSync(path.join(cwd, 'node_modules/.bin/tsx'), [script], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000,
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
        JAWN_VITA_EFILE_DIY_DB_PASSWORD: runtimePassword,
        JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL:
          `postgresql://neondb_owner:${ownerPassword}@127.0.0.1:${port}/jawn_vita_efile_diy`,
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
    // Stand-in for managed Postgres (e.g., Neon) where pgvector is available to non-superuser DB owners.
    psql('postgres', 'template1', 'CREATE SCHEMA IF NOT EXISTS pgvector_ext; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext; GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;');
    // Stand-in for neondb_owner: creates roles and databases, is no superuser.
    psql('postgres', 'postgres', 'CREATE ROLE neondb_owner LOGIN CREATEROLE CREATEDB NOSUPERUSER');
    psql('neondb_owner', 'postgres', 'CREATE DATABASE jawn_vita_efile_diy');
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

  it('refuses a runtime password shorter than 32 characters', () => {
    runtimePassword = 'short';
    expect(() => run('server/provisionRuntimeRole.ts')).toThrow();
    runtimePassword = 'synthetic-runtime-fixture-password-one';
  });

  it('creates both roles with no cluster powers, and repeats without error', () => {
    run('server/provisionRuntimeRole.ts');
    run('server/provisionRuntimeRole.ts');
    const rows = psql('postgres', 'postgres', `
      SELECT rolname || ':' || rolcanlogin || ':' || rolsuper || ':' || rolbypassrls || ':' || rolcreatedb || ':' || rolcreaterole || ':' || rolinherit
        FROM pg_roles WHERE rolname LIKE 'jawn_vita_efile_diy_%' ORDER BY rolname`).split('\n');
    expect(rows).toEqual([
      'jawn_vita_efile_diy_migrations:false:false:false:false:false:false',
      'jawn_vita_efile_diy_runtime:true:false:false:false:false:false',
    ]);
  });

  it('migrates through the owner connection, twice, and records every migration', () => {
    run('server/migrate.ts');
    const ledger = psql('postgres', 'jawn_vita_efile_diy',
      'SELECT migration_id FROM jawn_vita_efile_diy._migration_runner_history ORDER BY migration_id');
    expect(ledger.split('\n')).toEqual(discoverVitaMigrations().map(migration => migration.id));
    run('server/migrate.ts');
  }, 180_000);

  it('resets the runtime password on the next deploy, and the new password passes the boot checks', async () => {
    runtimePassword = 'synthetic-runtime-fixture-password-two';
    run('server/provisionRuntimeRole.ts');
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
