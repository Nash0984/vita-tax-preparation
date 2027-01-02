/**
 * VITA reference tools, mounted at /api/vita behind the composition-root sign-in guard.
 *
 *   POST /estimate          staff: whole-dollar federal estimate (not saved)
 *   POST /pa-estimate       staff: whole-dollar Pennsylvania estimate (not saved)
 *   GET  /eitc-atlas        any signed-in user: published EITC parameters
 *   POST /eitc              any signed-in user: credit for one scenario
 *   GET  /mef-status        staff: IRS MeF availability and the transmission setting
 *   GET  /policy-parameters any signed-in user: one parameter value and its source, by date
 *
 * Nothing here stores data. No request body is logged.
 */
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  ManualReviewRequiredError,
  describePolicyParameterSource,
  getIncomeTaxPolicyRecordAsOfDate,
} from '@workspace/policy-parameters';
import { requireRole } from '../../identity/rbac';
import {
  IntakeAuthorizationError,
  authorizeIntakeSession,
  intakeAuthContextFromRequest,
} from '../../intake/intakeAccess';
import { getMefStatus } from '../mef/resiliency.state';
import { MARYLAND_COUNTY_CODES } from '../../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { createKnowledgeRouter } from '../knowledge/knowledge.routes';
import {
  RULES_JAWN_IMMIGRATION_TAX_RULE_IDS,
  evaluateImmigrationTaxRule,
  resolveRulesJawnConfig,
  type ImmigrationTaxRuleKey,
} from '../knowledge/rulesJawnClient';
import { screenHouseholdBenefits } from './benefitsScreening';
import { buildEitcAtlas, computeFederalEitc, usesEicTable } from './eitc';
import { EstimateInputError, estimateFederalTax, estimateRequestSchema } from './estimate';
import { estimatePennsylvania, paEstimateRequestSchema } from './paEstimate';

const STAFF = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;

// Accepts "2025-06-01". Rejects "2025-6-1". The lookup then rejects dates that do not exist.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const yearQuery = z.object({ taxYear: z.coerce.number().int().min(2024).max(2026).default(2025) });
const policyParameterQuery = z
  .object({
    key: z.string().trim().min(1).max(200),
    jurisdiction: z.string().trim().min(1).max(20),
    asOf: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.'),
  })
  .strict();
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

const IMMIGRATION_RULE_KEYS = Object.keys(
  RULES_JAWN_IMMIGRATION_TAX_RULE_IDS,
) as [ImmigrationTaxRuleKey, ...ImmigrationTaxRuleKey[]];

const immigrationCheckBody = z
  .object({
    ruleKey: z.enum(IMMIGRATION_RULE_KEYS),
    facts: z.record(
      z.string().min(1).max(120),
      z.union([z.boolean(), z.number().finite(), z.string().max(120)]),
    ),
    on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
    verify: z.boolean().default(true),
  })
  .strict();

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

  router.post('/pa-estimate', requireRole(...STAFF), (req: Request, res: Response, next: NextFunction) => {
    const parsed = paEstimateRequestSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      res.json(estimatePennsylvania(parsed.data));
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.taxYear);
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
        notice: usesEicTable(parsed.data.taxYear)
          ? 'This is the amount in the IRS EIC Table. It does not check age, residency or Social Security number rules.'
          : 'A filed return uses the IRS EIC Table. It can differ from this formula by a few dollars.',
      });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) return manualReview(res, parsed.data.taxYear);
      next(error);
    }
  });

  router.get('/policy-parameters', (req: Request, res: Response, next: NextFunction) => {
    const parsed = policyParameterQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    try {
      const record = getIncomeTaxPolicyRecordAsOfDate(parsed.data.key, parsed.data.jurisdiction, parsed.data.asOf);
      res.json({ asOf: parsed.data.asOf, source: describePolicyParameterSource(record), value: record.value });
    } catch (error) {
      if (error instanceof ManualReviewRequiredError) {
        res.status(422).json({
          error: {
            code: 'MANUAL_REVIEW_REQUIRED',
            reason: error.reason,
            message: 'No approved value applies on that date. A person must review the rules first.',
          },
        });
        return;
      }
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

  router.post(
    '/immigration-check',
    requireRole(...STAFF),
    async (req: Request, res: Response, next: NextFunction) => {
      const parsed = immigrationCheckBody.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      const config = resolveRulesJawnConfig();
      if (!config) {
        res.json({
          available: false,
          ruleId: RULES_JAWN_IMMIGRATION_TAX_RULE_IDS[parsed.data.ruleKey],
          value: null,
          z3Status: 'unavailable',
          reason: 'RULES_JAWN_API_URL is not configured.',
        });
        return;
      }
      try {
        const result = await evaluateImmigrationTaxRule(
          parsed.data.ruleKey,
          parsed.data.facts,
          { on: parsed.data.on, verify: parsed.data.verify },
          config,
        );
        res.json({ available: true, ...result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/benefits-screening/:intakeSessionId',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const ctx = intakeAuthContextFromRequest(req);
        const session = await authorizeIntakeSession(
          ctx,
          String(req.params.intakeSessionId),
          { action: 'benefits_screening_read' },
        );
        res.json(await screenHouseholdBenefits(session));
      } catch (error) {
        if (error instanceof IntakeAuthorizationError) {
          res.status(error.status).json({
            error: { code: error.code, message: error.message },
          });
          return;
        }
        if (error instanceof ManualReviewRequiredError) {
          res.status(422).json({
            error: {
              code: 'MANUAL_REVIEW_REQUIRED',
              reason: error.reason,
              message: 'No approved benefit parameter applies for this year yet.',
            },
          });
          return;
        }
        next(error);
      }
    },
  );

  router.use('/knowledge', createKnowledgeRouter());

  return router;
}

export default createVitaToolsRouter();
