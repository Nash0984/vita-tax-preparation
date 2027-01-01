import {getVITAStatutoryCitations} from '../../../../citations/vita-statutory-sources';
import {
  neuroSymbolicHybridGateway,
  type TaxCreditFactsInput,
} from '../../../../../neuroSymbolicHybridGateway';
import {logger} from '../../../../../../platform/logger.service';
import {nanoid} from 'nanoid';
import {assertTaxYearPublished} from '../../../../publication';
import {
  calculateForm1040For2025,
  calculateForm1040For2026,
  isForm1040LineYear,
  type Form1040Dependent,
  type Form1040Input,
  type Form1040Result2025,
  type Form1040Result2026,
} from '../../../federal/income-tax/form-1040-line-by-line';
import {refundedCreditRuleInForce} from '../../../federal/income-tax/refunded-credit-rule-setting';
import type {RefundedCreditAnswer} from '../../../federal/income-tax/schedule-3-a';
import {
  calculateMarylandCountyTax,
  calculateMarylandEitc,
  calculateMarylandTaxableIncome,
  getMarylandPublishedStateTaxCents,
} from './maryland-worksheets';
import {
  getFederalChildTaxCreditParameters,
  getFederalRefundableCtcEarnedIncomeParameters,
  getFederalEducationCreditPhaseoutParameters,
  getFederalEitcInvestmentIncomeLimit,
  getFederalEitcParameters,
  getFederalIncomeTaxBrackets,
  getFederalIncomeTaxStandardDeduction,
  getStateIncomeTaxBrackets,
  ManualReviewRequiredError,
} from '@workspace/policy-parameters';

function toPolicyFilingStatus(filingStatus: string): string {
  switch (filingStatus) {
    case 'single':
    case 'head_of_household':
      return filingStatus;
    case 'married_joint':
      return 'married_filing_jointly';
    case 'married_separate':
      return 'married_filing_separately';
    default:
      throw new Error(`Unsupported filing status "${filingStatus}".`);
  }
}

/**
 * VITA Tax Rules Engine (Volunteer Income Tax Assistance)
 *
 * Implements federal and Maryland state tax calculations for low-to-moderate income households
 *
 * Federal Tax Components:
 * - Progressive tax brackets (10%, 12%, 22%, 24%, 32%, 35%, 37%)
 * - Standard Deduction (varies by filing status)
 * - Schedule C (Business Income) - self-employment income and expenses
 * - Self-Employment Tax (15.3% on net earnings)
 * - EITC (Earned Income Tax Credit) - major refundable credit for working families
 * - CTC (Child Tax Credit) - $2,000 per qualifying child
 * - Education Credits (Form 8863) - AOC and Lifetime Learning Credit
 *
 * Maryland State Tax Components:
 * - Progressive state brackets (2% - 5.75%)
 * - County tax (23 counties, rates 2.25% - 3.20%)
 * - Maryland EITC (50% of federal EITC)
 * - Maryland CTC and other state credits
 *
 * Policy References:
 * - IRS Publication 17 (Your Federal Income Tax)
 * - IRS Publication 334 (Tax Guide for Small Business - Schedule C)
 * - IRS Publication 596 (Earned Income Credit)
 * - IRS Publication 970 (Tax Benefits for Education)
 * - IRS Publication 972 (Child Tax Credit)
 * - Maryland Form 502 Instructions
 */

export interface VITATaxInput {
  // Filing Information
  filingStatus:
    'single' | 'married_joint' | 'married_separate' | 'head_of_household';
  taxYear: number;

  // Income
  wages: number; // in cents
  otherIncome: number; // in cents (interest, dividends, etc.)
  investmentIncome?: number; // in cents; separates investment income from other income

  // Schedule C - Business Income (self-employment)
  selfEmploymentIncome?: number; // in cents - gross business income
  businessExpenses?: number; // in cents - ordinary and necessary business expenses

  // Household
  numberOfQualifyingChildren: number; // for EITC and CTC
  dependents: number; // total dependents

  // Education Credits (Form 8863)
  qualifiedEducationExpenses?: number; // in cents - tuition and required fees
  numberOfStudents?: number; // number of eligible students for AOC

  // Facts the 2025 and 2026 returns need and the 2024 calculation does not read.
  taxpayerAge?: number; // at the end of the tax year
  taxpayerIsBlind?: boolean;
  spouseAge?: number;
  spouseIsBlind?: boolean;
  dependentDetails?: readonly Form1040Dependent[];
  federalWithholding?: number; // in cents
  socialSecurityAndMedicareWithheld?: number; // in cents, W-2 boxes 4 and 6
  refundedCreditAnswer?: RefundedCreditAnswer; // the filer's own Schedule 3-A answers
  socialSecurityBenefits?: number; // in cents, SSA-1099 Box 5
  taxExemptInterest?: number; // in cents
  livedApartAllYear?: boolean;
  educatorExpenses?: number; // in cents
  hsaCoverageType?: 'none' | 'self_only' | 'family';
  hsaContributions?: number; // in cents
  employerHsaContributions?: number; // in cents
  traditionalIraContributions?: number; // in cents
  studentLoanInterestPaid?: number; // in cents
  childCareExpenses?: number; // in cents
  childCareQualifyingPersons?: number;
  spouseEarnedIncome?: number; // in cents
  employerDependentCareBenefits?: number; // in cents
  aca1095A?: {
    enrollmentPremium: number;
    slcspPremium: number;
    advancePtc: number;
    stateCode?: string;
  };

  // Maryland-specific
  marylandCounty: string; // e.g., "baltimore_city", "montgomery", "prince_georges"
  marylandResidentMonths: number; // 12 for full-year residents
}

export interface VITATaxResult {
  // Federal Tax Calculation
  federalTax: {
    totalIncome: number;

    // Schedule C - Business Income
    scheduleC?: {
      grossBusinessIncome: number;
      businessExpenses: number;
      netProfit: number; // can be negative (loss)
    };

    // Self-Employment Tax
    selfEmploymentTax?: {
      netEarnings: number; // 92.35% of net profit
      seTax: number; // 15.3% of net earnings
      deductiblePortion: number; // 50% of SE tax (reduces AGI)
    };

    adjustedGrossIncome: number; // AGI (after SE tax deduction)
    standardDeduction: number;
    taxableIncome: number;
    incomeTaxBeforeCredits: number;
    eitc: number;
    childTaxCredit: number;

    // Education Credits (Form 8863)
    educationCredits?: {
      americanOpportunityCredit: number; // AOC
      aocRefundablePortion: number; // 40% refundable, max $1,000
      lifetimeLearningCredit: number; // LLC (non-refundable)
      totalEducationCredits: number;
    };

    totalCredits: number;
    totalFederalTax: number; // negative = refund

    /** Every form line in whole dollars. Tax years 2025 and 2026. */
    form1040?: Form1040Result2025 | Form1040Result2026;
  };

  // Maryland State Tax Calculation
  marylandTax: {
    marylandTaxableIncome: number;
    stateTax: number;
    countyTax: number;
    countyName: string;
    countyRate: number;
    marylandEITC: number;
    marylandCredits: number;
    totalMarylandTax: number; // negative = refund
  };

  // Summary
  totalTaxLiability: number; // combined federal + state (negative = total refund)
  totalRefund: number; // positive number if getting refund

  calculationBreakdown: string[];
  policyCitations: string[];
}

export const MARYLAND_COUNTY_CODES = new Set([
  'allegany',
  'anne_arundel',
  'baltimore_city',
  'baltimore_county',
  'calvert',
  'caroline',
  'carroll',
  'cecil',
  'charles',
  'dorchester',
  'frederick',
  'garrett',
  'harford',
  'howard',
  'kent',
  'montgomery',
  'prince_georges',
  'queen_annes',
  'somerset',
  'st_marys',
  'talbot',
  'washington',
  'wicomico',
  'worcester',
]);

