/**
 * Form 8879 e-signature ceremony routes, mounted at /api/form8879 behind the
 * composition-root sign-in guard.
 *
 *   GET  /:returnId                  staff or the owning taxpayer: ceremony status
 *   POST /:returnId/signature-request staff or the owning taxpayer: open the taxpayer signing step
 *   POST /:returnId/sign             the owning taxpayer: sign with a typed name and consent
 *   POST /:returnId/ero-attest       site coordinator or admin: the ERO enters a 5-digit PIN
 *
 * The ceremony rules live in form8879.ts. These routes only identify the
 * caller, authorize the return and hand over. The PIN is stored encrypted and
 * is never returned, logged or audited. If the PIN key is missing the routes
 * answer 503 and nothing is stored.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requireAuth } from '../../identity/auth';
import { requireRole } from '../../identity/rbac';
import { audit, deriveIntegrityKey } from '../../compliance/audit';
import { storage } from '../../intake/storage';
import { authContextFromRequest, authorizeReturn } from '../../filing/returnAccess';
import { taxpayerAdviceProblem } from '../../filing/consentSignature.service';
import {
  IRS_FORM_8879_TAXPAYER_CONSENT,
  createForm8879Service,
  type Form8879Service,
} from './form8879';
import {
  createPgForm8879Store,
  createPgSignatureAdapter,
  type PgSignatureAdapter,
} from './pgAdapters';
import { createPinCipher, keyringFromEnvironment } from './pinCipher';
import type { Form8879ReturnRecord } from './ports';
import { createLogger } from '../../platform/logger.service';

const log = createLogger('form8879Routes');

const STAFF = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;
const ERO_ROLES = ['vita_site_coordinator', 'admin'] as const;
const HTTP_UNPROCESSABLE = 422;
const HTTP_UNAVAILABLE = 503;
const ATTESTATION_ID_BYTES = 16;

export interface Form8879Runtime {
  service: Form8879Service;
  recordTaxpayerSignature: PgSignatureAdapter['recordTaxpayerSignature'];
}

export interface Form8879RouterOptions {
  /** Builds the ceremony service. Throws when the deployment has not configured the PIN key. */
  runtime?: () => Promise<Form8879Runtime>;
  authorize?: typeof authorizeReturn;
  /** Why the taxpayer may not sign yet (Pub 5838 5-2 and 5-3), or null. Tests replace it. */
  adviceProblem?: (ret: Awaited<ReturnType<typeof authorizeReturn>>) => Promise<string | null>;
}

class NotConfiguredError extends Error {
  readonly status = HTTP_UNAVAILABLE;
  readonly code = 'FORM_8879_NOT_CONFIGURED';
  readonly expose = true;
  constructor() {
    super('Form 8879 signing is not set up on this server yet.');
  }
}

/** The return as the ceremony sees it: the taxpayer account is `userId`. */
async function loadReturn(returnId: string): Promise<Form8879ReturnRecord | null> {
  const ret = await storage.getFederalTaxReturn(returnId);
  if (!ret) return null;
  return { ...ret, userId: ret.taxpayerUserId ?? null } as unknown as Form8879ReturnRecord;
}

let productionRuntime: Form8879Runtime | undefined;

export async function buildProductionRuntime(): Promise<Form8879Runtime> {
  if (productionRuntime) return productionRuntime;
  let secretBox;
  try {
    secretBox = createPinCipher(keyringFromEnvironment());
  } catch {
    // The reason names a setting, never a value.
    log.error('Form 8879 PIN key is not configured');
    throw new NotConfiguredError();
  }
  const { resolveTenantSeasonEnd } = await import('../../compliance/seasonalRetention');
  const signatures = createPgSignatureAdapter({
    macKey: { keyId: 'audit-derived-v1', secret: deriveIntegrityKey('form8879-signature-mac') },
    now: () => new Date(),
    retainUntil: resolveTenantSeasonEnd,
  });
  const service = createForm8879Service({
    store: createPgForm8879Store({ loadReturn, retainUntil: resolveTenantSeasonEnd }),
    signatures,
    secretBox,
    logger: log,
    now: () => new Date(),
    newAttestationId: () => `ero_${randomBytes(ATTESTATION_ID_BYTES).toString('hex')}`,
    eroEfin: () => process.env.jawn_vita_efile_diy_mef_efin?.trim() || null,
  });
  productionRuntime = { service, recordTaxpayerSignature: (input) => signatures.recordTaxpayerSignature(input) };
  return productionRuntime;
}

