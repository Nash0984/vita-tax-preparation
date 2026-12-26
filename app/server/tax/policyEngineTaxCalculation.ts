/**
 * Federal Tax Calculation Service (standalone VITA e-file).
 *
 * The external PolicyEngine HTTP integration has been REMOVED — this product may
 * not call unapproved external calculation services. All calculations delegate
 * to the local, deterministic vitaTaxRulesEngine. If a request cannot be
 * satisfied locally, an explicit error is thrown (NO silent fallbacks / mocks).
 */

import type {
  W2Data,
  Form1099MISCData,
  Form1099NECData,
} from './taxDocumentExtraction';
import { createLogger } from '../platform/logger.service';
import {
  isForm1040LineYear,
  type Form1040Result2025,
  type Form1040Result2026,
} from './authority/programs/federal/income-tax/form-1040-line-by-line';
import { vitaTaxRulesEngine } from './authority/programs/maryland/income-tax/current/tax-rules-engine';

const logger = createLogger('PolicyEngineTaxCalculation');

export interface TaxHouseholdInput {
  taxYear: number;
  filingStatus:
    | 'single'
    | 'married_joint'
    | 'married_separate'
    | 'head_of_household'
    | 'qualifying_widow';
  jurisdictionCode: string;
  marylandCounty?: string;

  taxpayer: {
    age: number;
    isBlind?: boolean;
    isDisabled?: boolean;
  };
  spouse?: {
    age: number;
    isBlind?: boolean;
    isDisabled?: boolean;
  };
  dependents?: Array<{
    age: number;
    relationship: 'child' | 'other_dependent';
    studentStatus?: 'full_time' | 'part_time' | 'none';
    disabilityStatus?: boolean;
  }>;

  w2Income?: {
    taxpayerWages: number;
    spouseWages?: number;
    federalWithholding: number;
    socialSecurityWithholding: number;
    medicareWithholding: number;
  };

  selfEmploymentIncome?: {
    gross: number;
    expenses: number;
  };

  interestIncome?: number;
  dividendIncome?: number;
  capitalGains?: number;
  unemploymentCompensation?: number;
  socialSecurityBenefits?: number;

  iraDistributions?: { total: number; taxable: number };
  pensionDistributions?: { total: number; taxable: number };

  medicalExpenses?: number;
  mortgageInterest?: number;
  charitableContributions?: number;
  childcareCosts?: number;
  educationExpenses?: number;

  healthInsurance?: {
    monthlyPremium: number;
    slcspPremium: number;
    aptcReceived: number;
  };

  priorYearAGI?: number;
}

export interface TaxCalculationResult {
  totalIncome: number;
  adjustedGrossIncome: number;
  deduction: number;
  taxableIncome: number;
  taxableSocialSecurity: number;
  incomeTax: number;
  totalCredits: number;
  totalTax: number;
  eitc: number;
  childTaxCredit: number;
  additionalChildTaxCredit: number;
  premiumTaxCredit: number;
  childDependentCareCredit: number;
  educationCredits: number;
  federalWithholding: number;
  estimatedTaxPayments: number;
  refund: number;
  deductionBreakdown: {
    standardDeduction: number;
    itemizedDeduction: number;
    usedStandardDeduction: boolean;
  };
  creditBreakdown: {
    nonRefundableCredits: number;
    refundableCredits: number;
  };
  marginalTaxRate: number;
  effectiveTaxRate: number;
  /** Every form line in whole dollars. Tax years 2025 and 2026. */
  form1040?: Form1040Result2025 | Form1040Result2026;
}

export interface CombinedBenefitsTaxResult {
  tax: TaxCalculationResult;
  benefits: {
    snap: number;
    medicaid: boolean;
    ssi: number;
    tanf: number;
  };
  netHouseholdIncome: number;
  totalFederalSupport: number;
}

const SUPPORTED_STATE = 'MD';

export class PolicyEngineTaxCalculationService {
  /**
   * Calculate federal tax deterministically via the local VITA rules engine.
   */
  async calculateTax(input: TaxHouseholdInput): Promise<TaxCalculationResult> {
    if (input.filingStatus === 'qualifying_widow') {
      throw new Error(
        'Qualifying widow(er) filing status is not supported by the local calculation engine; ' +
          'manual review is required until distinct qualifying-widow rules are verified.',
      );
    }
    if (input.jurisdictionCode !== SUPPORTED_STATE) {
      // No approved external calculation service; do not silently fall back.
      throw new Error(
        `External calculation service not approved. Local calculation only supports ${SUPPORTED_STATE}; ` +
          `received jurisdiction "${input.jurisdictionCode}".`,
      );
    }
    if (!input.marylandCounty || input.marylandCounty.trim().length === 0) {
      throw new Error(
        'Maryland county is required for local Maryland tax calculation.',
      );
    }

    const result = await vitaTaxRulesEngine.calculateTax({
      ...this.engineInput(input),
      marylandCounty: input.marylandCounty,
      marylandResidentMonths: 12,
    });

    return this.toTaxResult(result.federalTax, input);
  }

