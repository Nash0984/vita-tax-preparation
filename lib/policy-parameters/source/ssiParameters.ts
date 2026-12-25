/** Focused ssiParameters policy authority; public exports are preserved by index.ts. */
import {getFederalPolicyValue} from './parameterAuthority';
import {ManualReviewRequiredError} from './parameterModel';

export function getFederalSsiBenefitRate(
  isCouple: boolean,
  asOfDate: string,
): number {
  const key = isCouple
    ? 'ssi.federal_benefit_rate.couple'
    : 'ssi.federal_benefit_rate.individual';
  const value = getFederalPolicyValue<number>(
    key,
    'US',
    asOfDate,
    'USD per month',
  );
  if (!Number.isFinite(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSsiResourceLimit(
  isCouple: boolean,
  asOfDate: string,
): number {
  const limits = getFederalPolicyValue<{
    individual: number;
    couple: number;
  }>('ssi.resource_limits', 'US', asOfDate, 'USD');
  const value = isCouple ? limits.couple : limits.individual;
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {
        key: 'ssi.resource_limits',
        jurisdictionCode: 'US',
        asOfDate,
      },
      'invalid',
    );
  }
  return value;
}

export function getFederalSsiIncomeExclusion(
  kind: 'earned' | 'general',
  asOfDate: string,
): number {
  const key =
    kind === 'earned'
      ? 'ssi.earned_income_exclusion'
      : 'ssi.general_income_exclusion';
  const value = getFederalPolicyValue<number>(
    key,
    'US',
    asOfDate,
    'USD per month',
  );
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSsiStudentEarnedIncomeExclusion(asOfDate: string): {
  monthly: number;
  annual: number;
} {
  const key = 'ssi.student_earned_income_exclusion';
  const value = getFederalPolicyValue<{monthly: number; annual: number}>(
    key,
    'US',
    asOfDate,
    'USD per month and calendar year',
  );
  if (
    !Number.isFinite(value.monthly) ||
    value.monthly <= 0 ||
    !Number.isFinite(value.annual) ||
    value.annual <= 0
  ) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate},
      'invalid',
    );
  }
  return value;
}
