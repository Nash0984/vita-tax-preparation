/**
 * Whole-dollar federal tax estimate for a practice or screening scenario.
 *
 * Wraps the local VITA calculation service. The service works in cents; this
 * module takes and returns dollars. The result is an estimate. It is not a
 * return and is not saved.
 */
import { z } from 'zod';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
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
    marylandCounty: z.string().trim().min(1).max(40),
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
    if (!MARYLAND_COUNTY_CODES.has(value.marylandCounty.toLowerCase())) {
      ctx.addIssue({ code: 'custom', path: ['marylandCounty'], message: 'Choose a Maryland county from the list.' });
    }
  });

export type EstimateRequest = z.infer<typeof estimateRequestSchema>;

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
    jurisdictionCode: 'MD',
    marylandCounty: request.marylandCounty.toLowerCase(),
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
    result = await policyEngineTaxCalculationService.calculateTax(toHouseholdInput(request));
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
  // The local engine caps the refundable child tax credit by the per-child limit
  // only. IRC section 24(d) also limits it to 15% of earned income over a
  // threshold. Until that rule is a published parameter, say so when it matters.
  if (result.childTaxCredit > result.incomeTax) {
    warnings.push(
      'The refundable part of the child tax credit shown here is not limited by earned income (IRC 24(d)). It can be too high when earned income is low. Check Schedule 8812 before relying on it.',
    );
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
    warnings,
    notice:
      'This is an estimate for practice and screening. It is not a tax return, it is not saved, and it does not replace the IRS tables used to prepare a return.',
  };
}