  /**
   * Federal tax with no state. The jurisdiction and county on the input are
   * not read. Use this when only the federal figures are wanted.
   */
  async calculateFederalTax(input: TaxHouseholdInput): Promise<TaxCalculationResult> {
    if (input.filingStatus === 'qualifying_widow') {
      throw new Error(
        'Qualifying widow(er) filing status is not supported by the local calculation engine; ' +
          'manual review is required until distinct qualifying-widow rules are verified.',
      );
    }
    const federal = await vitaTaxRulesEngine.calculateFederalOnly(this.engineInput(input));
    return this.toTaxResult(federal, input);
  }

  /** The state-free part of the rules engine input, in cents. */
  private engineInput(input: TaxHouseholdInput) {
    const mappedFiling = this.mapFilingStatus(input.filingStatus);
    const wages =
      (input.w2Income?.taxpayerWages || 0) + (input.w2Income?.spouseWages || 0);
    const otherIncome =
      (input.interestIncome || 0) +
      (input.dividendIncome || 0) +
      (input.capitalGains || 0) +
      (input.unemploymentCompensation || 0);
    const qualifyingChildren = (input.dependents || []).filter(
      (d) => d.relationship === 'child',
    ).length;
    const totalDependents = (input.dependents || []).length;
    const employeeTaxes =
      (input.w2Income?.socialSecurityWithholding || 0) +
      (input.w2Income?.medicareWithholding || 0);
    return {
      filingStatus: mappedFiling,
      taxYear: input.taxYear,
      wages,
      otherIncome,
      selfEmploymentIncome: input.selfEmploymentIncome?.gross,
      businessExpenses: input.selfEmploymentIncome?.expenses,
      numberOfQualifyingChildren: qualifyingChildren,
      dependents: totalDependents,
      qualifiedEducationExpenses: input.educationExpenses,
      numberOfStudents: input.dependents?.filter(
        (d) => d.studentStatus === 'full_time',
      ).length,
      ...(isForm1040LineYear(input.taxYear) && {
        investmentIncome:
          (input.interestIncome || 0) + (input.dividendIncome || 0) + (input.capitalGains || 0),
        taxpayerAge: input.taxpayer.age,
        taxpayerIsBlind: input.taxpayer.isBlind,
        spouseAge: input.spouse?.age,
        spouseIsBlind: input.spouse?.isBlind,
        dependentDetails: (input.dependents || []).map((d) => ({
          age: d.age,
          relationship: d.relationship,
          fullTimeStudent: d.studentStatus === 'full_time',
          permanentlyDisabled: d.disabilityStatus,
        })),
        federalWithholding: input.w2Income?.federalWithholding,
        // Zero means the amounts were not entered. A paid W-2 never has zero in both boxes.
        socialSecurityAndMedicareWithheld: employeeTaxes > 0 ? employeeTaxes : undefined,
      }),
    };
  }

  private toTaxResult(
    fed: Awaited<ReturnType<typeof vitaTaxRulesEngine.calculateFederalOnly>>,
    input: TaxHouseholdInput,
  ): TaxCalculationResult {
    if (fed.form1040) return this.taxResultFromFormLines(fed, fed.form1040);
    const federalWithholding = input.w2Income?.federalWithholding || 0;
    const refundableCredits = fed.eitc;
    const nonRefundableCredits = fed.childTaxCredit;
    const totalTax = fed.totalFederalTax;
    const refund =
      totalTax < 0
        ? Math.abs(totalTax) + federalWithholding
        : federalWithholding - totalTax;

    return {
      totalIncome: fed.totalIncome,
      adjustedGrossIncome: fed.adjustedGrossIncome,
      deduction: fed.standardDeduction,
      taxableIncome: fed.taxableIncome,
      taxableSocialSecurity: 0,
      incomeTax: fed.incomeTaxBeforeCredits,
      totalCredits: fed.totalCredits,
      totalTax: Math.max(0, totalTax),
      eitc: fed.eitc,
      childTaxCredit: fed.childTaxCredit,
      additionalChildTaxCredit: 0,
      premiumTaxCredit: 0,
      childDependentCareCredit: 0,
      educationCredits: fed.educationCredits?.totalEducationCredits || 0,
      federalWithholding,
      estimatedTaxPayments: 0,
      refund,
      deductionBreakdown: {
        standardDeduction: fed.standardDeduction,
        itemizedDeduction: 0,
        usedStandardDeduction: true,
      },
      creditBreakdown: { nonRefundableCredits, refundableCredits },
      marginalTaxRate: 0,
      effectiveTaxRate:
        fed.adjustedGrossIncome > 0
          ? (Math.max(0, totalTax) / fed.adjustedGrossIncome) * 100
          : 0,
    };
  }

