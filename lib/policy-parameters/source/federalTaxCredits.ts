/** Focused federalTaxCredits policy authority; public exports are preserved by index.ts. */
import {
  getIncomeTaxPolicyValue,
  incomeTaxPolicyDocument,
} from './parameterAuthority';
import {
  ManualReviewRequiredError,
  resolvePolicyParameter,
} from './parameterModel';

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

export interface FederalRefundableCtcEarnedIncomeParameters {
  /** Earned income below this amount adds nothing to the refundable credit. Dollars. */
  earnedIncomeThreshold: number;
  /** Share of earned income above the threshold that limits the refundable credit. */
  rate: number;
  /** With this many qualifying children or more, Credit Limit Worksheet B applies instead. */
  alternativeTestMinimumChildren: number;
  /** 'unverified' until a person has compared the stored quotes with the IRS page. */
  reviewStatus: 'unverified' | 'verified';
  sourceUrl: string;
}

/**
 * IRC 24(d) earned-income limit on the refundable child tax credit,
 * from the Schedule 8812 instructions for the tax year.
 */
export function getFederalRefundableCtcEarnedIncomeParameters(
  taxYear: number,
): FederalRefundableCtcEarnedIncomeParameters {
  const key = `federal.income_tax.ctc.refundable_earned_income.${taxYear}`;
  const lookup = {key, jurisdictionCode: 'US', asOfDate: `${taxYear}-12-31`};
  const record = resolvePolicyParameter(
    incomeTaxPolicyDocument.parameters,
    lookup,
    incomeTaxPolicyDocument.jurisdictionAliases,
  );
  const value = record.value as Partial<
    Pick<
      FederalRefundableCtcEarnedIncomeParameters,
      'earnedIncomeThreshold' | 'rate' | 'alternativeTestMinimumChildren'
    >
  >;
  const reviewStatus = record.sourceEvidence?.reviewStatus;
  if (
    record.unit !== 'USD threshold and rate per tax year' ||
    !Number.isFinite(value.earnedIncomeThreshold) ||
    (value.earnedIncomeThreshold as number) < 0 ||
    !Number.isFinite(value.rate) ||
    (value.rate as number) <= 0 ||
    (value.rate as number) > 1 ||
    !Number.isInteger(value.alternativeTestMinimumChildren) ||
    (value.alternativeTestMinimumChildren as number) < 1 ||
    !record.sourceEvidence ||
    (reviewStatus !== 'unverified' && reviewStatus !== 'verified')
  ) {
    throw new ManualReviewRequiredError(lookup, 'invalid');
  }
  return {
    earnedIncomeThreshold: value.earnedIncomeThreshold as number,
    rate: value.rate as number,
    alternativeTestMinimumChildren: value.alternativeTestMinimumChildren as number,
    reviewStatus,
    sourceUrl: record.sourceUrl,
  };
}

/** IRC 24(h)(4): the nonrefundable credit for a dependent who is not a child for the child tax credit. */
export function getFederalOtherDependentCredit(taxYear: number): number {
  const key = `federal.income_tax.ctc.other_dependent_credit.${taxYear}`;
  const value = getIncomeTaxPolicyValue<number>(key, 'US', taxYear, 'USD per dependent');
  if (!Number.isFinite(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate: `${taxYear}-12-31`},
      'invalid',
    );
  }
  return value;
}

export interface FederalAmericanOpportunityCreditParameters extends Record<string, unknown> {
  maximumQualifiedExpensesPerStudentDollars: number;
  firstExpenseBandDollars: number;
  firstBandCreditPercent: number;
  remainingBandCreditPercent: number;
  maximumCreditPerStudentDollars: number;
  refundableCreditPercent: number;
}

export function getFederalAmericanOpportunityCreditParameters(
  taxYear: number,
): FederalAmericanOpportunityCreditParameters {
  const key = `federal.income_tax.aotc.${taxYear}`;
  const value = getIncomeTaxPolicyValue<FederalAmericanOpportunityCreditParameters>(
    key,
    'US',
    taxYear,
    'USD and percent per tax year',
  );
  const amounts = [
    value.maximumQualifiedExpensesPerStudentDollars,
    value.firstExpenseBandDollars,
    value.firstBandCreditPercent,
    value.remainingBandCreditPercent,
    value.maximumCreditPerStudentDollars,
    value.refundableCreditPercent,
  ];
  if (
    amounts.some(amount => !Number.isFinite(amount) || amount <= 0) ||
    value.firstExpenseBandDollars > value.maximumQualifiedExpensesPerStudentDollars ||
    value.refundableCreditPercent > 100
  ) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'US', asOfDate: `${taxYear}-12-31`},
      'invalid',
    );
  }
  return value;
}
