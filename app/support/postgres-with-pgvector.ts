import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type PostgresWithVectorToolchain = Readonly<{
  binDir: string;
  initdb: string;
  pgCtl: string;
  postgres: string;
  vectorControl: string;
}>;

export type ResolvePostgresWithVectorToolchainOptions = Readonly<{
  proofName: string;
  cwd?: string;
  environment?: NodeJS.ProcessEnv;
  configuredBinDir?: string;
}>;

const NIX_POSTGRES_WITH_VECTOR_EXPRESSION =
  'with import <nixpkgs> {}; postgresql_16.withPackages (ps: [ ps.pgvector ])';

function commandOutput(
  command: string,
  args: readonly string[],
  options: ResolvePostgresWithVectorToolchainOptions,
): string {
  return execFileSync(command, [...args], {
    cwd: options.cwd,
    env: options.environment,
    encoding: 'utf8',
  }).trim();
}

export function validatePostgresWithVectorBinDir(
  binDir: string,
  proofName: string,
  configuredShareDir?: string,
): PostgresWithVectorToolchain {
  const resolvedBinDir = resolve(binDir);
  const shareDir = resolve(
    configuredShareDir ?? join(resolvedBinDir, '..', 'share', 'postgresql'),
  );
  const toolchain = {
    binDir: resolvedBinDir,
    initdb: join(resolvedBinDir, 'initdb'),
    pgCtl: join(resolvedBinDir, 'pg_ctl'),
    postgres: join(resolvedBinDir, 'postgres'),
    vectorControl: join(shareDir, 'extension', 'vector.control'),
  } as const;
  const missing = [
    !existsSync(toolchain.initdb) && 'initdb',
    !existsSync(toolchain.pgCtl) && 'pg_ctl',
    !existsSync(toolchain.postgres) && 'postgres',
    !existsSync(toolchain.vectorControl) &&
      'share/postgresql/extension/vector.control',
  ].filter((entry): entry is string => Boolean(entry));

  if (missing.length > 0) {
    throw new Error(
      [
        `${proofName} requires a complete PostgreSQL-with-pgvector toolchain: ${resolvedBinDir}`,
        `Missing: ${missing.join(', ')}`,
      ].join('\n'),
    );
  }
  return toolchain;
}

export function resolvePostgresWithVectorToolchain(
  options: ResolvePostgresWithVectorToolchainOptions,
): PostgresWithVectorToolchain {
  const environment = options.environment ?? process.env;
  const configuredBinDir =
    options.configuredBinDir ?? environment.JAWN_REHEARSAL_POSTGRES_BIN_DIR;
  if (configuredBinDir) {
    return validatePostgresWithVectorBinDir(
      configuredBinDir,
      options.proofName,
    );
  }

  try {
    const binDir = commandOutput('pg_config', ['--bindir'], options);
    const shareDir = commandOutput('pg_config', ['--sharedir'], options);
    if (existsSync(join(shareDir, 'extension', 'vector.control'))) {
      return validatePostgresWithVectorBinDir(
        binDir,
        options.proofName,
        shareDir,
      );
    }
  } catch {
    // Fall through to the reproducible PostgreSQL + pgvector composition.
  }

  let composedPostgres: string;
  try {
    composedPostgres = commandOutput(
      'nix',
      [
        'build',
        '--no-link',
        '--print-out-paths',
        '--impure',
        '--expr',
        NIX_POSTGRES_WITH_VECTOR_EXPRESSION,
      ],
      options,
    );
  } catch (error) {
    throw new Error(
      [
        `${options.proofName} requires PostgreSQL 16 with pgvector available.`,
        'Install the repository PostgreSQL/pgvector package or set JAWN_REHEARSAL_POSTGRES_BIN_DIR to its bin directory.',
        error instanceof Error ? error.message : String(error),
      ].join('\n'),
      { cause: error },
    );
  }
  return validatePostgresWithVectorBinDir(
    join(composedPostgres, 'bin'),
    options.proofName,
  );
}
