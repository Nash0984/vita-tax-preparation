import { Router } from 'express';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { auditReconstruction } from './audit';
import { sweepExpired, purge, setLegalHold } from './retention.service';
import { db } from '../platform/db';
import {
  users,
  volunteerCertifications,
  vitaIntakeSessions,
  federalTaxReturns,
  efileTransmissions,
  eroAttestations,
} from '@shared/schema';
import { inArray, eq, sql, and, gte, isNotNull } from 'drizzle-orm';
import { logger } from '../platform/logger.service';
import { requireProductTenantId } from '../platform/tenantContext';

const router = Router();

router.use(requireAuth, requireRole('vita_site_coordinator', 'admin'));

// Site dashboard (volunteers, QR queue, throughput)
router.get('/site/dashboard', async (req, res, next) => {
  try {
    const tenantId = requireProductTenantId(req.tenant?.tenantId);
    
    // Volunteers
    const volunteersRows = await db
      .select({
        id: users.id,
        name: users.username,
        role: users.role,
      })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          inArray(users.role, ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'])
        )
      );
    const certificationRows = await db
      .select()
      .from(volunteerCertifications)
      .where(eq(volunteerCertifications.tenantId, tenantId));
    const now = new Date();

    const volunteers = volunteersRows.map(v => ({
      ...(() => {
        const active = certificationRows
          .filter(
            (certification) =>
              certification.volunteerUserId === v.id &&
              certification.verificationStatus === 'verified' &&
              certification.issuedAt <= now &&
              certification.expiresAt > now,
          )
          .sort((left, right) =>
            left.level === right.level
              ? right.expiresAt.getTime() - left.expiresAt.getTime()
              : left.level === 'advanced'
                ? -1
                : 1,
          )[0];
        return {
          certLevel: active?.level ?? 'Unknown',
          canPerformQr:
            (v.role === 'vita_quality_reviewer' ||
              v.role === 'vita_site_coordinator') &&
            active?.level === 'advanced',
          ptin: active?.certificationNumber ?? null,
        };
      })(),
      id: v.id,
      name: v.name || (v as any).username || 'Unknown',
      role: v.role,
    }));

    // QR Queue
    const pendingQrRows = await db
      .select({
        id: vitaIntakeSessions.id,
        sessionId: vitaIntakeSessions.id,
        status: vitaIntakeSessions.workflowState,
        updatedAt: vitaIntakeSessions.updatedAt,
      })
      .from(vitaIntakeSessions)
      .where(
        and(
          eq(vitaIntakeSessions.tenantId, tenantId),
          inArray(vitaIntakeSessions.workflowState, ['review_ready_for_qr', 'review_reviewing'])
        )
      );

    const pendingQrItems = pendingQrRows.map((row) => ({
      id: row.id,
      sessionId: row.sessionId,
      status: row.status,
      queuedMinutes: Math.max(
        0,
        Math.floor((Date.now() - new Date(row.updatedAt).getTime()) / 60_000),
      ),
    }));
    const preparedReturnRows = await db
      .select({
        id: federalTaxReturns.id,
        sessionId: federalTaxReturns.intakeSessionId,
        updatedAt: federalTaxReturns.updatedAt,
      })
      .from(federalTaxReturns)
      .where(
        and(
          eq(federalTaxReturns.tenantId, tenantId),
          eq(federalTaxReturns.efileStatus, 'ready'),
          isNotNull(federalTaxReturns.intakeSessionId),
        ),
      );
    const seenSessions = new Set(pendingQrItems.map((item) => item.sessionId));
    for (const row of preparedReturnRows) {
      const sessionId = row.sessionId ?? row.id;
      if (seenSessions.has(sessionId)) continue;
      seenSessions.add(sessionId);
      pendingQrItems.push({
        id: row.id,
        sessionId,
        status: 'review_ready_for_qr',
        queuedMinutes: Math.max(
          0,
          Math.floor((Date.now() - new Date(row.updatedAt).getTime()) / 60_000),
        ),
      });
    }

    // Function to calculate throughput for a given period
    const getThroughput = async (days: number) => {
      const fromDate = new Date();
      fromDate.setDate(fromDate.getDate() - days);

      const transmissionRows = await db
        .select({
          status: efileTransmissions.status,
          count: sql<number>`count(*)::int`,
        })
        .from(efileTransmissions)
        .where(
          and(
            eq(efileTransmissions.tenantId, tenantId),
            gte(efileTransmissions.createdAt, fromDate),
          ),
        )
        .groupBy(efileTransmissions.status);

      const reviewRows = await db
        .select({
          reviewedCount: sql<number>`count(*)::int`,
          averageReviewSeconds: sql<number | null>`
            avg(extract(epoch from (
              ${eroAttestations.reviewedAt} - ${eroAttestations.attestedAt}
            )))::float8
          `,
        })
        .from(eroAttestations)
        .where(
          and(
            eq(eroAttestations.tenantId, tenantId),
            gte(eroAttestations.reviewedAt, fromDate),
            isNotNull(eroAttestations.reviewedAt),
            isNotNull(eroAttestations.attestedAt),
          ),
        );

      const transmissionCounts = Object.fromEntries(
        transmissionRows.map((row) => [row.status, Number(row.count)]),
      );
      const transmittedCount = transmissionCounts.transmitted ?? 0;
      const acceptedCount = transmissionCounts.accepted ?? 0;
      const rejectedCount = transmissionCounts.rejected ?? 0;
      const resolvedCount = acceptedCount + rejectedCount;
      const reviewedCount = Number(reviewRows[0]?.reviewedCount ?? 0);
      const averageReviewSeconds =
        reviewRows[0]?.averageReviewSeconds == null
          ? null
          : Math.max(0, Math.round(Number(reviewRows[0].averageReviewSeconds)));

      return {
        period: days === 7 ? 'week' : 'month',
        generatedAt: new Date().toISOString(),
        transmittedCount,
        acceptedCount,
        rejectedCount,
        acceptanceRatePct:
          resolvedCount === 0
            ? null
            : Math.round((acceptedCount / resolvedCount) * 100),
        reviewedCount,
        averageReviewSeconds,
      };
    };

    const throughput7 = await getThroughput(7);
    const throughput30 = await getThroughput(30);

    res.json({
      volunteers: { volunteers },
      pendingQr: { items: pendingQrItems },
      throughput7,
      throughput30,
    });
  } catch (err) {
    logger.error('Site dashboard query failed', {
      error: err instanceof Error ? err.message : String(err),
      requestId: req.requestId,
    });
    next(err);
  }
});

