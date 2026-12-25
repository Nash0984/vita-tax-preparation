/** Focused summerEbtParameters policy authority; public exports are preserved by index.ts. */
import {getFederalPolicyValue} from './parameterAuthority';
import {ManualReviewRequiredError} from './parameterModel';

export function getFederalSummerEbtBenefit(
  jurisdictionCode: string,
  asOfDate: string,
): number {
  const key = 'sebt.total_summer_benefit';
  const value = getFederalPolicyValue<number>(
    key,
    jurisdictionCode,
    asOfDate,
    'USD per eligible child per summer',
  );
  if (!Number.isFinite(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode, asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSummerEbtIncomeLimitPercent(
  asOfDate: string,
): number {
  const key = 'sebt.income_limit_percent_fpl';
  const value = getFederalPolicyValue<number>(key, 'US', asOfDate, 'percent');
  if (!Number.isFinite(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate},
      'invalid',
    );
  }
  return value;
}

export function getFederalSummerEbtBenefitMonths(asOfDate: string): number {
  const key = 'sebt.benefit_months';
  const value = getFederalPolicyValue<number>(
    key,
    'US',
    asOfDate,
    'months per summer',
  );
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate},
      'invalid',
    );
  }
  return value;
}
