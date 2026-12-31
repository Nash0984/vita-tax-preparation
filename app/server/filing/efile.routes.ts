import { efileResultBody } from './efileResponse';
import { toReturnDetail } from '../vita/tools/returnSummary';
import { Router } from 'express';
import { z } from 'zod';
import { containsPersonalDetails, PERSONAL_DETAILS_MESSAGE } from '@shared/privacy';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { enforceSeparationOfDuties } from '../compliance/sod';
import { audit, recordAudit } from '../compliance/audit';
import { eFileQueueService } from '../filing/eFileQueueService';
import { mefTransmissionService } from '../filing/mefTransmission.service';
import { jointCopyMayBeGiven } from '../filing/consentSignature.service';
import {
  StateExportError,
  buildDirectFileStateExport,
  hasActiveTaxpayerTransferConsent,
} from '../filing/stateExport.service';
import {
  authorizeReturn,
  authContextFromRequest,
} from '../filing/returnAccess';

const router = Router();

router.use(requireAuth);

const STAFF = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;

// GET /api/efile/rejected[?overdue=true]
//   -> { returns: [{ id, rejectCode, rejectReason, rejectedAt, rejectNotice }] }
// Rejected returns with the state of the 24 hour taxpayer notice (Pub 5838 chapter 6).
router.get('/rejected', requireRole(...STAFF), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const overdueOnly = req.query.overdue === 'true';
    res.json({ returns: await eFileQueueService.listRejected(ctx.tenantId, { overdueOnly }) });
  } catch (err) {
    next(err);
  }
});

// POST /api/efile/:returnId/reject-notice-advised
// Staff record that the taxpayer was told about the rejection.
router.post(
  '/:returnId/reject-notice-advised',
  requireRole(...STAFF),
  audit('VITA_REJECT_NOTICE_ADVISED', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: false,
        roles: [...STAFF],
        action: 'efile_reject_notice',
      });
      res.json(await eFileQueueService.recordRejectNoticeAdvised(ret.id, ctx.tenantId, ctx.userId));
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/efile/:returnId/submit — queue for transmission.
// Gated by centralized authorization + separation of duties + readiness.
router.post(
  '/:returnId/submit',
  requireRole('vita_quality_reviewer', 'vita_site_coordinator', 'admin'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_quality_reviewer', 'vita_site_coordinator', 'admin'],
        action: 'efile_submit',
      });
      next();
    } catch (err) {
      next(err);
    }
  },
  enforceSeparationOfDuties(),
  audit('VITA_EFILE_QUEUE', 'return'),
  async (req, res, next) => {
    try {
      const result = await eFileQueueService.queueForTransmission(
        req.params.returnId as string,
        authContextFromRequest(req).tenantId,
      );
      res.status(result.success ? 202 : 422).json(efileResultBody(result, req.requestId));
    } catch (err) {
      next(err);
    }
  },
);

// POST /api/efile/:returnId/acknowledgement { acknowledgementXml }
// Settles a sent return from the MeF acknowledgement staff retrieved from the
// IRS. The server parses the XML; a typed status is never accepted. A repeat
// delivery of the same acknowledgement changes nothing.
router.post(
  '/:returnId/acknowledgement',
  requireRole('vita_quality_reviewer', 'vita_site_coordinator', 'admin'),
  audit('VITA_MEF_ACKNOWLEDGEMENT', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_quality_reviewer', 'vita_site_coordinator', 'admin'],
        action: 'efile_acknowledgement',
      });
      const parsed = z
        .object({ acknowledgementXml: z.string().min(1).max(1_000_000) })
        .strict()
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(422).json({
          error: {
            code: 'INVALID_MEF_ACKNOWLEDGEMENT',
            message: 'Send the MeF acknowledgement XML exactly as the IRS returned it.',
            requestId: req.requestId,
          },
        });
        return;
      }
      const result = await mefTransmissionService.recordAcknowledgement(
        ret.id,
        ret.tenantId,
        parsed.data.acknowledgementXml,
      );
      res.json({
        federalReturnId: ret.id,
        acknowledgementStatus: result.status,
        idempotent: result.idempotent,
      });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/efile/:returnId/status
//   -> { status, rejectCode?, rejectReason?, retryCount, attempts:[...] }
router.get('/:returnId/status', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.returnId as string, {
      allowTaxpayerOwner: true,
      roles: [
        'vita_preparer',
        'vita_quality_reviewer',
        'vita_site_coordinator',
        'admin',
      ],
      action: 'efile_status',
    });
    const status = await eFileQueueService.getEFileStatus(ret.id);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

