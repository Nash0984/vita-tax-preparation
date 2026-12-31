/**
 * Database connection (lazy) for vita-efile-app.
 *
 * - Uses explicit PostgreSQL connection fields and the restricted VITA role.
 * - Lazy initialization: importing this module never throws, so unit tests that
 *   don't touch the DB can run. The first ACTUAL query fails with a clear error
 *   if database connection settings are missing or invalid.
 */

import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AsyncLocalStorage } from 'node:async_hooks';
import * as schema from '@shared/schema';
import { logger } from './logger.service';
import { createVitaPoolConfig } from './databaseConfig';
import { DatabaseUnavailableError } from './databaseUnavailable';

export { DatabaseUnavailableError, isDatabaseUnavailableError } from './databaseUnavailable';
import { VITA_MIGRATION_IDS } from '../migrationLedger';

/**
 * Accepts a lowercase SHA-256 digest: exactly 64 hex characters, for example
 * "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa".
 * Rejects an uppercase or short value, for example "ABC123".
 * Tester: https://regex101.com/?regex=%5E%5Ba-f0-9%5D%7B64%7D%24&testString=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
 */
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

let _pool: Pool | null = null;
let _db: NodePgDatabase<typeof schema> | null = null;
const tenantDatabases = new AsyncLocalStorage<NodePgDatabase<typeof schema>>();
const tenantIds = new AsyncLocalStorage<string>();

export interface VitaStartupEvidence {
  current_user: string;
  session_user: string;
  database_identity: string;
  schema_identity: string | null;
  search_path: string | null;
  rolsuper: boolean;
  rolbypassrls: boolean;
  rolcreaterole: boolean;
  rolcreatedb: boolean;
  nspname: string | null;
  has_schema_usage: boolean;
  has_schema_create: boolean;
  owns_vita_objects: boolean;
}

function hasProductSearchPath(searchPath: string | null): boolean {
  return (
    searchPath
      ?.split(',')
      .map((entry) => entry.trim())
      .join(',') === 'jawn_vita_efile_diy,pg_catalog'
  );
}

export function assertVitaRuntimeEvidence(role: VitaStartupEvidence): void {
  if (
    role.database_identity !== 'jawn_vita_efile_diy' ||
    role.schema_identity !== 'jawn_vita_efile_diy'
  ) {
    throw new Error(
      `VITA requires database identity jawn_vita_efile_diy, got ${role.database_identity}.`,
    );
  }
  if (!hasProductSearchPath(role.search_path)) {
    throw new Error(
      'VITA database search_path must be jawn_vita_efile_diy,pg_catalog.',
    );
  }
  if (
    role.rolsuper ||
    role.rolbypassrls ||
    role.rolcreaterole ||
    role.rolcreatedb
  ) {
    throw new Error(
      `Unsafe effective database role ${role.current_user}: SUPERUSER and BYPASSRLS roles are prohibited.`,
    );
  }
  if (
    role.current_user !== 'jawn_vita_efile_diy_runtime' ||
    role.session_user !== 'jawn_vita_efile_diy_runtime'
  ) {
    throw new Error(
      'VITA effective and session roles must be jawn_vita_efile_diy_runtime.',
    );
  }
  if (
    role.nspname !== 'jawn_vita_efile_diy' ||
    !role.has_schema_usage ||
    role.has_schema_create ||
    role.owns_vita_objects
  ) {
    throw new Error(
      'VITA role must have USAGE but not CREATE or ownership on jawn_vita_efile_diy.',
    );
  }
}

export function isDatabaseConfigured(): boolean {
  try {
    createVitaPoolConfig();
    return true;
  } catch {
    return false;
  }
}

/**
 * node-postgres emits "error" on the pool when the server ends an idle connection (a restart,
 * a failover, an administrator shutdown). Without a listener Node throws it as an uncaught
 * exception and the process exits. The pool drops that client and opens a new one on the next
 * query, so the right response is to log the code and carry on. The message is not logged: it
 * can carry a host name or a value.
 */