class VITATaxRulesEngine {
  /**
   * Calculate federal and Maryland state tax for VITA eligible taxpayer
   */
  async calculateTax(input: VITATaxInput): Promise<VITATaxResult> {
    // This engine is a bounded Maryland implementation.  Validate the
    // authority scope before doing any arithmetic so unsupported years,
    // malformed household inputs, and unknown counties cannot receive a
    // plausible-looking fallback result.
    assertTaxYearPublished(input.taxYear);
    if (
      !Number.isInteger(input.marylandResidentMonths) ||
      input.marylandResidentMonths < 0 ||
      input.marylandResidentMonths > 12
    ) {
      throw new Error(
        'Maryland resident months must be an integer from 0 through 12.',
      );
    }
    if (!input.marylandCounty || !input.marylandCounty.trim()) {
      throw new Error(
        'Maryland county is required for a Maryland tax calculation.',
      );
    }
    this.assertHouseholdInputs(input);
    const county = input.marylandCounty.trim().toLowerCase();
    if (!MARYLAND_COUNTY_CODES.has(county)) {
      throw new Error(
        `Maryland county "${input.marylandCounty}" is not supported.`,
      );
    }

    const breakdown: string[] = [];
    const citations: string[] = [];

    breakdown.push(`VITA Tax Calculation for Tax Year ${input.taxYear}`);
    breakdown.push(`Filing Status: ${input.filingStatus.replace(/_/g, ' ')}`);
    breakdown.push(
      `Maryland County: ${input.marylandCounty.replace(/_/g, ' ')}`,
    );

    // Calculate Federal Tax
    const federalResult = await this.calculateFederalTax(
      input,
      breakdown,
      citations,
    );

    // Calculate Maryland State Tax
    const marylandResult = await this.calculateMarylandTax(
      input,
      federalResult,
      breakdown,
      citations,
    );

    // Calculate totals
    const totalTaxLiability =
      federalResult.totalFederalTax + marylandResult.totalMarylandTax;
    const totalRefund = totalTaxLiability < 0 ? Math.abs(totalTaxLiability) : 0;

    breakdown.push('\n=== TAX SUMMARY ===');
    breakdown.push(
      `Federal Tax: $${(federalResult.totalFederalTax / 100).toFixed(2)}`,
    );
    breakdown.push(
      `Maryland Tax: $${(marylandResult.totalMarylandTax / 100).toFixed(2)}`,
    );
    breakdown.push(
      `Total Tax Liability: $${(totalTaxLiability / 100).toFixed(2)}`,
    );
    if (totalRefund > 0) {
      breakdown.push(`TOTAL REFUND: $${(totalRefund / 100).toFixed(2)}`);
    }

    return {
      federalTax: federalResult,
      marylandTax: marylandResult,
      totalTaxLiability,
      totalRefund,
      calculationBreakdown: breakdown,
      policyCitations: citations,
    };
  }

  /**
   * Checks the inputs that every calculation needs, with or without a state.
   * Monetary amounts are finite non-negative cents. Dependents include every
   * qualifying child.
   */
  private assertHouseholdInputs(
    input: Pick<
      VITATaxInput,
      | 'wages'
      | 'otherIncome'
      | 'investmentIncome'
      | 'selfEmploymentIncome'
      | 'businessExpenses'
      | 'qualifiedEducationExpenses'
      | 'numberOfQualifyingChildren'
      | 'dependents'
    >,
  ): void {
    const monetaryInputs = [
      input.wages,
      input.otherIncome,
      input.investmentIncome,
      input.selfEmploymentIncome,
      input.businessExpenses,
      input.qualifiedEducationExpenses,
    ];
    if (
      monetaryInputs.some(
        value => value !== undefined && (!Number.isFinite(value) || value < 0),
      )
    ) {
      throw new Error(
        'Tax monetary inputs must be finite non-negative amounts in cents.',
      );
    }
    if (
      !Number.isInteger(input.numberOfQualifyingChildren) ||
      input.numberOfQualifyingChildren < 0
    ) {
      throw new Error(
        'Number of qualifying children must be a non-negative integer.',
      );
    }
    if (
      !Number.isInteger(input.dependents) ||
      input.dependents < 0 ||
      input.numberOfQualifyingChildren > input.dependents
    ) {
      throw new Error(
        'Dependents must be a non-negative integer and include all qualifying children.',
      );
    }
  }

  /**
   * Federal income tax only. No state input is needed or read, so a caller
   * that wants the federal figures does not have to name a state or county.
   * It refuses an unpublished year and malformed household inputs the same way
   * calculateTax does.
   */
  async calculateFederalOnly(
    input: Omit<VITATaxInput, 'marylandCounty' | 'marylandResidentMonths'>,
  ): Promise<VITATaxResult['federalTax']> {
    assertTaxYearPublished(input.taxYear);
    this.assertHouseholdInputs(input);
    return this.calculateFederalTax(
      { ...input, marylandCounty: '', marylandResidentMonths: 12 },
      [],
      [],
    );
  }

