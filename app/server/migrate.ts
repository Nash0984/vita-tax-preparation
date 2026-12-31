/**
 * Explicit jawn_vita_efile_diy migration runner.
 *
 * This command is the only supported path for applying the checked-in VITA
 * boundary migrations. It uses an immutable checksum ledger and an advisory
 * lock, and it never runs during application startup.
 */
import { readFileSync } from 'node:fs';
import { discoverVitaMigrations, VITA_MIGRATION_IDS } from './migrationLedger';
import { validateAppliedMigrationPrefix } from '../support/migrationHistory';
import {
  assertVitaMigrationIdentity,
  validateVitaMigrationUrl,
} from './databaseUrlContract';
import pg from 'pg';
import { ownerConnection } from './platform/privateNetworkDatabase';
import { assertMigrationOwnerAccess } from '../support/migrationOwnerRole';

const { Pool } = pg;
const runnerLedger = 'jawn_vita_efile_diy._migration_runner_history';
const lockKey = 'jawn:lifecycle:jawn_vita_efile_diy:db:migrate';
const migrationRole = 'jawn_vita_efile_diy_migrations';
const runtimeRole = 'jawn_vita_efile_diy_runtime';

async function assertMigrationRole(client: pg.PoolClient): Promise<void> {
  await assertMigrationOwnerAccess(client,migrationRole);
}

async function inspectMigrationState(
  client: pg.PoolClient,
): Promise<{
  ledgerExists: boolean;
  ledgerOwner: string | null;
  schemaExists: boolean;
  schemaOwnedByMigrationRole: boolean;
  hasExistingSchemaObjects: boolean;
}> {
  const { rows } = await client.query<{
    ledger_exists: boolean;
    ledger_owner: string | null;
    schema_exists: boolean;
    schema_owned_by_migration_role: boolean;
    existing_schema_objects: boolean;
  }>(
    `SELECT
       to_regclass($1) IS NOT NULL AS ledger_exists,
       (
         SELECT pg_get_userbyid(c.relowner)
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname = '_migration_runner_history'
       ) AS ledger_owner,
       to_regnamespace('jawn_vita_efile_diy') IS NOT NULL AS schema_exists,
       EXISTS (
         SELECT 1 FROM pg_namespace
          WHERE nspname = 'jawn_vita_efile_diy'
            AND pg_get_userbyid(nspowner) = $2
       ) AS schema_owned_by_migration_role,
       EXISTS (
         SELECT 1
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname <> '_migration_runner_history'
         UNION ALL
         SELECT 1
           FROM pg_proc AS p
           JOIN pg_namespace AS n ON n.oid = p.pronamespace
          WHERE n.nspname = 'jawn_vita_efile_diy'
         UNION ALL
         SELECT 1
           FROM pg_type AS t
           JOIN pg_namespace AS n ON n.oid = t.typnamespace
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND t.typrelid = 0
            AND t.typtype <> 'p'
       ) AS existing_schema_objects`,
    [runnerLedger, migrationRole],
  );
  const state = rows[0];
  if (!state) throw new Error('Could not inspect VITA migration state');
  return {
    ledgerExists: state.ledger_exists,
    ledgerOwner: state.ledger_owner,
    schemaExists: state.schema_exists,
    schemaOwnedByMigrationRole: state.schema_owned_by_migration_role,
    hasExistingSchemaObjects: state.existing_schema_objects,
  };
}

async function loadApplied(
  client: pg.PoolClient,
  migrations: ReturnType<typeof discoverVitaMigrations>,
): Promise<Set<string>> {
  const { rows } = await client.query<{
    migration_id: string;
    checksum: string;
  }>(`SELECT migration_id, checksum FROM ${runnerLedger} ORDER BY migration_id`);
  return new Set(
    validateAppliedMigrationPrefix(
      'jawn_vita_efile_diy',
      migrations,
      rows,
    ),
  );
}

async function assertRunnerLedgerPrivileges(client: pg.PoolClient): Promise<void> {
  const { rows } = await client.query<{
    runtime_privileges: string[];
    runtime_can_grant: boolean;
    public_has_privileges: boolean;
    unexpected_role_has_privileges: boolean;
  }>(
    `SELECT
       COALESCE((
         SELECT array_agg(acl.privilege_type ORDER BY acl.privilege_type)
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace,
                LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname = '_migration_runner_history'
            AND acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = $1)
       ), ARRAY[]::text[]) AS runtime_privileges,
       EXISTS (
         SELECT 1
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace,
                LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname = '_migration_runner_history'
            AND acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = $1)
            AND acl.is_grantable
       ) AS runtime_can_grant,
       EXISTS (
         SELECT 1
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace,
                LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname = '_migration_runner_history'
            AND acl.grantee = 0
       ) AS public_has_privileges,
       EXISTS (
         SELECT 1
           FROM pg_class AS c
           JOIN pg_namespace AS n ON n.oid = c.relnamespace,
                LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS acl
          WHERE n.nspname = 'jawn_vita_efile_diy'
            AND c.relname = '_migration_runner_history'
            AND acl.grantee NOT IN (
              c.relowner,
              (SELECT oid FROM pg_roles WHERE rolname = $1),
              (SELECT oid FROM pg_roles WHERE rolname = $2)
            )
       ) AS unexpected_role_has_privileges`,
    [runtimeRole, migrationRole],
  );
  const state = rows[0];
  if (
    !state ||
    state.runtime_privileges.length !== 1 ||
    state.runtime_privileges[0] !== 'SELECT' ||
    state.runtime_can_grant ||
    state.public_has_privileges ||
    state.unexpected_role_has_privileges
  ) {
    throw new Error(
      `Refusing VITA migration: ${runnerLedger} must be private with SELECT granted only to ${runtimeRole}`,
    );
  }
}

