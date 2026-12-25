/**
 * Run read-only startup checks before binding the VITA listener.
 *
 * The listener is a callback so a missing database-boundary fact can be
 * asserted without opening a socket or connecting to a shared database.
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
