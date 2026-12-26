/**
 * Whole-dollar federal tax estimate for a practice or screening scenario.
 *
 * Wraps the local VITA calculation service. The service works in cents; this
 * module takes and returns dollars. The result is an estimate. It is not a
 * return and is not saved.
 */
import { z } from 'zod';
import {
  getFederalChildTaxCreditParameters,
  getFederalRefundableCtcEarnedIncomeParameters,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';
import {
  policyEngineTaxCalculationService,
  type TaxCalculationResult,
  type TaxHouseholdInput,
} from '../../tax/policyEngineTaxCalculation';
import { MARYLAND_COUNTY_CODES } from '../../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { citationsFor, type Citation } from '../rules/citations';

const dollars = z.number().int().min(0).max(10_000_000);

export const estimateRequestSchema = z
  .object({
    taxYear: z.number().int().min(2024).max(2026).default(2025),
    filingStatus: z.enum(['single', 'married_joint', 'married_separate', 'head_of_household']),
    /** Optional and ignored by the federal figures. If given, it must be a known Maryland county. */
    marylandCounty: z.string().trim().min(1).max(40).optional(),
    taxpayerAge: z.number().int().min(0).max(120).default(40),
    spouseAge: z.number().int().min(0).max(120).optional(),
    dependents: z
      .array(
        z.object({
          age: z.number().int().min(0).max(120),
          relationship: z.enum(['child', 'other_dependent']),
          fullTimeStudent: z.boolean().optional(),
        }),
      )
      .max(10)
      .default([]),
    wages: dollars.default(0),
    spouseWages: dollars.default(0),
    federalWithholding: dollars.default(0),
    interestIncome: dollars.default(0),
    dividendIncome: dollars.default(0),
    selfEmploymentGross: dollars.default(0),
    selfEmploymentExpenses: dollars.default(0),
    educationExpenses: dollars.default(0),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.filingStatus === 'married_joint' && value.spouseAge === undefined) {
      ctx.addIssue({ code: 'custom', path: ['spouseAge'], message: 'Spouse age is required for married filing jointly.' });
    }
    if (value.filingStatus !== 'married_joint' && value.spouseWages > 0) {
      ctx.addIssue({ code: 'custom', path: ['spouseWages'], message: 'Spouse wages apply only to married filing jointly.' });
    }
    if (value.selfEmploymentExpenses > value.selfEmploymentGross) {
      ctx.addIssue({ code: 'custom', path: ['selfEmploymentExpenses'], message: 'Expenses cannot exceed gross self-employment income in this estimate.' });
    }
    if (value.marylandCounty !== undefined && !MARYLAND_COUNTY_CODES.has(value.marylandCounty.toLowerCase())) {
      ctx.addIssue({ code: 'custom', path: ['marylandCounty'], message: 'Choose a Maryland county from the list.' });
    }
  });

export type EstimateRequest = z.infer<typeof estimateRequestSchema>;

const TAX_YEAR_2026_SOURCE_NOTE =
  'The 2026 amounts were read from final IRS forms and tables on December 26, 2026. No person has compared them with the forms yet.';

const TAX_YEAR_2025_SOURCE_NOTE =
  'The 2025 amounts were read from final IRS forms and tables. No person has compared all of them with the forms yet.';

const cents = (dollarsValue: number) => dollarsValue * 100;
const toDollars = (centsValue: number) => Math.round(centsValue) / 100;

export interface EstimateResult {
  taxYear: number;
  estimateOnly: true;
  federal: {
    totalIncome: number;
    adjustedGrossIncome: number;
    standardDeduction: number;
    taxableIncome: number;
    incomeTaxBeforeCredits: number;
    earnedIncomeCredit: number;
    childTaxCredit: number;
    totalFederalTax: number;
    federalWithholding: number;
    /** Positive: refund. Negative: amount owed. */
    refundOrOwed: number;
  };
  citations: Citation[];
  /** Tax year 2026 only: what Schedule 3-A changes. Whole dollars. */
  refundedCredits?: {
    formStatus: 'draft';
    ruleInForce: boolean;
    refundedPart: number;
    refundOrOwedIfPaidOut: number;
    refundOrOwedIfNotPaidOut: number;
  };
  warnings: string[];
  notice: string;
}

export class EstimateInputError extends Error {
  readonly code = 'ESTIMATE_UNSUPPORTED';
}

