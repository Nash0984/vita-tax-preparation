import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import {
  captureConsent,
  recordSignature,
  recordPreparerAttestation,
  recordQualityReview,
  recordTaxpayerAdvice,
  taxpayerAdviceProblem,
  assertReadyForQueue,
  filingDocumentFor,
  openClientQuestions,
  VITA_CONSENT_TYPES,
  BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
} from '../filing/consentSignature.service';
import {
  consentCopy,
  consentExpiresAt,
  endOfDay,
  endsAfterSigningDate,
  isIrc7216ConsentType,
  IRC_7216_FORM_VERSIONS,
  listReturnConsents,
  revokeConsent,
  type Irc7216ConsentType,
} from '../filing/taxpayerConsent.service';
import {
  authorizeReturn,
  authContextFromRequest,
  type AuthContext,
  SENT_RETURN_STATUSES,
} from '../filing/returnAccess';
import { eFileQueueService } from '../filing/eFileQueueService';
import { recordAudit } from '../compliance/audit';
import { authorizeIntakeSession } from '../intake/intakeAccess';
import { storage } from '../intake/storage';
import { db } from '../platform/db';
import { and, eq } from 'drizzle-orm';
import { eroAttestations, signatureRecords } from '@shared/schema';
import type { FederalTaxReturn } from '@shared/schema';
import { isDiyReturn } from './diySelfFiling.service';

const router = Router();

router.use(requireAuth);

const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;

const STAFF_ROLES = [
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
  'admin',
] as const;

/** Longest name the consent screens accept, in characters. */
const NAME_MAX = 200;
/** Longest purpose or information description, in characters. */
const TEXT_MAX = 2000;

const requiredText = (label: string, max: number) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .max(max, `Use ${max} characters or fewer for ${label}.`);

/**
 * Body of POST /api/consent/use and /api/consent/disclose. `.strict()` refuses
 * unknown keys, so a client cannot send a signing date, wording version or
 * copy time: the server sets those (no retroactive consent,
 * 26 CFR 301.7216-3(b)(1)).
 */
const taxpayerConsentBody = z
  .object({
    returnId: requiredText('the return', NAME_MAX),
    preparerName: requiredText('the preparer name', NAME_MAX),
    purpose: requiredText('the purpose', TEXT_MAX),
    informationCovered: requiredText('the information covered', TEXT_MAX),
    recipientName: requiredText(
      'who receives the information',
      NAME_MAX,
    ).optional(),
    // A calendar date, "2027-04-15". The consent ends at the end of that day (UTC).
    expiresOn: z
      .string()
      .date('Enter the end date as year-month-day.')
      .optional(),
    signedName: requiredText('your full name to sign', NAME_MAX),
    agreed: z.literal(true, {
      error: 'Check the box to agree before you sign.',
    }),
  })
  .strict();

type TaxpayerConsentBody = z.infer<typeof taxpayerConsentBody>;

/** Query of GET /api/consent. `.strict()` refuses any other key. */
const consentListQuery = z
  .object({ returnId: requiredText('the return', NAME_MAX) })
  .strict();

function sendError(
  req: Request,
  res: Response,
  status: number,
  code: string,
  message: string,
): void {
  res
    .status(status)
    .json({ error: { code, message, requestId: req.requestId } });
}

/**
 * Only the taxpayer who owns the return may sign a taxpayer consent. Staff
 * get 403 and an audit row; other taxpayers already got 404 from
 * authorizeReturn.
 */
async function isOwningTaxpayer(
  ctx: AuthContext,
  ret: FederalTaxReturn,
  req: Request,
  res: Response,
  consentType: string,
): Promise<boolean> {
  if (ctx.role === 'taxpayer' && ret.taxpayerUserId === ctx.userId) return true;
  await recordAudit({
    tenantId: ret.tenantId,
    userId: ctx.userId,
    action: 'VITA_CONSENT_FORGERY_DENIED',
    resourceType: 'return',
    resourceId: ret.id,
    outcome: 'denied',
    details: { reason: 'not_owning_taxpayer', role: ctx.role, consentType },
  });
  sendError(
    req,
    res,
    HTTP_FORBIDDEN,
    'FORBIDDEN',
    'Only the taxpayer who owns this return may sign this consent',
  );
  return false;
}

