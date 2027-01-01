/**
 * Direct File-style DIY self-filing routes, mounted at /api/diy behind requireAuth.
 *
 * Strictly scoped to `taxpayer` accounts owning an unassigned intake session
 * with `metadata.filingMode === 'diy'`. Cannot read, modify, or downgrade any
 * VITA volunteer-prepared return.
 *
 *   POST /returns                         create/fetch DIY return for intakeSessionId
 *   GET  /returns/:id                     read owning taxpayer's DIY return detail
 *   PUT  /returns/:id                     save DIY return edits (preserves filingMode: 'diy')
 *   POST /returns/:id/calculate           calculate Form 1040 & build filing XML
 *   GET  /returns/:id/self-select-pin     read DIY Self-Select PIN ceremony status
 *   POST /returns/:id/self-select-pin     record encrypted 5-digit PIN + e-file consent + sig
 *   POST /returns/:id/submit              queue DIY return for e-file after readiness passes
 */
import { Router, type Request, type Response } from 'express';
import { DirectDepositReentryRequiredError, sealDirectDepositInForm1040Data } from './directDepositCrypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { diySelfSelectPins, federalTaxReturns } from '@shared/schema';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { audit, recordAudit } from '../compliance/audit';
import { resolveTenantSeasonEnd } from '../compliance/seasonalRetention';
import { db } from '../platform/db';
import { storage } from '../intake/storage';
import { createPinCipher, keyringFromEnvironment } from '../vita/ceremony/pinCipher';
import { toReturnDetail } from '../vita/tools/returnSummary';
import {
  authContextFromRequest,
  authorizeReturn,
  SENT_RETURN_STATUSES,
} from './returnAccess';
import {
  assertReadyForQueue,
  captureConsent,
  filingDocumentFor,
  hashDocument,
  recordSignature,
  voidFilingApprovals,
} from './consentSignature.service';
import { eFileQueueService } from './eFileQueueService';
import { efileResultBody } from './efileResponse';
import { ReturnFactsMissingError } from './form1040ReturnFacts';
import {
  calculateAndStoreDiyReturn,
  getDiySelfSelectPinStatus,
  isDiyReturn,
} from './diySelfFiling.service';
import { createLogger } from '../platform/logger.service';

const router = Router();
const log = createLogger('diyFilingRoutes');

router.use(requireAuth);

const createDiySchema = z
  .object({
    intakeSessionId: z.string().trim().min(1).max(128),
    taxYear: z.union([z.literal(2025), z.literal(2026)]),
    filingStatus: z.string().trim().max(32).optional(),
    form1040Data: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const updateDiySchema = z
  .object({
    filingStatus: z.string().trim().max(32).optional(),
    form1040Data: z.record(z.string(), z.unknown()),
  })
  .strict();

const selfSelectPinSchema = z
  .object({
    pin: z
      .string()
      .regex(/^\d{5}$/, 'Enter a 5-digit PIN.')
      .refine((v) => v !== '00000', 'PIN cannot be 00000.'),
    birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
    priorYearAgiDollars: z.number().finite().min(0).max(100_000_000),
    typedName: z.string().trim().min(1).max(200),
    agreedToEfile: z.literal(true),
  })
  .strict();

function stripFiguredLines(data: Record<string, unknown> | undefined, previous?: unknown): Record<string, unknown> {
  if (!data) return {};
  const { form1040For2025: _f25, form1040For2026: _f26, ...rest } = data;
  const entered = { ...rest, filingMode: 'diy' };
  const saved = previous && typeof previous === 'object' ? (previous as Record<string, unknown>) : null;
  return sealDirectDepositInForm1040Data(entered, saved) ?? entered;
}

function sendError(req: Request, res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message, requestId: req.requestId } });
}