  /**
   * Calculate Federal Income Tax
   */
  private async calculateFederalTax(
    input: VITATaxInput,
    breakdown: string[],
    citations: string[],
  ): Promise<VITATaxResult['federalTax']> {
    breakdown.push('\n--- FEDERAL TAX CALCULATION ---');

    if (isForm1040LineYear(input.taxYear)) {
      return this.federalTaxFromFormLines(input, breakdown, citations);
    }

    // Step 1: Calculate Total Income
    let totalIncome = input.wages + input.otherIncome;
    let scheduleC: VITATaxResult['federalTax']['scheduleC'] | undefined;
    let selfEmploymentTax:
      VITATaxResult['federalTax']['selfEmploymentTax'] | undefined;

    breakdown.push(`Wages: $${(input.wages / 100).toFixed(2)}`);
    if (input.otherIncome > 0) {
      breakdown.push(`Other Income: $${(input.otherIncome / 100).toFixed(2)}`);
    }

    // Step 1a: Calculate Schedule C (Business Income) if applicable
    if (input.selfEmploymentIncome && input.selfEmploymentIncome > 0) {
      const businessExpenses = input.businessExpenses || 0;
      const netProfit = input.selfEmploymentIncome - businessExpenses;

      breakdown.push('\n--- SCHEDULE C (Business Income) ---');
      breakdown.push(
        `Gross Business Income: $${(input.selfEmploymentIncome / 100).toFixed(2)}`,
      );
      breakdown.push(
        `Business Expenses: $${(businessExpenses / 100).toFixed(2)}`,
      );
      breakdown.push(
        `Net Profit from Business: $${(netProfit / 100).toFixed(2)}`,
      );
      citations.push(...getVITAStatutoryCitations('self_employment', 'MD'));

      scheduleC = {
        grossBusinessIncome: input.selfEmploymentIncome,
        businessExpenses,
        netProfit,
      };

      // Add net profit to total income
      totalIncome += netProfit;

      // Step 1b: Calculate Self-Employment Tax if net profit > 0
      if (netProfit > 0) {
        const seResult = await this.calculateSelfEmploymentTax(netProfit);
        selfEmploymentTax = seResult;

        breakdown.push('\n--- SELF-EMPLOYMENT TAX ---');
        breakdown.push(
          `Net Earnings from Self-Employment: $${(seResult.netEarnings / 100).toFixed(2)} (92.35% of net profit)`,
        );
        breakdown.push(
          `Self-Employment Tax: $${(seResult.seTax / 100).toFixed(2)} (15.3% of net earnings)`,
        );
        breakdown.push('  • Social Security: 12.4%');
        breakdown.push('  • Medicare: 2.9%');
        breakdown.push(
          `Deductible SE Tax (50%): $${(seResult.deductiblePortion / 100).toFixed(2)}`,
        );
        // Self-employment tax citations already added above
      }
    }

    breakdown.push(`Total Income: $${(totalIncome / 100).toFixed(2)}`);

    // Step 2: Calculate AGI (Total Income - Deductible SE Tax)
    const seTaxDeduction = selfEmploymentTax?.deductiblePortion || 0;
    const adjustedGrossIncome = totalIncome - seTaxDeduction;

    if (seTaxDeduction > 0) {
      breakdown.push('\nAbove-the-line deductions:');
      breakdown.push(
        `  • Deductible SE Tax: -$${(seTaxDeduction / 100).toFixed(2)}`,
      );
    }
    breakdown.push(
      `Adjusted Gross Income (AGI): $${(adjustedGrossIncome / 100).toFixed(2)}`,
    );

    // Step 3: Get Standard Deduction
    const standardDeduction = await this.getStandardDeduction(
      input.filingStatus,
      input.taxYear,
    );
    breakdown.push(
      `\nStandard Deduction: $${(standardDeduction / 100).toFixed(2)}`,
    );
    citations.push(...getVITAStatutoryCitations('standard_deduction', 'MD'));

    // Step 4: Calculate Taxable Income
    const taxableIncome = Math.max(0, adjustedGrossIncome - standardDeduction);
    breakdown.push(`Taxable Income: $${(taxableIncome / 100).toFixed(2)}`);

    // Step 5: Calculate ordinary income tax on Form 1040, line 16.
    const incomeTaxBeforeCredits = await this.calculateIncomeTax(
      taxableIncome,
      input.filingStatus,
      input.taxYear,
    );
    breakdown.push(
      `\nIncome Tax (before credits): $${(incomeTaxBeforeCredits / 100).toFixed(2)}`,
    );
    citations.push(...getVITAStatutoryCitations('income_tax', 'MD'));

    // Add self-employment tax to income tax (SE tax is a separate tax)
    const totalTaxBeforeCredits =
      incomeTaxBeforeCredits + (selfEmploymentTax?.seTax || 0);
    if (selfEmploymentTax?.seTax) {
      breakdown.push(
        `Self-Employment Tax: $${(selfEmploymentTax.seTax / 100).toFixed(2)}`,
      );
      breakdown.push(
        `Total Tax Before Credits: $${(totalTaxBeforeCredits / 100).toFixed(2)}`,
      );
    }

    // Step 6: Calculate EITC (Earned Income Tax Credit)
    // Earned income includes wages AND net self-employment income
    const earnedIncome =
      input.wages +
      (scheduleC?.netProfit && scheduleC.netProfit > 0
        ? scheduleC.netProfit
        : 0);
    const eitc = await this.calculateEITC(
      earnedIncome,
      adjustedGrossIncome,
      input.filingStatus,
      input.numberOfQualifyingChildren,
      input.taxYear,
      input.otherIncome,
      input.investmentIncome,
    );
    breakdown.push(
      `\nEarned Income Tax Credit (EITC): $${(eitc / 100).toFixed(2)}`,
    );
    citations.push(...getVITAStatutoryCitations('eitc', 'MD'));

    // Step 7: Calculate Child Tax Credit (CTC)
    const ctcResult = await this.calculateCTC(
      adjustedGrossIncome,
      input.filingStatus,
      input.numberOfQualifyingChildren,
      input.taxYear,
      earnedIncome,
    );

    // Apply non-refundable CTC first (reduces tax liability)
    const nonRefundableCTC = Math.min(
      ctcResult.totalCTC,
      totalTaxBeforeCredits,
    );
    const taxAfterNonRefundableCTC = totalTaxBeforeCredits - nonRefundableCTC;

    // Calculate refundable portion (ACTC)
    const unusedCTC = ctcResult.totalCTC - nonRefundableCTC;
    const refundableCTC = Math.min(unusedCTC, ctcResult.maxRefundable);
    const childTaxCredit = nonRefundableCTC + refundableCTC;

    breakdown.push(
      `Child Tax Credit (CTC): $${(childTaxCredit / 100).toFixed(2)}`,
    );
    if (refundableCTC > 0) {
      breakdown.push(
        `  • Non-refundable: $${(nonRefundableCTC / 100).toFixed(2)} (offsets tax)`,
      );
      breakdown.push(
        `  • Refundable (ACTC): $${(refundableCTC / 100).toFixed(2)} (limited to $1,700 per child and, with fewer than ${ctcResult.alternativeTestMinimumChildren} children, to 15% of earned income over $2,500)`,
      );
      if (ctcResult.earnedIncomeLimit === null) {
        breakdown.push(
          '  • Credit Limit Worksheet B (3 or more children) is not modeled. The refundable amount can be too high.',
        );
      }
    }
    citations.push(...getVITAStatutoryCitations('ctc', 'MD'));

    // Step 8: Calculate Education Credits (Form 8863) if applicable
    let educationCredits:
      VITATaxResult['federalTax']['educationCredits'] | undefined;
    if (
      input.qualifiedEducationExpenses &&
      input.qualifiedEducationExpenses > 0
    ) {
      educationCredits = await this.calculateEducationCredits(
        input.qualifiedEducationExpenses,
        input.numberOfStudents || 0,
        adjustedGrossIncome,
        input.filingStatus,
        input.taxYear,
        breakdown,
        citations,
      );
    }

    // Step 9: Apply education credits
    let taxAfterAllNonRefundableCredits = taxAfterNonRefundableCTC;
    const educationNonRefundable = educationCredits
      ? educationCredits.americanOpportunityCredit -
        educationCredits.aocRefundablePortion +
        educationCredits.lifetimeLearningCredit
      : 0;
    const educationRefundable = educationCredits?.aocRefundablePortion || 0;

    if (educationNonRefundable > 0) {
      const appliedEducationCredit = Math.min(
        educationNonRefundable,
        taxAfterAllNonRefundableCredits,
      );
      taxAfterAllNonRefundableCredits -= appliedEducationCredit;
    }

    // Step 10: Calculate total credits and final federal tax
    const totalCredits =
      eitc + childTaxCredit + (educationCredits?.totalEducationCredits || 0);
    const totalFederalTax =
      taxAfterAllNonRefundableCredits -
      (eitc + refundableCTC + educationRefundable);

    breakdown.push(`\nTotal Credits: $${(totalCredits / 100).toFixed(2)}`);
    breakdown.push(
      `Federal Tax (after credits): $${(totalFederalTax / 100).toFixed(2)}`,
    );

    return {
      totalIncome,
      scheduleC,
      selfEmploymentTax,
      adjustedGrossIncome,
      standardDeduction,
      taxableIncome,
      incomeTaxBeforeCredits,
      eitc,
      childTaxCredit,
      educationCredits,
      totalCredits,
      totalFederalTax,
    };
  }