export function attachPoolErrorHandler(pool: Pick<Pool, 'on'>): void {
  pool.on('error', (error: Error & { code?: string }) => {
    logger.error('Idle database connection failed; the pool will open a new one', {
      code: error.code ?? 'unknown',
    });
  });
}

export function getPool(): Pool {
  if (!_pool) {
    let config;
    try {
      config = createVitaPoolConfig();
    } catch {
      throw new DatabaseUnavailableError();
    }
    _pool = new Pool(config);
    attachPoolErrorHandler(_pool);
  }
  return _pool;
}

function getDb(): NodePgDatabase<typeof schema> {
  if (!_db) {
    _db = drizzle(getPool(), { schema });
  }
  return _db;
}

/** The database client pinned to the current authenticated request, if any. */
export function getTenantDatabase(): NodePgDatabase<typeof schema> | undefined {
  return tenantDatabases.getStore();
}
export function getCurrentTenantId(): string | undefined {
  return tenantIds.getStore();
}

/**
 * Pin one pool connection to a request and scope PostgreSQL's RLS tenant
 * setting to its transaction.  SET LOCAL prevents a setting from leaking when
 * pg returns this connection to the pool.
 */
export interface TenantDatabaseContext {
  run(callback: () => void): void;
  finalize(outcome?: 'commit' | 'rollback'): Promise<void>;
}

export async function beginTenantDatabaseContext(
  tenantId: string,
): Promise<TenantDatabaseContext> {
  if (!tenantId)
    throw new Error('A tenant id is required for tenant database access');
  const client = await getPool().connect();
  let completed = false;
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'SET LOCAL search_path TO jawn_vita_efile_diy, pg_catalog',
    );
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      tenantId,
    ]);
    const tenantDb = drizzle(client, { schema });
    const run = (callback: () => void) => {
      tenantIds.run(tenantId, () => tenantDatabases.run(tenantDb, callback));
    };
    const finalize = async (outcome: 'commit' | 'rollback' = 'commit') => {
      if (completed) return;
      completed = true;
      try {
        await client.query(outcome === 'commit' ? 'COMMIT' : 'ROLLBACK');
      } catch (error) {
        if (outcome === 'commit') {
          try {
            await client.query('ROLLBACK');
          } catch {
            destroyClient = true;
          }
        } else {
          destroyClient = true;
        }
        throw error;
      } finally {
        client.release(destroyClient);
      }
    };
    return { run, finalize };
  } catch (error) {
    client.release(true);
    throw error;
  }
}

/** Run a bounded non-request operation (for example post-login auditing) in
 * the same pinned-connection tenant transaction model. Reuses an active tenant
 * transaction for the same tenant unless `options.isolated` is true. */
export async function withTenantDatabaseContext<T>(
  tenantId: string,
  run: () => Promise<T>,
  options?: { isolated?: boolean },
): Promise<T> {
  if (!tenantId)
    throw new Error('A tenant id is required for tenant database access');
  if (
    !options?.isolated &&
    getTenantDatabase() &&
    getCurrentTenantId() === tenantId
  ) {
    return await run();
  }
  const client = await getPool().connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'SET LOCAL search_path TO jawn_vita_efile_diy, pg_catalog',
    );
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      tenantId,
    ]);
    const tenantDb = drizzle(client, { schema });
    const result = await tenantIds.run(tenantId, () =>
      tenantDatabases.run(tenantDb, run),
    );
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient);
  }
}

/**
 * Authentication is the sole pre-tenant operation: a login must locate the
 * account before its tenant is known and session restoration must locate a
 * user by its opaque session id.  Its RLS exception is limited to `users` and
 * this helper always uses a short, separately marked transaction.
 */
export async function withAuthenticationBootstrap<T>(
  run: (database: NodePgDatabase<typeof schema>) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'SET LOCAL search_path TO jawn_vita_efile_diy, pg_catalog',
    );
    await client.query("SELECT set_config('app.auth_bootstrap', '1', true)");
    const result = await run(drizzle(client, { schema }));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient);
  }
}

