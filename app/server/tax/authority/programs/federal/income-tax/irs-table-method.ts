/**
 * The two IRS lookup tables, computed the way the IRS builds them.
 *
 * Each table lists income in bands. The amount printed for a band is the tax or
 * credit at the middle of the band, rounded to the nearest dollar. The tests
 * compare every row of the published 2026 Tax Table and 2026 EIC Table
 * (IRS Publication 1040 (2026), dated Aug 28, 2026) with these functions.
 *
 * All amounts are whole dollars. The arithmetic is done in whole numbers so no
 * floating point rounding can move a result by a dollar.
 */
import type {
  FederalEitcParameters,
  IncomeTaxBracketParameter,
} from '@workspace/policy-parameters';

/** At and above this taxable income the IRS uses the Tax Computation Worksheet. */
export const TAX_TABLE_UPPER_LIMIT = 100_000;

/** Rates have at most four decimals, for example 0.0765 and 0.2106. */
const RATE_SCALE = 10_000;
/** Middle points can end in one half, so incomes are held in half dollars. */
const HALF_DOLLARS = 2;
const SCALE = RATE_SCALE * HALF_DOLLARS;

const EIC_BAND_WIDTH = 50;
/** Below $3,000 the Tax Table bands are $25 wide, with three short bands at the start. */
const FIRST_TAX_BANDS: ReadonlyArray<readonly [number, number]> = [[0, 5], [5, 15], [15, 25]];
const NARROW_TAX_BAND_WIDTH = 25;
const NARROW_TAX_BANDS_END = 3_000;
const WIDE_TAX_BAND_WIDTH = 50;

function assertWholeDollars(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a whole number of dollars, zero or more.`);
  }
}

const scaledRate = (rate: number): number => Math.round(rate * RATE_SCALE);

/** Rounds a scaled amount to the nearest dollar, one half up. */
const toDollars = (scaled: number): number => Math.floor((scaled + SCALE / 2) / SCALE);

/** Tax on an income held in half dollars, scaled by SCALE. */
function scaledTax(halfDollars: number, brackets: readonly IncomeTaxBracketParameter[]): number {
  let tax = 0;
  let lower = 0;
  for (const bracket of brackets) {
    if (halfDollars <= lower) break;
    const upper = bracket.upperLimit === null ? Infinity : bracket.upperLimit * HALF_DOLLARS;
    tax += (Math.min(halfDollars, upper) - lower) * scaledRate(bracket.rate);
    lower = upper;
  }
  return tax;
}

function taxTableBand(taxableIncome: number): readonly [number, number] {
  const first = FIRST_TAX_BANDS.find(([from, to]) => taxableIncome >= from && taxableIncome < to);
  if (first) return first;
  const width = taxableIncome < NARROW_TAX_BANDS_END ? NARROW_TAX_BAND_WIDTH : WIDE_TAX_BAND_WIDTH;
  const from = Math.floor(taxableIncome / width) * width;
  return [from, from + width];
}

/** Form 1040, line 16, for ordinary income: Tax Table below $100,000, worksheet at and above it. */
export function regularIncomeTax(
  taxableIncome: number,
  brackets: readonly IncomeTaxBracketParameter[],
): number {
  assertWholeDollars(taxableIncome, 'Taxable income');
  if (taxableIncome >= TAX_TABLE_UPPER_LIMIT) {
    return toDollars(scaledTax(taxableIncome * HALF_DOLLARS, brackets));
  }
  const [from, to] = taxTableBand(taxableIncome);
  // The first band, $0 to $5, is printed as zero tax.
  if (from === 0) return 0;
  return toDollars(scaledTax(from + to, brackets));
}

/**
 * The EIC Table amount for one income. A band that holds the income where the
 * credit reaches its maximum, or where it starts to fall, is printed as the
 * maximum. When it starts to fall exactly where a band begins, as at $23,350 in
 * 2025, that band is figured at its middle. The last band ends at the income
 * where the credit is gone.
 */
export function earnedIncomeCreditTableAmount(
  income: number,
  parameters: FederalEitcParameters,
  range: 'joint' | 'other',
): number {
  assertWholeDollars(income, 'Income');
  const creditEnds = parameters.phaseOutEnd[range];
  if (income < 1 || income >= creditEnds) return 0;
  const from = Math.floor(income / EIC_BAND_WIDTH) * EIC_BAND_WIDTH;
  const to = Math.min(from + EIC_BAND_WIDTH, creditEnds);
  const phaseOutStart = parameters.phaseOutStart[range];
  const { earnedIncomeLimit } = parameters;
  const reachesMaximum = earnedIncomeLimit >= from && earnedIncomeLimit < to;
  const startsToFall = phaseOutStart > from && phaseOutStart < to;
  if (reachesMaximum || startsToFall) return parameters.maxCredit;

  const middle = from + to; // half dollars
  if (middle < parameters.earnedIncomeLimit * HALF_DOLLARS) {
    return toDollars(middle * scaledRate(parameters.phaseInRate));
  }
  const over = Math.max(0, middle - phaseOutStart * HALF_DOLLARS);
  return Math.max(
    0,
    toDollars(parameters.maxCredit * SCALE - over * scaledRate(parameters.phaseOutRate)),
  );
}
