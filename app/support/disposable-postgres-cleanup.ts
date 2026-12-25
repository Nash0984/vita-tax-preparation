import { existsSync } from 'node:fs';

/**
 * The single cleanup boundary for disposable PostgreSQL rehearsals.
 *
 * Both cleanup operations are attempted even when the first one fails. This
 * keeps a stop failure from preventing removal of the temporary directory,
 * while callers remain responsible for preserving the original operation
 * failure when one exists.
 */

export type DisposableCleanupOperation = {
  name: string;
  run: () => void;
};

export function cleanupDisposablePostgres(
  operations: readonly DisposableCleanupOperation[],
): unknown[] {
  const failures: unknown[] = [];
  for (const operation of operations) {
    try {
      operation.run();
    } catch (error) {
      failures.push(error);
    }
  }
  return failures;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function stopDisposablePostgresCluster(
  dataDirectory: string,
  stop: () => void,
): void {
  if (!existsSync(dataDirectory)) return;
  try {
    stop();
  } catch (error) {
    const message = errorMessage(error).toLowerCase();
    if (
      message.includes('no server running') ||
      message.includes('server is not running') ||
      message.includes('does not exist')
    ) {
      return;
    }
    throw error;
  }
}