/**
 * Why POST /api/consent refuses a consent type, or null when it accepts it.
 * IRC 7216 use and disclosure consents have their own routes.
 */
function consentTypeError(
  consentType: string,
): { code: string; message: string } | null {
  if (isIrc7216ConsentType(consentType)) {
    const route = consentType === 'use' ? 'use' : 'disclose';
    return {
      code: 'CONSENT_DETAILS_REQUIRED',
      message: `Send this consent to POST /api/consent/${route} with its details`,
    };
  }
  if (!(VITA_CONSENT_TYPES as readonly string[]).includes(consentType)) {
    return {
      code: 'INVALID_CONSENT_TYPE',
      message: `consentType must be one of: ${VITA_CONSENT_TYPES.join(', ')}`,
    };
  }
  return null;
}

function parseTaxpayerConsent(
  consentType: Irc7216ConsentType,
  body: unknown,
): { data: TaxpayerConsentBody } | { message: string } {
  const parsed = taxpayerConsentBody.safeParse(body);
  if (!parsed.success) {
    return {
      message:
        parsed.error.issues[0]?.message ?? 'Check the form and try again.',
    };
  }
  const hasRecipient = parsed.data.recipientName !== undefined;
  if (consentType === 'disclosure' && !hasRecipient) {
    return { message: 'Enter who receives the information.' };
  }
  if (consentType === 'use' && hasRecipient) {
    return {
      message:
        'A consent to use names no recipient. Use the consent to share instead.',
    };
  }
  return { data: parsed.data };
}

/**
 * POST handler for one IRC 7216 consent type. The use and disclosure consents
 * are separate signed documents (26 CFR 301.7216-3(c)(1)), so each has its
 * own route and wording version.
 */
function taxpayerConsentHandler(consentType: Irc7216ConsentType) {
  return async (req: Request, res: Response, next: (err?: unknown) => void) => {
    try {
      const parsed = parseTaxpayerConsent(consentType, req.body);
      if ('message' in parsed) {
        sendError(req, res, HTTP_BAD_REQUEST, 'INVALID_INPUT', parsed.message);
        return;
      }
      const input = parsed.data;
      const signedAt = new Date();
      const expiresAt = consentExpiresAt(
        signedAt,
        input.expiresOn ? endOfDay(input.expiresOn) : undefined,
      );
      if (input.expiresOn && !endsAfterSigningDate(input.expiresOn, signedAt)) {
        sendError(
          req,
          res,
          HTTP_BAD_REQUEST,
          'INVALID_INPUT',
          'Choose an end date after today.',
        );
        return;
      }
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, input.returnId, {
        allowTaxpayerOwner: true,
        roles: [...STAFF_ROLES],
        action: `consent_${consentType}`,
      });
      if (!(await isOwningTaxpayer(ctx, ret, req, res, consentType))) return;
      if (
        await refusedAfterReturnGivenForSignature(ctx, ret, req, res, consentType)
      ) {
        return;
      }
      const record = await captureConsent({
        tenantId: ret.tenantId,
        intakeSessionId: (
          ret as FederalTaxReturn & { intakeSessionId?: string }
        ).intakeSessionId,
        returnId: ret.id,
        userId: ctx.userId,
        consentType,
        formVersion: IRC_7216_FORM_VERSIONS[consentType],
        ip: req.ip,
        userAgent: req.get('user-agent') || undefined,
        signedAt,
        details: {
          preparerName: input.preparerName,
          purpose: input.purpose,
          recipientName: input.recipientName,
          informationCovered: input.informationCovered,
          expiresAt,
          signedName: input.signedName,
          // The response carries the full signed consent, which the screen
          // shows with print and save, so the copy is given at signing.
          copyGivenAt: signedAt,
        },
      });
      res.status(HTTP_CREATED).json({ consent: consentCopy(record) });
    } catch (err) {
      next(err);
    }
  };
}

