/**
 * IRS Schedule 1 (Form 1040), Part II — Adjustments to Income (Form 1040 line 10).
 *
 * Covers core VITA / Direct File adjustments:
 *   - Line 11: Educator expenses (26 U.S.C. § 62(a)(2)(D))
 *   - Line 13: Health savings account deduction (Form 8889, 26 U.S.C. § 223)
 *   - Line 15: Deductible part of self-employment tax (Schedule SE)
 *   - Line 20: IRA deduction (26 U.S.C. § 219)
 *   - Line 21: Student loan interest deduction (26 U.S.C. § 221)
 */
import { calculateForm8889Hsa, type HsaCoverageType } from './form-8889-hsa';

export type Schedule1FilingStatus =
  | 'single'
  | 'married_joint'
  | 'married_separate'
  | 'head_of_household';

export interface Schedule1AdjustmentsInput {
  taxYear: 2025 | 2026;
  filingStatus: Schedule1FilingStatus;
  taxpayerAge: number;
  spouseAge?: number;
  /** Earned compensation available to support Traditional IRA deductions (whole dollars). */
  earnedIncomeDollars: number;
  /** Modified AGI before student loan interest deduction (whole dollars). */
  modifiedAgiBeforeStudentLoanDollars: number;
  /** Schedule 1 line 11 educator expenses paid (whole dollars). */
  educatorExpensesDollars?: number;
  /** Number of qualifying educators (1 or 2 on MFJ). Defaults to 1. */
  educatorCount?: 0 | 1 | 2;
  /** Schedule 1 line 13 HSA inputs (Form 8889). */
  hsaCoverageType?: HsaCoverageType;
  hsaContributionsDollars?: number;
  employerHsaContributionsDollars?: number;
  /** Schedule 1 line 15 deductible half of SE tax (whole dollars). */
  selfEmploymentTaxDeductionDollars: number;
  /** Schedule 1 line 20 Traditional IRA contributions (whole dollars). */
  traditionalIraContributionsDollars?: number;
  /** Whether taxpayer (or spouse on MFJ) is covered by a workplace retirement plan. */
  taxpayerCoveredByWorkplacePlan?: boolean;
  spouseCoveredByWorkplacePlan?: boolean;
  /** Schedule 1 line 21 Student loan interest paid (whole dollars). */
  studentLoanInterestPaidDollars?: number;
}

export interface Schedule1AdjustmentsResult {
  educatorExpenses: number;
  hsaDeduction: number;
  selfEmploymentTaxDeduction: number;
  iraDeduction: number;
  studentLoanInterestDeduction: number;
  totalAdjustments: number;
  checks: string[];
}

const EDUCATOR_LIMIT_PER_PERSON: Readonly<Record<2025 | 2026, number>> = {
  2025: 300,
  2026: 350,
};

const IRA_BASE_LIMIT: Readonly<Record<2025 | 2026, number>> = {
  2025: 7_000,
  2026: 7_500,
};

const IRA_CATCH_UP_LIMIT: Readonly<Record<2025 | 2026, number>> = {
  2025: 1_000,
  2026: 1_100,
};

const IRA_CATCH_UP_AGE = 50;

const IRA_COVERED_PHASEOUT: Readonly<
  Record<2025 | 2026, { joint: [number, number]; other: [number, number] }>
> = {
  2025: { joint: [126_000, 146_000], other: [79_000, 89_000] },
  2026: { joint: [129_000, 149_000], other: [81_000, 91_000] },
};

/** 26 U.S.C. § 221 statutory cap on student loan interest deduction. */
const STUDENT_LOAN_INTEREST_MAX_DOLLARS = 2_500;
const STUDENT_LOAN_PHASEOUT: Readonly<
  Record<2025 | 2026, { joint: [number, number]; other: [number, number] }>
> = {
  2025: { joint: [170_000, 200_000], other: [85_000, 100_000] },
  2026: { joint: [175_000, 205_000], other: [85_000, 100_000] },
};

const roundDollars = (value: number): number =>
  Math.floor(Number((value + 0.5).toFixed(6)));

/**
 * Pub. 590-A, Worksheet 1-2: the limit falls in a straight line across the
 * phaseout range, rounded up to the next $10 (line 4 of the 2025 worksheet; its
 * Example 1 shows $6,825 unrounded), and is at least $200 while any deduction
 * is left.
 */
export function reducedIraLimit(capDollars: number, magiDollars: number, [start, end]: readonly [number, number]): number {
  if (magiDollars <= start) return capDollars;
  if (magiDollars >= end) return 0;
  const limit = Math.ceil(((capDollars * (end - magiDollars)) / (end - start)) / 10 - 1e-9) * 10;
  return Math.min(capDollars, Math.max(200, limit));
}