router.post(
  '/returns',
  requireRole('taxpayer'),
  audit('VITA_DIY_RETURN_CREATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const parsed = createDiySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        sendError(req, res, 400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid DIY return input');
        return;
      }
      const { intakeSessionId, taxYear, filingStatus, form1040Data } = parsed.data;
      const session = await storage.getIntakeSessionForTenant(intakeSessionId, ctx.tenantId);
      if (!session || session.taxpayerUserId !== ctx.userId) {
        sendError(req, res, 404, 'NOT_FOUND', 'Intake session not found');
        return;
      }
      const metadata = (session.metadata ?? {}) as { filingMode?: string };
      if (metadata.filingMode !== 'diy' || session.assignedVolunteerId) {
        await recordAudit({
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          action: 'VITA_DIY_MODE_REFUSED',
          resourceType: 'intake_session',
          resourceId: intakeSessionId,
          outcome: 'denied',
          details: { reason: session.assignedVolunteerId ? 'assigned_to_volunteer' : 'not_diy_intake' },
        });
        sendError(
          req,
          res,
          403,
          'DIY_MODE_NOT_ALLOWED',
          'Only unassigned self-filing intakes can be prepared in DIY mode.',
        );
        return;
      }
      const existing = await db
        .select()
        .from(federalTaxReturns)
        .where(
          and(
            eq(federalTaxReturns.tenantId, ctx.tenantId),
            eq(federalTaxReturns.intakeSessionId, intakeSessionId),
          ),
        )
        .limit(1);
      if (existing[0]) {
        if (!isDiyReturn(existing[0])) {
          sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
          return;
        }
        res.json({ return: toReturnDetail(existing[0], ctx.role) });
        return;
      }
      const created = await storage.createFederalTaxReturn({
        tenantId: ctx.tenantId,
        intakeSessionId,
        taxpayerUserId: ctx.userId,
        taxYear,
        filingStatus: filingStatus ?? session.maritalStatusDec31 ?? 'single',
        form1040Data: stripFiguredLines(form1040Data),
      });
      res.status(201).json({ return: toReturnDetail(created, ctx.role) });
    } catch (err) {
      if (err instanceof DirectDepositReentryRequiredError) {
        sendError(req, res, 422, err.code, err.message);
        return;
      }
      next(err);
    }
  },
);

router.get('/returns/:id', requireRole('taxpayer'), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.id as string, {
      allowTaxpayerOwner: true,
      allowSpouse: false,
      roles: [],
      action: 'diy_return_get',
    });
    if (!isDiyReturn(ret)) {
      sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
      return;
    }
    res.json({ return: toReturnDetail(ret, ctx.role) });
  } catch (err) {
    next(err);
  }
});

router.put(
  '/returns/:id',
  requireRole('taxpayer'),
  audit('VITA_DIY_RETURN_UPDATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: true,
        allowSpouse: false,
        roles: [],
        action: 'diy_return_update',
      });
      if (!isDiyReturn(ret)) {
        sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
        return;
      }
      if (SENT_RETURN_STATUSES.includes(ret.efileStatus)) {
        sendError(req, res, 409, 'RETURN_LOCKED_FOR_EFILE', 'This return is already queued or sent.');
        return;
      }
      const parsed = updateDiySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        sendError(req, res, 400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid DIY return update');
        return;
      }
      await storage.updateFederalTaxReturn(ret.id, {
        ...(parsed.data.filingStatus ? { filingStatus: parsed.data.filingStatus } : {}),
        form1040Data: stripFiguredLines(parsed.data.form1040Data, ret.form1040Data),
        adjustedGrossIncome: null,
        taxableIncome: null,
        totalTax: null,
        refundAmount: null,
      });
      await voidFilingApprovals(ret.id, ret.tenantId);
      const updated = await storage.getFederalTaxReturn(ret.id);
      res.json({ return: updated ? toReturnDetail(updated, ctx.role) : null });
    } catch (err) {
      if (err instanceof DirectDepositReentryRequiredError) {
        sendError(req, res, 422, err.code, err.message);
        return;
      }
      next(err);
    }
  },
);

router.post(
  '/returns/:id/calculate',
  requireRole('taxpayer'),
  audit('VITA_DIY_RETURN_CALCULATE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: true,
        allowSpouse: false,
        roles: [],
        action: 'diy_return_calculate',
      });
      if (!isDiyReturn(ret)) {
        sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
        return;
      }
      if (SENT_RETURN_STATUSES.includes(ret.efileStatus)) {
        sendError(req, res, 409, 'RETURN_LOCKED_FOR_EFILE', 'This return is already queued or sent.');
        return;
      }
      const calc = await calculateAndStoreDiyReturn(ret);
      const built = await eFileQueueService.submitForEFile(ret.id);
      const updated = await storage.getFederalTaxReturn(ret.id);
      res.json({
        return: updated ? toReturnDetail(updated, ctx.role) : null,
        calculation: calc,
        xmlBuilt: built.success,
        xmlErrors: built.success ? [] : (built.errors ?? []),
      });
    } catch (err) {
      if (err instanceof ReturnFactsMissingError) {
        sendError(req, res, 422, 'RETURN_FACTS_MISSING', err.message);
        return;
      }
      const typed = err as Error & { code?: string; status?: number };
      if (typed.status && typed.code) {
        sendError(req, res, typed.status, typed.code, typed.message);
        return;
      }
      next(err);
    }
  },
);

