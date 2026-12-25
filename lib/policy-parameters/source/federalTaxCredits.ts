/** Focused federalTaxCredits policy authority; public exports are preserved by index.ts. */
import {getIncomeTaxPolicyValue} from './parameterAuthority';
import {ManualReviewRequiredError} from './parameterModel';

export interface FederalChildTaxCreditParameters extends Record<
  string,
  unknown
> {
  perChild: number;
  refundablePerChild: number;
  qualifyingChildAgeExclusive: number;
  phaseoutStart: {joint: number; other: number};
  phaseoutIncrement: number;
  reductionPerIncrement: number;
}

export interface FederalEitcParameters {
  earnedIncomeLimit: number;
  maxCredit: number;
  phaseInRate: number;
  phaseOutRate: number;
  phaseOutStart: {joint: number; other: number};
  phaseOutEnd: {joint: number; other: number};
}

export function getFederalChildTaxCreditParameters(
  taxYear: number,
): FederalChildTaxCreditParameters {
  const value = getIncomeTaxPolicyValue<FederalChildTaxCreditParameters>(
    `federal.income_tax.ctc.${taxYear}`,
    'US',
    taxYear,
    'USD per tax year',
  );
  if (
    !Number.isFinite(value.perChild) ||
    value.perChild <= 0 ||
    !Number.isFinite(value.refundablePerChild) ||
    value.refundablePerChild < 0 ||
    value.refundablePerChild > value.perChild ||
    !Number.isInteger(value.qualifyingChildAgeExclusive) ||
    value.qualifyingChildAgeExclusive <= 0 ||
    !Number.isFinite(value.phaseoutStart?.joint) ||
    !Number.isFinite(value.phaseoutStart?.other) ||
    !Number.isFinite(value.phaseoutIncrement) ||
    value.phaseoutIncrement <= 0 ||
    !Number.isFinite(value.reductionPerIncrement) ||
    value.reductionPerIncrement < 0
  ) {
    throw new ManualReviewRequiredError(
      {
        key: `federal.income_tax.ctc.${taxYear}`,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return value;
}

export function getFederalEitcParameters(
  taxYear: number,
): Record<number, FederalEitcParameters> {
  const values = getIncomeTaxPolicyValue<Record<number, FederalEitcParameters>>(
    `federal.income_tax.eitc.${taxYear}`,
    'US',
    taxYear,
    'USD per tax year',
  );
  for (const childCount of [0, 1, 2, 3]) {
    const value = values[childCount];
    if (
      !value ||
      !Number.isFinite(value.earnedIncomeLimit) ||
      value.earnedIncomeLimit < 0 ||
      !Number.isFinite(value.maxCredit) ||
      value.maxCredit < 0 ||
      !Number.isFinite(value.phaseInRate) ||
      value.phaseInRate < 0 ||
      value.phaseInRate > 1 ||
      !Number.isFinite(value.phaseOutRate) ||
      value.phaseOutRate < 0 ||
      value.phaseOutRate > 1 ||
      !Number.isFinite(value.phaseOutStart?.joint) ||
      !Number.isFinite(value.phaseOutStart?.other) ||
      !Number.isFinite(value.phaseOutEnd?.joint) ||
      !Number.isFinite(value.phaseOutEnd?.other) ||
      value.phaseOutStart.joint > value.phaseOutEnd.joint ||
      value.phaseOutStart.other > value.phaseOutEnd.other
    ) {
      throw new ManualReviewRequiredError(
        {
          key: `federal.income_tax.eitc.${taxYear}`,
          jurisdictionCode: 'US',
          asOfDate: `${taxYear}-12-31`,
        },
        'invalid',
      );
    }
  }
  return values;
}

export function getFederalEducationCreditPhaseoutParameters(taxYear: number): {
  phaseOutStartCents: {joint: number; other: number};
  phaseOutEndCents: {joint: number; other: number};
} {
  const key = `federal.income_tax.education_credit.phaseout.${taxYear}`;
  const value = getIncomeTaxPolicyValue<{
    phaseOutStartCents: {joint: number; other: number};
    phaseOutEndCents: {joint: number; other: number};
  }>(key, 'US', taxYear, 'USD cents by filing-status group');
  const valid =
    value &&
    (['joint', 'other'] as const).every(status => {
      const start = value.phaseOutStartCents?.[status];
      const end = value.phaseOutEndCents?.[status];
      return (
        Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 0 &&
        end > start
      );
    });
  if (!valid) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate: `${taxYear}-12-31`},
      'invalid',
    );
  }
  return value;
}

export function getFederalEitcInvestmentIncomeLimit(taxYear: number): number {
  const value = getIncomeTaxPolicyValue<number>(
    `federal.income_tax.eitc_investment_income_limit.${taxYear}`,
    'US',
    taxYear,
    'USD per tax year',
  );
  if (!Number.isFinite(value) || value < 0) {
    throw new ManualReviewRequiredError(
      {
        key: `federal.income_tax.eitc_investment_income_limit.${taxYear}`,
        jurisdictionCode: 'US',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return value;
}