/**
 * 26 CFR 301.7216-3(b)(2): a preparer may not request consent to use or disclose
 * return information after the completed return is given to the taxpayer for
 * signature. Workflow states can move backward, so the current state alone
 * cannot answer "was the return ever given for signature". This reads facts
 * that are only ever added, never cleared:
 * - the return's e-file status has left `draft`;
 * - a quality review is recorded (`ero_attestations.reviewed_at`), which marks
 *   the completed return that goes to the taxpayer to sign;
 * - a taxpayer or spouse signature record exists for the return.
 * The intake session at `review_signature_requested` also counts. A linked
 * intake session that cannot be loaded (missing, or another tenant's) refuses:
 * the guard never allows on missing data. The IRS e-file consent is part of
 * signing the return, so the caller exempts it.
 */
async function returnGivenForSignature(ret: FederalTaxReturn): Promise<boolean> {
  if (ret.efileStatus !== 'draft') return true;
  if (ret.intakeSessionId) {
    const session = await storage.getIntakeSessionForTenant(
      ret.intakeSessionId,
      ret.tenantId,
    );
    if (!session) return true;
    if (session.workflowState === 'review_signature_requested') return true;
  }
  const reviews = await db
    .select()
    .from(eroAttestations)
    .where(
      and(
        eq(eroAttestations.returnId, ret.id),
        eq(eroAttestations.tenantId, ret.tenantId),
      ),
    );
  if (reviews.some((row) => row.reviewedAt)) return true;
  const signatures = await db
    .select()
    .from(signatureRecords)
    .where(
      and(
        eq(signatureRecords.returnId, ret.id),
        eq(signatureRecords.tenantId, ret.tenantId),
      ),
    );
  // A taxpayer or spouse signature shows the completed return reached the signer.
  return signatures.some((row) =>
    ['taxpayer', 'spouse'].includes(row.signerRole),
  );
}

/**
 * Refuses a use, disclosure or benefits consent once the return was given for
 * signature (26 CFR 301.7216-3(b)(2)), with a 403 and an audit row. Returns
 * true when it refused.
 */
async function refusedAfterReturnGivenForSignature(
  ctx: AuthContext,
  ret: FederalTaxReturn,
  req: Request,
  res: Response,
  consentType: string,
): Promise<boolean> {
  if (!(await returnGivenForSignature(ret))) return false;
  await recordAudit({
    tenantId: ret.tenantId,
    userId: ctx.userId,
    action: 'VITA_CONSENT_REQUEST_AFTER_RETURN_PROVIDED_DENIED',
    resourceType: 'return',
    resourceId: ret.id,
    outcome: 'denied',
    details: {
      reason: 'consent_requested_after_return_given_for_signature',
      consentType,
      action: 'consent_capture',
    },
  });
  sendError(
    req,
    res,
    HTTP_FORBIDDEN,
    'FORBIDDEN',
    'Consent cannot be requested after the completed return is given for signature',
  );
  return true;
}

const legacyConsentBodySchema = z.object({
  returnId: z.string().trim().min(1).max(128),
  intakeSessionId: z.string().trim().min(1).max(128).optional(),
  consentType: z.string().trim().min(1).max(64).optional(),
  formVersion: z.string().trim().min(1).max(64).optional(),
  agreed: z.literal(true),
});

const signatureBodySchema = z.object({
  returnId: z.string().trim().min(1).max(128),
  signerRole: z.enum(['taxpayer', 'spouse', 'preparer']),
  typedName: z.string().trim().min(1).max(200),
});

