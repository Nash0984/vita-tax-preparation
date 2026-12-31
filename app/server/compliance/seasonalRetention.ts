/**
 * Stage 7 seasonal retention scheduling and purge orchestration.
 *
 * Uses active `vita_sites.season_ends_at` (when set in the future for the
 * current tenant under Force RLS) as `retain_until` across seasonal tables:
 *   - form8879_ceremonies / form8879_signature_requests
 *   - vita_ssn_blind_index / vita_carryforward_lookups
 *   - return_client_answers
 * Falls back to December 31 UTC of the year after creation when unset.
 */
import { sql } from 'drizzle-orm';
import { db, withTenantDatabaseContext } from '../platform/db';
import { recordAudit } from './audit';
import { createLogger } from '../platform/logger.service';
import { purgeExpiredCeremonies, retainUntilEndOfNextYear } from '../vita/ceremony/pgAdapters';
import { purgeExpiredCarryforward } from '../vita/carryforward/pgStore';
import { purgeExpiredClientAnswers } from '../filing/clientAnswers';

const logger = createLogger('seasonalRetention');

export interface SeasonalPurgeResult {
  ceremonies: number;
  signatureRequests: number;
  carryforwardIndexes: number;
  carryforwardLookups: number;
  clientAnswers: number;
  paTaxReturns: number;
  clientNotifications?: number;
  diyPins?: number;
}

const MAX_TIMER_INTERVAL_MS = 2_147_483_647;

async function purgeExpiredPaReturns(now: Date): Promise<number> {
  const result = (await db.execute(sql`
    DELETE FROM jawn_vita_efile_diy.pa_tax_returns
     WHERE retain_until <= ${now}
     RETURNING id
  `)) as unknown as { rows: Array<{ id: string }> };
  return result.rows.length;
}

async function purgeExpiredClientNotifications(now: Date): Promise<number> {
  const result = (await db.execute(sql`
    DELETE FROM jawn_vita_efile_diy.vita_client_notifications
     WHERE retain_until <= ${now}
     RETURNING id
  `)) as unknown as { rows: Array<{ id: string }> };
  return result.rows.length;
}

async function purgeExpiredDiyPins(now: Date): Promise<number> {
  const result = (await db.execute(sql`
    DELETE FROM jawn_vita_efile_diy.diy_self_select_pins
     WHERE retain_until <= ${now}
     RETURNING id
  `)) as unknown as { rows: Array<{ id: string }> };
  return result.rows.length;
}

const asDate = (value: unknown): Date | null => {
  if (value == null) return null;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Returns the latest future `season_ends_at` across active sites in the
 * current tenant context (enforced by Force RLS), or falls back to
 * December 31 UTC of the year after `createdAt`.
 */
export async function resolveTenantSeasonEnd(createdAt: Date): Promise<Date> {
  const result = (await db.execute(sql`
    SELECT MAX(season_ends_at) AS season_ends_at
      FROM jawn_vita_efile_diy.vita_sites
     WHERE active = true
       AND season_ends_at > ${createdAt.toISOString()}
  `)) as unknown as { rows: Array<{ season_ends_at: unknown }> };
  const configured = asDate(result.rows[0]?.season_ends_at);
  return configured ?? retainUntilEndOfNextYear(createdAt);
}

/**
 * Purges expired rows across all seasonal table groups in the caller's
 * tenant database context. Logs counts only — never PII or identifiers.
 */
export async function purgeExpiredSeasonalRecords(
  tenantId: string,
  actorUserId: string | undefined,
  now: Date = new Date(),
): Promise<SeasonalPurgeResult> {
  if (!tenantId) throw new Error('purgeExpiredSeasonalRecords requires a tenantId');
  const ceremonyCounts = await purgeExpiredCeremonies(now);
  const carryforwardCounts = await purgeExpiredCarryforward(now);
  const clientAnswers = await purgeExpiredClientAnswers(now);
  const paTaxReturns = await purgeExpiredPaReturns(now);
  const clientNotifications = await purgeExpiredClientNotifications(now);
  const diyPins = await purgeExpiredDiyPins(now);

  const counts: SeasonalPurgeResult = {
    ceremonies: ceremonyCounts.ceremonies,
    signatureRequests: ceremonyCounts.signatureRequests,
    carryforwardIndexes: carryforwardCounts.indexes,
    carryforwardLookups: carryforwardCounts.lookups,
    clientAnswers,
    paTaxReturns,
    ...(clientNotifications > 0 ? { clientNotifications } : {}),
    ...(diyPins > 0 ? { diyPins } : {}),
  };

  await recordAudit({
    tenantId,
    userId: actorUserId,
    action: 'VITA_SEASONAL_PURGE_COMPLETED',
    resourceType: 'seasonal_retention',
    resourceId: tenantId,
    outcome: 'success',
    details: { ...counts, clientNotifications, diyPins },
    useExistingTransaction: true,
  });

  logger.info('Seasonal retention purge complete', {
    tenantId,
    ...counts,
    clientNotifications,
    diyPins,
  });
  return counts;
}

/**
 * Opt-in background purge scheduler. Disabled unless
 * `VITA_SEASONAL_PURGE_INTERVAL_HOURS` is set to a positive number so serverless
 * sleep-when-idle deployments stay unaffected.
 * Because Force RLS restricts the runtime DB role to one tenant per context,
 * supply `VITA_SEASONAL_PURGE_TENANT_IDS` as a comma-separated list of tenant IDs.
 */
export function startSeasonalPurgeScheduler(
  env: NodeJS.ProcessEnv = process.env,
): { stop: () => void } | null {
  const rawHours = env.VITA_SEASONAL_PURGE_INTERVAL_HOURS?.trim();
  if (!rawHours) return null;
  const hours = Number(rawHours);
  if (!Number.isFinite(hours) || hours <= 0) {
    logger.warn('Ignoring invalid VITA_SEASONAL_PURGE_INTERVAL_HOURS value');
    return null;
  }
  const tenantIds = (env.VITA_SEASONAL_PURGE_TENANT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (tenantIds.length === 0) {
    logger.warn('Seasonal purge scheduler skipped: VITA_SEASONAL_PURGE_TENANT_IDS is empty');
    return null;
  }
  const intervalMs = Math.min(
    MAX_TIMER_INTERVAL_MS,
    Math.max(60_000, Math.round(hours * 60 * 60 * 1000)),
  );
  let inFlight = false;
  const runOnce = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const now = new Date();
      for (const tenantId of tenantIds) {
        try {
          await withTenantDatabaseContext(tenantId, () =>
            purgeExpiredSeasonalRecords(tenantId, undefined, now),
          );
        } catch (error) {
          logger.error('Scheduled seasonal purge failed', {
            tenantId,
            message: error instanceof Error ? error.message : 'unknown',
          });
        }
      }
    } finally {
      inFlight = false;
    }
  };
  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);
  timer.unref();
  logger.info('Seasonal retention purge scheduler enabled', { intervalHours: hours, tenantCount: tenantIds.length });
  return { stop: () => clearInterval(timer) };
}