async function run(): Promise<void> {
  const migrationUrl = process.env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL;
  if (!migrationUrl) {
    throw new Error(
      'JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL is required for db:migrate',
    );
  }
  const owner = ownerConnection(migrationUrl);
  const connectionString = validateVitaMigrationUrl(owner.connectionString);
  const expectedLogin = decodeURIComponent(new URL(connectionString).username);

  const migrations = discoverVitaMigrations();
  if (migrations.length === 0)
    throw new Error('No jawn_vita_efile_diy migrations were discovered');
  if (
    JSON.stringify(migrations.map((migration) => migration.id)) !==
    JSON.stringify(VITA_MIGRATION_IDS)
  ) {
    throw new Error(
      'Refusing VITA migration: source migrations do not match the current ordered migration catalog',
    );
  }

  const pool = new Pool({
    connectionString,
    ssl: owner.ssl,
    max: 1,
    connectionTimeoutMillis: 30_000,
    lock_timeout: 15_000,
    statement_timeout: 60_000,
    application_name: 'jawn-vita-migrations',
  });

  try {
    const client = await pool.connect();
    try {
      const identity = await client.query<{
        database_identity: string;
        current_role: string;
        session_role: string;
      }>(
        'SELECT current_database() AS database_identity, current_user AS current_role, session_user AS session_role',
      );
      if (!identity.rows[0]) throw new Error('VITA migration database identity is unavailable');
      assertVitaMigrationIdentity(identity.rows[0], expectedLogin);
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        lockKey,
      ]);
      await assertMigrationRole(client);
      const state = await inspectMigrationState(client);
      let applied: Set<string>;
      if (state.ledgerExists) {
        if (state.ledgerOwner !== migrationRole) {
          throw new Error(
            `Refusing VITA migration: ${runnerLedger} is owned by ${state.ledgerOwner ?? 'an unknown role'}, not ${migrationRole}; validate a non-destructive owner correction before retrying`,
          );
        }
        if (!state.schemaOwnedByMigrationRole) {
          throw new Error(
            `Refusing VITA migration: jawn_vita_efile_diy schema is not owned by ${migrationRole}`,
          );
        }
        applied = await loadApplied(client, migrations);
        await assertRunnerLedgerPrivileges(client);
      } else {
        if (state.hasExistingSchemaObjects) {
          throw new Error(
            'Refusing VITA migration: the existing schema has no exact runner checksum ledger; the baseline will not be replayed against existing data',
          );
        }
        if (state.schemaExists && !state.schemaOwnedByMigrationRole) {
          throw new Error(
            `Refusing VITA migration: empty jawn_vita_efile_diy schema is not owned by ${migrationRole}`,
          );
        }
        if (migrations[0]?.id !== '0000_jawn_vita_efile_diy_baseline') {
          throw new Error(
            'Refusing VITA migration: the clean-install baseline must be the first migration',
          );
        }
        applied = new Set();
      }

      const extCheck = await client.query("SELECT 1 FROM pg_extension WHERE extname = 'vector'");
      if (extCheck.rows.length === 0) {
        await client.query(`
          CREATE SCHEMA IF NOT EXISTS pgvector_ext;
          CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext;
          GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;
        `);
      }

      for (const migration of migrations) {
        if (applied.has(migration.id)) continue;

        console.log(`[migrate] applying ${migration.id}`);
        await client.query('BEGIN');
        try {
          await client.query(`SET LOCAL ROLE ${migrationRole}`);
          if (!state.ledgerExists && migration.id === '0000_jawn_vita_efile_diy_baseline') {
            await client.query(readFileSync(migration.path, 'utf8'));
            await client.query(`
              CREATE TABLE ${runnerLedger} (
                migration_id TEXT PRIMARY KEY,
                checksum TEXT NOT NULL,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
              );
              REVOKE ALL ON ${runnerLedger} FROM PUBLIC;
              REVOKE ALL ON ${runnerLedger} FROM ${runtimeRole};
              GRANT SELECT ON ${runnerLedger} TO ${runtimeRole};
            `);
          } else {
            await client.query(readFileSync(migration.path, 'utf8'));
          }
          await client.query(
            `INSERT INTO ${runnerLedger} (migration_id, checksum) VALUES ($1, $2)`,
            [migration.id, migration.checksum],
          );
          await client.query('COMMIT');
          applied.add(migration.id);
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }

      console.log(
        `[migrate] jawn_vita_efile_diy migrations complete (${migrations.length} discovered)`,
      );
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
        lockKey,
      ]);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

run().catch((error: unknown) => {
  console.error(
    '[migrate] FATAL:',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
