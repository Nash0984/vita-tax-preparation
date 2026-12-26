/**
 * Deploy step that makes the database ready for the migration runner. Safe to
 * repeat. It runs with the owner connection (JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL)
 * and the generated runtime password (JAWN_VITA_EFILE_DIY_DB_PASSWORD).
 *
 * - The runtime login is created, or its password and limits are reset. It has
 *   no superuser, BYPASSRLS, CREATEDB, CREATEROLE or schema ownership, the
 *   limits the app checks at startup.
 * - The migration owner role (NOLOGIN) is created when missing, may create the
 *   schema, and the owner connection may SET ROLE to it.
 */
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { VITA_DATABASE_NAME, validateVitaMigrationUrl } from './databaseUrlContract';
import { ownerConnection } from './platform/privateNetworkDatabase';

export const RUNTIME_ROLE = 'jawn_vita_efile_diy_runtime';
export const MIGRATION_OWNER_ROLE = 'jawn_vita_efile_diy_migrations';
// PostgreSQL 16 lets only a role with BYPASSRLS, REPLICATION or SUPERUSER change those
// attributes, even to turn them off. A role made here starts without them, so later runs
// change only the ordinary attributes and then verify the rest.
const RUNTIME_CREATE = 'LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION';
const RUNTIME_ALTER = 'LOGIN NOINHERIT NOCREATEDB NOCREATEROLE';
const OWNER_CREATE = 'NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION';
const OWNER_ALTER = 'NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE';

export interface RoleClient {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>;
  escapeLiteral: (value: string) => string;
}

async function roleExists(client: RoleClient, name: string): Promise<boolean> {
  const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
  return rows.length > 0;
}

export async function provisionRuntimeRole(client: RoleClient, runtimePassword: string): Promise<void> {
  if (runtimePassword.length < 32) {
    throw new Error('JAWN_VITA_EFILE_DIY_DB_PASSWORD must be at least 32 characters.');
  }
  const database = String((await client.query('SELECT current_database() AS name')).rows[0]?.name);
  const databaseIdentifier = `"${database.replace(/"/g, '""')}"`;
  const password = client.escapeLiteral(runtimePassword);

  if (await roleExists(client, MIGRATION_OWNER_ROLE)) {
    await client.query(`ALTER ROLE ${MIGRATION_OWNER_ROLE} ${OWNER_ALTER}`);
  } else {
    await client.query(`CREATE ROLE ${MIGRATION_OWNER_ROLE} ${OWNER_CREATE}`);
  }
  await client.query(`GRANT CONNECT, CREATE ON DATABASE ${databaseIdentifier} TO ${MIGRATION_OWNER_ROLE}`);
  await client.query(`GRANT ${MIGRATION_OWNER_ROLE} TO CURRENT_USER WITH INHERIT TRUE, SET TRUE`);

  if (await roleExists(client, RUNTIME_ROLE)) {
    await client.query(`ALTER ROLE ${RUNTIME_ROLE} ${RUNTIME_ALTER} PASSWORD ${password}`);
  } else {
    await client.query(`CREATE ROLE ${RUNTIME_ROLE} ${RUNTIME_CREATE} PASSWORD ${password}`);
  }
  await client.query(`GRANT CONNECT ON DATABASE ${databaseIdentifier} TO ${RUNTIME_ROLE}`);

  const { rows } = await client.query(
    `SELECT rolname FROM pg_roles WHERE rolname = ANY($1) AND (rolsuper OR rolbypassrls OR rolreplication)`,
    [[RUNTIME_ROLE, MIGRATION_OWNER_ROLE]],
  );
  if (rows.length > 0) {
    throw new Error(`Role ${String(rows[0]?.rolname)} has superuser, BYPASSRLS or replication. Drop it so this step can recreate it.`);
  }
}

/** Fail early, in plain words, when the owner connection cannot do what the steps below need. */
export async function assertOwnerCanProvision(
  client: RoleClient,
  needsCreateDatabase: boolean,
): Promise<void> {
  const { rows } = await client.query(
    'SELECT current_user AS name, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user',
  );
  const me = rows[0];
  if (!me) throw new Error('Cannot read the privileges of the database login.');
  if (me.rolsuper === true) return;
  if (me.rolcreaterole !== true) {
    throw new Error(
      `The database login "${String(me.name)}" cannot create roles (it lacks CREATEROLE). The site needs two roles it creates itself. Use a database login with CREATEROLE, such as the owner login of a Neon project.`,
    );
  }
  if (needsCreateDatabase && me.rolcreatedb !== true) {
    throw new Error(
      `The address names a database other than ${VITA_DATABASE_NAME}, and the login "${String(me.name)}" cannot create one (it lacks CREATEDB). Name the database ${VITA_DATABASE_NAME} in render.yaml, or use a login with CREATEDB.`,
    );
  }
}

async function main(): Promise<void> {
  const url = process.env.JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL;
  const password = process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD;
  if (!url || !password) {
    throw new Error('JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL and JAWN_VITA_EFILE_DIY_DB_PASSWORD are required.');
  }
  const owner = ownerConnection(url);
  const connect = async (connectionString: string) => {
    const client = new pg.Client({ connectionString, ssl: owner.ssl, application_name: 'jawn-vita-provision' });
    await client.connect();
    return client as unknown as RoleClient & { end: () => Promise<void> };
  };
  if (owner.originalDatabase !== VITA_DATABASE_NAME) {
    // Render may add a suffix to the database name and Railway calls it `railway`. Make the product database next to it.
    const first = await connect(owner.originalConnectionString);
    try {
      await assertOwnerCanProvision(first, true);
      const exists = await first.query('SELECT 1 FROM pg_database WHERE datname = $1', [VITA_DATABASE_NAME]);
      if (exists.rows.length === 0) await first.query(`CREATE DATABASE ${VITA_DATABASE_NAME}`);
    } finally {
      await first.end();
    }
  }
  const client = await connect(validateVitaMigrationUrl(owner.connectionString));
  try {
    await assertOwnerCanProvision(client, false);
    await provisionRuntimeRole(client, password);
    console.log('[provision] runtime role ready');
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('[provision] FATAL:', error instanceof Error ? error.message : 'failed');
    process.exit(1);
  });
}
