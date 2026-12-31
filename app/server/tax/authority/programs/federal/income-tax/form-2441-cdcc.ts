/**
 * IRS Form 2441 — Child and Dependent Care Expenses (nonrefundable credit -> Schedule 3, line 2).
 *
 * Statutory authority: 26 U.S.C. § 21 (unindexed constants):
 *   - Maximum qualifying expenses: $3,000 for 1 qualifying person, $6,000 for 2 or more.
 *   - Earned-income cap: lesser of taxpayer's and (on MFJ) spouse's earned income.
 *   - Applicable percentage: 35% reduced by 1 percentage point for each $2,000 (or fraction)
 *     of AGI above $15,000, down to a minimum of 20% above $43,000.
 */

export type Form2441FilingStatus =
  | 'single'
  | 'married_joint'
  | 'married_separate'
  | 'head_of_household';

export interface Form2441Input {
  filingStatus: Form2441FilingStatus;
  agiDollars: number;
  qualifyingExpensesDollars: number;
  /** Number of qualifying children/dependents. Defaults to 1 when expenses > 0. */
  qualifyingPersonsCount?: number;
  taxpayerEarnedIncomeDollars: number;
  spouseEarnedIncomeDollars?: number;
  /** Excluded dependent care benefits from W-2 Box 10 (whole dollars). */
  employerDependentCareBenefitsDollars?: number;
}

export interface Form2441Result {
  cappedExpensesDollars: number;
  creditRatePercent: number;
  nonrefundableCreditBeforeLimitDollars: number;
  checks: string[];
}

const ONE_PERSON_LIMIT_DOLLARS = 3_000;
const TWO_OR_MORE_LIMIT_DOLLARS = 6_000;
const RATE_START_AGI_DOLLARS = 15_000;
const RATE_STEP_AGI_DOLLARS = 2_000;
const MAX_RATE_PERCENT = 35;
const MIN_RATE_PERCENT = 20;

const roundDollars = (value: number): number =>
  Math.floor(Number((value + 0.5).toFixed(6)));

export function calculateForm2441Credit(input: Form2441Input): Form2441Result {
  const expenses = Math.max(0, Math.floor(input.qualifyingExpensesDollars));
  const persons = Math.max(0, Math.floor(input.qualifyingPersonsCount ?? (expenses > 0 ? 1 : 0)));
  if (expenses === 0 || persons === 0) {
    return {
      cappedExpensesDollars: 0,
      creditRatePercent: 0,
      nonrefundableCreditBeforeLimitDollars: 0,
      checks: [],
    };
  }

  if (input.filingStatus === 'married_separate') {
    return {
      cappedExpensesDollars: 0,
      creditRatePercent: 0,
      nonrefundableCreditBeforeLimitDollars: 0,
      checks: [
        'Form 2441: married filing separately filers generally cannot claim the child and dependent care credit unless meeting the lived-apart exception.',
      ],
    };
  }

  const statutoryLimit = persons >= 2 ? TWO_OR_MORE_LIMIT_DOLLARS : ONE_PERSON_LIMIT_DOLLARS;
  const employerBenefits = Math.max(0, Math.floor(input.employerDependentCareBenefitsDollars ?? 0));
  const remainingLimit = Math.max(0, statutoryLimit - employerBenefits);

  const taxpayerEarned = Math.max(0, Math.floor(input.taxpayerEarnedIncomeDollars));
  const earnedCap =
    input.filingStatus === 'married_joint'
      ? Math.min(taxpayerEarned, Math.max(0, Math.floor(input.spouseEarnedIncomeDollars ?? 0)))
      : taxpayerEarned;

  const cappedExpensesDollars = Math.min(expenses, remainingLimit, earnedCap);
  const agi = Math.max(0, input.agiDollars);
  const steps = agi > RATE_START_AGI_DOLLARS ? Math.ceil((agi - RATE_START_AGI_DOLLARS) / RATE_STEP_AGI_DOLLARS) : 0;
  const creditRatePercent = Math.max(MIN_RATE_PERCENT, MAX_RATE_PERCENT - steps);
  const nonrefundableCreditBeforeLimitDollars = roundDollars(
    (cappedExpensesDollars * creditRatePercent) / 100,
  );

  const checks: string[] = [];
  if (input.filingStatus === 'married_joint' && input.spouseEarnedIncomeDollars === undefined) {
    checks.push(
      'Form 2441: on a joint return, the credit is limited by the lower-earning spouse. Enter spouse earned income if the spouse worked or was a full-time student.',
    );
  }

  return {
    cappedExpensesDollars,
    creditRatePercent,
    nonrefundableCreditBeforeLimitDollars,
    checks,
  };
}