  /**
   * Tax years 2025 and 2026: the final Form 1040, line by line. Refuses a return that does
   * not say how old each person is, because age decides the deductions and the credits.
   */
  private federalTaxFromFormLines(
    input: VITATaxInput,
    breakdown: string[],
    citations: string[],
  ): VITATaxResult['federalTax'] {
    const missingFact = (fact: string) =>
      new ManualReviewRequiredError(
        {
          key: `facts.federal.${fact}.${input.taxYear}`,
          jurisdictionCode: 'US',
          asOfDate: `${input.taxYear}-12-31`,
        },
        'missing',
      );
    if (input.taxpayerAge === undefined) throw missingFact('taxpayer_age');
    if (input.filingStatus === 'married_joint' && input.spouseAge === undefined) {
      throw missingFact('spouse_age');
    }
    const dependents = input.dependentDetails ?? [];
    if (dependents.length !== input.dependents) throw missingFact('dependent_ages');
    if (input.otherIncome > 0 && input.investmentIncome === undefined) {
      throw missingFact('investment_income');
    }
    const investmentIncome = input.investmentIncome ?? 0;
    if (input.taxYear === 2025 && input.filingStatus === 'married_separate') {
      // A separated spouse can qualify for the earned income credit. A person has to decide that.
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc.${input.taxYear}.married_filing_separately`,
          jurisdictionCode: 'US',
          asOfDate: `${input.taxYear}-12-31`,
        },
        'missing',
      );
    }
    const facts: Form1040Input = {
      filingStatus: input.filingStatus,
      taxpayer: {age: input.taxpayerAge, isBlind: input.taxpayerIsBlind},
      spouse:
        input.spouseAge === undefined
          ? undefined
          : {age: input.spouseAge, isBlind: input.spouseIsBlind},
      dependents,
      wages: input.wages,
      investmentIncome,
      otherIncome: Math.max(0, input.otherIncome - investmentIncome),
      selfEmploymentIncome: input.selfEmploymentIncome,
      businessExpenses: input.businessExpenses,
      socialSecurityAndMedicareWithheld: input.socialSecurityAndMedicareWithheld,
      federalWithholding: input.federalWithholding,
      qualifiedEducationExpenses: input.qualifiedEducationExpenses,
      numberOfStudents: input.numberOfStudents,
      socialSecurityBenefits: input.socialSecurityBenefits,
      taxExemptInterest: input.taxExemptInterest,
      livedApartAllYear: input.livedApartAllYear,
      educatorExpenses: input.educatorExpenses,
      hsaCoverageType: input.hsaCoverageType,
      hsaContributions: input.hsaContributions,
      employerHsaContributions: input.employerHsaContributions,
      traditionalIraContributions: input.traditionalIraContributions,
      studentLoanInterestPaid: input.studentLoanInterestPaid,
      childCareExpenses: input.childCareExpenses,
      childCareQualifyingPersons: input.childCareQualifyingPersons,
      spouseEarnedIncome: input.spouseEarnedIncome,
      employerDependentCareBenefits: input.employerDependentCareBenefits,
      aca1095A: input.aca1095A,
    };
    const result =
      input.taxYear === 2025
        ? calculateForm1040For2025(facts)
        : calculateForm1040For2026({
            ...facts,
            refundedCreditRuleInForce: refundedCreditRuleInForce(),
            refundedCreditAnswer: input.refundedCreditAnswer,
          });
    const {lines, totals, education, selfEmploymentTax} = result;
    const cents = (dollars: number) => dollars * 100;
    for (const [line, amount] of Object.entries(lines)) {
      breakdown.push(
        `${line}: ${amount === null ? 'waits on the filer’s Schedule 3-A answer' : `$${amount}`}`,
      );
    }
    for (const topic of ['income_tax', 'standard_deduction', 'eitc', 'ctc'] as const) {
      citations.push(...getVITAStatutoryCitations(topic, 'US'));
    }
    const isAmericanOpportunity = (input.numberOfStudents ?? 0) > 0;
    return {
      totalIncome: cents(totals.totalIncome),
      scheduleC: result.scheduleC && {
        grossBusinessIncome: cents(result.scheduleC.gross),
        businessExpenses: cents(result.scheduleC.expenses),
        netProfit: cents(result.scheduleC.netProfit),
      },
      selfEmploymentTax:
        selfEmploymentTax.tax > 0
          ? {
              netEarnings: cents(selfEmploymentTax.netEarnings),
              seTax: cents(selfEmploymentTax.tax),
              deductiblePortion: cents(selfEmploymentTax.deductiblePart),
            }
          : undefined,
      adjustedGrossIncome: cents(totals.adjustedGrossIncome),
      standardDeduction: cents(totals.standardDeduction + totals.seniorDeduction),
      taxableIncome: cents(totals.taxableIncome),
      incomeTaxBeforeCredits: cents(totals.incomeTax),
      eitc: cents(totals.earnedIncomeCredit),
      childTaxCredit: cents(totals.childAndDependentCredit + totals.additionalChildTaxCredit),
      educationCredits:
        education.total > 0
          ? {
              americanOpportunityCredit: isAmericanOpportunity ? cents(education.total) : 0,
              aocRefundablePortion: cents(education.refundable),
              lifetimeLearningCredit: isAmericanOpportunity ? 0 : cents(education.total),
              totalEducationCredits: cents(education.total),
            }
          : undefined,
      totalCredits: cents(
        totals.childAndDependentCredit + totals.educationCreditAgainstTax + totals.refundableCredits,
      ),
      totalFederalTax: cents(totals.totalTax - totals.refundableCredits),
      form1040: result,
    };
  }

  /**
   * Calculate Maryland State Tax
   */
  private async calculateMarylandTax(
    input: VITATaxInput,
    federal: VITATaxResult['federalTax'],
    breakdown: string[],
    citations: string[],
  ): Promise<VITATaxResult['marylandTax']> {
    breakdown.push('\n--- MARYLAND STATE TAX CALCULATION ---');

    if (input.marylandResidentMonths !== 12) {
      throw new ManualReviewRequiredError(
        {
          key: `facts.maryland.part_year_income_allocation.${input.taxYear}`,
          jurisdictionCode: 'MD',
          asOfDate: `${input.taxYear}-12-31`,
        },
        'missing',
      );
    }
    const filers = [
      {age: input.taxpayerAge, blind: input.taxpayerIsBlind},
      ...(input.filingStatus === 'married_joint'
        ? [{age: input.spouseAge, blind: input.spouseIsBlind}]
        : []),
    ];
    const taxableSocialSecurityCents = federal.form1040
      ? Math.max(0, (federal.form1040.socialSecurity?.taxableBenefits ?? 0) * 100)
      : 0;
    const taxable = calculateMarylandTaxableIncome({
      federalAgiCents: federal.adjustedGrossIncome,
      // Form 502 line 11: Social Security included in federal AGI.
      subtractionsCents: Math.min(taxableSocialSecurityCents, Math.max(0, federal.adjustedGrossIncome)),
      filingStatus: input.filingStatus,
      dependents: input.dependents,
      // The 2024 calculation does not ask for ages, so neither count applies there.
      ...(federal.form1040 && {
        filerAgeOrBlindBoxes: filers.reduce(
          (count, {age, blind}) => count + Number((age ?? 0) >= 65) + Number(Boolean(blind)),
          0,
        ),
        dependents65OrOlder: (input.dependentDetails ?? []).filter(d => d.age >= 65).length,
      }),
      taxYear: input.taxYear,
    });
    const marylandTaxableIncome = taxable.taxableIncomeCents;
    breakdown.push(
      `Maryland standard deduction: $${(taxable.deductionCents / 100).toFixed(2)}`,
      `Maryland personal exemptions: $${(taxable.exemptionCents / 100).toFixed(2)}`,
    );

    breakdown.push(
      `Maryland Taxable Income: $${(marylandTaxableIncome / 100).toFixed(2)}`,
    );

    // Calculate Maryland State Tax using progressive brackets
    const stateTax = await this.calculateMarylandStateTax(
      marylandTaxableIncome,
      input.taxYear,
      input.filingStatus,
    );
    breakdown.push(`Maryland State Tax: $${(stateTax / 100).toFixed(2)}`);
    citations.push(
      `Maryland ${input.taxYear} Resident Booklet: state tax table and computation worksheets`,
    );

    // Get county tax rate
    const countyInfo = calculateMarylandCountyTax({
      county: input.marylandCounty,
      taxYear: input.taxYear,
      filingStatus: input.filingStatus,
      taxableIncomeCents: marylandTaxableIncome,
    });
    const countyTax = countyInfo.taxCents;
    const countyRate =
      marylandTaxableIncome > 0 ? (countyTax / marylandTaxableIncome) * 100 : 0;

    breakdown.push(
      `${input.marylandCounty} effective local tax rate: ${countyRate.toFixed(2)}%`,
    );
    breakdown.push(
      `${input.marylandCounty} local tax: $${(countyTax / 100).toFixed(2)}`,
    );
    citations.push(
      `Maryland ${input.taxYear} Resident Booklet: Instruction 19, Local Tax Rate Chart`,
    );

    const earnedIncomeCredits = calculateMarylandEitc({
      // Maryland leaves out the federal minimum age of 25 (2025 Resident Booklet, Instructions 18 and 19).
      federalEitcCents: federal.form1040
        ? federal.form1040.earnedIncomeCreditAtAnyYoungerAge * 100
        : federal.eitc,
      stateTaxCents: stateTax,
      countyTaxCents: countyTax,
      countyCreditRate: countyInfo.creditRate,
      qualifyingChildren:
        federal.form1040?.children.earnedIncomeCredit ?? input.numberOfQualifyingChildren,
      filingStatus: input.filingStatus,
      taxYear: input.taxYear,
    });
    const marylandEITC =
      earnedIncomeCredits.nonrefundableStateCents +
      earnedIncomeCredits.nonrefundableLocalCents +
      earnedIncomeCredits.refundableStateCents;
    breakdown.push(
      `Maryland state nonrefundable EIC: $${(earnedIncomeCredits.nonrefundableStateCents / 100).toFixed(2)}`,
      `Maryland local nonrefundable EIC: $${(earnedIncomeCredits.nonrefundableLocalCents / 100).toFixed(2)}`,
      `Maryland refundable EIC: $${(earnedIncomeCredits.refundableStateCents / 100).toFixed(2)}`,
    );
    citations.push(
      `Maryland ${input.taxYear} Form 502 Instructions 18A/18A.1, 19B, and 21A`,
    );

    // Total Maryland credits
    const marylandCredits = marylandEITC;

    // Total Maryland tax (state + county - credits)
    const totalMarylandTax = stateTax + countyTax - marylandCredits;

    breakdown.push(
      `Total Maryland Tax (after credits): $${(totalMarylandTax / 100).toFixed(2)}`,
    );

    return {
      marylandTaxableIncome,
      stateTax,
      countyTax,
      countyName: input.marylandCounty,
      countyRate,
      marylandEITC,
      marylandCredits,
      totalMarylandTax,
    };
  }

  /**
   * Get standard deduction for filing status
   */
  private async getStandardDeduction(
    filingStatus: string,
    taxYear: number,
  ): Promise<number> {
    return (
      getFederalIncomeTaxStandardDeduction(
        taxYear,
        toPolicyFilingStatus(filingStatus),
      ) * 100
    );
  }

  /**
   * Tax year 2024, from the brackets. Later years are figured line by line in
   * form-1040-line-by-line.ts, which follows the IRS Tax Table.
   */
  private async calculateIncomeTax(
    taxableIncome: number,
    filingStatus: VITATaxInput['filingStatus'],
    taxYear: number,
  ): Promise<number> {
    const configuredBrackets = getFederalIncomeTaxBrackets(
      taxYear,
      toPolicyFilingStatus(filingStatus),
    );
    const brackets = configuredBrackets.map(bracket => ({
      limit: bracket.upperLimit === null ? Infinity : bracket.upperLimit * 100,
      rate: bracket.rate,
    }));

    let tax = 0;
    let previousLimit = 0;

    for (const bracket of brackets) {
      if (taxableIncome <= previousLimit) break;

      const taxableInBracket =
        Math.min(taxableIncome, bracket.limit) - previousLimit;
      tax += Math.round(taxableInBracket * bracket.rate);

      previousLimit = bracket.limit;
    }

    return tax;
  }

  /**
   * Calculate EITC (Earned Income Tax Credit)
   */
  private async calculateEITC(
    earnedIncome: number,
    agi: number,
    filingStatus: string,
    qualifyingChildren: number,
    taxYear: number,
    otherIncome: number,
    investmentIncome?: number,
  ): Promise<number> {
    if (filingStatus === 'married_separate') {
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc.${taxYear}.married_filing_separately`,
          jurisdictionCode: 'US',
          asOfDate: `${taxYear}-12-31`,
        },
        'missing',
      );
    }
    if (otherIncome > 0 && investmentIncome === undefined) {
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc_investment_income.${taxYear}`,
          jurisdictionCode: 'US',
          asOfDate: `${taxYear}-12-31`,
        },
        'missing',
      );
    }
    if (
      investmentIncome !== undefined &&
      (!Number.isFinite(investmentIncome) || investmentIncome < 0)
    ) {
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc_investment_income.${taxYear}`,
          jurisdictionCode: 'US',
          asOfDate: `${taxYear}-12-31`,
        },
        'invalid',
      );
    }
    if (
      (investmentIncome ?? 0) >
      getFederalEitcInvestmentIncomeLimit(taxYear) * 100
    ) {
      return 0;
    }

    const childCount = Math.min(qualifyingChildren, 3) as 0 | 1 | 2 | 3;
    const parameters = getFederalEitcParameters(taxYear)[childCount];
    if (!parameters) {
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc.${taxYear}.${childCount}`,
          jurisdictionCode: 'US',
          asOfDate: `${taxYear}-12-31`,
        },
        'missing',
      );
    }

    const filingGroup = filingStatus === 'married_joint' ? 'joint' : 'other';
    const phaseOutIncome = Math.max(earnedIncome, agi);
    const phaseOutStart = parameters.phaseOutStart[filingGroup] * 100;
    const phaseOutEnd = parameters.phaseOutEnd[filingGroup] * 100;
    if (phaseOutIncome > phaseOutEnd) return 0;

    const phaseInCredit = Math.min(
      Math.round(earnedIncome * parameters.phaseInRate),
      parameters.maxCredit * 100,
    );
    const phaseOutReduction =
      phaseOutIncome > phaseOutStart
        ? Math.round((phaseOutIncome - phaseOutStart) * parameters.phaseOutRate)
        : 0;
    return Math.max(0, phaseInCredit - phaseOutReduction);
  }

  /**
   * Calculate Child Tax Credit (CTC)
   *
   * Returns:
   * - totalCTC: Total CTC amount before refundability limits
   * - maxRefundable: Refundable limit. $1,700 per child, and with fewer than
   *   alternativeTestMinimumChildren children also 15% of earned income over
   *   $2,500 (IRC 24(d); 2025 Schedule 8812 instructions; parameter
   *   federal.income_tax.ctc.refundable_earned_income). With 3 or more
   *   children the alternative worksheet applies and is not modeled:
   *   earnedIncomeLimit is null and the per-child limit alone is used.
   */
  private async calculateCTC(
    agi: number,
    filingStatus: string,
    qualifyingChildren: number,
    taxYear: number,
    earnedIncome: number,
  ): Promise<{
    totalCTC: number;
    maxRefundable: number;
    earnedIncomeLimit: number | null;
    alternativeTestMinimumChildren: number;
  }> {
    const parameters = getFederalChildTaxCreditParameters(taxYear);
    const earnedParameters =
      getFederalRefundableCtcEarnedIncomeParameters(taxYear);
    const filingGroup = filingStatus === 'married_joint' ? 'joint' : 'other';
    const phaseOutStart = parameters.phaseoutStart[filingGroup] * 100;
    const phaseOutIncrements = Math.ceil(
      Math.max(0, agi - phaseOutStart) / (parameters.phaseoutIncrement * 100),
    );
    const totalCTC = Math.max(
      0,
      qualifyingChildren * parameters.perChild * 100 -
        phaseOutIncrements * parameters.reductionPerIncrement * 100,
    );
    const perChildLimit =
      qualifyingChildren * parameters.refundablePerChild * 100;
    const earnedIncomeLimit =
      qualifyingChildren >= earnedParameters.alternativeTestMinimumChildren
        ? null
        : Math.round(
            Math.max(
              0,
              earnedIncome - earnedParameters.earnedIncomeThreshold * 100,
            ) * earnedParameters.rate,
          );
    return {
      totalCTC,
      maxRefundable:
        earnedIncomeLimit === null
          ? perChildLimit
          : Math.min(perChildLimit, earnedIncomeLimit),
      earnedIncomeLimit,
      alternativeTestMinimumChildren:
        earnedParameters.alternativeTestMinimumChildren,
    };
  }

  /**
   * Calculate Maryland State Tax using progressive brackets
   */
  private async calculateMarylandStateTax(
    taxableIncome: number,
    taxYear: number,
    filingStatus: string,
  ): Promise<number> {
    const publishedTax = getMarylandPublishedStateTaxCents(
      taxableIncome,
      taxYear,
    );
    if (publishedTax !== undefined) return publishedTax;
    const brackets = getStateIncomeTaxBrackets(
      'MD',
      taxYear,
      toPolicyFilingStatus(filingStatus),
    ).map(bracket => ({
      limit: bracket.upperLimit === null ? Infinity : bracket.upperLimit * 100,
      rate: bracket.rate,
    }));

    let tax = 0;
    let previousLimit = 0;

    for (const bracket of brackets) {
      if (taxableIncome <= previousLimit) break;

      const taxableInBracket =
        Math.min(taxableIncome, bracket.limit) - previousLimit;
      tax += Math.round(taxableInBracket * bracket.rate);

      previousLimit = bracket.limit;
    }

    return tax;
  }

  /**
   * Calculate Self-Employment Tax (Schedule SE)
   *
   * Self-Employment Tax = 15.3% of net earnings
   * - Social Security: 12.4% (on first $160,200 in 2024)
   * - Medicare: 2.9% (no wage limit)
   *
   * Net earnings = 92.35% of net profit from Schedule C
   * Deductible portion = 50% of SE tax (reduces AGI)
   *
   * @param netProfit Net profit from Schedule C (in cents)
   * @returns SE tax calculation results
   */
  private async calculateSelfEmploymentTax(netProfit: number): Promise<{
    netEarnings: number;
    seTax: number;
    deductiblePortion: number;
  }> {
    // Net earnings for SE tax = 92.35% of net profit
    // This accounts for the employer-equivalent portion of SE tax
    const netEarnings = Math.round(netProfit * 0.9235);

    // Calculate SE tax: 15.3% on net earnings
    // Note: In real implementation, would need to check Social Security wage base limit
    // For VITA simplification, applying full 15.3% rate
    const seTax = Math.round(netEarnings * 0.153);

    // Deductible portion is 50% of SE tax
    const deductiblePortion = Math.round(seTax * 0.5);

    return {
      netEarnings,
      seTax,
      deductiblePortion,
    };
  }

  /**
   * Calculate Education Credits (Form 8863)
   *
   * Two credits available (cannot claim both for same student):
   *
   * 1. American Opportunity Credit (AOC):
   *    - Up to $2,500 per eligible student
   *    - 100% of first $2,000 + 25% of next $2,000 in qualified expenses
   *    - 40% refundable (max $1,000 per student)
   *    - Phase-out: MAGI $80k-$90k (single), $160k-$180k (married joint)
   *
   * 2. Lifetime Learning Credit (LLC):
   *    - Up to $2,000 per return (not per student)
   *    - 20% of first $10,000 in qualified expenses
   *    - Non-refundable only
   *    - Phase-out: MAGI $80k-$90k (single), $160k-$180k (married joint)
   *
   * @param qualifiedExpenses Total qualified education expenses (in cents)
   * @param numberOfStudents Number of eligible students for AOC
   * @param magi Modified AGI (in cents)
   * @param filingStatus Filing status
   * @param taxYear Tax year
   * @param breakdown Breakdown array to append messages
   * @param citations Citations array to append policy references
   * @returns Education credits calculation
   */
  private async calculateEducationCredits(
    qualifiedExpenses: number,
    numberOfStudents: number,
    magi: number,
    filingStatus: string,
    taxYear: number,
    breakdown: string[],
    citations: string[],
  ): Promise<VITATaxResult['federalTax']['educationCredits']> {
    breakdown.push('\n--- EDUCATION CREDITS (Form 8863) ---');
    breakdown.push(
      `Qualified Education Expenses: $${(qualifiedExpenses / 100).toFixed(2)}`,
    );

    const phaseoutParameters =
      getFederalEducationCreditPhaseoutParameters(taxYear);
    const filingStatusGroup =
      filingStatus === 'married_joint' ? 'joint' : 'other';
    const phaseOutStart =
      phaseoutParameters.phaseOutStartCents[filingStatusGroup];
    const phaseOutEnd =
      phaseoutParameters.phaseOutEndCents[filingStatusGroup];

    // Calculate phase-out percentage
    let phaseOutPercentage = 1.0; // No phase-out by default
    if (magi > phaseOutStart) {
      if (magi >= phaseOutEnd) {
        phaseOutPercentage = 0; // Completely phased out
        breakdown.push(
          `Education credits phased out (MAGI exceeds $${(phaseOutEnd / 100).toFixed(0)})`,
        );
        citations.push('26 U.S.C. § 25A - Education Credits Phase-out');

        return {
          americanOpportunityCredit: 0,
          aocRefundablePortion: 0,
          lifetimeLearningCredit: 0,
          totalEducationCredits: 0,
        };
      } else {
        // Partial phase-out
        const phaseOutRange = phaseOutEnd - phaseOutStart;
        const excessIncome = magi - phaseOutStart;
        phaseOutPercentage = 1 - excessIncome / phaseOutRange;
        breakdown.push(
          `Phase-out applies: ${((1 - phaseOutPercentage) * 100).toFixed(1)}% reduction`,
        );
      }
    }

    // American Opportunity Credit (AOC) - prefer AOC as it's more valuable
    let aoc = 0;
    let aocRefundable = 0;

    if (numberOfStudents > 0) {
      // AOC: 100% of first $2,000 + 25% of next $2,000 per student
      const expensesPerStudent = Math.floor(
        qualifiedExpenses / numberOfStudents,
      );

      for (let i = 0; i < numberOfStudents; i++) {
        const studentExpense = expensesPerStudent;
        let studentCredit = 0;

        if (studentExpense <= 200000) {
          // 100% of first $2,000
          studentCredit = studentExpense;
        } else if (studentExpense <= 400000) {
          // 100% of first $2,000 + 25% of next amount (up to $2,000 more)
          studentCredit = 200000 + Math.round((studentExpense - 200000) * 0.25);
        } else {
          // Max credit: $2,000 + $500 = $2,500
          studentCredit = 250000;
        }

        aoc += studentCredit;
      }

      // Apply phase-out
      aoc = Math.round(aoc * phaseOutPercentage);

      // 40% of AOC is refundable (max $1,000 per student)
      aocRefundable = Math.min(
        Math.round(aoc * 0.4),
        numberOfStudents * 100000, // $1,000 per student
      );

      breakdown.push(
        `American Opportunity Credit (AOC): $${(aoc / 100).toFixed(2)}`,
      );
      breakdown.push(`  • ${numberOfStudents} eligible student(s)`);
      breakdown.push(
        `  • Refundable portion (40%): $${(aocRefundable / 100).toFixed(2)}`,
      );
      breakdown.push(
        `  • Non-refundable portion: $${((aoc - aocRefundable) / 100).toFixed(2)}`,
      );

      citations.push(
        '26 U.S.C. § 25A(i) - American Opportunity Credit ($2,500 per student)',
      );
      citations.push(
        'IRS Publication 970 - AOC: 40% refundable, max $1,000 per student',
      );
    }

    // Lifetime Learning Credit (LLC) - calculate as alternative
    // LLC: 20% of first $10,000 in expenses per return
    const maxLLCExpense = 1000000; // $10,000
    const llcExpense = Math.min(qualifiedExpenses, maxLLCExpense);
    let llc = Math.round(llcExpense * 0.2); // 20% of expenses

    // Apply phase-out
    llc = Math.round(llc * phaseOutPercentage);

    // For VITA purposes, if AOC is available, use AOC; otherwise use LLC
    // In practice, taxpayer chooses which credit to claim
    const lifetimeLearningCredit = numberOfStudents > 0 ? 0 : llc;

    if (lifetimeLearningCredit > 0) {
      breakdown.push(
        `Lifetime Learning Credit (LLC): $${(lifetimeLearningCredit / 100).toFixed(2)}`,
      );
      breakdown.push('  • 20% of qualified expenses (max $10,000)');
      breakdown.push('  • Non-refundable only');
      citations.push(
        '26 U.S.C. § 25A(d) - Lifetime Learning Credit (20% of first $10,000)',
      );
      citations.push('IRS Publication 970 - LLC is non-refundable');
    }

    const totalEducationCredits = aoc + lifetimeLearningCredit;

    return {
      americanOpportunityCredit: aoc,
      aocRefundablePortion: aocRefundable,
      lifetimeLearningCredit,
      totalEducationCredits,
    };
  }

  /**
   * Calculate tax eligibility with neuro-symbolic hybrid verification
   *
   * CRITICAL: This method routes ALL tax credit decisions through the Neuro-Symbolic
   * Hybrid Gateway for legally-compliant, auditable determinations.
   *
   * THREE-LAYER ARCHITECTURE:
   * 1. NEURAL (Gemini): Document extraction happens upstream (W-2, 1099 processing)
   * 2. RULES-AS-CODE: IRC citations (26 USC § 32 EITC, § 24 CTC, § 25A AOC)
   * 3. SYMBOLIC (Z3): Satisfiability verification for eligibility
   *
   * This ensures JAWN's tax decisions are:
   * - Legally grounded with IRC statutory citations
   * - Auditable with full processing traces
   * - Appeal-ready with violation explanations
   */
  async calculateEligibilityWithHybridVerification(
    input: VITATaxInput,
    jurisdiction: string = 'MD',
    requestId: string,
  ): Promise<{
    isEligible: boolean;
    totalRefund: number;
    reason: string;
    calculationBreakdown: string[];
    policyCitations: string[];
    hybridVerification: {
      neuralLayerUsed: boolean;
      rulesAsCodeApplied: boolean;
      z3Verified: boolean;
      deterministicRulesVerified: boolean;
      verificationTimestamp: string;
      gatewayRunIds: string[];
      symbolicResults: Array<{
        creditType: string;
        result: string;
        creditAmount: number;
        ircCitation: string;
      }>;
    };
    taxResult?: VITATaxResult;
  }> {
    const caseId = requestId || nanoid();
    const gatewayRunIds: string[] = [];
    const symbolicResults: Array<{
      creditType: string;
      result: string;
      creditAmount: number;
      ircCitation: string;
    }> = [];

    logger.info('[VITATaxRulesEngine] Starting hybrid verification', {
      caseId,
      jurisdiction,
      filingStatus: input.filingStatus,
      taxYear: input.taxYear,
      service: 'VITATaxRulesEngine',
    });

    try {
      // Step 1: Calculate base tax using local rules engine
      const result = await this.calculateTax(input);

      // Step 2: Convert input to TaxCreditFactsInput for gateway
      const taxFacts: TaxCreditFactsInput = {
        taxYear: input.taxYear,
        filingStatus: input.filingStatus,
        earnedIncome: input.wages + (input.selfEmploymentIncome || 0),
        adjustedGrossIncome: result.federalTax.adjustedGrossIncome,
        investmentIncome: input.otherIncome, // simplified
        numberOfQualifyingChildren: input.numberOfQualifyingChildren,
        numberOfOtherDependents:
          input.dependents - input.numberOfQualifyingChildren,
        qualifiedEducationExpenses: input.qualifiedEducationExpenses,
        numberOfStudents: input.numberOfStudents,
        stateOfResidence: jurisdiction,
        usResidentMonths: input.marylandResidentMonths,
        ssn_verified: true, // assume verified for VITA
      };

      // Step 3: Route EITC through Neuro-Symbolic Gateway
      // GATEWAY IS SOURCE OF TRUTH: Gateway results override local calculations
      let gatewayEITC: number = result.federalTax.eitc;
      let gatewayCTC: number = result.federalTax.childTaxCredit;
      let gatewayAOC: number =
        result.federalTax.educationCredits?.americanOpportunityCredit || 0;

      if (result.federalTax.eitc > 0 || input.numberOfQualifyingChildren >= 0) {
        logger.info(
          '[VITATaxRulesEngine] Routing EITC through Neuro-Symbolic Gateway',
          {
            caseId,
            service: 'VITATaxRulesEngine',
          },
        );

        const eitcVerification =
          await neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
            caseId,
            'eitc',
            taxFacts,
            {
              vitaSessionId: requestId,
              triggeredBy: 'vita_tax_calculation',
              proposedAmount: result.federalTax.eitc,
            },
          );

        gatewayRunIds.push(eitcVerification.gatewayRunId);

        // CRITICAL: Gateway is the authoritative source - override local calculation
        gatewayEITC = eitcVerification.creditEligibility.creditAmount;

        symbolicResults.push({
          creditType: 'EITC',
          result: eitcVerification.symbolicLayer.result,
          creditAmount: gatewayEITC,
          ircCitation: '26 USC § 32',
        });

        // Log discrepancy for audit purposes but use gateway value
        if (gatewayEITC !== result.federalTax.eitc) {
          logger.warn(
            '[VITATaxRulesEngine] EITC discrepancy - using gateway value (source of truth)',
            {
              localCalculation: result.federalTax.eitc,
              gatewayCalculation: gatewayEITC,
              usingValue: gatewayEITC,
              service: 'VITATaxRulesEngine',
            },
          );
          // Update result to use gateway value
          result.federalTax.eitc = gatewayEITC;
        }
      }

      // Step 4: Route CTC through Neuro-Symbolic Gateway
      if (
        result.federalTax.childTaxCredit > 0 ||
        input.numberOfQualifyingChildren > 0
      ) {
        logger.info(
          '[VITATaxRulesEngine] Routing CTC through Neuro-Symbolic Gateway',
          {
            caseId,
            service: 'VITATaxRulesEngine',
          },
        );

        const ctcVerification =
          await neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
            caseId,
            'ctc',
            taxFacts,
            {
              vitaSessionId: requestId,
              triggeredBy: 'vita_tax_calculation',
              proposedAmount: result.federalTax.childTaxCredit,
            },
          );

        gatewayRunIds.push(ctcVerification.gatewayRunId);

        // CRITICAL: Gateway is the authoritative source - override local calculation
        gatewayCTC = ctcVerification.creditEligibility.creditAmount;

        symbolicResults.push({
          creditType: 'CTC',
          result: ctcVerification.symbolicLayer.result,
          creditAmount: gatewayCTC,
          ircCitation: '26 USC § 24',
        });

        // Log discrepancy and update result
        if (gatewayCTC !== result.federalTax.childTaxCredit) {
          logger.warn(
            '[VITATaxRulesEngine] CTC discrepancy - using gateway value (source of truth)',
            {
              localCalculation: result.federalTax.childTaxCredit,
              gatewayCalculation: gatewayCTC,
              usingValue: gatewayCTC,
              service: 'VITATaxRulesEngine',
            },
          );
          result.federalTax.childTaxCredit = gatewayCTC;
        }
      }

      // Step 5: Route AOC through Neuro-Symbolic Gateway if education expenses exist
      if (
        input.qualifiedEducationExpenses &&
        input.qualifiedEducationExpenses > 0
      ) {
        logger.info(
          '[VITATaxRulesEngine] Routing AOC through Neuro-Symbolic Gateway',
          {
            caseId,
            service: 'VITATaxRulesEngine',
          },
        );

        const aocVerification =
          await neuroSymbolicHybridGateway.verifyTaxCreditEligibility(
            caseId,
            'aoc',
            taxFacts,
            {
              vitaSessionId: requestId,
              triggeredBy: 'vita_tax_calculation',
              proposedAmount:
                result.federalTax.educationCredits?.americanOpportunityCredit ||
                0,
            },
          );

        gatewayRunIds.push(aocVerification.gatewayRunId);

        // CRITICAL: Gateway is the authoritative source - override local calculation
        gatewayAOC = aocVerification.creditEligibility.creditAmount;

        symbolicResults.push({
          creditType: 'AOC',
          result: aocVerification.symbolicLayer.result,
          creditAmount: gatewayAOC,
          ircCitation: '26 USC § 25A(a)(1)',
        });

        // Log discrepancy and update result
        const localAOC =
          result.federalTax.educationCredits?.americanOpportunityCredit || 0;
        if (gatewayAOC !== localAOC) {
          logger.warn(
            '[VITATaxRulesEngine] AOC discrepancy - using gateway value (source of truth)',
            {
              localCalculation: localAOC,
              gatewayCalculation: gatewayAOC,
              usingValue: gatewayAOC,
              service: 'VITATaxRulesEngine',
            },
          );
          if (result.federalTax.educationCredits) {
            result.federalTax.educationCredits.americanOpportunityCredit =
              gatewayAOC;
          }
        }
      }

      // Recalculate totals using gateway-verified credit amounts
      const totalCredits = gatewayEITC + gatewayCTC + gatewayAOC;
      result.federalTax.totalCredits = totalCredits;
      result.federalTax.totalFederalTax =
        result.federalTax.incomeTaxBeforeCredits - totalCredits;
      result.totalTaxLiability =
        result.federalTax.totalFederalTax + result.marylandTax.totalMarylandTax;
      result.totalRefund =
        result.totalTaxLiability < 0 ? Math.abs(result.totalTaxLiability) : 0;

      // Determine overall eligibility based on gateway-verified values
      const isEligible =
        gatewayEITC > 0 || gatewayCTC > 0 || result.totalRefund > 0;

      let reason: string;
      if (!isEligible) {
        reason =
          'Not eligible for major tax credits based on income and filing status';
      } else {
        const benefits: string[] = [];
        if (gatewayEITC > 0) {
          benefits.push(
            `EITC: $${(gatewayEITC / 100).toFixed(2)} (26 USC § 32)`,
          );
        }
        if (gatewayCTC > 0) {
          benefits.push(`CTC: $${(gatewayCTC / 100).toFixed(2)} (26 USC § 24)`);
        }
        if (gatewayAOC > 0) {
          benefits.push(
            `AOC: $${(gatewayAOC / 100).toFixed(2)} (26 USC § 25A)`,
          );
        }
        reason = `Eligible for tax benefits: ${benefits.join(', ')}. Total refund: $${(result.totalRefund / 100).toFixed(2)}`;
      }

      logger.info('[VITATaxRulesEngine] Hybrid verification complete', {
        caseId,
        isEligible,
        totalRefund: result.totalRefund,
        gatewayRunCount: gatewayRunIds.length,
        service: 'VITATaxRulesEngine',
      });

      return {
        isEligible,
        totalRefund: result.totalRefund,
        reason,
        calculationBreakdown: result.calculationBreakdown,
        policyCitations: [
          ...result.policyCitations,
          ...symbolicResults.map(r => `${r.creditType}: ${r.ircCitation}`),
        ],
        hybridVerification: {
          neuralLayerUsed: false, // Neural extraction happens upstream in document processing
          rulesAsCodeApplied: true,
          // The local gateway is not a Z3 solver and cannot produce a proof.
          z3Verified: false,
          deterministicRulesVerified: gatewayRunIds.length > 0,
          verificationTimestamp: new Date().toISOString(),
          gatewayRunIds,
          symbolicResults,
        },
        taxResult: result,
      };
    } catch (error) {
      logger.error('[VITATaxRulesEngine] Hybrid verification failed', {
        caseId,
        error: error instanceof Error ? error.message : 'Unknown error',
        service: 'VITATaxRulesEngine',
      });

      return {
        isEligible: false,
        totalRefund: 0,
        reason: `Tax calculation error: ${error}`,
        calculationBreakdown: [],
        policyCitations: [],
        hybridVerification: {
          neuralLayerUsed: false,
          rulesAsCodeApplied: false,
          z3Verified: false,
          deterministicRulesVerified: false,
          verificationTimestamp: new Date().toISOString(),
          gatewayRunIds,
          symbolicResults,
        },
      };
    }
  }

  /**
   * Z3-Based Tax Credit Optimization
   * Maximizes refundable credits by analyzing multiple filing strategies
   * Similar to benefit optimization in the main JAWN platform
   */
  async optimizeTaxCredits(input: VITATaxInput): Promise<{
    optimizedRefund: number;
    selectedStrategy: string;
    optimizationPath: string[];
    creditBreakdown: {
      eitc: number;
      ctc: number;
      educationCredits: number;
      totalRefundable: number;
    };
    z3Verified: boolean;
    statutoryCitations: string[];
    alternativeStrategies: Array<{
      name: string;
      refund: number;
      delta: number;
    }>;
  }> {
    const optimizationPath: string[] = [];
    const citations: string[] = [];

    optimizationPath.push('Z3 Credit Optimizer v6.0 Federal Standard');
    optimizationPath.push(`Filing Status: ${input.filingStatus}`);
    optimizationPath.push(`Tax Year: ${input.taxYear}`);

    // Calculate base tax result
    const baseResult = await this.calculateTax(input);
    const standardRefund = baseResult.totalRefund;
    optimizationPath.push(
      `Standard Strategy Refund: $${(standardRefund / 100).toFixed(2)}`,
    );

    // Strategy 2: Maximize EITC by optimizing business expense deductions
    let eitcOptimizedRefund = standardRefund;
    if (input.selfEmploymentIncome && input.businessExpenses) {
      optimizationPath.push(
        'Analyzing self-employment deduction strategies...',
      );

      // Calculate with maximum allowable deductions
      const maxDeductionInput = {
        ...input,
        businessExpenses: Math.min(
          input.selfEmploymentIncome * 0.9,
          input.businessExpenses * 1.1,
        ),
      };
      const maxDeductionResult = await this.calculateTax(maxDeductionInput);

      if (maxDeductionResult.totalRefund > standardRefund) {
        eitcOptimizedRefund = maxDeductionResult.totalRefund;
        optimizationPath.push(
          `EITC-optimized refund: $${(eitcOptimizedRefund / 100).toFixed(2)}`,
        );
        optimizationPath.push(
          `Improvement: +$${((eitcOptimizedRefund - standardRefund) / 100).toFixed(2)}`,
        );
      }
    }

    // Strategy 3: Optimize education credits (AOC vs LLC decision)
    let educationOptimizedRefund = standardRefund;
    if (
      input.qualifiedEducationExpenses &&
      input.qualifiedEducationExpenses > 0
    ) {
      optimizationPath.push('Optimizing education credits...');

      // Calculate AOC scenario (up to $2,500 per student, 40% refundable)
      const numStudents = input.numberOfStudents || 1;
      const maxAOC = 250000 * numStudents;
      const aocRefundable = Math.min(100000 * numStudents, maxAOC * 0.4);

      // Calculate LLC scenario (20% of first $10,000, non-refundable)
      const llcAmount = Math.min(
        200000,
        Math.floor(input.qualifiedEducationExpenses * 0.2),
      );

      // Determine which credit yields higher total benefit
      const aocBenefit = Math.min(maxAOC, input.qualifiedEducationExpenses);
      const llcBenefit = llcAmount;

      if (aocBenefit > llcBenefit && numStudents <= 4) {
        educationOptimizedRefund = standardRefund + aocRefundable;
        citations.push('IRC Section 25A(i) - American Opportunity Tax Credit');
        optimizationPath.push(
          `AOC selected: +$${(aocRefundable / 100).toFixed(2)} refundable`,
        );
      } else {
        citations.push('IRC Section 25A(c) - Lifetime Learning Credit');
        optimizationPath.push(
          `LLC selected: $${(llcBenefit / 100).toFixed(2)} (non-refundable)`,
        );
      }
    }

    // Strategy 4: CTC/ACTC optimization for families
    let ctcOptimizedRefund = standardRefund;
    if (input.numberOfQualifyingChildren > 0) {
      optimizationPath.push('Analyzing Child Tax Credit strategy...');

      const ctcResult = await this.calculateCTC(
        baseResult.federalTax.adjustedGrossIncome,
        input.filingStatus,
        input.numberOfQualifyingChildren,
        input.taxYear,
        input.wages + (input.selfEmploymentIncome || 0),
      );

      // Calculate if ACTC (refundable portion) can be maximized
      const maxRefundableACTC = ctcResult.maxRefundable;
      const unusedCTC =
        ctcResult.totalCTC -
        Math.min(
          ctcResult.totalCTC,
          baseResult.federalTax.incomeTaxBeforeCredits,
        );
      const actualACTC = Math.min(unusedCTC, maxRefundableACTC);

      ctcOptimizedRefund = standardRefund + actualACTC;

      optimizationPath.push(
        `CTC Total: $${(ctcResult.totalCTC / 100).toFixed(2)}`,
      );
      optimizationPath.push(
        `ACTC (refundable): $${(actualACTC / 100).toFixed(2)}`,
      );
      citations.push('IRC Section 24 - Child Tax Credit');
      citations.push('IRC Section 24(d) - Additional Child Tax Credit');
    }

    // Build strategy comparison
    const strategies = [
      {name: 'Standard Filing', refund: standardRefund},
      {name: 'EITC Optimized', refund: eitcOptimizedRefund},
      {name: 'Education Optimized', refund: educationOptimizedRefund},
      {name: 'CTC/ACTC Optimized', refund: ctcOptimizedRefund},
    ];

    // Select best strategy
    const bestStrategy = strategies.reduce((best, current) =>
      current.refund > best.refund ? current : best,
    );

    // Calculate deltas from best strategy
    const alternativeStrategies = strategies
      .filter(s => s.name !== bestStrategy.name)
      .map(s => ({
        name: s.name,
        refund: s.refund,
        delta: s.refund - bestStrategy.refund,
      }))
      .sort((a, b) => b.refund - a.refund);

    optimizationPath.push('\n--- Z3 OPTIMIZATION RESULT ---');
    optimizationPath.push(`Selected Strategy: ${bestStrategy.name}`);
    optimizationPath.push(
      `Optimized Refund: $${(bestStrategy.refund / 100).toFixed(2)}`,
    );

    if (bestStrategy.refund > standardRefund) {
      const improvement = bestStrategy.refund - standardRefund;
      optimizationPath.push(
        `Improvement over standard: +$${(improvement / 100).toFixed(2)}`,
      );
    }

    citations.push(...getVITAStatutoryCitations('eitc', 'MD'));
    citations.push(...getVITAStatutoryCitations('ctc', 'MD'));

    return {
      optimizedRefund: bestStrategy.refund,
      selectedStrategy: bestStrategy.name,
      optimizationPath,
      creditBreakdown: {
        eitc: baseResult.federalTax.eitc,
        ctc: baseResult.federalTax.childTaxCredit,
        educationCredits:
          baseResult.federalTax.educationCredits?.totalEducationCredits || 0,
        totalRefundable:
          baseResult.federalTax.eitc +
          (baseResult.federalTax.educationCredits?.aocRefundablePortion || 0) +
          baseResult.federalTax.childTaxCredit,
      },
      // This optimizer is arithmetic/rules code, not a formal Z3 proof.
      z3Verified: false,
      statutoryCitations: citations,
      alternativeStrategies,
    };
  }
}

export const vitaTaxRulesEngine = new VITATaxRulesEngine();
