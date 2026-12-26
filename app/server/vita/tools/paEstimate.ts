/**
 * Whole-dollar Pennsylvania tax estimate (PA-40 and Philadelphia wage tax).
 *
 * Uses the PA-40 generator's own calculation, so the estimate and a generated
 * form agree. The result is an estimate. It is not a return and is not saved.
 * Every parameter comes from the dated policy data. A year without approved
 * parameters raises ManualReviewRequiredError. Nothing is guessed.
 */
import { combineSpouseClass } from '../pa40/jointIncome';
import { z } from 'zod';
import {
  FormPA40Generator,
  type PATaxResult,
  type PennsylvaniaSpecificInput,
  type PhillyWageTaxResult,
} from '../pa40/formPA40Generator';
import type { TaxCalculationResult } from '../pa40/taxFormTypes';
import { citationsFor, type Citation } from '../rules/citations';

const MAX_DOLLARS = 10_000_000;
const MAX_DEPENDENT_CHILDREN = 9;
const dollars = z.number().int().min(0).max(MAX_DOLLARS);
// PA allows a loss only on PA-40 lines 4, 5 and 6 (2025 PA-40 instructions).
const dollarsOrLoss = z.number().int().min(-MAX_DOLLARS).max(MAX_DOLLARS);

export const paEstimateRequestSchema = z
  .object({
    taxYear: z.number().int().min(2024).max(2026).default(2025),
    // The eight PA income classes. PA keeps the classes apart. A loss is accepted on lines 4, 5
    // and 6 only, and the generator adds only the positive class amounts.
    compensationIncome: dollars.default(0),
    interestIncome: dollars.default(0),
    dividendIncome: dollars.default(0),
    netBusinessProfit: dollarsOrLoss.default(0),
    netGainFromProperty: dollarsOrLoss.default(0),
    rentalRoyaltyIncome: dollarsOrLoss.default(0),
    estateTrustIncome: dollars.default(0),
    gamblingWinnings: dollars.default(0),
    paWithholding: dollars.default(0),
    estimatedPayments: dollars.default(0),
    /** PA-40 line 22. No default: the figure must be stated, 0 included. */
    paResidentCredit: dollars,
    /** Federal earned income credit from the federal return or estimate. No default. */
    federalEarnedIncomeCredit: dollars,
    taxForgiveness: z
      .object({
        eligibilityIncomeDollars: dollars,
        filingCategory: z.enum(['unmarried_separated_deceased', 'married']),
        dependentChildren: z.number().int().min(0).max(MAX_DEPENDENT_CHILDREN),
      })
      .strict(),
    /**
     * The spouse's own amounts for the three classes that allow a loss, on a joint return. The fields above
     * then hold the taxpayer's own amounts, and the two are combined by the PA rule that spouses never offset
     * each other (see pa40/jointIncome.ts).
     */
    spouse: z
      .object({
        netBusinessProfit: dollarsOrLoss.default(0),
        netGainFromProperty: dollarsOrLoss.default(0),
        rentalRoyaltyIncome: dollarsOrLoss.default(0),
      })
      .strict()
      .optional(),
    philadelphia: z
      .object({
        resident: z.boolean(),
        wagesBeforeJuly1: dollars,
        wagesOnOrAfterJuly1: dollars,
        wageTaxWithheld: dollars.default(0),
      })
      .strict()
      .optional(),
  })
  .strict();

export type PaEstimateRequest = z.infer<typeof paEstimateRequestSchema>;

export interface JointClassLine {
  taxpayer: number;
  spouse: number;
  /** What goes on the PA-40 line. */
  reported: number;
}

export interface PaEstimateResponse {
  estimateOnly: true;
  /** Present when the spouse's amounts were sent. */
  jointIncome?: { netBusinessProfit: JointClassLine; netGainFromProperty: JointClassLine; rentalRoyaltyIncome: JointClassLine };
  taxYear: number;
  pennsylvania: PATaxResult;
  philadelphia?: PhillyWageTaxResult;
  citations: Citation[];
  notice: string;
}

