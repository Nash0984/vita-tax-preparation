import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { withDisposablePostgresCluster } from '../../support/disposable-postgres-cluster';
import { VITA_DATABASE_NAME, VITA_RUNTIME_ROLE } from '../../server/databaseUrlContract';

// Playwright's baseURL and webServer url use this port.
const appPort = 43129;
// 24 random bytes give a 48-character hex password for the runtime role.
const RUNTIME_PASSWORD_BYTES = 24;
const runtimePassword = randomBytes(RUNTIME_PASSWORD_BYTES).toString('hex');

let shutdownSignal: NodeJS.Signals | undefined;
let requestShutdown: () => void = () => {};
const shutdownRequested = new Promise<void>((resolve) => {
  requestShutdown = resolve;
});
// Playwright signals the whole process group, and tsx relays the signal too,
// so it can arrive twice. A persistent listener keeps the second one from
// killing the process before the cluster is stopped.
(['SIGTERM', 'SIGINT'] as const).forEach((signal) =>
  process.on(signal, () => {
    shutdownSignal ??= signal;
    requestShutdown();
  }),
);

// The spec uploads through Replit App Storage (server/platform/objectStorage.ts
// uses the 127.0.0.1:1106 sidecar). Stop before starting PostgreSQL when it is
// not configured, so the test fails with this reason instead of a timeout.
if (!process.env.PRIVATE_OBJECT_DIR?.trim()) {
  throw new Error(
    'PRIVATE_OBJECT_DIR is required: the tax document browser test uploads to Replit App Storage.',
  );
}

try {
  // The helper stops the cluster and removes its directory in a finally,
  // also when setup below fails.
  await withDisposablePostgresCluster(
    {
      proofName: 'The VITA tax document browser test',
      rootPrefix: 'vita-document-browser',
      databaseName: VITA_DATABASE_NAME,
    },
    async (cluster) => {
      // client_min_messages=warning hides the NOTICE lines that the baseline's
      // DROP ... IF EXISTS statements print on a new database.
      const psqlEnvironment = { ...cluster.environment, PGOPTIONS: '-c client_min_messages=warning' };
      const psql = (args: readonly string[]) =>
        cluster.run(
          'psql',
          ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', VITA_DATABASE_NAME, ...args],
          psqlEnvironment,
        );

      // The one-time administrator setup from the README ("Database accounts").
      await psql([
        '-c',
        `CREATE ROLE ${VITA_RUNTIME_ROLE} LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD '${runtimePassword}';
         CREATE ROLE jawn_vita_efile_diy_migrations NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;`,
      ]);
      const { discoverVitaMigrations } = await import('../../server/migrationLedger');
      // Migrations apply in ledger order, one after another.
      await discoverVitaMigrations().reduce(
        (applied, migration) => applied.then(() => psql(['-f', migration.path])),
        Promise.resolve(),
      );

      const runtimeUrl = new URL(cluster.databaseUrl(VITA_RUNTIME_ROLE));
      runtimeUrl.password = runtimePassword;
      process.env.SESSION_SECRET = 'browser-document-session-secret';
      process.env.AUDIT_HMAC_KEY ||= 'browser-document-audit-key';
      process.env.jawn_vita_efile_diy_database_role = VITA_RUNTIME_ROLE;
      process.env.JAWN_VITA_EFILE_DIY_DB_HOST = runtimeUrl.hostname;
      process.env.JAWN_VITA_EFILE_DIY_DB_PORT = runtimeUrl.port || '5432';
      process.env.JAWN_VITA_EFILE_DIY_DB_NAME = VITA_DATABASE_NAME;
      process.env.JAWN_VITA_EFILE_DIY_DB_USER = VITA_RUNTIME_ROLE;
      process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = runtimePassword;
      process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
      process.env.jawn_vita_efile_diy_serve_client = '1';

      const { hashPassword } = await import('../../server/identity/auth');
      const passwordHash = await hashPassword('browser generated password');
      await psql([
        '-c',
        `SET search_path TO jawn_vita_efile_diy,pg_catalog;
         INSERT INTO users(id,username,password_hash,role,tenant_id)
         VALUES
           ('tax-a','tax-a','${passwordHash}','taxpayer','tenant-a'),
           ('tax-b','tax-b','${passwordHash}','taxpayer','tenant-a'),
           ('tax-c','tax-c','${passwordHash}','taxpayer','tenant-b'),
           ('staff-a','staff-a','${passwordHash}','vita_preparer','tenant-a'),
           ('staff-b','staff-b','${passwordHash}','vita_preparer','tenant-b');
         INSERT INTO taxpayer_document_requests(
           id,tenant_id,taxpayer_user_id,document_type,status,notes,requested_by_user_id
         ) VALUES (
           'browser-request-a','tenant-a','tax-a','w2','requested','Browser upload request','tax-a'
         );`,
      ]);

      const { createApp } = await import('../../server/app');
      const { closeDatabase, pool } = await import('../../server/platform/db');
      let server: Server | undefined;
      try {
        server = await new Promise<Server>((resolve, reject) => {
          const listening = createApp({ sessionCookieSecure: false })
            .listen(appPort, '127.0.0.1', () => resolve(listening))
            .once('error', reject);
        });
        await shutdownRequested;
        // close() waits for open keep-alive connections from the browser;
        // closeAllConnections() ends them so cleanup is not cut off by SIGKILL.
        const closed = new Promise<void>((resolve) => server!.close(() => resolve()));
        server.closeAllConnections();
        await closed;
        const uploaded = await pool.query<{ object_path: string }>(
          'SELECT object_path FROM jawn_vita_efile_diy.taxpayer_tax_documents ORDER BY created_at DESC LIMIT 1',
        );
        const objectPath = uploaded.rows[0]?.object_path;
        if (objectPath) {
          const { deletePrivateObject, getPrivateObject } = await import('../../server/platform/objectStorage');
          await deletePrivateObject(await getPrivateObject(objectPath));
        }
      } finally {
        if (server?.listening) {
          server.close();
          server.closeAllConnections();
        }
        await closeDatabase();
      }
    },
  );
} catch (error) {
  // A requested stop ends with the helper's own interruption error once its
  // cleanup has succeeded; every other failure, cleanup failures included,
  // is reported.
  const expectedStop =
    shutdownSignal !== undefined &&
    error instanceof Error &&
    error.message === `Disposable PostgreSQL proof interrupted by ${shutdownSignal}.`;
  if (!expectedStop) throw error;
}
