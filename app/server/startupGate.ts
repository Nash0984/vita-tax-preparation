// Ported from Nash0984/jawnarch/lib/domain-contracts/source/startupGate.ts
/**
 * Run all read-only startup checks before invoking the listener.
 *
 * Keeping the listener as a callback makes the ordering contract explicit and
 * gives each product a small, database-free seam for fail-closed tests.
 */
export async function runStartupBoundaryChecks(
  checks: readonly (() => Promise<void> | void)[],
  listen: () => Promise<void> | void,
): Promise<void> {
  for (const check of checks) {
    await check();
  }
  await listen();
}
