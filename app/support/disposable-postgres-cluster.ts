import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import net from 'node:net';
import {
  cleanupDisposablePostgres,
  errorMessage,
  stopDisposablePostgresCluster,
} from './disposable-postgres-cleanup';
import { resolvePostgresWithVectorToolchain } from './postgres-with-pgvector';
import { runDisposableCommand } from './disposable-command';

const repositoryRoot = resolve(import.meta.dirname, '../..');

export interface DisposablePostgresCluster {
  rootDirectory: string;
  dataDirectory: string;
  socketDirectory: string;
  port: number;
  adminRole: string;
  environment: NodeJS.ProcessEnv;
  databaseUrl: (role: string, databaseName?: string) => string;
  run: (
    command: string,
    args: readonly string[],
    environment?: NodeJS.ProcessEnv,
  ) => Promise<void>;
}

export interface DisposablePostgresClusterOptions {
  proofName: string;
  rootPrefix: string;
  databaseName: string;
}

function findAvailablePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not determine an isolated PostgreSQL port.'));
        return;
      }
      server.close((error) =>
        error ? reject(error) : resolvePort(address.port),
      );
    });
  });
}

function databaseUrl(role: string, port: number, databaseName: string): string {
  return `postgresql://${encodeURIComponent(role)}@127.0.0.1:${port}/${encodeURIComponent(databaseName)}`;
}

function stopPostgres(
  pgCtl: string,
  dataDirectory: string,
  environment: NodeJS.ProcessEnv,
): void {
  if (!existsSync(join(dataDirectory, 'postmaster.pid'))) return;
  const result = spawnSync(
    pgCtl,
    ['-D', dataDirectory, '-m', 'immediate', '-w', 'stop'],
    {
      cwd: repositoryRoot,
      env: environment,
      encoding: 'utf8',
      timeout: 15_000,
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (
      /no server running|server is not running|does not exist/i.test(output)
    ) {
      return;
    }
    throw new Error(
      `PostgreSQL stop exited with ${
        result.signal ? `signal ${result.signal}` : `status ${result.status}`
      }: ${output.trim()}`,
    );
  }
}

export async function withDisposablePostgresCluster<T>(
  options: DisposablePostgresClusterOptions,
  operation: (cluster: DisposablePostgresCluster) => Promise<T>,
): Promise<T> {
  const rootDirectory = mkdtempSync(join(tmpdir(), `${options.rootPrefix}-`));
  const dataDirectory = join(rootDirectory, 'data');
  const socketDirectory = join(rootDirectory, 'socket');
  const adminRole = process.env.USER?.trim() || 'runner';
  let pgCtl: string | undefined;
  let clusterEnvironment: NodeJS.ProcessEnv | undefined;
  let requestedSignal: NodeJS.Signals | undefined;
  let result: T | undefined;
  let primaryFailure: unknown;

  const abortController = new AbortController();
  const onSignal = (signal: NodeJS.Signals) => {
    requestedSignal = signal;
    abortController.abort();
  };
  const onSigint = () => onSignal('SIGINT');
  const onSigterm = () => onSignal('SIGTERM');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);

  try {
    mkdirSync(socketDirectory);
    const port = await findAvailablePort();
    const postgresToolchain = resolvePostgresWithVectorToolchain({
      proofName: options.proofName,
      cwd: repositoryRoot,
    });
    const { binDir, initdb } = postgresToolchain;
    pgCtl = postgresToolchain.pgCtl;
    clusterEnvironment = {
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      HOME: process.env.HOME ?? '',
      PGHOST: socketDirectory,
      PGPORT: String(port),
      PGUSER: adminRole,
      PGDATABASE: 'postgres',
    };

    const run = (
      command: string,
      args: readonly string[],
      environment = clusterEnvironment!,
    ) =>
      runDisposableCommand(
        command,
        args,
        environment,
        abortController.signal,
        repositoryRoot,
      );

    await run(initdb, ['-D', dataDirectory, '-A', 'trust', '--no-locale']);
    await run(pgCtl, [
      '-D',
      dataDirectory,
      '-o',
      `-k ${socketDirectory} -p ${port} -h 127.0.0.1`,
      '-l',
      join(rootDirectory, 'postgres.log'),
      '-w',
      'start',
    ]);
    await run('createdb', [options.databaseName]);

    result = await operation({
      rootDirectory,
      dataDirectory,
      socketDirectory,
      port,
      adminRole,
      environment: clusterEnvironment,
      databaseUrl: (role, database = options.databaseName) =>
        databaseUrl(role, port, database),
      run,
    });
  } catch (error) {
    primaryFailure = error;
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);

    const cleanupFailures = cleanupDisposablePostgres([
      {
        name: 'PostgreSQL stop',
        run: () => {
          if (!pgCtl || !clusterEnvironment || !existsSync(dataDirectory)) {
            return;
          }
          stopDisposablePostgresCluster(dataDirectory, () =>
            stopPostgres(pgCtl!, dataDirectory, clusterEnvironment!),
          );
        },
      },
      {
        name: 'temporary-directory removal',
        run: () => rmSync(rootDirectory, { recursive: true, force: true }),
      },
    ]);

    if (requestedSignal) {
      process.exitCode = requestedSignal === 'SIGINT' ? 130 : 143;
      primaryFailure ??= new Error(
        `Disposable PostgreSQL proof interrupted by ${requestedSignal}.`,
      );
    }

    if (primaryFailure) {
      if (cleanupFailures.length > 0) {
        throw new Error(
          [
            errorMessage(primaryFailure),
            'Disposable PostgreSQL cleanup also failed:',
            ...cleanupFailures.map((failure) => `- ${errorMessage(failure)}`),
          ].join('\n'),
          { cause: primaryFailure },
        );
      }
      throw primaryFailure;
    }
    if (cleanupFailures.length > 0) {
      throw new Error(
        [
          'Disposable PostgreSQL cleanup failed:',
          ...cleanupFailures.map((failure) => `- ${errorMessage(failure)}`),
        ].join('\n'),
        { cause: cleanupFailures[0] },
      );
    }
  }

  return result as T;
}