/**
 * Run the one-time first-administrator transaction. The authentication
 * bootstrap policy permits the global empty-table check, while app.tenant_id
 * limits the inserted user and audit evidence to the selected product tenant.
 */
export async function withInitialAdminDatabaseContext<T>(
  tenantId: string,
  run: (database: NodePgDatabase<typeof schema>) => Promise<T>,
): Promise<T> {
  if (!tenantId) throw new Error('Initial administrator requires a tenant id');
  const client = await getPool().connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'SET LOCAL search_path TO jawn_vita_efile_diy, pg_catalog',
    );
    await client.query("SELECT set_config('app.auth_bootstrap', '1', true)");
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      tenantId,
    ]);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('jawn_vita_efile_diy.initial_admin_setup', 0))",
    );
    const tenantDb = drizzle(client, { schema });
    const result = await tenantIds.run(tenantId, () =>
      tenantDatabases.run(tenantDb, () => run(tenantDb)),
    );
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient);
  }
}

/** Value of app.product_id that opens the product_settings policy. */
const PRODUCT_SETTINGS_PRODUCT_ID = 'jawn_vita_efile_diy';

/**
 * Run a short transaction that may read or write product_settings, the
 * product-wide table with no tenant_id. Sets app.product_id for the
 * transaction only.
 *
 * Pass `tenantId` when the same transaction must also write tenant rows, such
 * as the audit entry for a setting change. The settings write and its audit
 * entry then commit or roll back together. Without `tenantId` the transaction
 * has no tenant scope, so it cannot touch any tenant table.
 */
export async function withProductSettingsContext<T>(
  run: (database: NodePgDatabase<typeof schema>) => Promise<T>,
  options: {tenantId?: string} = {},
): Promise<T> {
  const client = await getPool().connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query(
      'SET LOCAL search_path TO jawn_vita_efile_diy, pg_catalog',
    );
    await client.query("SELECT set_config('app.product_id', $1, true)", [
      PRODUCT_SETTINGS_PRODUCT_ID,
    ]);
    const scopedDb = drizzle(client, {schema});
    let result: T;
    const {tenantId} = options;
    if (tenantId) {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [
        tenantId,
      ]);
      result = await tenantIds.run(tenantId, () =>
        tenantDatabases.run(scopedDb, () => run(scopedDb)),
      );
    } else {
      result = await run(scopedDb);
    }
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient);
  }
}

/** Refuse to serve FTI from a role that can bypass row security. */
export async function assertRestrictedDatabaseRole(): Promise<void> {
  const result = await getPool().query<{
    current_user: string;
    session_user: string;
    database_identity: string;
    schema_identity: string | null;
    search_path: string | null;
    rolsuper: boolean;
    rolbypassrls: boolean;
    rolcreaterole: boolean;
    rolcreatedb: boolean;
    nspname: string | null;
    has_schema_usage: boolean;
    has_schema_create: boolean;
    owns_vita_objects: boolean;
  }>(
    `SELECT current_user, session_user, current_database() AS database_identity,
            current_schema() AS schema_identity,
            current_setting('search_path') AS search_path,
            r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb,
            n.nspname,
            has_schema_privilege(current_user, 'jawn_vita_efile_diy', 'USAGE') AS has_schema_usage,
            has_schema_privilege(current_user, 'jawn_vita_efile_diy', 'CREATE') AS has_schema_create,
            EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace vn ON vn.oid = c.relnamespace
              WHERE vn.nspname = 'jawn_vita_efile_diy' AND c.relowner = r.oid
            ) AS owns_vita_objects
       FROM pg_roles r
       LEFT JOIN pg_namespace n ON n.nspname = 'jawn_vita_efile_diy'
      WHERE r.rolname = current_user`,
  );
  const role = result.rows[0];
  if (!role) {
    throw new Error(
      'VITA database runtime role identity could not be resolved.',
    );
  }
  assertVitaRuntimeEvidence(role);
  const foreignProductAccess = await getPool().query<{ schema_name: string }>(
    `SELECT DISTINCT n.nspname AS schema_name
       FROM pg_namespace n
       JOIN pg_class c ON c.relnamespace = n.oid
      WHERE n.nspname LIKE 'jawn_%'
        AND n.nspname <> 'jawn_vita_efile_diy'
        AND has_schema_privilege(current_user, n.nspname, 'USAGE')
        AND (
          has_table_privilege(current_user, c.oid, 'SELECT')
          OR has_table_privilege(current_user, c.oid, 'INSERT')
          OR has_table_privilege(current_user, c.oid, 'UPDATE')
          OR has_table_privilege(current_user, c.oid, 'DELETE')
          OR has_table_privilege(current_user, c.oid, 'TRUNCATE')
        )`,
  );
  if (foreignProductAccess.rows.length > 0) {
    throw new Error(
      `VITA product boundary grants cross-product table access: ${foreignProductAccess.rows
        .map((row) => row.schema_name)
        .join(', ')}.`,
    );
  }
  logger.info('VITA product boundary preflight passed', {
    productBoundary: 'jawn_vita_efile_diy:jawn_vita_efile_diy',
    auditStream: 'jawn_vita_efile_diy.audit_event',
    runtimeIdentity: {
      currentUser: role.current_user,
      sessionUser: role.session_user,
    },
  });
}