// Tamper-evident audit reconstruction for a return's tenant chain.
router.get('/audit/reconstruct/:returnId', async (req, res, next) => {
  try {
    const result = await auditReconstruction(
      req.params.returnId as string,
      requireProductTenantId(req.tenant?.tenantId),
    );
    // Canonical contract shape: { events, chainValid }.
    res.json({
      returnId: result.returnId,
      events: result.events,
      chainValid: result.chainVerified,
      firstBrokenAt: result.firstBrokenAt,
    });
  } catch (err) {
    next(err);
  }
});

// Run a retention sweep — SCOPED to the caller's tenant (marks purge-eligible;
// does not delete). A platform-wide sweep is intentionally NOT exposed here.
router.post('/retention/sweep', async (req, res, next) => {
  try {
    const result = await sweepExpired(
      requireProductTenantId(req.tenant?.tenantId),
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Purge a purge-eligible record (requires coordinator/admin approver).
// Cross-tenant session ids are non-enumerating 404s.
router.post('/retention/purge/:sessionId', async (req, res, next) => {
  try {
    const tenantId = requireProductTenantId(req.tenant?.tenantId);
    const result = await purge(
      req.params.sessionId as string,
      tenantId,
      req.user?.id as string,
    );
    if (result.reason === 'not_found') {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Session not found',
          requestId: req.requestId,
        },
      });
      return;
    }
    res.status(result.purged ? 200 : 409).json(result);
  } catch (err) {
    next(err);
  }
});

// Set / clear legal hold — tenant-scoped; cross-tenant ids are 404.
router.post('/legal-hold/:sessionId', async (req, res, next) => {
  try {
    const tenantId = requireProductTenantId(req.tenant?.tenantId);
    const result = await setLegalHold(
      req.params.sessionId as string,
      Boolean(req.body?.hold),
      tenantId,
      req.user?.id as string,
    );
    if (!result.updated) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Session not found',
          requestId: req.requestId,
        },
      });
      return;
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;
