/** Focused snapParameters policy authority; public exports are preserved by index.ts. */
import {getFederalPovertyGuidelineScope} from './federalGuidelineScope';
import {
  ManualReviewRequiredError,
  resolvePolicyParameter,
} from './parameterModel';
import {
  getFederalPolicyValue,
  newYorkSnapPolicyParameters,
} from './parameterAuthority';
import {getFederalPovertyLevel} from './federalPoverty';

export function getNewYorkSnapGrossIncomeLimitPercent(
  jurisdictionCode: 'NY' | 'NYC',
  householdType:
    'elderly_disabled_or_dependent_care' | 'earned_income' | 'other',
  asOfDate: string,
): number {
  const lookup = {
    key: 'snap.bbce.gross_income_limit_percent_fpl_by_household_type',
    jurisdictionCode,
    asOfDate,
  };
  const parameters = resolvePolicyParameter(
    newYorkSnapPolicyParameters,
    lookup,
  );
  if (parameters.unit !== 'percent') {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  const values = parameters.value as Record<string, unknown>;
  const percent = values[householdType];
  if (
    typeof percent !== 'number' ||
    !Number.isFinite(percent) ||
    percent <= 0
  ) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  return percent;
}

export function getFederalSnapMaximumAllotment(
  householdSize: number,
  jurisdictionCode: string,
  asOfDate: string,
): number {
  if (!Number.isSafeInteger(householdSize) || householdSize < 1) {
    throw new RangeError('householdSize must be a positive integer.');
  }
  const allotments = getFederalPolicyValue<{
    householdSizesOneToEight: number[];
    additionalPerson: number;
  }>(
    'snap.maximum_monthly_allotments',
    jurisdictionCode,
    asOfDate,
    'USD per month',
  );
  if (
    allotments.householdSizesOneToEight.length !== 8 ||
    allotments.householdSizesOneToEight.some(
      amount => !Number.isFinite(amount) || amount <= 0,
    ) ||
    !Number.isFinite(allotments.additionalPerson) ||
    allotments.additionalPerson <= 0
  ) {
    throw new ManualReviewRequiredError(
      {
        key: 'snap.maximum_monthly_allotments',
        jurisdictionCode,
        asOfDate,
      },
      'invalid',
    );
  }
  return householdSize <= 8
    ? allotments.householdSizesOneToEight[householdSize - 1]
    : allotments.householdSizesOneToEight[7] +
        (householdSize - 8) * allotments.additionalPerson;
}

export function getFederalSnapStandardDeduction(
  householdSize: number,
  jurisdictionCode: string,
  asOfDate: string,
): number {
  if (!Number.isSafeInteger(householdSize) || householdSize < 1) {
    throw new RangeError('householdSize must be a positive integer.');
  }
  const deductions = getFederalPolicyValue<{
    householdSizesOneToThree: number;
    householdSizeFour: number;
    householdSizeFive: number;
    householdSizeSixAndAbove: number;
  }>('snap.standard_deductions', jurisdictionCode, asOfDate, 'USD per month');
  const amount =
    householdSize <= 3
      ? deductions.householdSizesOneToThree
      : householdSize === 4
        ? deductions.householdSizeFour
        : householdSize === 5
          ? deductions.householdSizeFive
          : deductions.householdSizeSixAndAbove;
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new ManualReviewRequiredError(
      {
        key: 'snap.standard_deductions',
        jurisdictionCode,
        asOfDate,
      },
      'invalid',
    );
  }
  return amount;
}

export function getFederalSnapIncomeLimitPercent(
  limit: 'gross' | 'net',
  jurisdictionCode: string,
  asOfDate: string,
): number {
  const key =
    limit === 'gross'
      ? 'snap.gross_income_limit_percent_fpl'
      : 'snap.net_income_limit_percent_fpl';
  const value = getFederalPolicyValue<number>(
    key,
    jurisdictionCode,
    asOfDate,
    'percent',
  );
  if (!Number.isFinite(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode, asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSnapMonthlyIncomeLimits(
  householdSize: number,
  jurisdictionCode: string,
  asOfDate: string,
): {grossMonthlyDollars: number; netMonthlyDollars: number} {
  if (!Number.isSafeInteger(householdSize) || householdSize < 1) {
    throw new RangeError('householdSize must be a positive integer.');
  }
  const fplJurisdiction = getFederalPovertyGuidelineScope(jurisdictionCode);
  if (!fplJurisdiction) {
    throw new ManualReviewRequiredError(
      {
        key: 'fpl.annual.household_guideline',
        jurisdictionCode,
        asOfDate,
      },
      'missing',
    );
  }
  const annualPovertyLevel = getFederalPovertyLevel(
    householdSize,
    fplJurisdiction,
    asOfDate,
  );
  const grossPercent = getFederalSnapIncomeLimitPercent(
    'gross',
    'US',
    asOfDate,
  );
  const netPercent = getFederalSnapIncomeLimitPercent('net', 'US', asOfDate);
  return {
    grossMonthlyDollars: Math.ceil((annualPovertyLevel * grossPercent) / 1200),
    netMonthlyDollars: Math.ceil((annualPovertyLevel * netPercent) / 1200),
  };
}

export function getFederalSnapScalarAmount(
  key:
    | 'snap.earned_income_deduction_percent'
    | 'snap.excess_shelter_deduction_income_percent'
    | 'snap.maximum_excess_shelter_deduction'
    | 'snap.medical_expense_deduction_minimum'
    | 'snap.minimum_monthly_allotment'
    | 'snap.net_income_allotment_percent',
  jurisdictionCode: string,
  asOfDate: string,
): number {
  const expectedUnit =
    key === 'snap.earned_income_deduction_percent' ||
    key === 'snap.excess_shelter_deduction_income_percent' ||
    key === 'snap.net_income_allotment_percent'
      ? 'percent'
      : 'USD per month';
  const value = getFederalPolicyValue<number>(
    key,
    jurisdictionCode,
    asOfDate,
    expectedUnit,
  );
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode, asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSnapResourceLimit(
  elderlyOrDisabled: boolean,
  jurisdictionCode: string,
  asOfDate: string,
): number {
  const limits = getFederalPolicyValue<{
    standard: number;
    elderlyOrDisabled: number;
  }>('snap.resource_limits', jurisdictionCode, asOfDate, 'USD');
  const value = elderlyOrDisabled ? limits.elderlyOrDisabled : limits.standard;
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {key: 'snap.resource_limits', jurisdictionCode, asOfDate},
      'invalid',
    );
  }
  return value;
}
