/**
 * IRS Form 8889 Part I — Health Savings Accounts (HSA) Deduction.
 *
 * Statutory authority: 26 U.S.C. § 223(b).
 *   - 2025 limits (Rev. Proc. 2024-25): $4,300 self-only, $8,550 family.
 *   - 2026 limits (Rev. Proc. 2025-19): $4,400 self-only, $8,750 family.
 *   - Age 55+ catch-up (26 U.S.C. § 223(b)(3)(B)): $1,000 statutory.
 *   - Employer contributions (W-2 Box 12 Code W) reduce the annual limit dollar-for-dollar.
 */

export type HsaCoverageType = 'none' | 'self_only' | 'family';

export interface Form8889HsaInput {
  taxYear: 2025 | 2026;
  coverageType: HsaCoverageType;
  /** Age of the primary account holder at the end of the tax year. */
  accountHolderAge: number;
  /** Personal after-tax contributions made outside payroll (whole dollars, >= 0). */
  taxpayerContributionsDollars: number;
  /** Employer and pre-tax cafeteria contributions from W-2 Box 12 Code W (whole dollars, >= 0). */
  employerContributionsDollars?: number;
}

export interface Form8889HsaResult {
  coverageType: HsaCoverageType;
  annualLimitDollars: number;
  catchUpDollars: number;
  remainingLimitDollars: number;
  hsaDeductionDollars: number;
  excessEmployerOrContributionDollars: number;
}

const HSA_LIMITS: Readonly<Record<2025 | 2026, { self_only: number; family: number }>> = {
  2025: { self_only: 4_300, family: 8_550 },
  2026: { self_only: 4_400, family: 8_750 },
};

const HSA_CATCH_UP_AGE = 55;
const HSA_CATCH_UP_DOLLARS = 1_000;

export function calculateForm8889Hsa(input: Form8889HsaInput): Form8889HsaResult {
  if (input.coverageType === 'none') {
    return {
      coverageType: 'none',
      annualLimitDollars: 0,
      catchUpDollars: 0,
      remainingLimitDollars: 0,
      hsaDeductionDollars: 0,
      excessEmployerOrContributionDollars: 0,
    };
  }

  const baseLimit = HSA_LIMITS[input.taxYear][input.coverageType];
  const catchUpDollars = input.accountHolderAge >= HSA_CATCH_UP_AGE ? HSA_CATCH_UP_DOLLARS : 0;
  const totalLimit = baseLimit + catchUpDollars;
  const employer = Math.max(0, Math.floor(input.employerContributionsDollars ?? 0));
  const personal = Math.max(0, Math.floor(input.taxpayerContributionsDollars));
  const remainingLimitDollars = Math.max(0, totalLimit - employer);
  const hsaDeductionDollars = Math.min(personal, remainingLimitDollars);
  const excessEmployerOrContributionDollars = Math.max(0, employer + personal - totalLimit);

  return {
    coverageType: input.coverageType,
    annualLimitDollars: baseLimit,
    catchUpDollars,
    remainingLimitDollars,
    hsaDeductionDollars,
    excessEmployerOrContributionDollars,
  };
}