router.get('/returns/:id/self-select-pin', requireRole('taxpayer'), async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.id as string, {
      allowTaxpayerOwner: true,
      allowSpouse: true,
      roles: [],
      action: 'diy_pin_status',
    });
    if (!isDiyReturn(ret)) {
      sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
      return;
    }
    const doc = filingDocumentFor(ret);
    const docHash = doc ? hashDocument(doc) : null;
    const pinStatus = await getDiySelfSelectPinStatus(ret.id, ret.tenantId, ret, docHash);
    const readiness = await assertReadyForQueue(ret.id, ret.tenantId);
    res.json({ ...pinStatus, readyToQueue: readiness.ready, missing: readiness.missing });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/returns/:id/self-select-pin',
  requireRole('taxpayer'),
  audit('VITA_DIY_SELF_SELECT_PIN_SIGNED', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: true,
        allowSpouse: true,
        roles: [],
        action: 'diy_pin_sign',
      });
      if (!isDiyReturn(ret)) {
        sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
        return;
      }
      if (SENT_RETURN_STATUSES.includes(ret.efileStatus)) {
        sendError(req, res, 409, 'RETURN_LOCKED_FOR_EFILE', 'This return is already queued or sent.');
        return;
      }
      const parsed = selfSelectPinSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        sendError(req, res, 400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid PIN input');
        return;
      }
      const document = filingDocumentFor(ret);
      if (!document) {
        sendError(req, res, 422, 'RETURN_NOT_READY', 'Calculate and build your return before signing.');
        return;
      }
      let pinCipher;
      try {
        pinCipher = createPinCipher(keyringFromEnvironment());
      } catch {
        log.error('DIY PIN encryption key is not configured');
        sendError(req, res, 503, 'DIY_PIN_NOT_CONFIGURED', 'PIN signing is not set up on this server yet.');
        return;
      }

      const signerRole: 'taxpayer' | 'spouse' =
        ret.taxpayerUserId === ctx.userId ? 'taxpayer' : 'spouse';
      const now = new Date();
      const retainUntil = await resolveTenantSeasonEnd(now);
      const documentHash = hashDocument(document);
      const pinCiphertext = pinCipher.encrypt(parsed.data.pin);
      const priorYearAgiCents = Math.round(parsed.data.priorYearAgiDollars * 100);

      await db
        .insert(diySelfSelectPins)
        .values({
          tenantId: ret.tenantId,
          returnId: ret.id,
          signerRole,
          signerUserId: ctx.userId,
          documentHash,
          pinCiphertext,
          birthDate: parsed.data.birthDate,
          priorYearAgiCents,
          signedAt: now,
          retainUntil,
        })
        .onConflictDoUpdate({
          target: [diySelfSelectPins.tenantId, diySelfSelectPins.returnId, diySelfSelectPins.signerRole],
          set: {
            signerUserId: ctx.userId,
            documentHash,
            pinCiphertext,
            birthDate: parsed.data.birthDate,
            priorYearAgiCents,
            signedAt: now,
            retainUntil,
          },
        });

      if (signerRole === 'taxpayer') {
        await captureConsent({
          tenantId: ret.tenantId,
          intakeSessionId: ret.intakeSessionId ?? undefined,
          returnId: ret.id,
          userId: ctx.userId,
          consentType: 'irs_efile',
          formVersion: String(ret.taxYear),
          ip: req.ip,
          userAgent: req.get('user-agent') || undefined,
          signedAt: now,
        });
      }

      await recordSignature({
        tenantId: ret.tenantId,
        returnId: ret.id,
        signerUserId: ctx.userId,
        signerRole,
        documentContent: document,
        signatureMethod: 'pin',
        typedName: parsed.data.typedName,
        ip: req.ip,
        userAgent: req.get('user-agent') || undefined,
      });

      const pinStatus = await getDiySelfSelectPinStatus(ret.id, ret.tenantId, ret, documentHash);
      res.status(201).json({ ...pinStatus, signerRole, signedAt: now.toISOString() });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/returns/:id/submit',
  requireRole('taxpayer'),
  audit('VITA_DIY_EFILE_QUEUE', 'return'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.params.id as string, {
        allowTaxpayerOwner: true,
        allowSpouse: false,
        roles: [],
        action: 'diy_efile_submit',
      });
      if (!isDiyReturn(ret)) {
        sendError(req, res, 403, 'DIY_MODE_NOT_ALLOWED', 'This return is managed by a VITA volunteer.');
        return;
      }
      const result = await eFileQueueService.queueForTransmission(ret.id, ret.tenantId);
      res.status(result.success ? 202 : 422).json(efileResultBody(result, req.requestId));
    } catch (err) {
      next(err);
    }
  },
);

export default router;