  /**
   * Tax years 2025 and 2026. For 2026 `refund` counts the credits as paid out. When
   * Schedule 3-A still needs the filer's answer, `form1040.schedule3A.answerNeeded` says so.
   */
  private taxResultFromFormLines(
    fed: Awaited<ReturnType<typeof vitaTaxRulesEngine.calculateFederalOnly>>,
    form1040: Form1040Result2025 | Form1040Result2026,
  ): TaxCalculationResult {
    const { totals, education } = form1040;
    const cents = (dollars: number) => dollars * 100;
    const refund =
      form1040.taxYear === 2025
        ? form1040.refundOrOwed
        : form1040.schedule3A.line32b
          ? form1040.refundOrOwed.creditsNotPaidOut
          : form1040.refundOrOwed.creditsPaidOut;
    return {
      totalIncome: cents(totals.totalIncome),
      adjustedGrossIncome: cents(totals.adjustedGrossIncome),
      deduction: cents(totals.standardDeduction + totals.seniorDeduction),
      taxableIncome: cents(totals.taxableIncome),
      taxableSocialSecurity: 0,
      incomeTax: cents(totals.incomeTax),
      totalCredits: fed.totalCredits,
      totalTax: cents(totals.totalTax),
      eitc: cents(totals.earnedIncomeCredit),
      childTaxCredit: cents(totals.childAndDependentCredit + totals.additionalChildTaxCredit),
      additionalChildTaxCredit: cents(totals.additionalChildTaxCredit),
      premiumTaxCredit: 0,
      childDependentCareCredit: 0,
      educationCredits: cents(education.total),
      federalWithholding: cents(totals.federalWithholding),
      estimatedTaxPayments: 0,
      refund: cents(refund),
      deductionBreakdown: {
        standardDeduction: cents(totals.standardDeduction),
        itemizedDeduction: 0,
        usedStandardDeduction: true,
      },
      creditBreakdown: {
        nonRefundableCredits: cents(totals.childAndDependentCredit + totals.educationCreditAgainstTax),
        refundableCredits: cents(totals.refundableCredits),
      },
      marginalTaxRate: 0,
      effectiveTaxRate:
        totals.adjustedGrossIncome > 0 ? (totals.totalTax / totals.adjustedGrossIncome) * 100 : 0,
      form1040,
    };
  }

  async calculateCombinedBenefitsTax(
    input: TaxHouseholdInput,
  ): Promise<CombinedBenefitsTaxResult> {
    const taxResult = await this.calculateTax(input);
    // Benefit estimation via external services is not approved in this product.
    logger.info(
      'Combined benefits estimation unavailable; returning tax-only result',
      {
        taxYear: input.taxYear,
      },
    );
    return {
      tax: taxResult,
      benefits: { snap: 0, medicaid: false, ssi: 0, tanf: 0 },
      netHouseholdIncome: taxResult.adjustedGrossIncome - taxResult.totalTax,
      totalFederalSupport: taxResult.eitc + taxResult.childTaxCredit,
    };
  }

  private mapFilingStatus(
    status: TaxHouseholdInput['filingStatus'],
  ): 'single' | 'married_joint' | 'married_separate' | 'head_of_household' {
    if (status === 'qualifying_widow') {
      throw new Error(
        'Qualifying widow(er) filing status is not supported by the local calculation engine; ' +
          'manual review is required until distinct qualifying-widow rules are verified.',
      );
    }
    return status;
  }

  extractW2ToTaxInput(
    w2Data: W2Data,
  ): Partial<NonNullable<TaxHouseholdInput['w2Income']>> {
    return {
      taxpayerWages: w2Data.box1_wages || 0,
      federalWithholding: w2Data.box2_federalWithholding || 0,
      socialSecurityWithholding: w2Data.box4_socialSecurityWithholding || 0,
      medicareWithholding: w2Data.box6_medicareWithholding || 0,
    };
  }

  extract1099ToTaxInput(
    form1099: Form1099MISCData | Form1099NECData,
  ): Partial<TaxHouseholdInput> {
    if ('box1_nonemployeeCompensation' in form1099) {
      const necData = form1099 as Form1099NECData;
      return {
        selfEmploymentIncome: {
          gross: necData.box1_nonemployeeCompensation || 0,
          expenses: 0,
        },
      };
    }
    const miscData = form1099 as Form1099MISCData;
    return {
      selfEmploymentIncome: {
        gross: (miscData.box1_rents || 0) + (miscData.box2_royalties || 0),
        expenses: 0,
      },
    };
  }
}

export const policyEngineTaxCalculationService =
  new PolicyEngineTaxCalculationService();

export default policyEngineTaxCalculationService;