export function toHouseholdInput(request: EstimateRequest): TaxHouseholdInput {
  const wages = cents(request.wages);
  return {
    taxYear: request.taxYear,
    filingStatus: request.filingStatus,
    // The federal estimate reads no state. A county, if sent, does not change the figures.
    jurisdictionCode: 'US',
    taxpayer: { age: request.taxpayerAge },
    spouse: request.spouseAge === undefined ? undefined : { age: request.spouseAge },
    dependents: request.dependents.map((d) => ({
      age: d.age,
      relationship: d.relationship,
      studentStatus: d.fullTimeStudent ? 'full_time' : 'none',
    })),
    w2Income: {
      taxpayerWages: wages,
      spouseWages: cents(request.spouseWages),
      federalWithholding: cents(request.federalWithholding),
      // The estimate does not use these two. Zero is explicit, not a guess.
      socialSecurityWithholding: 0,
      medicareWithholding: 0,
    },
    interestIncome: cents(request.interestIncome),
    dividendIncome: cents(request.dividendIncome),
    selfEmploymentIncome:
      request.selfEmploymentGross > 0
        ? { gross: cents(request.selfEmploymentGross), expenses: cents(request.selfEmploymentExpenses) }
        : undefined,
    educationExpenses: cents(request.educationExpenses),
  } as TaxHouseholdInput;
}

export async function estimateFederalTax(request: EstimateRequest): Promise<EstimateResult> {
  let result: TaxCalculationResult;
  try {
    result = await policyEngineTaxCalculationService.calculateFederalTax(toHouseholdInput(request));
  } catch (error) {
    if (error instanceof ManualReviewRequiredError) {
      throw new EstimateInputError(
        `The tax rules for ${request.taxYear} are not approved for this estimate yet. A person must review them first.`,
      );
    }
    throw error;
  }
  const citations = [
    ...citationsFor('income_tax', 'US'),
    ...citationsFor('standard_deduction', 'US'),
    ...citationsFor('eitc', 'US'),
    ...citationsFor('ctc', 'US'),
  ].filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i);
  const warnings: string[] = [];
  // The engine limits the refundable child tax credit to $1,700 per child and,
  // for fewer than 3 children, to 15% of earned income over $2,500 (IRC 24(d)).
  // The limit is a sourced parameter. Say so while a person has not checked it.
  // Tax years 2025 and 2026 follow Schedule 8812 line by line and carry their own list of checks.
  if (result.form1040) {
    warnings.push(
      ...result.form1040.checks,
      result.form1040.taxYear === 2025 ? TAX_YEAR_2025_SOURCE_NOTE : TAX_YEAR_2026_SOURCE_NOTE,
    );
  } else if (result.childTaxCredit > result.incomeTax) {
    const earnedIncomeLimit = getFederalRefundableCtcEarnedIncomeParameters(request.taxYear);
    const childAgeLimit = getFederalChildTaxCreditParameters(request.taxYear).qualifyingChildAgeExclusive;
    const qualifyingChildren = request.dependents.filter(
      (d) => d.relationship === 'child' && d.age < childAgeLimit,
    ).length;
    if (qualifyingChildren >= earnedIncomeLimit.alternativeTestMinimumChildren) {
      warnings.push(
        'With 3 or more qualifying children, Schedule 8812 uses Credit Limit Worksheet B. This estimate does not model it, so the refundable child tax credit can be too high.',
      );
    }
    if (earnedIncomeLimit.reviewStatus === 'unverified') {
      warnings.push(
        `The refundable child tax credit is limited to 15% of earned income over $2,500. That rule was read from the IRS Schedule 8812 instructions (${earnedIncomeLimit.sourceUrl}) and no person has checked it yet. Check Schedule 8812 before relying on it.`,
      );
    }
  }
  return {
    taxYear: request.taxYear,
    estimateOnly: true,
    federal: {
      totalIncome: toDollars(result.totalIncome),
      adjustedGrossIncome: toDollars(result.adjustedGrossIncome),
      standardDeduction: toDollars(result.deduction),
      taxableIncome: toDollars(result.taxableIncome),
      incomeTaxBeforeCredits: toDollars(result.incomeTax),
      earnedIncomeCredit: toDollars(result.eitc),
      childTaxCredit: toDollars(result.childTaxCredit),
      totalFederalTax: toDollars(result.totalTax),
      federalWithholding: request.federalWithholding,
      refundOrOwed: toDollars(result.refund),
    },
    citations,
    ...(result.form1040?.taxYear === 2026 && {
      refundedCredits: {
        formStatus: result.form1040.schedule3A.formStatus,
        ruleInForce: result.form1040.schedule3A.ruleInForce,
        refundedPart: result.form1040.schedule3A.line6,
        refundOrOwedIfPaidOut: result.form1040.refundOrOwed.creditsPaidOut,
        refundOrOwedIfNotPaidOut: result.form1040.refundOrOwed.creditsNotPaidOut,
      },
    }),
    warnings,
    notice:
      'This is an estimate for practice and screening. It is not a tax return, it is not saved, and it does not replace the IRS tables used to prepare a return.',
  };
}
