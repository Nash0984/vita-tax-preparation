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
import { findRealIdentifier } from '../../identity/identifierGuard';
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
  RULES_JAWN_FEDERAL_FORM_RULE_IDS,
  RULES_JAWN_IMMIGRATION_TAX_RULE_IDS,
  evaluateFederalFormRule,
  evaluateImmigrationTaxRule,
  resolveRulesJawnConfig,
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

const FILING_STATUS_FACT = z.enum([
  'single',
  'married_joint',
  'married_separate',
  'head_of_household',
  'widow',
]);

const FEDERAL_FILING_STATUS = FILING_STATUS_FACT;

const nonNegCents = z.number().int().min(0).max(100_000_000);

const federalFormCheckBody = z.discriminatedUnion('ruleKey', [
  z
    .object({
      ruleKey: z.literal('cdccCreditAmount'),
      facts: z
        .object({
          qualifying_individuals: z.number().int().min(0).max(50),
          employment_related_expenses: nonNegCents,
          dependent_care_benefits_excluded: nonNegCents,
          earned_income_cap: nonNegCents,
          adjusted_gross_income: nonNegCents,
          filing_status: FEDERAL_FILING_STATUS,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('hsaDeductionLimit'),
      facts: z
        .object({
          family_hdhp_coverage: z.boolean(),
          eligible_months: z.number().int().min(0).max(12),
          last_month_rule_eligible: z.boolean(),
          age_at_year_end: z.number().int().min(0).max(120),
          employer_hsa_contributions: nonNegCents,
          taxpayer_hsa_contributions: nonNegCents,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('saversCreditAmount'),
      facts: z
        .object({
          qualified_retirement_savings_contributions: nonNegCents,
          adjusted_gross_income: nonNegCents,
          filing_status: FEDERAL_FILING_STATUS,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('ptcNetCreditAmount'),
      facts: z
        .object({
          enrollment_premiums: nonNegCents,
          slcsp_premium: nonNegCents,
          required_household_contribution: nonNegCents,
          advance_ptc_paid: nonNegCents,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('scheduleAItemizedDeduction'),
      facts: z
        .object({
          filing_status: FEDERAL_FILING_STATUS,
          adjusted_gross_income: nonNegCents,
          modified_adjusted_gross_income: nonNegCents,
          medical_expenses: nonNegCents,
          salt_taxes_paid: nonNegCents,
          mortgage_interest_paid: nonNegCents,
          charitable_contributions: nonNegCents,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
]);

const nonNegInt = z.number().int().min(0).max(100_000_000);

const immigrationCheckBody = z.discriminatedUnion('ruleKey', [
  z
    .object({
      ruleKey: z.literal('ctcCreditBeforeTaxLimitWithSsn'),
      facts: z
        .object({
          filing_status: FILING_STATUS_FACT,
          taxpayer_has_valid_ssn: z.boolean(),
          spouse_has_valid_ssn: z.boolean(),
          children_under_17_with_valid_ssn: z.number().int().min(0).max(50),
          children_under_17_without_valid_ssn: z.number().int().min(0).max(50),
          other_nonchild_dependents: z.number().int().min(0).max(50),
          modified_adjusted_gross_income: nonNegInt,
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('eitcCreditAmountWithSsn'),
      facts: z
        .object({
          filing_status: FILING_STATUS_FACT,
          earned_income: nonNegInt,
          adjusted_gross_income: nonNegInt,
          eitc_qualifying_children: z.number().int().min(0).max(50),
          taxpayer_has_ssn_meeting_section_32_m_on_return: z.boolean(),
          spouse_has_ssn_meeting_section_32_m_on_return: z.boolean(),
          nonresident_alien_for_any_portion_of_taxable_year: z.boolean(),
          treated_as_resident_by_section_6013_g_or_h_election: z.boolean(),
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('itinIsExpired'),
      facts: z
        .object({
          consecutive_unused_tax_years: z.number().int().min(0).max(50),
          issued_before_2013_and_unrenewed: z.boolean(),
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      ruleKey: z.literal('residencySubstantialPresence'),
      facts: z
        .object({
          days_present_current_year: z.number().int().min(0).max(366),
          days_present_prior_year: z.number().int().min(0).max(366),
          days_present_second_prior_year: z.number().int().min(0).max(366),
        })
        .strict(),
      on: z.string().regex(ISO_DATE, 'Use YYYY-MM-DD.').optional(),
      verify: z.boolean().default(true),
    })
    .strict(),
]);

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
      const identifierField = findRealIdentifier(req.body);
      if (identifierField) {
        res.status(422).json({
          error: {
            code: 'LIVE_DATA_NOT_APPROVED',
            message: 'Real taxpayer identifiers are not accepted here.',
            field: identifierField,
          },
        });
        return;
      }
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

  router.post(
    '/federal-form-check',
    requireRole(...STAFF),
    async (req: Request, res: Response, next: NextFunction) => {
      const identifierField = findRealIdentifier(req.body);
      if (identifierField) {
        res.status(422).json({
          error: {
            code: 'LIVE_DATA_NOT_APPROVED',
            message: 'Real taxpayer identifiers are not accepted here.',
            field: identifierField,
          },
        });
        return;
      }
      const parsed = federalFormCheckBody.safeParse(req.body);
      if (!parsed.success) return badRequest(res, parsed.error);
      const config = resolveRulesJawnConfig();
      if (!config) {
        res.json({
          available: false,
          ruleId: RULES_JAWN_FEDERAL_FORM_RULE_IDS[parsed.data.ruleKey],
          value: null,
          z3Status: 'unavailable',
          reason: 'RULES_JAWN_API_URL is not configured.',
        });
        return;
      }
      try {
        const result = await evaluateFederalFormRule(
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

  router.use('/knowledge', createKnowledgeRouter());

  return router;
}

export default createVitaToolsRouter();