const signBody = z
  .object({
    typedName: z.string().trim().min(1).max(200),
    consentAccepted: z.literal(true),
  })
  .strict();
const eroBody = z.object({ eroPin: z.number().int().min(10000).max(99999) }).strict();

function badRequest(res: Response, error: z.ZodError): void {
  res.status(400).json({
    error: {
      code: 'INVALID_INPUT',
      message: 'Check the highlighted fields.',
      // Field names only. The values (a PIN, a name) are never echoed.
      fields: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    },
  });
}

/** The ceremony service throws a plain Error for a refusal it explains in words. */
function isExplainedRefusal(error: unknown): error is Error {
  return error instanceof Error && error.constructor === Error && !('code' in error);
}

/** The taxpayer signs after the quality review and after the reviewer advised them. */
function adviceRequired(res: Response): void {
  res.status(409).json({
    error: {
      code: 'ADVICE_REQUIRED',
      message: 'The quality reviewer must go over your responsibilities with you before you sign.',
    },
  });
}

function refused(res: Response, message: string): void {
  res.status(HTTP_UNPROCESSABLE).json({ error: { code: 'FORM_8879_REFUSED', message } });
}

export function createForm8879Router(options: Form8879RouterOptions = {}): Router {
  const router = Router();
  router.use(requireAuth);
  const runtime = options.runtime ?? buildProductionRuntime;
  const authorize = options.authorize ?? authorizeReturn;
  const adviceProblem = options.adviceProblem ?? ((ret: { tenantId: string }) => taxpayerAdviceProblem(ret as never, ret.tenantId));

  router.get('/:returnId', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = authContextFromRequest(req);
      const ret = await authorize(ctx, String(req.params.returnId), {
        allowTaxpayerOwner: true,
        allowSpouse: true,
        roles: [...STAFF],
        action: 'form8879_status',
      });
      const { service } = await runtime();
      const status = await service.getForm8879Status(ret.id);
      // Which part of the ceremony this caller has: the page shows the matching step.
      const viewer =
        ctx.role !== 'taxpayer'
          ? 'staff'
          : ret.taxpayerUserId === ctx.userId
            ? 'taxpayer'
            : 'spouse';
      // The signing step needs the request id. The PIN never appears here.
      res.json({ form8879: status, viewer, taxYear: ret.taxYear });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/:returnId/signature-request',
    audit('VITA_8879_SIGNATURE_REQUEST', 'return'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = authContextFromRequest(req);
        const ret = await authorize(ctx, String(req.params.returnId), {
          allowTaxpayerOwner: true,
          roles: [...STAFF],
          action: 'form8879_signature_request',
        });
        if (!ret.taxpayerUserId) return refused(res, 'The return has no taxpayer account, so nobody can sign it.');
        const { service } = await runtime();
        const created = await service.createTaxpayerSignatureRequest(
          ret.id,
          '',
          'Taxpayer',
          ret.taxpayerUserId,
          ctx.tenantId,
        );
        res.status(201).json({
          signatureRequestId: created.signatureRequestId,
          expiresAt: created.expiresAt,
          attestationId: created.attestationId,
          consentText: created.consentText,
        });
      } catch (error) {
        // Database and driver errors carry a code or a subclass and go to the error handler.
        if (isExplainedRefusal(error)) return refused(res, error.message);
        next(error);
      }
    },
  );

  // Joint returns: the spouse signs the same declaration through their own account.
  router.post(
    '/:returnId/spouse-signature-request',
    audit('VITA_8879_SPOUSE_SIGNATURE_REQUEST', 'return'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = authContextFromRequest(req);
        const ret = await authorize(ctx, String(req.params.returnId), {
          allowTaxpayerOwner: false,
          allowSpouse: true,
          roles: [...STAFF],
          action: 'form8879_spouse_signature_request',
        });
        if (!ret.spouseUserId) return refused(res, 'The return has no spouse account, so the spouse cannot sign it.');
        const { service } = await runtime();
        const created = await service.createSpouseSignatureRequest(
          ret.id,
          '',
          'Spouse',
          ret.spouseUserId,
          ctx.tenantId,
        );
        res.status(201).json({
          signatureRequestId: created.signatureRequestId,
          expiresAt: created.expiresAt,
          attestationId: created.attestationId,
          consentText: created.consentText,
        });
      } catch (error) {
        if (isExplainedRefusal(error)) return refused(res, error.message);
        next(error);
      }
    },
  );

  router.post(
    '/:returnId/spouse-sign',
    requireRole('taxpayer'),
    audit('VITA_8879_SPOUSE_SIGN', 'return'),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = signBody.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      try {
        const ctx = authContextFromRequest(req);
        const ret = await authorize(ctx, String(req.params.returnId), {
          allowTaxpayerOwner: false,
          allowSpouse: true,
          roles: [],
          action: 'form8879_spouse_sign',
        });
        if (await adviceProblem(ret)) return adviceRequired(res);
        const { service, recordTaxpayerSignature } = await runtime();
        const before = await service.getForm8879Status(ret.id);
        if (!before.spouseRequired || !before.spouseSignatureRequestId) {
          return refused(res, 'Spouse signing has not been opened for this return.');
        }
        const signed = await recordTaxpayerSignature({
          requestId: before.spouseSignatureRequestId,
          signerId: ctx.userId,
          typedName: parsed.data.typedName,
          consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
          consentAccepted: parsed.data.consentAccepted,
        });
        if (!signed.signed) return refused(res, signed.reason ?? 'The signature was not recorded.');
        res.json({ form8879: await service.getForm8879Status(ret.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:returnId/sign',
    requireRole('taxpayer'),
    audit('VITA_8879_TAXPAYER_SIGN', 'return'),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = signBody.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      try {
        const ctx = authContextFromRequest(req);
        const ret = await authorize(ctx, String(req.params.returnId), {
          allowTaxpayerOwner: true,
          roles: [],
          action: 'form8879_sign',
        });
        if (await adviceProblem(ret)) return adviceRequired(res);
        const { service, recordTaxpayerSignature } = await runtime();
        const before = await service.getForm8879Status(ret.id);
        if (before.status === 'not_started' || !before.signatureRequestId) {
          return refused(res, 'Signing has not been opened for this return.');
        }
        const signed = await recordTaxpayerSignature({
          requestId: before.signatureRequestId,
          signerId: ctx.userId,
          typedName: parsed.data.typedName,
          // The server supplies the declaration text. A client cannot replace it.
          consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
          consentAccepted: parsed.data.consentAccepted,
        });
        if (!signed.signed) return refused(res, signed.reason ?? 'The signature was not recorded.');
        res.json({ form8879: await service.getForm8879Status(ret.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:returnId/ero-attest',
    requireRole(...ERO_ROLES),
    audit('VITA_8879_ERO_ATTEST', 'return'),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = eroBody.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      try {
        const ctx = authContextFromRequest(req);
        const ret = await authorize(ctx, String(req.params.returnId), {
          allowTaxpayerOwner: false,
          roles: [...ERO_ROLES],
          action: 'form8879_ero_attest',
        });
        const { service } = await runtime();
        const username = req.user?.username?.trim();
        const result = await service.recordEroAttestation({
          returnId: ret.id,
          eroPin: parsed.data.eroPin,
          preparerUserId: ctx.userId,
          preparerName: username || '',
        });
        if (!result.success) return refused(res, result.error ?? 'The attestation was not recorded.');
        res.status(201).json({ form8879: await service.getForm8879Status(ret.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export default createForm8879Router();
