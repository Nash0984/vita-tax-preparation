/**
 * One-time update of the stored fingerprint (sha256 checksum) of the edited
 * 0000_jawn_vita_efile_diy_baseline migration in an existing database.
 *
 * The baseline's account (role) statements moved to the administrator's
 * one-time setup ("Database accounts" in the README), so the file's bytes,
 * and its fingerprint, changed. Its schema statements did not. db:migrate
 * requires every stored fingerprint to equal the checked-in file, so an
 * existing database refuses to migrate until this runs once.
 *
 * It connects with JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL, takes the same
 * advisory lock as db:migrate, and changes one ledger row in one transaction:
 * only when the stored value is the fingerprint of the file before that edit.
 * It refuses any other stored value, and it changes nothing when the row is
 * already current.
 */
import pg from 'pg';
import { discoverVitaMigrations } from './migrationLedger';
import {
  assertVitaMigrationIdentity,
  validateVitaMigrationUrl,
} from './databaseUrlContract';
import { ownerConnection } from './platform/privateNetworkDatabase';

const baselineId = '0000_jawn_vita_efile_diy_baseline';
/** Fingerprint of the baseline before the account statements moved out. */
const PREVIOUS_BASELINE_CHECKSUM =
  '0a37ba86ed46e332424569dc2cf132cdc20be79b9d791bff4d2f195518de57e7';
/** Fingerprint of the baseline after the account statements moved out. */
const CURRENT_BASELINE_CHECKSUM =
  '531abd7d43397dee40251596d990ea52383018eb0dd3634d4df8eb587c9b6c2e';
const runnerLedger = 'jawn_vita_efile_diy._migration_runner_history';
const lockKey = 'jawn:lifecycle:jawn_vita_efile_diy:db:migrate';
const migrationRole = 'jawn_vita_efile_diy_migrations';
/** Same connection wait as db:migrate (server/migrate.ts). */
const connectionTimeoutMillis = 30_000;

/** Refuses to run unless the checked-in baseline is the file this command was written for. */
function assertBaselineFileIsCurrent(): void {
  const fileChecksum = discoverVitaMigrations().find(
    ({ id }) => id === baselineId,
  )?.checksum;
  if (fileChecksum !== CURRENT_BASELINE_CHECKSUM) {
    throw new Error(
      `Refusing update: ${baselineId}.sql has fingerprint ${fileChecksum ?? 'none'}, not the one this command was written for`,
    );
  }
}

/** Reads and checks the migration connection URL from its environment variable. */
function migrationConnectionString(): string {
  const migrationUrl = process.env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL;
  if (!migrationUrl) {
    throw new Error(
      'JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL is required for db:baseline-checksum:update',
    );
  }
  return validateVitaMigrationUrl(migrationUrl);
}

/** Refuses any database or login other than the VITA migration login. */
async function assertMigrationIdentity(
  client: pg.PoolClient,
  expectedLogin: string,
): Promise<void> {
  const identity = await client.query<{
    database_identity: string;
    current_role: string;
    session_role: string;
  }>(
    'SELECT current_database() AS database_identity, current_user AS current_role, session_user AS session_role',
  );
  if (!identity.rows[0])
    throw new Error('VITA migration database identity is unavailable');
  assertVitaMigrationIdentity(identity.rows[0], expectedLogin);
}

/** Reads the baseline's ledger row and locks it until the transaction ends. */
async function readStoredChecksum(client: pg.PoolClient): Promise<string> {
  const stored = await client.query<{ checksum: string }>(
    `SELECT checksum FROM ${runnerLedger} WHERE migration_id = $1 FOR UPDATE`,
    [baselineId],
  );
  const checksum = stored.rows[0]?.checksum;
  if (checksum === undefined) {
    throw new Error(
      `Refusing update: ${runnerLedger} has no ${baselineId} row`,
    );
  }
  return checksum;
}

/** Replaces the previous fingerprint with the current one in exactly one row. */
async function replacePreviousChecksum(client: pg.PoolClient): Promise<void> {
  const updated = await client.query(
    `UPDATE ${runnerLedger} SET checksum = $2 WHERE migration_id = $1 AND checksum = $3`,
    [baselineId, CURRENT_BASELINE_CHECKSUM, PREVIOUS_BASELINE_CHECKSUM],
  );
  if (updated.rowCount !== 1) {
    throw new Error(
      `Refusing update: ${baselineId} changed while it was being updated`,
    );
  }
}

/** Leaves a current row alone, updates the previous fingerprint, and refuses anything else. */
async function updateStoredChecksum(client: pg.PoolClient): Promise<string> {
  const checksum = await readStoredChecksum(client);
  if (checksum === CURRENT_BASELINE_CHECKSUM) {
    return `${baselineId} fingerprint is already current; nothing changed.`;
  }
  if (checksum !== PREVIOUS_BASELINE_CHECKSUM) {
    throw new Error(
      `Refusing update: the stored ${baselineId} fingerprint is ${checksum}, not ${PREVIOUS_BASELINE_CHECKSUM}`,
    );
  }
  await replacePreviousChecksum(client);
  return `${baselineId} fingerprint updated from ${PREVIOUS_BASELINE_CHECKSUM} to ${CURRENT_BASELINE_CHECKSUM}.`;
}

/** Runs the update as the migration role in one transaction, rolled back on any error. */
async function updateInTransaction(client: pg.PoolClient): Promise<string> {
  await client.query('BEGIN');
  try {
    await client.query(`SET LOCAL ROLE ${migrationRole}`);
    const outcome = await updateStoredChecksum(client);
    await client.query('COMMIT');
    return outcome;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** Releases the advisory lock when it was taken, then always closes the connection. */
async function releaseConnection(
  client: pg.PoolClient,
  pool: pg.Pool,
  locked: boolean,
): Promise<void> {
  try {
    if (locked) {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [
        lockKey,
      ]);
    }
  } finally {
    client.release(true);
    await pool.end();
  }
}

async function updateBaselineChecksum(): Promise<string> {
  assertBaselineFileIsCurrent();
  const connectionString = migrationConnectionString();
  const owner = ownerConnection(connectionString);
  const expectedLogin = decodeURIComponent(new URL(owner.connectionString).username);
  const pool = new pg.Pool({
    connectionString: owner.connectionString,
    ssl: owner.ssl,
    max: 1,
    connectionTimeoutMillis,
    application_name: 'jawn-vita-migrations',
  });
  const client = await pool.connect();
  let locked = false;
  try {
    await assertMigrationIdentity(client, expectedLogin);
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
      lockKey,
    ]);
    locked = true;
    return await updateInTransaction(client);
  } finally {
    await releaseConnection(client, pool, locked);
  }
}

updateBaselineChecksum().then(
  (outcome) => console.log(`[baseline-checksum] ${outcome}`),
  (error: unknown) => {
    console.error(
      '[baseline-checksum] FATAL:',
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  },
);