const attestationBodySchema = z.object({
  returnId: z.string().trim().min(1).max(128),
  attestationText: z.string().trim().min(1).max(4000).optional(),
});

// POST /api/consent  { returnId, consentType, formVersion, agreed }
//
// IRS e-file consent is a TAXPAYER artifact. It may only be created by the
// authenticated OWNING taxpayer — never by staff on the taxpayer's behalf.
// Identity is derived from req.user, NOT from any submitted role/name string.
router.post('/consent', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    if (req.body?.agreed !== true) {
      sendError(req, res, 400, 'CONSENT_NOT_AGREED', 'agreed must be true');
      return;
    }
    const parsed = legacyConsentBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(req, res, HTTP_BAD_REQUEST, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid consent request');
      return;
    }
    const { returnId, intakeSessionId: requestedIntakeSessionId } = parsed.data;
    const ret = await authorizeReturn(ctx, returnId, {
      allowTaxpayerOwner: true,
      roles: [...STAFF_ROLES],
      action: 'consent_capture',
    });
    // Signer-identity enforcement: only the OWNING taxpayer may create the
    // taxpayer e-file consent.
    const consentType = parsed.data.consentType ?? 'irs_efile';
    if (!(await isOwningTaxpayer(ctx, ret, req, res, consentType))) return;
    const typeError = consentTypeError(consentType);
    if (typeError) {
      sendError(req, res, HTTP_BAD_REQUEST, typeError.code, typeError.message);
      return;
    }
    if (
      consentType !== 'irs_efile' &&
      (await refusedAfterReturnGivenForSignature(ctx, ret, req, res, consentType))
    ) {
      return;
    }
    const submittedFormVersion = parsed.data.formVersion;
    if (
      consentType === 'benefits_cross_enrollment' &&
      submittedFormVersion !== undefined &&
      submittedFormVersion !== BENEFITS_CROSS_ENROLLMENT_FORM_VERSION
    ) {
      sendError(
        req,
        res,
        422,
        'INVALID_BENEFITS_CONSENT_ARTIFACT',
        'Benefits consent artifact version is server governed',
      );
      return;
    }
    const returnIntakeSessionId = (ret as FederalTaxReturn & { intakeSessionId?: string })
      .intakeSessionId;
    if (!returnIntakeSessionId && requestedIntakeSessionId) {
      const authorizedSession = await authorizeIntakeSession(ctx, requestedIntakeSessionId, {
        action: 'consent_capture',
      });
      if (authorizedSession.taxpayerUserId !== ret.taxpayerUserId) {
        sendError(req, res, HTTP_BAD_REQUEST, 'INVALID_INPUT', 'Intake session does not match return');
        return;
      }
    }
    const record = await captureConsent({
      tenantId: ret.tenantId,
      intakeSessionId: returnIntakeSessionId ?? requestedIntakeSessionId,
      returnId: ret.id,
      userId: ctx.userId,
      consentType: consentType as (typeof VITA_CONSENT_TYPES)[number],
      formVersion:
        consentType === 'benefits_cross_enrollment'
          ? BENEFITS_CROSS_ENROLLMENT_FORM_VERSION
          : (submittedFormVersion ?? '2024'),
      ip: req.ip,
      userAgent: req.get('user-agent') || undefined,
    });
    res.status(201).json({ consent: record });
  } catch (err) {
    next(err);
  }
});

// POST /api/consent/use  IRC 7216 consent to use tax return information.
router.post('/consent/use', taxpayerConsentHandler('use'));

// POST /api/consent/disclose  IRC 7216 consent to disclose (share) it.
router.post('/consent/disclose', taxpayerConsentHandler('disclosure'));

