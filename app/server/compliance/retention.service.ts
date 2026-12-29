/**
 * Retention policy service.
 *
 * Tax records are tagged 'tax_7yr' (IRS 7-year retention). This service:
 *  - computeRetentionDeadline: 7 years from a base date for tax records.
 *  - sweepExpired: marks records purge-eligible (does NOT purge). Purging
 *    requires explicit coordinator approval (purge()).
 *  - legalHold is always respected: held records are never purge-eligible/purged.
 * Every action is audited.
 */

import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../platform/db';
import { vitaIntakeSessions } from '@shared/schema';
import { recordAudit } from '../compliance/audit';
import { createLogger } from '../platform/logger.service';

const logger = createLogger('retention');

const RETENTION_YEARS: Record<string, number> = {
  tax_7yr: 7,
};

export function computeRetentionDeadline(
  category: string,
  baseDate: Date = new Date(),
): Date {
  const years = RETENTION_YEARS[category] ?? 7;
  const d = new Date(baseDate);
  d.setFullYear(d.getFullYear() + years);
  return d;
}

/**
 * Mark records whose retention deadline has passed as purge-eligible — SCOPED to
 * a single tenant. Respects legalHold (held records are skipped). Does NOT
 * delete anything.
 */
export async function sweepExpired(
  tenantId: string,
  now: Date = new Date(),
): Promise<{ markedEligible: number }> {
  if (!tenantId) throw new Error('sweepExpired requires a tenantId');

  const eligible = await db
    .select({
      id: vitaIntakeSessions.id,
      tenantId: vitaIntakeSessions.tenantId,
    })
    .from(vitaIntakeSessions)
    .where(
      and(
        eq(vitaIntakeSessions.tenantId, tenantId),
        eq(vitaIntakeSessions.legalHold, false),
        isNull(vitaIntakeSessions.purgedAt),
        isNull(vitaIntakeSessions.purgeEligibleAt),
        lte(vitaIntakeSessions.retentionDeadline, now),
      ),
    );

  for (const row of eligible) {
    await db
      .update(vitaIntakeSessions)
      .set({ purgeEligibleAt: now, updatedAt: now })
      .where(
        and(
          eq(vitaIntakeSessions.id, row.id),
          eq(vitaIntakeSessions.tenantId, tenantId),
        ),
      );
    await recordAudit({
      tenantId: row.tenantId,
      action: 'VITA_RETENTION_MARKED_PURGE_ELIGIBLE',
      resourceType: 'intake_session',
      resourceId: row.id,
      outcome: 'success',
    });
  }

  logger.info('Retention sweep complete', {
    tenantId,
    markedEligible: eligible.length,
  });
  return { markedEligible: eligible.length };
}

/**
 * PLATFORM-LEVEL sweep across ALL tenants. INTERNAL ONLY — never exposed over
 * HTTP. Iterates each tenant's rows and applies the tenant-scoped sweep so audit
 * events carry the right tenant context.
 */
export async function sweepExpiredAllTenants(
  now: Date = new Date(),
): Promise<{ markedEligible: number }> {
  const rows = await db
    .select({ tenantId: vitaIntakeSessions.tenantId })
    .from(vitaIntakeSessions);
  const tenants = Array.from(new Set(rows.map((r) => r.tenantId)));
  let total = 0;
  for (const t of tenants) {
    const { markedEligible } = await sweepExpired(t, now);
    total += markedEligible;
  }
  return { markedEligible: total };
}

/**
 * Purge a purge-eligible record. REQUIRES the caller's tenantId + a coordinator
 * approver id. A session belonging to another tenant is treated as
 * NON-EXISTENT (404 / not_found) so ids are not enumerable across tenants.
 * Refuses to purge records under legal hold or not yet marked purge-eligible.
 */
export async function purge(
  sessionId: string,
  tenantId: string,
  approverUserId: string,
): Promise<{ purged: boolean; reason?: string }> {
  if (!tenantId) throw new Error('purge requires a tenantId');

  const rows = await db
    .select()
    .from(vitaIntakeSessions)
    .where(
      and(
        eq(vitaIntakeSessions.id, sessionId),
        eq(vitaIntakeSessions.tenantId, tenantId),
      ),
    )
    .limit(1);
  const session = rows[0];
  if (!session) {
    // Non-enumerating: do not reveal whether the id exists in another tenant.
    await recordAudit({
      tenantId,
      userId: approverUserId,
      action: 'VITA_RETENTION_PURGE_DENIED',
      resourceType: 'intake_session',
      resourceId: sessionId,
      outcome: 'denied',
      details: { reason: 'not_found' },
    });
    return { purged: false, reason: 'not_found' };
  }

  if (session.legalHold) {
    await recordAudit({
      tenantId: session.tenantId,
      userId: approverUserId,
      action: 'VITA_RETENTION_PURGE_BLOCKED_LEGAL_HOLD',
      resourceType: 'intake_session',
      resourceId: sessionId,
      outcome: 'denied',
    });
    return { purged: false, reason: 'legal_hold' };
  }

  if (!session.purgeEligibleAt) {
    return { purged: false, reason: 'not_purge_eligible' };
  }

  await db
    .update(vitaIntakeSessions)
    .set({
      purgedAt: new Date(),
      updatedAt: new Date(),
      primaryFirstName: null,
      primaryLastName: null,
      metadata: null,
    })
    .where(
      and(
        eq(vitaIntakeSessions.id, sessionId),
        eq(vitaIntakeSessions.tenantId, tenantId),
      ),
    );

  await recordAudit({
    tenantId: session.tenantId,
    userId: approverUserId,
    action: 'VITA_RETENTION_PURGED',
    resourceType: 'intake_session',
    resourceId: sessionId,
    outcome: 'success',
    details: { approvedBy: approverUserId },
  });

  return { purged: true };
}

/**
 * Set/clear a legal hold — SCOPED to the caller's tenant. A cross-tenant id is
 * non-enumerating (returns { updated: false, reason: "not_found" }).
 */
export async function setLegalHold(
  sessionId: string,
  hold: boolean,
  tenantId: string,
  actorUserId: string,
): Promise<{ updated: boolean; reason?: string }> {
  if (!tenantId) throw new Error('setLegalHold requires a tenantId');

  const rows = await db
    .update(vitaIntakeSessions)
    .set({ legalHold: hold, updatedAt: new Date() })
    .where(
      and(
        eq(vitaIntakeSessions.id, sessionId),
        eq(vitaIntakeSessions.tenantId, tenantId),
      ),
    )
    .returning();

  if (rows.length === 0) {
    await recordAudit({
      tenantId,
      userId: actorUserId,
      action: 'VITA_LEGAL_HOLD_DENIED',
      resourceType: 'intake_session',
      resourceId: sessionId,
      outcome: 'denied',
      details: { reason: 'not_found' },
    });
    return { updated: false, reason: 'not_found' };
  }

  await recordAudit({
    tenantId,
    action: hold ? 'VITA_LEGAL_HOLD_SET' : 'VITA_LEGAL_HOLD_CLEARED',
    userId: actorUserId,
    resourceType: 'intake_session',
    resourceId: sessionId,
    outcome: 'success',
  });
  return { updated: true };
}

export const retentionService = {
  computeRetentionDeadline,
  sweepExpired,
  sweepExpiredAllTenants,
  purge,
  setLegalHold,
};

// keep sql referenced for potential raw expressions
void sql;

export default retentionService;
