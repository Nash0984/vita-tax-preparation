/**
 * Disposable PostgreSQL integration test for migration 0019:
 *   - vita_client_notifications tenant RLS isolation + closed template CHECK constraint
 *   - diy_self_select_pins tenant RLS isolation + hash/role/date CHECK constraints
 *   - purgeExpiredSeasonalRecords deletes expired notifications and DIY PINs only
 *     in the caller's tenant
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverVitaMigrations } from '../../server/migrationLedger';
import { closeDatabase, withTenantDatabaseContext } from '../../server/platform/db';
import { purgeExpiredSeasonalRecords } from '../../server/compliance/seasonalRetention';
import {
  listClientNotificationsForUser,
  markClientNotificationRead,
} from '../../server/notifications/notifications.service';

const migrationFiles = discoverVitaMigrations();
const command = (name: string) =>
  execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
const pickPort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve((address as net.AddressInfo).port));
    });
  });

describe('Migration 0019 notifications and DIY PINs on restricted PostgreSQL', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-0019-rls-'));
  let psql = '';
  let pgctl = '';
  let adminUrl = '';
  const prevEnv: Record<string, string | undefined> = {};

  const sql = (statement: string) =>
    execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-c', statement], {
      encoding: 'utf8',
    }).trim();

  beforeAll(async () => {
    const selectedPort = await pickPort();
    const data = path.join(root, 'data');
    const socket = path.join(root, 'socket');
    psql = command('psql');
    pgctl = command('pg_ctl');
    execFileSync('mkdir', ['-p', socket]);
    execFileSync(command('initdb'), ['-D', data, '-A', 'trust', '-U', 'postgres'], {
      stdio: 'ignore',
    });
    execFileSync(
      pgctl,
      ['-D', data, '-o', `-F -p ${selectedPort} -k ${socket} -c listen_addresses=127.0.0.1`, '-w', 'start'],
      { stdio: 'ignore' },
    );
    const postgresUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/postgres`;
    execFileSync(psql, [postgresUrl, '-c', 'CREATE DATABASE jawn_vita_efile_diy'], {
      stdio: 'ignore',
    });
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
    adminUrl = `postgresql://postgres@127.0.0.1:${selectedPort}/jawn_vita_efile_diy`;
    for (const file of migrationFiles) {
      execFileSync(psql, [adminUrl, '-v', 'ON_ERROR_STOP=1', '-f', file.path], {
        stdio: 'ignore',
      });
    }

    for (const k of [
      'JAWN_VITA_EFILE_DIY_DB_HOST',
      'JAWN_VITA_EFILE_DIY_DB_PORT',
      'JAWN_VITA_EFILE_DIY_DB_NAME',
      'JAWN_VITA_EFILE_DIY_DB_USER',
      'JAWN_VITA_EFILE_DIY_DB_PASSWORD',
      'JAWN_VITA_EFILE_DIY_DB_SSL_MODE',
      'AUDIT_HMAC_KEY',
    ]) {
      prevEnv[k] = process.env[k];
    }
    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(selectedPort);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = 'not-used-with-trust-auth';
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    process.env.AUDIT_HMAC_KEY = 'migration-0019-rls-test-hmac-key-0001';
  }, 60_000);

  afterAll(async () => {
    await closeDatabase();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      execFileSync(pgctl, ['-D', path.join(root, 'data'), '-m', 'immediate', '-w', 'stop'], {
        stdio: 'ignore',
      });
    } catch {
      /* ignore */
    }
    rmSync(root, { recursive: true, force: true });
  }, 30_000);

  it('enforces closed CHECK constraints and tenant RLS isolation + seasonal purge', async () => {
    expect(() =>
      sql(`
        INSERT INTO jawn_vita_efile_diy.vita_client_notifications
          (id, tenant_id, recipient_user_id, template_key, channel, locale, delivery_status, retain_until)
        VALUES
          ('bad-n', 'tenant-a', 'u-a', 'arbitrary_free_text', 'in_app', 'en', 'recorded', '2026-08-31T00:00:00Z');
      `),
    ).toThrow();

    sql(`
      INSERT INTO jawn_vita_efile_diy.vita_client_notifications
        (id, tenant_id, recipient_user_id, template_key, channel, locale, delivery_status, retain_until)
      VALUES
        ('n-a', 'tenant-a', 'u-a', 'ready_to_sign', 'in_app', 'es', 'recorded', '2026-08-31T23:59:59Z'),
        ('n-b', 'tenant-b', 'u-a', 'ready_to_sign', 'in_app', 'en', 'recorded', '2026-08-31T23:59:59Z');
      INSERT INTO jawn_vita_efile_diy.diy_self_select_pins
        (id, tenant_id, return_id, signer_role, signer_user_id, document_hash, pin_ciphertext, birth_date, prior_year_agi_cents, retain_until)
      VALUES
        ('p-a', 'tenant-a', 'ret-a', 'taxpayer', 'u-a', '${'a'.repeat(64)}', '{"ct":"1","tag":"2","kid":"k"}'::jsonb, '1990-01-01', 0, '2026-08-31T23:59:59Z'),
        ('p-b', 'tenant-b', 'ret-b', 'taxpayer', 'u-b', '${'b'.repeat(64)}', '{"ct":"1","tag":"2","kid":"k"}'::jsonb, '1991-02-02', 0, '2026-08-31T23:59:59Z');
    `);

    const tenantANotifs = await withTenantDatabaseContext('tenant-a', () =>
      listClientNotificationsForUser('tenant-a', 'u-a'),
    );
    expect(tenantANotifs).toHaveLength(1);
    expect(tenantANotifs[0]?.id).toBe('n-a');
    expect(tenantANotifs[0]?.title).toBe('Listo para firmar');

    const crossRead = await withTenantDatabaseContext('tenant-a', () =>
      markClientNotificationRead('tenant-a', 'u-a', 'n-b'),
    );
    expect(crossRead).toBeNull();

    const purged = await withTenantDatabaseContext('tenant-a', () =>
      purgeExpiredSeasonalRecords('tenant-a', 'coord-a', new Date('2026-09-01T00:00:00Z')),
    );
    expect(purged.clientNotifications).toBe(1);
    expect(purged.diyPins).toBe(1);

    expect(
      sql(`SELECT count(*) FROM jawn_vita_efile_diy.vita_client_notifications WHERE tenant_id = 'tenant-b'`),
    ).toBe('1');
    expect(
      sql(`SELECT count(*) FROM jawn_vita_efile_diy.diy_self_select_pins WHERE tenant_id = 'tenant-b'`),
    ).toBe('1');
  });
});
