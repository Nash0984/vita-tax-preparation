/**
 * Separation-of-duties (SoD) middleware for VITA quality review / approval.
 *
 * A quality-review or approval request MUST be rejected (422) when the reviewer
 * is the same person who prepared the return. The preparer is resolved from the
 * ERO attestation (or the return record). On any lookup error the middleware
 * fails CLOSED (503). Violations are audited as VITA_SOD_VIOLATION.
 */

import type { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../platform/db';
import { eroAttestations, federalTaxReturns } from '@shared/schema';
import { recordAudit, recordRequiredDenialAudit } from './audit';
import { createLogger } from '../platform/logger.service';
import {
  assertSeparationOfDuties,
  evaluateSeparationOfDuties,
  SeparationOfDutiesError,
} from '../vita/sod/separationOfDuties';

const log = createLogger('sod');

/**
 * Resolve the preparer user id for a return, preferring the ERO attestation.
 */
export async function resolvePreparer(
  returnId: string,
): Promise<string | null> {
  const attestations = await db
    .select({ preparerUserId: eroAttestations.preparerUserId })
    .from(eroAttestations)
    .where(eq(eroAttestations.returnId, returnId))
    .limit(1);
  if (attestations.length > 0) return attestations[0].preparerUserId;

  const returns = await db
    .select({
      taxpayerUserId: federalTaxReturns.taxpayerUserId,
      review: federalTaxReturns.qualityReview,
    })
    .from(federalTaxReturns)
    .where(eq(federalTaxReturns.id, returnId))
    .limit(1);
  if (returns.length > 0) {
    const review = returns[0].review as Record<string, unknown> | null;
    const preparer = review?.preparerUserId;
    if (typeof preparer === 'string') return preparer;
  }
  return null;
}

/**
 * Middleware guarding review/approval endpoints. Reads returnId from
 * req.params.id or req.params.returnId or req.body.returnId.
 */
export function enforceSeparationOfDuties() {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    const returnId = (req.params?.id ||
      req.params?.returnId ||
      (req.body?.returnId as string | undefined)) as string | undefined;
    const reviewerId = req.user?.id;

    if (!returnId) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'returnId required' },
      });
      return;
    }
    if (!reviewerId) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication required',
        },
      });
      return;
    }

    let preparerId: string | null;
    try {
      preparerId = await resolvePreparer(returnId);
    } catch (err) {
      // Fail CLOSED on lookup error.
      log.error('SoD preparer lookup failed; failing closed', {
        returnId,
        error: err instanceof Error ? err.message : String(err),
      });
      await recordRequiredDenialAudit(req, {
        tenantId: req.tenant?.tenantId,
        userId: reviewerId,
        action: 'VITA_SOD_LOOKUP_ERROR',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'failure',
      });
      res.status(503).json({
        error: {
          code: 'SOD_LOOKUP_UNAVAILABLE',
          message: 'Unable to verify separation of duties',
        },
      });
      return;
    }

    // Fail closed: an unknown preparer is a denial, not a pass.
    const decision = evaluateSeparationOfDuties({ preparerId, reviewerId });
    if (!decision.allowed) {
      await recordAudit({
        tenantId: req.tenant?.tenantId,
        userId: reviewerId,
        action:
          decision.reason === 'reviewer_is_preparer'
            ? 'VITA_SOD_VIOLATION'
            : 'VITA_SOD_PREPARER_UNKNOWN',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'denied',
        details: { reason: decision.reason },
      });
      const err = new SeparationOfDutiesError(decision.reason);
      res.status(422).json({ error: { code: err.code, message: err.message } });
      return;
    }

    next();
  };
}

/**
 * Programmatic SoD assertion for services (returns throwing check).
 * Throws on violation; used by consent/signature gating.
 */
export async function assertDifferentReviewer(
  returnId: string,
  reviewerUserId: string,
): Promise<void> {
  const preparerId = await resolvePreparer(returnId);
  assertSeparationOfDuties({ preparerId, reviewerId: reviewerUserId });
}

// keep `and` referenced for future composite lookups
void and;