/** The generator reads only total income and the EITC from the federal result. The rest is zero. */
function federalStub(request: PaEstimateRequest): TaxCalculationResult {
  return {
    totalIncome: request.compensationIncome,
    adjustedGrossIncome: 0,
    deduction: 0,
    taxableIncome: 0,
    taxableSocialSecurity: 0,
    incomeTax: 0,
    totalCredits: 0,
    totalTax: 0,
    eitc: request.federalEarnedIncomeCredit,
    childTaxCredit: 0,
    additionalChildTaxCredit: 0,
    premiumTaxCredit: 0,
    childDependentCareCredit: 0,
    educationCredits: 0,
    federalWithholding: 0,
    estimatedTaxPayments: 0,
    refund: 0,
    deductionBreakdown: { standardDeduction: 0, itemizedDeduction: 0, usedStandardDeduction: true },
    creditBreakdown: { nonRefundableCredits: 0, refundableCredits: 0 },
    marginalTaxRate: 0,
    effectiveTaxRate: 0,
  };
}

function jointLine(taxpayer: number, spouse: number): JointClassLine {
  return { taxpayer, spouse, reported: combineSpouseClass(taxpayer, spouse) };
}

export function paCalculationInputs(request: PaEstimateRequest): {
  federalStub: TaxCalculationResult;
  paInput: PennsylvaniaSpecificInput;
  result: PaEstimateResponse;
} {
  const generator = new FormPA40Generator();
  const jointIncome = request.spouse
    ? {
        netBusinessProfit: jointLine(request.netBusinessProfit, request.spouse.netBusinessProfit),
        netGainFromProperty: jointLine(request.netGainFromProperty, request.spouse.netGainFromProperty),
        rentalRoyaltyIncome: jointLine(request.rentalRoyaltyIncome, request.spouse.rentalRoyaltyIncome),
      }
    : undefined;
  const paInput: PennsylvaniaSpecificInput = {
    compensationIncome: request.compensationIncome,
    interestIncome: request.interestIncome,
    dividendIncome: request.dividendIncome,
    netBusinessProfit: jointIncome?.netBusinessProfit.reported ?? request.netBusinessProfit,
    netGainFromProperty: jointIncome?.netGainFromProperty.reported ?? request.netGainFromProperty,
    rentalRoyaltyIncome: jointIncome?.rentalRoyaltyIncome.reported ?? request.rentalRoyaltyIncome,
    estateTrustIncome: request.estateTrustIncome,
    gamblingWinnings: request.gamblingWinnings,
    paWithholding: request.paWithholding,
    estimatedPayments: request.estimatedPayments,
    paResidentCredit: request.paResidentCredit,
    taxForgivenessEligibilityIncomeDollars: request.taxForgiveness.eligibilityIncomeDollars,
    taxForgivenessFilingCategory: request.taxForgiveness.filingCategory,
    taxForgivenessDependentChildren: request.taxForgiveness.dependentChildren,
    phillyTaxableWagesBeforeJuly1: request.philadelphia?.wagesBeforeJuly1,
    phillyTaxableWagesOnOrAfterJuly1: request.philadelphia?.wagesOnOrAfterJuly1,
    phillyWageTaxWithheld: request.philadelphia?.wageTaxWithheld,
  };
  const stub = federalStub(request);
  const pennsylvania = generator.calculatePATax(stub, paInput, request.taxYear);
  const philadelphia = request.philadelphia
    ? generator.calculatePhillyWageTax(
        paInput,
        {
          taxpayerFirstName: '',
          taxpayerLastName: '',
          taxpayerSSN: '',
          streetAddress: '',
          city: '',
          state: 'PA',
          zipCode: '',
          philadelphiaResident: request.philadelphia.resident,
        },
        request.taxYear,
      )
    : undefined;
  const citations = [...citationsFor('income_tax', 'PA'), ...citationsFor('state_tax_forgiveness', 'PA')].filter(
    citation => citation.jurisdictionCode === 'PA',
  );
  return {
    federalStub: stub,
    paInput,
    result: {
      estimateOnly: true,
      ...(jointIncome ? { jointIncome } : {}),
      taxYear: request.taxYear,
      pennsylvania,
      ...(philadelphia ? { philadelphia } : {}),
      citations,
      notice:
        'An estimate for practice and screening. It is not a return. Citations are unapproved reference candidates.',
    },
  };
}

export function estimatePennsylvania(request: PaEstimateRequest): PaEstimateResponse {
  return paCalculationInputs(request).result;
}
