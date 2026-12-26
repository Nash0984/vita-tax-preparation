/**
 * Federal earned income credit from the published parameters.
 *
 * For 2025 and 2026 it gives the IRS EIC Table amount. For 2024 this is the
 * formula form of IRC section 32 with whole-dollar rounding. It is a reference
 * and estimate. A filed return uses the IRS EIC Table (Form 1040 instructions),
 * which can differ by a few dollars. Amounts are dollars, as the policy
 * parameters store them.
 */
import { earnedIncomeCreditTableAmount } from '../../tax/authority/programs/federal/income-tax/irs-table-method';
import { isForm1040LineYear } from '../../tax/authority/programs/federal/income-tax/form-1040-line-by-line';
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

/** True when the credit is the IRS EIC Table amount. Earlier years use the formula. */
export const usesEicTable = (taxYear: number): boolean => isForm1040LineYear(taxYear);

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
  if (usesEicTable(input.taxYear)) {
    const earned = Math.round(input.earnedIncome);
    const agi = Math.round(input.adjustedGrossIncome);
    const fromEarnings = earnedIncomeCreditTableAmount(earned, row, range);
    if (agi < row.phaseOutStart[range]) return { credit: fromEarnings, reason: 'credit' };
    return { credit: Math.min(fromEarnings, earnedIncomeCreditTableAmount(agi, row, range)), reason: 'credit' };
  }
  return { credit, reason: 'credit' };
}
