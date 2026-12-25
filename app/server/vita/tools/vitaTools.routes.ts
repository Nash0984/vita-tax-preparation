/**
 * VITA reference tools, mounted at /api/vita behind the composition-root sign-in guard.
 *
 *   POST /estimate          staff: whole-dollar federal estimate (not saved)
 *   GET  /eitc-atlas        any signed-in user: published EITC parameters
 *   POST /eitc              any signed-in user: credit for one scenario
 *   GET  /mef-status        staff: IRS MeF availability and the transmission setting
 *   GET  /parameters        any signed-in user: parameters in force on a date
 *   GET  /parameters/:key   any signed-in user: one parameter in force on a date
 *
 * Nothing here stores data. No request body is logged.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ManualReviewRequiredError,
  getIncomeTaxPolicyRecordAsOfDate,
  listIncomeTaxPolicyRecordsAsOfDate,
  type VersionedPolicyParameter,
} from '@workspace/policy-parameters';
import { requireRole } from '../../identity/rbac';
import { getMefStatus } from '../mef/resiliency.state';
import { MARYLAND_COUNTY_CODES } from '../../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { buildEitcAtlas, computeFederalEitc } from './eitc';
import { EstimateInputError, estimateFederalTax, estimateRequestSchema } from './estimate';

const STAFF = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;

const yearQuery = z.object({ taxYear: z.coerce.number().int().min(2024).max(2026).default(2025) });
const eitcBody = z
  .object({
    taxYear: z.number().int().min(2024).max(2026).default(2025),
    qualifyingChildren: z.number().int().min(0).max(10),
    marriedFilingJointly: z.boolean(),
    earnedIncome: z.number().min(0).max(10_000_000),
    adjustedGrossIncome: z.number().min(0).max(10_000_000),
    investmentIncome: z.number().min(0).max(10_000_000).default(0),
  })
  .strict();

// "2025-06-01". A date and nothing else: no time, no zone.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
// "pa.income_tax.flat_rate". Lowercase words, digits, dots, underscores.
const PARAMETER_KEY = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const asOfField = z.string().regex(ISO_DATE, 'Use a date like 2025-06-01.');
const jurisdictionField = z.string().trim().min(2).max(4);
const parameterListQuery = z.object({ asOf: asOfField, jurisdiction: jurisdictionField.optional() }).strict();
const parameterOneQuery = z.object({ asOf: asOfField, jurisdiction: jurisdictionField }).strict();

/** The public shape of a parameter record: value, dates, source and how far it has been checked. */
function toParameterView(record: VersionedPolicyParameter) {
  return {
    key: record.key,
    jurisdictionCode: record.jurisdictionCode,
    value: record.value,
    unit: record.unit,
    effectiveFrom: record.effectiveFrom,
    effectiveThrough: record.effectiveThrough,
    publishedOn: record.publishedOn ?? null,
    publishedOnStatus: record.publishedOn ? null : (record.publishedOnStatus ?? null),
    citation: record.citation,
    sourceUrl: record.sourceUrl,
    approvalStatus: record.status,
    reviewStatus: record.sourceEvidence?.reviewStatus ?? null,
  };
}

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
  res.status(422).json({
    error: {
      code: 'MANUAL_REVIEW_REQUIRED',
      message: `The tax rules for ${taxYear} are not approved yet. A person must review them first.`,
    },
  });
}

export function createVitaToolsRouter(): Router {
  const router = Router();

  router.get('/maryland-counties', (_req, res) => {
    res.json({ counties: [...MARYLAND_COUNTY_CODES].sort() });
  });

  router.get('/parameters', (req, res) => {
    const parsed = parameterListQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const records = listIncomeTaxPolicyRecordsAsOfDate(parsed.data.asOf, parsed.data.jurisdiction);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ asOf: parsed.data.asOf, parameters: records.map(toParameterView) });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) {
        return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Use a date like 2025-06-01.' } });
      }
      throw error;
    }
  });

  router.get('/parameters/:key', (req, res) => {
    const key = String(req.params.key);
    const parsed = parameterOneQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    if (!PARAMETER_KEY.test(key)) {
      return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'That is not a parameter key.' } });
    }
    try {
      const record = getIncomeTaxPolicyRecordAsOfDate(key, parsed.data.jurisdiction, parsed.data.asOf);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ asOf: parsed.data.asOf, parameter: toParameterView(record) });
    } catch (error) {
      if (!(error instanceof ManualReviewRequiredError)) throw error;
      if (error.reason === 'invalid') {
        return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Use a date like 2025-06-01.' } });
      }
      const ambiguous = error.reason === 'ambiguous';
      res.status(ambiguous ? 409 : 404).json({
        error: {
          code: ambiguous ? 'PARAMETER_AMBIGUOUS' : 'PARAMETER_NOT_IN_FORCE',
          message: ambiguous
            ? 'More than one record applies on that date. A person must resolve it.'
            : 'No approved record is in force for that key, jurisdiction and date.',
        },
      });
    }
  });

  router.post('/estimate', requireRole(...STAFF), async (req: Request, res: Response, next: NextFunction) => {
    const parsed = estimateRequestSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      res.json(await estimateFederalTax(parsed.data));
    } catch (error) {
      if (error instanceof EstimateInputError || error instanceof ManualReviewRequiredError) {
        return manualReview(res, parsed.data.taxYear);
      }
      if (error instanceof Error && /not supported|manual review is required/i.test(error.message)) {
        res.status(422).json({ error: { code: 'ESTIMATE_UNSUPPORTED', message: error.message } });
        return;
      }
      next(error);
    }
  });

  router.get('/eitc-atlas', (req: Request, res: Response, next: NextFunction) => {
    const parsed = yearQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      res.json(buildEitcAtlas(parsed.data.taxYear));
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.taxYear);
      next(error);
    }
  });

  router.post('/eitc', (req: Request, res: Response, next: NextFunction) => {
    const parsed = eitcBody.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      res.json({
        taxYear: parsed.data.taxYear,
        ...computeFederalEitc(parsed.data),
        notice: 'A filed return uses the IRS EIC Table. It can differ from this formula by a few dollars.',
      });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.taxYear);
      next(error);
    }
  });

  router.get('/mef-status', requireRole(...STAFF), (_req, res) => {
    const status = getMefStatus();
    res.json({
      status: status.status,
      resiliencyActive: status.resiliencyActive,
      lastCheckedAt: status.lastCheckedAt.toISOString(),
      retryAfter: status.retryAfter?.toISOString() ?? null,
      queuedCount: status.queuedCount,
      consecutiveFailures: status.consecutiveFailures,
      // Transmission is configured only when an endpoint is set. See stage 8 for the hard switch.
      irsTransmissionConfigured: Boolean(process.env.jawn_vita_efile_diy_mef_endpoint),
    });
  });

  return router;
}

export default createVitaToolsRouter();
