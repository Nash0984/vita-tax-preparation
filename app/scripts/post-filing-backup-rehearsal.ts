/**
 * Destructive only in an explicitly disposable database. The output is safe to
 * register as operational evidence: it contains no connection strings or FTI.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import { validateAppliedMigrationPrefix } from '../support/migrationHistory';
import { discoverVitaMigrations } from '../server/migrationLedger';

export const RPO_TARGET_HOURS = 24;
export const RTO_TARGET_HOURS = 4;
const TABLES = ['users', 'federal_tax_returns', 'post_filing_cases', 'post_filing_case_events', 'operational_evidence', 'audit_logs'] as const;

export function validateDisposableTarget(target: string): URL {
  const parsed = new URL(target);
  const database = decodeURIComponent(parsed.pathname.slice(1));
  if (!/^vita_disposable_[a-z0-9_]+$/i.test(database) ||
      /(?:^|[_-])(prod|production)(?:$|[_-])/i.test(database) ||
      /(?:^|[_-])(prod|production)(?:$|[_-])/i.test(parsed.hostname)) {
    throw new Error('refusing non-disposable or production-like target database');
  }
  return parsed;
}

export function backupAgeHours(backupTimestamp: Date, now = new Date()): number {
  return Math.max(0, now.getTime() - backupTimestamp.getTime()) / 3_600_000;
}

export function rehearsalResult(input: {
  schemaVerified: boolean;
  tableCounts: Record<string, number>;
  backupTimestamp: Date;
  startedAt: Date;
  finishedAt: Date;
  catalogChecks?: Record<string, boolean>;
}): Record<string, unknown> {
  const age = backupAgeHours(input.backupTimestamp, input.finishedAt);
  const rpoWithinTarget = age <= RPO_TARGET_HOURS;
  const measuredRtoSeconds = Math.max(0, input.finishedAt.getTime() - input.startedAt.getTime()) / 1000;
  const rtoWithinTarget = measuredRtoSeconds <= RTO_TARGET_HOURS * 3600;
  const catalogChecks = input.catalogChecks ?? {};
  const digest = createHash('sha256')
    .update(TABLES.map((table) => `${table}:${input.tableCounts[table] ?? 0}`).join('|') + '|' + JSON.stringify(catalogChecks))
    .digest('hex');
  return {
    ok: input.schemaVerified && rpoWithinTarget && rtoWithinTarget,
    observedAt: input.finishedAt.toISOString(),
    target: 'disposable',
    tables: TABLES.map((table_name) => ({ table_name, count: input.tableCounts[table_name] ?? 0 })),
    rowDigest: digest,
    backupAgeHours: age,
    rpoTargetHours: RPO_TARGET_HOURS,
    rpoWithinTarget,
    measuredRtoSeconds,
    rtoTargetHours: RTO_TARGET_HOURS,
    rtoWithinTarget,
    schemaVerified: input.schemaVerified,
    catalogChecks,
  };
}

function databaseArgs(parsed: URL, maintenanceDb = 'postgres'): string[] {
  const args = [`--maintenance-db=${maintenanceDb}`];
  if (parsed.hostname) args.push(`--host=${parsed.hostname}`);
  if (parsed.port) args.push(`--port=${parsed.port}`);
  if (parsed.username) args.push(`--username=${decodeURIComponent(parsed.username)}`);
  return args;
}

export function usage(): string {
  return 'Usage: tsx scripts/post-filing-backup-rehearsal.ts <dump-file> <disposable-database-url> [--backup-timestamp ISO-8601]';
}

export async function runRehearsal(argv: string[], now = new Date()): Promise<Record<string, unknown>> {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(usage());
    return { help: true };
  }
  const [dump, target, timestampFlag, timestampValue] = argv;
  if (!dump || !target || (timestampFlag && timestampFlag !== '--backup-timestamp') || (timestampFlag && !timestampValue)) {
    throw new Error(usage());
  }
  if (!fs.existsSync(dump)) throw new Error('source dump does not exist');
  const parsed = validateDisposableTarget(target);
  const dbName = decodeURIComponent(parsed.pathname.slice(1));
  const backupTimestamp = timestampValue ? new Date(timestampValue) : fs.statSync(dump).mtime;
  if (Number.isNaN(backupTimestamp.getTime())) throw new Error('invalid backup timestamp');
  const startedAt = now;
  const maintenanceArgs = databaseArgs(parsed);
  let pool: pg.Pool | undefined;
  try {
    execFileSync('createdb', [...maintenanceArgs, dbName], { stdio: 'ignore' });
    execFileSync('pg_restore', ['--no-owner', '--exit-on-error', '--dbname', target, dump], { stdio: 'ignore' });
    pool = new pg.Pool({ connectionString: target });
    const rows = await pool.query<{ table_name: string; count: string }>(
      `SELECT 'users' table_name, count(*)::text count FROM jawn_vita_efile_diy.users
       UNION ALL SELECT 'federal_tax_returns', count(*)::text FROM jawn_vita_efile_diy.federal_tax_returns
       UNION ALL SELECT 'post_filing_cases', count(*)::text FROM jawn_vita_efile_diy.post_filing_cases
       UNION ALL SELECT 'post_filing_case_events', count(*)::text FROM jawn_vita_efile_diy.post_filing_case_events
       UNION ALL SELECT 'operational_evidence', count(*)::text FROM jawn_vita_efile_diy.operational_evidence
       UNION ALL SELECT 'audit_logs', count(*)::text FROM jawn_vita_efile_diy.audit_logs`,
    );
    const counts = Object.fromEntries(rows.rows.map((row) => [row.table_name, Number(row.count)]));
    const migrationRows = await pool.query<{
      migration_id: string;
      checksum: string;
    }>(
      `SELECT migration_id, checksum
         FROM jawn_vita_efile_diy._migration_runner_history
        ORDER BY migration_id`,
    );
    const migrations = discoverVitaMigrations();
    const appliedMigrationIds = validateAppliedMigrationPrefix(
      'jawn_vita_efile_diy',
      migrations,
      migrationRows.rows,
    );
    const migrationHistoryReady = appliedMigrationIds.length === migrations.length;
    const checks = await pool.query<{ check_name: string; ok: boolean }>(
      `SELECT 'composite_fks' AS check_name, count(*) >= 4 AS ok FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='jawn_vita_efile_diy' AND c.conname IN ('post_filing_cases_taxpayer_fk','post_filing_cases_return_fk','post_filing_cases_assignee_fk','post_filing_cases_creator_fk')
       UNION ALL SELECT 'rls_forced', bool_and(c.relrowsecurity AND c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='jawn_vita_efile_diy' AND c.relname IN ('post_filing_cases','post_filing_case_events','operational_evidence')
       UNION ALL SELECT 'append_only_trigger', EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='jawn_vita_efile_diy' AND c.relname='post_filing_case_events' AND t.tgname='post_filing_case_events_append_only')
       UNION ALL SELECT 'related_return_user', EXISTS (SELECT 1 FROM jawn_vita_efile_diy.federal_tax_returns r JOIN jawn_vita_efile_diy.users u ON u.tenant_id=r.tenant_id AND u.id=r.taxpayer_user_id JOIN jawn_vita_efile_diy.post_filing_cases c ON c.tenant_id=r.tenant_id AND c.federal_return_id=r.id)
       UNION ALL SELECT 'audit_hashes', EXISTS (SELECT 1 FROM jawn_vita_efile_diy.audit_logs WHERE entry_hash IS NOT NULL AND length(entry_hash)>0)`,
    );
    const catalogChecks = Object.fromEntries(checks.rows.map((row) => [row.check_name, row.ok]));
    catalogChecks.migration_runner_history = migrationHistoryReady;
    const schemaVerified = rows.rows.length === TABLES.length && TABLES.every((table) => table in counts) && Object.values(catalogChecks).every(Boolean);
    return rehearsalResult({ schemaVerified, tableCounts: counts, catalogChecks, backupTimestamp, startedAt, finishedAt: new Date() });
  } finally {
    if (pool) await pool.end().catch(() => undefined);
    execFileSync('dropdb', [...maintenanceArgs, '--if-exists', dbName], { stdio: 'ignore' });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const result = await runRehearsal(process.argv.slice(2));
    console.log(JSON.stringify(result));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}