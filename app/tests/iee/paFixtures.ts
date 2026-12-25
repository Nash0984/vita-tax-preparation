import type {
  FormPA40PersonalInfo,
  PennsylvaniaSpecificInput,
} from '../../server/iee/vita/formPA40Generator.service';
import type {
  TaxCalculationResult,
  TaxHouseholdInput,
} from '../../server/iee/vita/taxFormTypes';

/** Practice data only. The SSNs below are invalid placeholders, not real numbers. */
export const PRACTICE_SSN = '900-70-0001';
export const PRACTICE_SPOUSE_SSN = '900-70-0002';

export const personalInfo: FormPA40PersonalInfo = {
  taxpayerFirstName: 'Practice',
  taxpayerLastName: 'Taxpayer',
  taxpayerSSN: PRACTICE_SSN,
  streetAddress: '1 Practice St',
  city: 'Harrisburg',
  state: 'PA',
  zipCode: '17101',
  philadelphiaResident: false,
};

export const phillyPersonalInfo: FormPA40PersonalInfo = {
  ...personalInfo,
  city: 'Philadelphia',
  zipCode: '19101',
  philadelphiaResident: true,
};

export const householdInput: TaxHouseholdInput = {
  taxYear: 2025,
  filingStatus: 'single',
  jurisdictionCode: 'PA',
  taxpayer: { age: 40 },
};

export function federalResult(
  overrides: Partial<TaxCalculationResult> = {},
): TaxCalculationResult {
  return {
    totalIncome: 30000,
    adjustedGrossIncome: 30000,
    deduction: 15000,
    taxableIncome: 15000,
    taxableSocialSecurity: 0,
    incomeTax: 1500,
    totalCredits: 0,
    totalTax: 1500,
    eitc: 0,
    childTaxCredit: 0,
    additionalChildTaxCredit: 0,
    premiumTaxCredit: 0,
    childDependentCareCredit: 0,
    educationCredits: 0,
    federalWithholding: 2000,
    estimatedTaxPayments: 0,
    refund: 500,
    deductionBreakdown: {
      standardDeduction: 15000,
      itemizedDeduction: 0,
      usedStandardDeduction: true,
    },
    creditBreakdown: { nonRefundableCredits: 0, refundableCredits: 0 },
    marginalTaxRate: 10,
    effectiveTaxRate: 5,
    ...overrides,
  };
}

/** Income above every Schedule SP tier, so forgiveness is 0. */
export const paInputHighIncome: PennsylvaniaSpecificInput = {
  compensationIncome: 30000,
  paWithholding: 1000,
  paResidentCredit: 0,
  taxForgivenessEligibilityIncomeDollars: 30000,
  taxForgivenessFilingCategory: 'unmarried_separated_deceased',
  taxForgivenessDependentChildren: 0,
};
