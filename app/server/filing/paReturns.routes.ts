/**
 * Pennsylvania PA-40 return record, mounted at /api/pa-returns behind the
 * composition-root sign-in guard.
 *
 *   POST /          staff: create the record for a federal return (computes and saves)
 *   GET  /          staff: the records for one federal return (?federalReturnId=)
 *   GET  /:id       staff: one record
 *   PUT  /:id       staff: replace the input and recompute
 *
 * A record is a draft. Nothing here is sent to the state or the IRS. The result
 * is computed on the server from the saved input and the dated parameters. A
 * year without approved parameters is refused with 422, nothing is saved.
 */
import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
import { paTaxReturns, type PaTaxReturn } from '@shared/schema';
import { db } from '../platform/db';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { audit } from '../compliance/audit';
import { authContextFromRequest, authorizeReturn } from './returnAccess';
import { estimatePennsylvania, paEstimateRequestSchema } from '../vita/tools/paEstimate';
import { retainUntilEndOfNextYear } from '../vita/ceremony/pgAdapters';

const router = Router();
router.use(requireAuth);

const STAFF = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

const createBody = z.object({ federalReturnId: z.string().trim().min(1).max(128), input: paEstimateRequestSchema }).strict();
const updateBody = z.object({ input: paEstimateRequestSchema }).strict();
const listQuery = z.object({ federalReturnId: z.string().trim().min(1).max(128) }).strict();

function badRequest(res: Response, error: z.ZodError): void {
  res.status(400).json({
    error: {
      code: 'INVALID_INPUT',
      message: 'Check the highlighted fields.',
      fields: error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    },
  });
}

function manualReview(res: Response, taxYear: number): void {
  res.status(HTTP_UNPROCESSABLE).json({
    error: {
      code: 'MANUAL_REVIEW_REQUIRED',
      message: `The Pennsylvania tax rules for ${taxYear} are not approved yet. A person must review them first.`,
    },
  });
}

function detail(row: PaTaxReturn) {
  return {
    id: row.id,
    federalReturnId: row.federalReturnId,
    taxYear: row.taxYear,
    status: row.status,
    input: row.paInput,
    result: row.paResult,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function findForTenant(id: string, tenantId: string): Promise<PaTaxReturn | undefined> {
  const rows = await db
    .select()
    .from(paTaxReturns)
    .where(and(eq(paTaxReturns.id, id), eq(paTaxReturns.tenantId, tenantId)))
    .limit(1);
  return rows[0];
}

router.post(
  '/',
  requireRole(...STAFF),
  audit('VITA_PA_RETURN_CREATE', 'pa_return'),
  async (req: Request, res: Response, next: NextFunction) => {
    const parsed = createBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const ctx = authContextFromRequest(req);
      const federal = await authorizeReturn(ctx, parsed.data.federalReturnId, {
        allowTaxpayerOwner: false,
        roles: [...STAFF],
        action: 'pa_return_create',
      });
      const result = estimatePennsylvania(parsed.data.input);
      const existing = await db
        .select()
        .from(paTaxReturns)
        .where(
          and(
            eq(paTaxReturns.tenantId, ctx.tenantId),
            eq(paTaxReturns.federalReturnId, federal.id),
            eq(paTaxReturns.taxYear, parsed.data.input.taxYear),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        res.status(HTTP_CONFLICT).json({
          error: { code: 'PA_RETURN_EXISTS', message: 'A Pennsylvania record already exists for this return and year. Update it instead.' },
        });
        return;
      }
      const now = new Date();
      const [row] = await db
        .insert(paTaxReturns)
        .values({
          id: randomUUID(),
          tenantId: ctx.tenantId,
          federalReturnId: federal.id,
          taxYear: parsed.data.input.taxYear,
          status: 'draft',
          paInput: parsed.data.input,
          paResult: result,
          createdBy: ctx.userId,
          retainUntil: retainUntilEndOfNextYear(now),
        })
        .returning();
      res.status(201).json({ paReturn: detail(row) });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.input.taxYear);
      next(error);
    }
  },
);

router.get('/', requireRole(...STAFF), async (req: Request, res: Response, next: NextFunction) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return badRequest(res, parsed.error);
  try {
    const ctx = authContextFromRequest(req);
    const federal = await authorizeReturn(ctx, parsed.data.federalReturnId, {
      allowTaxpayerOwner: false,
      roles: [...STAFF],
      action: 'pa_return_list',
    });
    const rows = await db
      .select()
      .from(paTaxReturns)
      .where(and(eq(paTaxReturns.tenantId, ctx.tenantId), eq(paTaxReturns.federalReturnId, federal.id)));
    res.json({ paReturns: rows.map(detail), federalTaxYear: federal.taxYear });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', requireRole(...STAFF), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ctx = authContextFromRequest(req);
    const row = await findForTenant(String(req.params.id), ctx.tenantId);
    if (!row) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Pennsylvania return not found' } });
      return;
    }
    await authorizeReturn(ctx, row.federalReturnId, {
      allowTaxpayerOwner: false,
      roles: [...STAFF],
      action: 'pa_return_read',
    });
    res.json({ paReturn: detail(row) });
  } catch (error) {
    next(error);
  }
});

router.put(
  '/:id',
  requireRole(...STAFF),
  audit('VITA_PA_RETURN_UPDATE', 'pa_return'),
  async (req: Request, res: Response, next: NextFunction) => {
    const parsed = updateBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const ctx = authContextFromRequest(req);
      const row = await findForTenant(String(req.params.id), ctx.tenantId);
      if (!row) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Pennsylvania return not found' } });
        return;
      }
      await authorizeReturn(ctx, row.federalReturnId, {
        allowTaxpayerOwner: false,
        roles: [...STAFF],
        action: 'pa_return_update',
      });
      if (parsed.data.input.taxYear !== row.taxYear) {
        res.status(HTTP_UNPROCESSABLE).json({
          error: { code: 'TAX_YEAR_FIXED', message: 'The tax year of a record cannot change. Create a record for the other year.' },
        });
        return;
      }
      const result = estimatePennsylvania(parsed.data.input);
      const [updated] = await db
        .update(paTaxReturns)
        .set({ paInput: parsed.data.input, paResult: result, updatedAt: new Date() })
        .where(and(eq(paTaxReturns.id, row.id), eq(paTaxReturns.tenantId, ctx.tenantId)))
        .returning();
      res.json({ paReturn: detail(updated) });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.input.taxYear);
      next(error);
    }
  },
);

export default router;
