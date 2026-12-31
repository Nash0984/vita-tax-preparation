/**
 * IRS Form 8962 — Premium Tax Credit (ACA Form 1095-A Reconciliation).
 *
 * Statutory authority: 26 U.S.C. § 36B.
 * Uses prior-year HHS Federal Poverty Level guidelines from `@workspace/policy-parameters`
 * (2024 FPL for TY2025, 2025 FPL for TY2026).
 *
 *   - Net PTC (> 0): Schedule 3, line 9 -> Form 1040, line 31 (refundable credit).
 *   - Excess APTC repayment (< 0): Schedule 2, line 2 -> Form 1040, line 23.
 */
import { getFederalPovertyLevel } from '@workspace/policy-parameters';

export type Form8962FilingStatus =
  | 'single'
  | 'married_joint'
  | 'married_separate'
  | 'head_of_household';

export interface Form8962Input {
  taxYear: 2025 | 2026;
  filingStatus: Form8962FilingStatus;
  householdSize: number;
  /** Modified AGI in whole dollars (Form 8962 line 2a + line 2b). */
  householdIncomeDollars: number;
  /** Two-letter state code; AK and HI use separate HHS FPL tables. */
  stateCode?: string;
  /** Form 1095-A Column A annual total enrollment premiums (whole dollars). */
  enrollmentPremiumDollars: number;
  /** Form 1095-A Column B annual total SLCSP benchmark premiums (whole dollars). */
  slcspPremiumDollars: number;
  /** Form 1095-A Column C annual advance PTC paid (whole dollars). */
  advancePtcDollars: number;
}

export interface Form8962Result {
  fplDollars: number;
  percentOfFpl: number;
  applicableFigurePercent: number;
  annualContributionDollars: number;
  totalPtcDollars: number;
  advancePtcDollars: number;
  /** Positive net PTC (Schedule 3 line 9 -> Form 1040 line 31). */
  netPtcDollars: number;
  /** Positive excess APTC repayment (Schedule 2 line 2 -> Form 1040 line 23). */
  excessAptcRepaymentDollars: number;
  checks: string[];
}

const roundDollars = (value: number): number =>
  Math.floor(Number((value + 0.5).toFixed(6)));

/**
 * 2025 enhanced applicable figure schedule (IRA § 12001 / 26 U.S.C. § 36B(b)(3)(A)(iii)):
 * 0% up to 150% FPL, linear ramps to 8.5% at 400%+ FPL.
 */
function applicableFigure2025(fplPct: number): number {
  if (fplPct <= 150) return 0;
  if (fplPct <= 200) return ((fplPct - 150) / 50) * 2;
  if (fplPct <= 250) return 2 + ((fplPct - 200) / 50) * 2;
  if (fplPct <= 300) return 4 + ((fplPct - 250) / 50) * 2;
  if (fplPct <= 400) return 6 + ((fplPct - 300) / 100) * 2.5;
  return 8.5;
}

/**
 * Statutory post-2025 schedule (26 U.S.C. § 36B(b)(3)(A)(i), indexed band approximations).
 * Above 400% FPL returns null (ineligible for PTC).
 */
function applicableFigure2026(fplPct: number): number | null {
  if (fplPct > 400) return null;
  if (fplPct < 133) return 2.1;
  if (fplPct < 150) return 3.14 + ((fplPct - 133) / 17) * (4.19 - 3.14);
  if (fplPct < 200) return 4.19 + ((fplPct - 150) / 50) * (6.6 - 4.19);
  if (fplPct < 250) return 6.6 + ((fplPct - 200) / 50) * (8.44 - 6.6);
  if (fplPct < 300) return 8.44 + ((fplPct - 250) / 50) * (9.96 - 8.44);
  return 9.96;
}

/**
 * 2025 repayment caps (26 U.S.C. § 36B(f)(2)(B), Rev. Proc. 2024-40).
 * Returns null when uncapped (400%+ FPL).
 */