export function calculateSchedule1Adjustments(
  input: Schedule1AdjustmentsInput,
): Schedule1AdjustmentsResult {
  const checks: string[] = [];
  const joint = input.filingStatus === 'married_joint';
  // Schedule 1 line 11: each eligible educator up to the limit. On a joint
  // return with no count given, both spouses may be educators, so the joint
  // limit applies and the preparer confirms it.
  const maxEducators =
    input.educatorCount === 0 ? 0 : joint ? (input.educatorCount === 1 ? 1 : 2) : 1;
  const educatorLimit = EDUCATOR_LIMIT_PER_PERSON[input.taxYear];
  const educatorExpenses = Math.min(
    Math.max(0, Math.floor(input.educatorExpensesDollars ?? 0)),
    educatorLimit * maxEducators,
  );
  if (joint && input.educatorCount === undefined && educatorExpenses > educatorLimit) {
    checks.push(
      `Educator expenses: more than $${educatorLimit} is allowed only if both spouses are eligible educators, and no more than $${educatorLimit} each. Confirm both are.`,
    );
  }

  const hsa = calculateForm8889Hsa({
    taxYear: input.taxYear,
    coverageType: input.hsaCoverageType ?? 'none',
    accountHolderAge: input.taxpayerAge,
    taxpayerContributionsDollars: input.hsaContributionsDollars ?? 0,
    employerContributionsDollars: input.employerHsaContributionsDollars ?? 0,
  });
  if (hsa.excessEmployerOrContributionDollars > 0) {
    checks.push(
      `Form 8889 HSA: total contributions exceed the annual limit by $${hsa.excessEmployerOrContributionDollars}. Check Form 5329 for excess contributions.`,
    );
  }

  const selfEmploymentTaxDeduction = Math.max(
    0,
    Math.floor(input.selfEmploymentTaxDeductionDollars),
  );

  const rawIra = Math.max(0, Math.floor(input.traditionalIraContributionsDollars ?? 0));
  let iraDeduction = 0;
  if (rawIra > 0) {
    const base = IRA_BASE_LIMIT[input.taxYear];
    const catchUp = IRA_CATCH_UP_LIMIT[input.taxYear];
    const taxpayerCap = base + (input.taxpayerAge >= IRA_CATCH_UP_AGE ? catchUp : 0);
    const spouseCap =
      joint && input.spouseAge !== undefined
        ? base + (input.spouseAge >= IRA_CATCH_UP_AGE ? catchUp : 0)
        : 0;
    const earnedCap = Math.max(0, Math.floor(input.earnedIncomeDollars));
    const allowedBeforePhaseout = Math.min(rawIra, taxpayerCap + spouseCap, earnedCap);
    const coverageKnown =
      input.taxpayerCoveredByWorkplacePlan !== undefined &&
      (!joint || input.spouseCoveredByWorkplacePlan !== undefined);
    // Modified AGI for the IRA deduction (Pub. 590-A, Worksheet 1-1).
    const magi = Math.max(
      0,
      input.modifiedAgiBeforeStudentLoanDollars - educatorExpenses - hsa.hsaDeductionDollars,
    );
    if (!coverageKnown) {
      iraDeduction = allowedBeforePhaseout;
      checks.push(
        'Traditional IRA deduction: verify whether either filer was covered by a workplace retirement plan, because MAGI phaseouts apply.',
      );
    } else if (!joint) {
      iraDeduction = input.taxpayerCoveredByWorkplacePlan
        ? Math.min(
            allowedBeforePhaseout,
            reducedIraLimit(
              taxpayerCap,
              magi,
              input.filingStatus === 'married_separate'
                ? [0, 10_000]
                : IRA_COVERED_PHASEOUT[input.taxYear].other,
            ),
          )
        : allowedBeforePhaseout;
    } else {
      // On a joint return each spouse's limit depends on their own coverage
      // (Pub. 590-A, Worksheet 1-2). The contributions come in as one total,
      // so a reduced limit for either spouse goes to the preparer.
      const covered = input.taxpayerCoveredByWorkplacePlan || input.spouseCoveredByWorkplacePlan;
      const lowestStart = covered ? IRA_COVERED_PHASEOUT[input.taxYear].joint[0] : Infinity;
      if (magi <= lowestStart) {
        iraDeduction = allowedBeforePhaseout;
      } else {
        checks.push(
          "Traditional IRA deduction: modified AGI is in a phaseout range. Figure each spouse's limit with Worksheet 1-2 in Publication 590-A.",
        );
      }
    }
  }

  const rawStudentLoan = Math.min(
    Math.max(0, Math.floor(input.studentLoanInterestPaidDollars ?? 0)),
    STUDENT_LOAN_INTEREST_MAX_DOLLARS,
  );
  let studentLoanInterestDeduction = 0;
  if (rawStudentLoan > 0 && input.filingStatus !== 'married_separate') {
    const [phaseStart, phaseEnd] =
      STUDENT_LOAN_PHASEOUT[input.taxYear][joint ? 'joint' : 'other'];
    const magiBeforeStudentLoan = Math.max(
      0,
      input.modifiedAgiBeforeStudentLoanDollars -
        educatorExpenses -
        hsa.hsaDeductionDollars -
        iraDeduction,
    );
    if (magiBeforeStudentLoan <= phaseStart) {
      studentLoanInterestDeduction = rawStudentLoan;
    } else if (magiBeforeStudentLoan < phaseEnd) {
      const reduction = roundDollars(
        (rawStudentLoan * (magiBeforeStudentLoan - phaseStart)) / (phaseEnd - phaseStart),
      );
      studentLoanInterestDeduction = Math.max(0, rawStudentLoan - reduction);
    }
  } else if (rawStudentLoan > 0 && input.filingStatus === 'married_separate') {
    checks.push(
      'Student loan interest deduction: married filing separately filers cannot claim this deduction.',
    );
  }

  const totalAdjustments =
    educatorExpenses +
    hsa.hsaDeductionDollars +
    selfEmploymentTaxDeduction +
    iraDeduction +
    studentLoanInterestDeduction;

  return {
    educatorExpenses,
    hsaDeduction: hsa.hsaDeductionDollars,
    selfEmploymentTaxDeduction,
    iraDeduction,
    studentLoanInterestDeduction,
    totalAdjustments,
    checks,
  };
}
