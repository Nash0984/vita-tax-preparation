/**
 * A Render Postgres database may carry a suffix on its name, and its default
 * user is whatever Render makes. db:provision must create the product database
 * when the address names another one, and refuse with a clear message when the
 * user cannot create roles. Disposable PostgreSQL, no Render account.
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
const runtimePassword = 'synthetic-runtime-fixture-password-render';

async function freePort(): Promise<number> {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve, reject) => probe.close(error => (error ? reject(error) : resolve())));
  return address.port;
}

describe('db:provision against a Render-style database', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-render-db-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  let port = 0;
  let started = false;
  const psql = (user: string, database: string, sql: string) =>
    execFileSync(path.join(pgBin, 'psql'), [`postgresql://${user}@127.0.0.1:${port}/${database}`, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
  const run = (script: string, user: string, database: string) =>
    execFileSync(path.join(cwd, 'node_modules/.bin/tsx'), [script], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90_000,
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
        JAWN_VITA_EFILE_DIY_DB_PASSWORD: runtimePassword,
        JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: `postgresql://${user}:pw@127.0.0.1:${port}/${database}`,
      },
    });

  beforeAll(async () => {
    mkdirSync(socket);
    execFileSync(path.join(pgBin, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
    port = await freePort();
    execFileSync(path.join(pgBin, 'pg_ctl'), ['-D', data, '-l', path.join(root, 'postgres.log'), '-o', `-F -p ${port} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start'], { stdio: 'ignore' });
    started = true;
    // Stand-in for managed Postgres where pgvector is available to non-superuser DB owners.
    psql('postgres', 'template1', 'CREATE SCHEMA IF NOT EXISTS pgvector_ext; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext; GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;');
    // The default user of a Render database, as far as the docs say: it owns its database.
    psql('postgres', 'postgres', 'CREATE ROLE render_user LOGIN CREATEROLE CREATEDB NOSUPERUSER');
    psql('postgres', 'postgres', 'CREATE DATABASE jawn_vita_efile_diy_a1b2 OWNER render_user');
    psql('postgres', 'postgres', 'CREATE ROLE weak_user LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB');
    psql('postgres', 'postgres', 'CREATE DATABASE weak_db OWNER weak_user');
    psql('postgres', 'postgres', 'CREATE ROLE nodb_user LOGIN CREATEROLE NOSUPERUSER NOCREATEDB');
    psql('postgres', 'postgres', 'CREATE DATABASE nodb_db OWNER nodb_user');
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

  it('stops with a clear message when the user cannot create roles', () => {
    expect(() => run('server/provisionRuntimeRole.ts', 'weak_user', 'weak_db')).toThrow(/CREATEROLE/);
  });

  it('stops with a clear message when the database is named differently and the user cannot create databases', () => {
    expect(() => run('server/provisionRuntimeRole.ts', 'nodb_user', 'nodb_db')).toThrow(/CREATEDB/);
  });

  it('creates jawn_vita_efile_diy when the address names a suffixed database, then migrates and starts there', async () => {
    run('server/provisionRuntimeRole.ts', 'render_user', 'jawn_vita_efile_diy_a1b2');
    run('server/provisionRuntimeRole.ts', 'render_user', 'jawn_vita_efile_diy_a1b2'); // safe to repeat
    expect(psql('postgres', 'postgres', `SELECT count(*) FROM pg_database WHERE datname = 'jawn_vita_efile_diy'`)).toBe('1');
    run('server/migrate.ts', 'render_user', 'jawn_vita_efile_diy_a1b2');
    const ledger = psql('postgres', 'jawn_vita_efile_diy', 'SELECT count(*) FROM jawn_vita_efile_diy._migration_runner_history');
    expect(ledger).toBe(String(discoverVitaMigrations().length));
    // Nothing was put in the suffixed database.
    expect(psql('postgres', 'jawn_vita_efile_diy_a1b2', `SELECT count(*) FROM pg_namespace WHERE nspname = 'jawn_vita_efile_diy'`)).toBe('0');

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
  }, 240_000);
});