/** Verify that a deployment did not skip the checked-in RLS migration. */
export async function assertTenantRlsCoverage(): Promise<void> {
  let migrationHistory: { migration_id: string; checksum: string }[];
  try {
    const result = await getPool().query<{
      migration_id: string;
      checksum: string;
    }>(
      `SELECT migration_id, checksum
         FROM jawn_vita_efile_diy._migration_runner_history
        ORDER BY migration_id`,
    );
    migrationHistory = result.rows;
  } catch (error) {
    throw new Error(
      `VITA authoritative migration runner history is missing or unreadable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (
    migrationHistory.length !== VITA_MIGRATION_IDS.length ||
    migrationHistory.some(
      (row, index) =>
        row.migration_id !== VITA_MIGRATION_IDS[index] ||
        !SHA256_HEX_PATTERN.test(row.checksum),
    )
  ) {
    throw new Error(
      `VITA authoritative migration runner history is incomplete or does not match the current ordered migration catalog (${migrationHistory.length}/${VITA_MIGRATION_IDS.length})`,
    );
  }

  const schemaCheck = await getPool().query<{
    schema_name: string | null;
    migration_ready: boolean;
    audit_ready: boolean;
    audit_owned_by_migration_role: boolean;
    audit_rls_ready: boolean;
    audit_policy_ready: boolean;
  }>(
    `SELECT to_regnamespace('jawn_vita_efile_diy')::text AS schema_name,
            TRUE AS migration_ready,
            to_regclass('jawn_vita_efile_diy.audit_event') IS NOT NULL AS audit_ready,
            EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'jawn_vita_efile_diy' AND c.relname = 'audit_event'
                 AND pg_get_userbyid(c.relowner) = 'jawn_vita_efile_diy_migrations'
            ) AS audit_owned_by_migration_role,
            EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'jawn_vita_efile_diy' AND c.relname = 'audit_event'
                 AND c.relrowsecurity AND c.relforcerowsecurity
            ) AS audit_rls_ready,
            EXISTS (
              SELECT 1 FROM pg_policies
               WHERE schemaname = 'jawn_vita_efile_diy'
                 AND tablename = 'audit_event'
                 AND policyname = 'vita_audit_read'
            ) AS audit_policy_ready`,
  );
  const expectedPolicies: Array<[string, string]> = [
    ['users', 'vita_tenant_isolation'],
    ['vita_sponsors', 'vita_tenant_isolation'],
    ['vita_sites', 'vita_tenant_isolation'],
    ['volunteer_certifications', 'vita_tenant_isolation'],
    ['volunteer_site_assignments', 'vita_tenant_isolation'],
    ['vita_site_hours', 'vita_tenant_isolation'],
    ['vita_intake_sessions', 'vita_tenant_isolation'],
    ['federal_tax_returns', 'vita_tenant_isolation'],
    ['maryland_tax_returns', 'vita_tenant_isolation'],
    ['pa_tax_returns', 'vita_tenant_isolation'],
    ['efile_transmissions', 'vita_tenant_isolation'],
    ['consent_records', 'vita_tenant_isolation'],
    ['signature_records', 'vita_tenant_isolation'],
    ['ero_attestations', 'vita_tenant_isolation'],
    ['form8879_signature_requests', 'vita_tenant_isolation'],
    ['form8879_ceremonies', 'vita_tenant_isolation'],
    ['return_client_answers', 'vita_tenant_isolation'],
    ['vita_ssn_blind_index', 'vita_tenant_isolation'],
    ['vita_carryforward_lookups', 'vita_tenant_isolation'],
    ['audit_logs', 'vita_tenant_isolation'],
    ['fti_access_logs', 'vita_tenant_isolation'],
    ['documents', 'vita_tenant_isolation'],
    ['document_chunks', 'vita_tenant_isolation'],
    ['vita_knowledge_chunks', 'vita_tenant_isolation'],
    ['issued_upload_capabilities', 'vita_tenant_isolation'],
    ['taxpayer_tax_documents', 'vita_tenant_isolation'],
    ['taxpayer_document_requests', 'vita_tenant_isolation'],
    ['vita_authority_appointments', 'vita_tenant_isolation'],
    ['vita_authority_invitations', 'vita_tenant_isolation'],
    ['vita_account_invitations', 'vita_tenant_isolation'],
    ['vita_webauthn_credentials', 'vita_tenant_isolation'],
    ['vita_webauthn_challenges', 'vita_tenant_isolation'],
    ['post_filing_cases', 'post_filing_tenant'],
    ['post_filing_case_events', 'post_filing_tenant'],
    ['operational_evidence', 'post_filing_tenant'],
    ['tax_screener_authority_publications', 'tax_screener_authority_tenant_isolation'],
    ['vita_client_notifications', 'vita_tenant_isolation'],
    ['diy_self_select_pins', 'vita_tenant_isolation'],
    ['product_settings', 'vita_product_settings'],
  ];
  const tables = expectedPolicies.map(([name]) => name);
  const policyNames = expectedPolicies.map(([, policy]) => policy);
  const result = await getPool().query<{
    relname: string;
    relrowsecurity: boolean;
    relforcerowsecurity: boolean;
    policyname: string | null;
  }>(
    `SELECT expected.relname, c.relrowsecurity, c.relforcerowsecurity, p.policyname
       FROM unnest($1::text[], $2::text[]) AS expected(relname, expected_policy)
       LEFT JOIN pg_namespace n ON n.nspname = 'jawn_vita_efile_diy'
       LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = expected.relname
       LEFT JOIN pg_policies p ON p.schemaname = n.nspname
         AND p.tablename = expected.relname AND p.policyname = expected.expected_policy`,
    [tables, policyNames],
  );
  assertVitaSchemaEvidence(schemaCheck.rows[0], result.rows, tables);
  const auditIntegrity = await getPool().query<{
    audit_logs_append_only: boolean;
    fti_access_logs_append_only: boolean;
    audit_timestamp_aware: boolean;
  }>(
    `SELECT
       (
         NOT has_table_privilege(
           current_user, 'jawn_vita_efile_diy.audit_logs', 'UPDATE, DELETE, TRUNCATE'
         )
         AND EXISTS (
           SELECT 1 FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'jawn_vita_efile_diy'
             AND c.relname = 'audit_logs'
             AND t.tgname = 'audit_logs_append_only'
             AND NOT t.tgisinternal
         )
       ) AS audit_logs_append_only,
       (
         NOT has_table_privilege(
           current_user, 'jawn_vita_efile_diy.fti_access_logs', 'UPDATE, DELETE, TRUNCATE'
         )
         AND EXISTS (
           SELECT 1 FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'jawn_vita_efile_diy'
             AND c.relname = 'fti_access_logs'
             AND t.tgname = 'fti_access_logs_append_only'
             AND NOT t.tgisinternal
         )
       ) AS fti_access_logs_append_only,
       (
         SELECT data_type = 'timestamp with time zone'
         FROM information_schema.columns
         WHERE table_schema = 'jawn_vita_efile_diy'
           AND table_name = 'audit_logs'
           AND column_name = 'timestamp'
       ) AS audit_timestamp_aware`,
  );
  const integrity = auditIntegrity.rows[0];
  if (
    !integrity?.audit_logs_append_only ||
    !integrity.fti_access_logs_append_only ||
    !integrity.audit_timestamp_aware
  ) {
    throw new Error(
      'VITA audit integrity preflight failed. Apply the append-only audit migration before startup.',
    );
  }
}

export function assertVitaSchemaEvidence(
  schemaCheck:
    | {
        schema_name: string | null;
        migration_ready: boolean;
        audit_ready: boolean;
        audit_owned_by_migration_role: boolean;
        audit_rls_ready: boolean;
        audit_policy_ready: boolean;
      }
    | undefined,
  rows: Array<{
    relname: string;
    relrowsecurity: boolean;
    relforcerowsecurity: boolean;
    policyname: string | null;
  }>,
  tables: readonly string[] = [
    'users',
    'vita_sponsors',
    'vita_sites',
    'volunteer_certifications',
    'volunteer_site_assignments',
    'vita_site_hours',
    'vita_intake_sessions',
    'federal_tax_returns',
    'maryland_tax_returns',
    'pa_tax_returns',
    'efile_transmissions',
    'consent_records',
    'signature_records',
    'ero_attestations',
    'form8879_signature_requests',
    'form8879_ceremonies',
    'return_client_answers',
    'vita_ssn_blind_index',
    'vita_carryforward_lookups',
    'audit_logs',
    'fti_access_logs',
    'documents',
    'document_chunks',
    'issued_upload_capabilities',
  ],
): void {
  if (
    schemaCheck?.schema_name !== 'jawn_vita_efile_diy' ||
    !schemaCheck.migration_ready ||
    !schemaCheck.audit_ready ||
    !schemaCheck.audit_owned_by_migration_role ||
    !schemaCheck.audit_rls_ready ||
    !schemaCheck.audit_policy_ready
  ) {
    throw new Error(
      'VITA database schema or migration/audit state is incomplete. Apply VITA migrations before startup.',
    );
  }
  const coverage = new Map(rows.map((row) => [row.relname, row]));
  const missing = tables.filter((table) => {
    const row = coverage.get(table);
    return (
      !row || !row.relrowsecurity || !row.relforcerowsecurity || !row.policyname
    );
  });
  if (missing.length) {
    throw new Error(
      `Tenant RLS preflight failed for: ${missing.join(', ')}. Apply VITA migrations before startup.`,
    );
  }
}

/**
 * Lazy proxy for the drizzle client. Accessing any property triggers connection
 * setup, which throws a clear error only if the DB is not configured.
 */
export const db = new Proxy({} as NodePgDatabase<typeof schema>, {
  get(_target, prop, receiver) {
    if (prop === Symbol.for('jawn.vita.tenantDatabaseActive')) {
      return Boolean(getTenantDatabase());
    }
    const real = getTenantDatabase() ?? getDb();
    const value = Reflect.get(real as object, prop, receiver);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});

/** Lazy proxy for the raw pg Pool. */
export const pool = new Proxy({} as Pool, {
  get(_target, prop, receiver) {
    const real = getPool();
    const value = Reflect.get(real as object, prop, receiver);
    return typeof value === 'function' ? value.bind(real) : value;
  },
});

export async function closeDatabase(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    _db = null;
  }
}