// GET /api/consent?returnId=  The owning taxpayer's consents on that return.
// Staff get 403 from requireRole; another taxpayer gets 404 from
// authorizeReturn. Both denials are audited.
router.get('/consent', requireRole('taxpayer'), async (req, res, next) => {
  try {
    const parsed = consentListQuery.safeParse(req.query);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Choose a return.';
      sendError(req, res, HTTP_BAD_REQUEST, 'INVALID_INPUT', message);
      return;
    }
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, parsed.data.returnId, {
      allowTaxpayerOwner: true,
      action: 'consent_list',
    });
    const consents = await listReturnConsents({
      tenantId: ret.tenantId,
      returnId: ret.id,
      userId: ctx.userId,
    });
    res.json({ consents });
  } catch (err) {
    next(err);
  }
});

// POST /api/consent/:id/revoke  Only the taxpayer who gave the consent.
router.post('/consent/:id/revoke', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    if (ctx.role !== 'taxpayer') {
      await recordAudit({
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: 'VITA_CONSENT_REVOKE_DENIED',
        resourceType: 'consent',
        resourceId: req.params.id,
        outcome: 'denied',
        details: { reason: 'not_taxpayer', role: ctx.role },
      });
      sendError(
        req,
        res,
        HTTP_FORBIDDEN,
        'FORBIDDEN',
        'Only the taxpayer who gave this consent may revoke it',
      );
      return;
    }
    const record = await revokeConsent({
      tenantId: ctx.tenantId,
      consentId: req.params.id,
      userId: ctx.userId,
    });
    res.json({ consent: consentCopy(record) });
  } catch (err) {
    next(err);
  }
});

