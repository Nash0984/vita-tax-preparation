/** Focused stateIncomeTax policy authority; public exports are preserved by index.ts. */
import {z} from 'zod';
import {getIncomeTaxPolicyValue} from './parameterAuthority';
import {ManualReviewRequiredError} from './parameterModel';
import type {IncomeTaxBracketParameter} from './federalIncomeTax';

/** Maryland Form 502 worksheet rates; refundable and nonrefundable are distinct. */
export function getMarylandEitcParameters(taxYear: number): {
  stateNonrefundableRate: number;
  stateRefundableRate: number;
  unmarriedChildlessRate: number;
  localRateMultiplier: number;
} {
  const key = `maryland.income_tax.resident_worksheets.${taxYear}`;
  const worksheet = getIncomeTaxPolicyValue<Record<string, unknown>>(
    key,
    'MD',
    taxYear,
    'USD thresholds and decimal rates',
  );
  const result = z
    .object({
      stateNonrefundableRate: z.number().min(0).max(1),
      stateRefundableRate: z.number().min(0).max(1),
      unmarriedChildlessRate: z.number().min(0).max(1),
      localRateMultiplier: z.number().finite().nonnegative(),
    })
    .strict()
    .safeParse(worksheet.eitc);
  if (!result.success) {
    throw new ManualReviewRequiredError(
      {key, jurisdictionCode: 'MD', asOfDate: `${taxYear}-12-31`},
      'invalid',
    );
  }
  return {
    stateNonrefundableRate: result.data.stateNonrefundableRate,
    stateRefundableRate: result.data.stateRefundableRate,
    unmarriedChildlessRate: result.data.unmarriedChildlessRate,
    localRateMultiplier: result.data.localRateMultiplier,
  };
}

export function getCaliforniaEitcIncomeLimitExclusiveCents(
  credit: 'caleitc' | 'yctc',
  taxYear: number,
): number {
  const key = `california.income_tax.${credit}_income_limit_exclusive_cents.${taxYear}`;
  const value = getIncomeTaxPolicyValue<number>(
    key,
    'CA',
    taxYear,
    'USD cents',
  );
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ManualReviewRequiredError(
      {
        key,
        jurisdictionCode: 'CA',
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return value;
}

export function getStateIncomeTaxBrackets(
  jurisdictionCode: string,
  taxYear: number,
  filingStatus: string,
): IncomeTaxBracketParameter[] {
  const tables = getIncomeTaxPolicyValue<
    Record<string, IncomeTaxBracketParameter[]>
  >(
    `${jurisdictionCode.toLowerCase()}.income_tax.brackets.${taxYear}`,
    jurisdictionCode,
    taxYear,
    'USD taxable income and marginal rate',
  );
  const brackets = tables[filingStatus];
  if (
    !Array.isArray(brackets) ||
    brackets.length === 0 ||
    brackets.at(-1)?.upperLimit !== null ||
    brackets.some(
      (bracket, index) =>
        !Number.isFinite(bracket.rate) ||
        bracket.rate < 0 ||
        bracket.rate > 1 ||
        (bracket.upperLimit !== null &&
          (!Number.isFinite(bracket.upperLimit) ||
            bracket.upperLimit <= 0 ||
            (index > 0 &&
              bracket.upperLimit <=
                (brackets[index - 1]?.upperLimit ?? Infinity)))),
    )
  ) {
    throw new ManualReviewRequiredError(
      {
        key: `${jurisdictionCode.toLowerCase()}.income_tax.brackets.${taxYear}`,
        jurisdictionCode,
        asOfDate: `${taxYear}-12-31`,
      },
      'invalid',
    );
  }
  return brackets;
}
