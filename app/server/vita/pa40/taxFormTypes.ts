/**
 * Tax form type contracts shared by form generators and the eFile queue.
 *
 * These interfaces were previously imported from the now-dormant
 * jawnBenefitCalculationEngine.service.ts (tax-credit module).  They are structural contracts
 * only — no policyengine.org API calls are made from this file.
 *
 * Sources: IRS Form 1040 (U.S. Individual Income Tax Return),
 * IRS Pub 1075 (FTI safeguards), 26 U.S.C. § 7526 (VITA).
 */

export interface TaxHouseholdInput {
  taxYear: number;
  filingStatus:
    | 'single'
    | 'married_joint'
    | 'married_separate'
    | 'head_of_household'
    | 'qualifying_widow';
  jurisdictionCode: string;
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
  iraDistributions?: {
    total: number;
    taxable: number;
  };
  pensionDistributions?: {
    total: number;
    taxable: number;
  };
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
}