// POST /api/signature  { returnId, signerRole, signatureMethod:'typed_name', typedName }
router.post('/signature', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const parsed = signatureBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const field = firstIssue?.path[0];
      const message =
        field === 'signerRole'
          ? "signerRole must be 'taxpayer', 'spouse' or 'preparer'"
          : field === 'typedName'
            ? 'typedName is required (max 200 characters)'
            : firstIssue?.message ?? 'Invalid signature request';
      sendError(req, res, HTTP_BAD_REQUEST, 'INVALID_INPUT', message);
      return;
    }
    const { returnId, signerRole, typedName } = parsed.data;

    // A 'preparer' signature requires a staff role; a 'taxpayer' signature is
    // authorized as the owner. Identity is derived from req.user, NOT the
    // submitted signerRole string.
    const roles =
      signerRole === 'preparer'
        ? (['vita_preparer', 'vita_site_coordinator', 'admin'] as const)
        : STAFF_ROLES;
    const ret = await authorizeReturn(ctx, returnId, {
      allowTaxpayerOwner: signerRole === 'taxpayer',
      allowSpouse: signerRole === 'spouse',
      roles: [...roles],
      action: 'signature_capture',
    });

    if (signerRole === 'spouse') {
      // Only the taxpayer account linked as the spouse, on a joint return.
      if (ret.filingStatus !== 'married_joint') {
        sendError(req, res, 422, 'NOT_JOINT_RETURN', 'Only a married filing jointly return has a spouse signature');
        return;
      }
      if (ctx.role !== 'taxpayer' || !ret.spouseUserId || ret.spouseUserId !== ctx.userId) {
        await recordAudit({
          tenantId: ret.tenantId,
          userId: ctx.userId,
          action: 'VITA_SIGNATURE_FORGERY_DENIED',
          resourceType: 'return',
          resourceId: ret.id,
          outcome: 'denied',
          details: { reason: 'not_linked_spouse', role: ctx.role, attemptedSignerRole: 'spouse' },
        });
        sendError(req, res, 403, 'FORBIDDEN', 'Only the spouse linked to this return may create the spouse signature');
        return;
      }
    }

    // Signer-identity enforcement.
    if (signerRole === 'taxpayer') {
      // Only the OWNING taxpayer may produce the taxpayer signature.
      const isOwningTaxpayer =
        ctx.role === 'taxpayer' && ret.taxpayerUserId === ctx.userId;
      if (!isOwningTaxpayer) {
        await recordAudit({
          tenantId: ret.tenantId,
          userId: ctx.userId,
          action: 'VITA_SIGNATURE_FORGERY_DENIED',
          resourceType: 'return',
          resourceId: ret.id,
          outcome: 'denied',
          details: {
            reason: 'not_owning_taxpayer',
            role: ctx.role,
            attemptedSignerRole: 'taxpayer',
          },
        });
        sendError(
          req,
          res,
          403,
          'FORBIDDEN',
          'Only the taxpayer who owns this return may create the taxpayer signature',
        );
        return;
      }
    } else if (signerRole === 'preparer') {
      // 'preparer' signatures are staff-only; taxpayers cannot self-elevate.
      if (ctx.role === 'taxpayer') {
        sendError(
          req,
          res,
          403,
          'FORBIDDEN',
          'Taxpayers cannot create preparer signatures',
        );
        return;
      }
    }

    // The signature covers the exact stored Form 1040 XML that will be sent.
    // The client never sends document content.
    if (SENT_RETURN_STATUSES.includes(ret.efileStatus)) {
      res.status(409).json({
        error: {
          code: 'INVALID_INPUT',
          message: 'This return was already sent to the IRS.',
          requestId: req.requestId,
        },
      });
      return;
    }
    const documentContent = filingDocumentFor(ret);
    if (!documentContent) {
      res.status(422).json({
        error: {
          code: 'RETURN_NOT_READY',
          message:
            'Your preparer must finish the return before you can sign it.',
          requestId: req.requestId,
        },
      });
      return;
    }

    // Pub 5838 5-2 and 5-3: VITA returns require quality review advice before taxpayer signing.
    // DIY self-filing returns have no VITA quality reviewer.
    if (signerRole !== 'preparer' && !isDiyReturn(ret)) {
      const problem = await taxpayerAdviceProblem(ret, ret.tenantId);
      if (problem) {
        sendError(
          req,
          res,
          409,
          'ADVICE_REQUIRED',
          'The quality reviewer must go over your responsibilities with you before you sign.',
        );
        return;
      }
    }

    const record = await recordSignature({
      tenantId: ret.tenantId,
      returnId: ret.id,
      // Real authenticated signer — never trust a caller-supplied user id.
      signerUserId: ctx.userId,
      signerRole,
      documentContent,
      signatureMethod: 'typed_name',
      typedName,
      ip: req.ip,
      userAgent: req.get('user-agent') || undefined,
    });
    res.status(201).json({
      signature: {
        id: record.id,
        signedAt: record.signedAt,
        signerRole: record.signerRole,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/attestation  { returnId, attestationText }
// The preparer attests to a finished return. The server builds the filing XML
// from the stored return first; the taxpayer then signs that exact XML.
router.post(
  '/attestation',
  requireRole('vita_preparer', 'vita_site_coordinator', 'admin'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const parsed = attestationBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        sendError(
          req,
          res,
          HTTP_BAD_REQUEST,
          'INVALID_INPUT',
          parsed.error.issues[0]?.message ?? 'Invalid attestation request',
        );
        return;
      }
      const ret = await authorizeReturn(ctx, parsed.data.returnId, {
        allowTaxpayerOwner: false,
        roles: ['vita_preparer', 'vita_site_coordinator', 'admin'],
        action: 'preparer_attestation',
      });
      if ((await openClientQuestions(ret)).length > 0) {
        res.status(409).json({
          error: {
            code: 'CLIENT_QUESTIONS_OPEN',
            message:
              'The taxpayer, and the spouse on a joint return, must first answer the 2026 questions in their own accounts. You cannot answer for them.',
            requestId: req.requestId,
          },
        });
        return;
      }
      const built = await eFileQueueService.submitForEFile(ret.id);
      if (!built.success) {
        res.status(422).json({
          error: {
            code: 'RETURN_NOT_READY',
            message: 'Fix the return before attesting to it.',
            details: built.errors ?? [],
            requestId: req.requestId,
          },
        });
        return;
      }
      const record = await recordPreparerAttestation(
        ret.id,
        req.user?.id as string,
        parsed.data.attestationText ?? 'Preparer attestation',
        ret.tenantId,
      );
      res.status(201).json({ attestation: record });
    } catch (err) {
      next(err);
    }
  },
);

/** Advice refusals the client handles by code, and their status. */
const ADVICE_ERROR_STATUS: Record<string, number> = {
  ADVICE_INVALID: HTTP_BAD_REQUEST,
  REVIEW_REQUIRED: 422,
  NOT_REVIEWER: HTTP_FORBIDDEN,
  ADVICE_TOO_LATE: 409,
  NOT_FOUND: 404,
};

/** Quality-review refusals the client handles by code, and their status. */
const QUALITY_REVIEW_ERROR_STATUS: Record<string, number> = {
  CHECKLIST_INVALID: 400,
  CHECKLIST_FAILED: 422,
  SOD_VIOLATION: 422,
  NO_PREPARER: 422,
  CERTIFICATION_REQUIRED: HTTP_FORBIDDEN,
};

// POST /api/quality-review  { returnId, checklist }  (SoD enforced: reviewer !== preparer)
// `checklist` holds one answer per item of Pub 5838 section 5-3, see shared/qualityReviewChecklist.ts.
router.post(
  '/quality-review',
  requireRole('vita_quality_reviewer', 'vita_site_coordinator', 'admin'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.body?.returnId, {
        allowTaxpayerOwner: false,
        roles: ['vita_quality_reviewer', 'vita_site_coordinator', 'admin'],
        action: 'quality_review',
      });
      await recordQualityReview(
        ret.id,
        req.user?.id as string,
        ret.tenantId,
        req.body?.checklist,
      );
      res.json({ ok: true });
    } catch (err) {
      const code = (err as Error & { code?: string }).code ?? '';
      const status = QUALITY_REVIEW_ERROR_STATUS[code];
      if (!status) {
        next(err);
        return;
      }
      sendError(req, res, status, code, (err as Error).message);
    }
  },
);

