/**
 * Federal earned income credit from the published parameters.
 *
 * This is the formula form of IRC section 32 with whole-dollar rounding. It is
 * a reference and estimate. A filed return uses the IRS EIC Table (Form 1040
 * instructions), which can differ by a few dollars. Amounts are dollars, as the
 * policy parameters store them.
 */
import {
  getFederalEitcInvestmentIncomeLimit,
  getFederalEitcParameters,
  getIncomeTaxPolicyValue,
  getMarylandEitcParameters,
} from '@workspace/policy-parameters';

export interface EitcRow {
  qualifyingChildren: 0 | 1 | 2 | 3;
  earnedIncomeLimit: number;
  maxCredit: number;
  phaseInRate: number;
  phaseOutRate: number;
  phaseOutStart: { joint: number; other: number };
  phaseOutEnd: { joint: number; other: number };
}

export interface EitcAtlas {
  taxYear: number;
  federal: EitcRow[];
  investmentIncomeLimit: number;
  maryland: ReturnType<typeof getMarylandEitcParameters> | null;
  pennsylvaniaWorkingPennsylvaniansPercent: number | null;
}

const CHILD_COUNTS = [0, 1, 2, 3] as const;

export function buildEitcAtlas(taxYear: number): EitcAtlas {
  const params = getFederalEitcParameters(taxYear);
  const federal = CHILD_COUNTS.map((n) => ({ qualifyingChildren: n, ...params[n]! }));
  // State values are optional context. A missing one is reported as null, not guessed.
  let maryland: EitcAtlas['maryland'] = null;
  try {
    maryland = getMarylandEitcParameters(taxYear);
  } catch {
    maryland = null;
  }
  let pa: number | null = null;
  try {
    pa = getIncomeTaxPolicyValue<number>(
      'pa.working_pennsylvanians_tax_credit.federal_eitc_percent',
      'PA',
      taxYear,
      'percent',
    );
  } catch {
    pa = null;
  }
  return {
    taxYear,
    federal,
    investmentIncomeLimit: getFederalEitcInvestmentIncomeLimit(taxYear),
    maryland,
    pennsylvaniaWorkingPennsylvaniansPercent: pa,
  };
}

export interface EitcInput {
  taxYear: number;
  qualifyingChildren: number;
  /** Married filing jointly uses the joint phase-out range. All other statuses use "other". */
  marriedFilingJointly: boolean;
  earnedIncome: number;
  adjustedGrossIncome: number;
  investmentIncome?: number;
}

export interface EitcResult {
  credit: number;
  reason: 'credit' | 'no_earned_income' | 'investment_income_over_limit' | 'income_over_limit';
}

/** Whole dollars. Phase-out uses the greater of earned income and AGI, as the statute does. */
export function computeFederalEitc(input: EitcInput): EitcResult {
  for (const [name, value] of Object.entries({
    earnedIncome: input.earnedIncome,
    adjustedGrossIncome: input.adjustedGrossIncome,
    investmentIncome: input.investmentIncome ?? 0,
  })) {
    if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  }
  if (!Number.isInteger(input.qualifyingChildren) || input.qualifyingChildren < 0) {
    throw new RangeError('qualifyingChildren must be a non-negative integer');
  }
  const params = getFederalEitcParameters(input.taxYear);
  // Three or more children share one row.
  const row = params[Math.min(input.qualifyingChildren, 3)]!;

  if ((input.investmentIncome ?? 0) > getFederalEitcInvestmentIncomeLimit(input.taxYear)) {
    return { credit: 0, reason: 'investment_income_over_limit' };
  }
  if (input.earnedIncome <= 0) return { credit: 0, reason: 'no_earned_income' };

  const range = input.marriedFilingJointly ? 'joint' : 'other';
  const phaseInCredit = Math.min(row.maxCredit, input.earnedIncome * row.phaseInRate);
  const incomeForPhaseOut = Math.max(input.earnedIncome, input.adjustedGrossIncome);
  const reduction = Math.max(0, incomeForPhaseOut - row.phaseOutStart[range]) * row.phaseOutRate;
  const credit = Math.round(Math.max(0, phaseInCredit - reduction));
  if (incomeForPhaseOut >= row.phaseOutEnd[range]) return { credit: 0, reason: 'income_over_limit' };
  return { credit, reason: 'credit' };
}