// POST /api/efile/:returnId/retry — only transient failures may be retried.
router.post(
  '/:returnId/retry',
  requireRole('vita_quality_reviewer', 'vita_site_coordinator', 'admin'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_quality_reviewer', 'vita_site_coordinator', 'admin'],
        action: 'efile_retry',
      });
      res.locals.authorizedReturn = ret;
      next();
    } catch (err) {
      next(err);
    }
  },
  enforceSeparationOfDuties(),
  audit('VITA_EFILE_RETRY', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = res.locals.authorizedReturn as Awaited<ReturnType<typeof authorizeReturn>>;
      if (!mefTransmissionService.isRetryable(ret)) {
        res.status(422).json({
          error: {
            code: 'NOT_RETRYABLE',
            message:
              'Only returns with transient transmission failures can be retried',
            requestId: req.requestId,
          },
        });
        return;
      }
      const result = await eFileQueueService.queueForTransmission(ret.id, ret.tenantId);
      res.status(result.success ? 202 : 422).json(efileResultBody(result, req.requestId));
    } catch (err) {
      next(err);
    }
  },
);

const correctionBody = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((value) => !containsPersonalDetails(value), { error: PERSONAL_DETAILS_MESSAGE })
      .optional(),
  })
  .passthrough();

// POST /api/efile/:returnId/correct { reason } -> { amendedReturnId }
router.post(
  '/:returnId/correct',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  audit('VITA_EFILE_CORRECTION', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: false,
        roles: ['vita_preparer', 'vita_site_coordinator', 'admin'],
        action: 'efile_correct',
      });
      const parsedReason = correctionBody.safeParse(req.body ?? {});
      if (!parsedReason.success) {
        const personal = parsedReason.error.issues.some((i) => i.message === PERSONAL_DETAILS_MESSAGE);
        res.status(400).json({
          error: {
            code: personal ? 'PERSONAL_DETAILS' : 'INVALID_INPUT',
            message: personal ? PERSONAL_DETAILS_MESSAGE : 'Describe the correction in 1,000 characters or fewer.',
          },
        });
        return;
      }
      const amended = await mefTransmissionService.createCorrection(
        ret.id,
        parsedReason.data.reason ?? 'Correction requested',
        ret.tenantId,
      );
      res.status(201).json({ amendedReturnId: amended.id, return: toReturnDetail(amended, ctx.role) });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/efile/:returnId/state-export?state=PA|MD
// Direct File-style federal-to-state transfer payload (draft only; nothing sent).
router.get(
  '/:returnId/state-export',
  audit('VITA_STATE_EXPORT_GENERATED', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const parsedState = z.enum(['PA', 'MD']).safeParse(
        String(req.query.state ?? '').trim().toUpperCase(),
      );
      if (!parsedState.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_STATE',
            message: 'Specify state=PA or state=MD.',
            requestId: req.requestId,
          },
        });
        return;
      }
      const ret = await authorizeReturn(ctx, req.params.returnId as string, {
        allowTaxpayerOwner: true,
        allowSpouse: true,
        roles: [...STAFF],
        action: 'efile_state_export',
      });
      if (ctx.role === 'taxpayer') {
        if (!(await jointCopyMayBeGiven(ret, ret.tenantId))) {
          res.status(409).json({
            error: {
              code: 'SPOUSE_SIGNATURE_REQUIRED',
              message: 'Both spouses must sign before exporting a joint return.',
              requestId: req.requestId,
            },
          });
          return;
        }
        if (!(await hasActiveTaxpayerTransferConsent(ret.id, ret.tenantId))) {
          res.status(409).json({
            error: {
              code: 'CONSENT_REQUIRED',
              message: 'Active IRC 7216 consent is required before exporting state transfer data.',
              requestId: req.requestId,
            },
          });
          return;
        }
      }
      const payload = await buildDirectFileStateExport(ret, parsedState.data);
      void recordAudit({
        tenantId: ret.tenantId,
        userId: ctx.userId,
        action: 'VITA_STATE_EXPORT_METADATA',
        resourceType: 'return',
        resourceId: ret.id,
        outcome: 'success',
        details: {
          state: payload.state,
          taxYear: payload.taxYear,
          exportedFields: payload.exportedFields,
        },
      });
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(payload);
    } catch (err) {
      if (err instanceof StateExportError) {
        res.status(err.status).json({
          error: {
            code: err.code,
            message: err.message,
            requestId: req.requestId,
          },
        });
        return;
      }
      next(err);
    }
  },
);

export default router;