// POST /api/quality-review/advice  { returnId, idRechecked: true, contactMethod }
// After a passing review, the reviewer re-checks the photo ID and contacts the taxpayer to go
// over their responsibilities (Pub 5838 5-2 and 5-3). The server stamps the time.
router.post(
  '/quality-review/advice',
  requireRole('vita_quality_reviewer', 'vita_site_coordinator', 'admin'),
  async (req, res, next) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorizeReturn(ctx, req.body?.returnId, {
        allowTaxpayerOwner: false,
        roles: ['vita_quality_reviewer', 'vita_site_coordinator', 'admin'],
        action: 'taxpayer_advice',
      });
      const result = await recordTaxpayerAdvice(ret.id, ctx.userId, ret.tenantId, {
        idRechecked: req.body?.idRechecked,
        contactMethod: req.body?.contactMethod,
      });
      res.status(201).json(result);
    } catch (err) {
      const code = (err as Error & { code?: string }).code ?? '';
      const status = ADVICE_ERROR_STATUS[code];
      if (!status) {
        next(err);
        return;
      }
      sendError(req, res, status, code, (err as Error).message);
    }
  },
);

// GET /api/:returnId/readiness
router.get('/:returnId/readiness', async (req, res, next) => {
  try {
    const ctx = authContextFromRequest(req);
    const ret = await authorizeReturn(ctx, req.params.returnId as string, {
      allowTaxpayerOwner: true,
      roles: [...STAFF_ROLES],
      action: 'readiness_check',
    });
    const readiness = await assertReadyForQueue(ret.id, ret.tenantId);
    res.json(readiness);
  } catch (err) {
    next(err);
  }
});

export default router;