function repaymentCap2025(fplPct: number, filingStatus: Form8962FilingStatus): number | null {
  const single = filingStatus === 'single';
  if (fplPct < 200) return single ? 375 : 750;
  if (fplPct < 300) return single ? 975 : 1_950;
  if (fplPct < 400) return single ? 1_625 : 3_250;
  return null;
}

export function calculateForm8962Ptc(input: Form8962Input): Form8962Result {
  const enrollment = Math.max(0, Math.floor(input.enrollmentPremiumDollars));
  const slcsp = Math.max(0, Math.floor(input.slcspPremiumDollars));
  const advance = Math.max(0, Math.floor(input.advancePtcDollars));
  if (enrollment === 0 && slcsp === 0 && advance === 0) {
    return {
      fplDollars: 0,
      percentOfFpl: 0,
      applicableFigurePercent: 0,
      annualContributionDollars: 0,
      totalPtcDollars: 0,
      advancePtcDollars: 0,
      netPtcDollars: 0,
      excessAptcRepaymentDollars: 0,
      checks: [],
    };
  }

  const fplScope =
    input.stateCode === 'AK' || input.stateCode === 'HI' ? input.stateCode : 'US';
  const fplAsOf = `${input.taxYear - 1}-06-01`;
  const fplDollars = getFederalPovertyLevel(
    Math.max(1, Math.floor(input.householdSize)),
    fplScope,
    fplAsOf,
  );
  const income = Math.max(0, input.householdIncomeDollars);
  const percentOfFpl = Math.floor((income / fplDollars) * 100);
  const checks: string[] = [];

  if (input.filingStatus === 'married_separate') {
    checks.push(
      'Form 8962: married filing separately filers generally cannot claim the Premium Tax Credit unless an exception applies.',
    );
    return {
      fplDollars,
      percentOfFpl,
      applicableFigurePercent: 0,
      annualContributionDollars: 0,
      totalPtcDollars: 0,
      advancePtcDollars: advance,
      netPtcDollars: 0,
      excessAptcRepaymentDollars: advance,
      checks,
    };
  }

  const fig =
    input.taxYear === 2025
      ? applicableFigure2025(percentOfFpl)
      : applicableFigure2026(percentOfFpl);

  if (fig === null) {
    checks.push(
      'Form 8962: household income exceeds 400% of FPL for 2026, so advance PTC must be reconciled. Verify current IRS Form 8962 instructions.',
    );
    return {
      fplDollars,
      percentOfFpl,
      applicableFigurePercent: 0,
      annualContributionDollars: income,
      totalPtcDollars: 0,
      advancePtcDollars: advance,
      netPtcDollars: 0,
      excessAptcRepaymentDollars: advance,
      checks,
    };
  }

  const annualContributionDollars = roundDollars((income * fig) / 100);
  const maxPtc = Math.max(0, slcsp - annualContributionDollars);
  const totalPtcDollars = Math.min(enrollment, maxPtc);
  const diff = totalPtcDollars - advance;

  if (diff >= 0) {
    return {
      fplDollars,
      percentOfFpl,
      applicableFigurePercent: Number(fig.toFixed(2)),
      annualContributionDollars,
      totalPtcDollars,
      advancePtcDollars: advance,
      netPtcDollars: diff,
      excessAptcRepaymentDollars: 0,
      checks,
    };
  }

  const rawRepayment = -diff;
  const cap =
    input.taxYear === 2025 ? repaymentCap2025(percentOfFpl, input.filingStatus) : null;
  const excessAptcRepaymentDollars = cap === null ? rawRepayment : Math.min(rawRepayment, cap);

  return {
    fplDollars,
    percentOfFpl,
    applicableFigurePercent: Number(fig.toFixed(2)),
    annualContributionDollars,
    totalPtcDollars,
    advancePtcDollars: advance,
    netPtcDollars: 0,
    excessAptcRepaymentDollars,
    checks,
  };
}
