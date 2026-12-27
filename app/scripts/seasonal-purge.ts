/**
 * Stage 7 manual/cron CLI for seasonal retention purge.
 *
 * Usage:
 *   pnpm --filter ./app run ops:seasonal-purge -- --tenant <tenantId>
 *   (or set VITA_TENANT_ID=<tenantId> or comma-separated VITA_SEASONAL_PURGE_TENANT_IDS)
 */
import { closeDatabase, withTenantDatabaseContext } from '../server/platform/db';
import { purgeExpiredSeasonalRecords } from '../server/compliance/seasonalRetention';

function parseTenants(argv: string[], env: NodeJS.ProcessEnv): string[] {
  const flagIndex = argv.indexOf('--tenant');
  if (flagIndex >= 0 && argv[flagIndex + 1]) {
    return [argv[flagIndex + 1].trim()].filter(Boolean);
  }
  const single = env.VITA_TENANT_ID?.trim();
  if (single) return [single];
  return (env.VITA_SEASONAL_PURGE_TENANT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

const tenants = parseTenants(process.argv.slice(2), process.env);
if (tenants.length === 0) {
  console.error('Pass --tenant <tenantId>, set VITA_TENANT_ID, or set VITA_SEASONAL_PURGE_TENANT_IDS.');
  process.exit(1);
}

const now = new Date();
try {
  for (const tenantId of tenants) {
    const counts = await withTenantDatabaseContext(tenantId, () =>
      purgeExpiredSeasonalRecords(tenantId, 'cli:seasonal-purge', now),
    );
    console.log(JSON.stringify({ tenantId, purgedAt: now.toISOString(), ...counts }));
  }
} finally {
  await closeDatabase();
}
