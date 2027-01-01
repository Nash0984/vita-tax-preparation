import { describe, expect, it } from 'vitest';
import { calculateTaxableSocialSecurity } from '../../server/tax/authority/programs/federal/income-tax/social-security-worksheet';
import { calculateForm8889Hsa } from '../../server/tax/authority/programs/federal/income-tax/form-8889-hsa';
import { calculateSchedule1Adjustments, reducedIraLimit } from '../../server/tax/authority/programs/federal/income-tax/schedule-1-adjustments';
import { calculateForm2441Credit } from '../../server/tax/authority/programs/federal/income-tax/form-2441-cdcc';
import { calculateForm8962Ptc } from '../../server/tax/authority/programs/federal/income-tax/form-8962-ptc';

describe('SSA-1099 § 86 worksheet', () => {
  it('returns 0 taxable benefits at or below base amount', () => {
    const res = calculateTaxableSocialSecurity({
      filingStatus: 'single',
      grossBenefitsDollars: 18_000,
      otherIncomeBeforeSocialSecurityDollars: 10_000,
    });
    expect(res.provisionalIncomeDollars).toBe(19_000);
    expect(res.taxableBenefitsDollars).toBe(0);
  });

  it('computes 50% tier for single filer between $25,000 and $34,000', () => {
    const res = calculateTaxableSocialSecurity({
      filingStatus: 'single',
      grossBenefitsDollars: 20_000,
      otherIncomeBeforeSocialSecurityDollars: 20_000,
    });
    // Provisional = 20k + 10k = 30k; excess over 25k = 5k -> 50% = 2,500
    expect(res.taxableBenefitsDollars).toBe(2_500);
  });

  it('computes 85% tier and caps at 85% of gross benefits', () => {
    const res = calculateTaxableSocialSecurity({
      filingStatus: 'married_joint',
      grossBenefitsDollars: 30_000,
      otherIncomeBeforeSocialSecurityDollars: 100_000,
    });
    expect(res.taxableBenefitsDollars).toBe(25_500);
  });

  it('applies $0 base amount for MFS living with spouse', () => {
    const res = calculateTaxableSocialSecurity({
      filingStatus: 'married_separate',
      livedApartAllYear: false,
      grossBenefitsDollars: 20_000,
      otherIncomeBeforeSocialSecurityDollars: 10_000,
    });
    expect(res.taxableBenefitsDollars).toBe(17_000);
  });
});

describe('Form 8889 HSA deduction', () => {
  it('applies 2025 self-only limit minus employer Code W contributions', () => {
    const res = calculateForm8889Hsa({
      taxYear: 2025,
      coverageType: 'self_only',
      accountHolderAge: 40,
      taxpayerContributionsDollars: 4_000,
      employerContributionsDollars: 1_000,
    });
    expect(res.remainingLimitDollars).toBe(3_300);
    expect(res.hsaDeductionDollars).toBe(3_300);
    expect(res.excessEmployerOrContributionDollars).toBe(700);
  });

  it('applies 2026 family limit with age 55+ catch-up', () => {
    const res = calculateForm8889Hsa({
      taxYear: 2026,
      coverageType: 'family',
      accountHolderAge: 58,
      taxpayerContributionsDollars: 9_750,
    });
    expect(res.annualLimitDollars).toBe(8_750);
    expect(res.catchUpDollars).toBe(1_000);
    expect(res.hsaDeductionDollars).toBe(9_750);
    expect(res.excessEmployerOrContributionDollars).toBe(0);
  });
});

describe('Schedule 1 adjustments', () => {
  it('sums educator, HSA, SE tax half, IRA, and student loan interest', () => {
    const res = calculateSchedule1Adjustments({
      taxYear: 2025,
      filingStatus: 'single',
      taxpayerAge: 35,
      earnedIncomeDollars: 50_000,
      modifiedAgiBeforeStudentLoanDollars: 50_000,
      educatorExpensesDollars: 500,
      hsaCoverageType: 'self_only',
      hsaContributionsDollars: 2_000,
      selfEmploymentTaxDeductionDollars: 700,
      traditionalIraContributionsDollars: 8_000,
      taxpayerCoveredByWorkplacePlan: false,
      studentLoanInterestPaidDollars: 3_000,
    });
    expect(res.educatorExpenses).toBe(300);
    expect(res.hsaDeduction).toBe(2_000);
    expect(res.selfEmploymentTaxDeduction).toBe(700);
    expect(res.iraDeduction).toBe(7_000);
    expect(res.studentLoanInterestDeduction).toBe(2_500);
    expect(res.totalAdjustments).toBe(12_500);
  });

  it('reduces the IRA limit as Pub. 590-A Worksheet 1-2 says: next $10 up, $200 floor', () => {
    // 2025, single, covered: range $79,000 to $89,000 (Notice 2024-80; Pub. 590-A).
    expect(reducedIraLimit(7_000, 79_000, [79_000, 89_000])).toBe(7_000);
    expect(reducedIraLimit(7_000, 84_000, [79_000, 89_000])).toBe(3_500);
    expect(reducedIraLimit(7_000, 84_001, [79_000, 89_000])).toBe(3_500);
    expect(reducedIraLimit(7_000, 88_990, [79_000, 89_000])).toBe(200);
    expect(reducedIraLimit(7_000, 89_000, [79_000, 89_000])).toBe(0);
  });

  it('applies the IRA phaseout only when coverage is known, per spouse rules on a joint return', () => {
    const base = {
      taxYear: 2026 as const,
      taxpayerAge: 40,
      earnedIncomeDollars: 90_000,
      selfEmploymentTaxDeductionDollars: 0,
      traditionalIraContributionsDollars: 7_500,
    };
    const unknown = calculateSchedule1Adjustments({ ...base, filingStatus: 'single', modifiedAgiBeforeStudentLoanDollars: 86_000 });
    expect(unknown.iraDeduction).toBe(7_500);
    expect(unknown.checks.join(' ')).toContain('verify whether either filer was covered');
    // 2026 single covered range $81,000 to $91,000 (Notice 2025-67): 7,500 x 5,000 / 10,000 = 3,750.
    const covered = calculateSchedule1Adjustments({ ...base, filingStatus: 'single', modifiedAgiBeforeStudentLoanDollars: 86_000, taxpayerCoveredByWorkplacePlan: true });
    expect(covered.iraDeduction).toBe(3_750);
    const notCovered = calculateSchedule1Adjustments({ ...base, filingStatus: 'single', modifiedAgiBeforeStudentLoanDollars: 86_000, taxpayerCoveredByWorkplacePlan: false });
    expect(notCovered.iraDeduction).toBe(7_500);
    const joint = calculateSchedule1Adjustments({
      ...base,
      filingStatus: 'married_joint',
      spouseAge: 40,
      modifiedAgiBeforeStudentLoanDollars: 135_000,
      taxpayerCoveredByWorkplacePlan: true,
      spouseCoveredByWorkplacePlan: false,
    });
    expect(joint.iraDeduction).toBe(0);
    expect(joint.checks.join(' ')).toContain('Worksheet 1-2');
  });

  it('keeps the joint educator limit for two educators and asks the preparer to confirm', () => {
    const res = calculateSchedule1Adjustments({
      taxYear: 2026,
      filingStatus: 'married_joint',
      taxpayerAge: 40,
      spouseAge: 40,
      earnedIncomeDollars: 80_000,
      modifiedAgiBeforeStudentLoanDollars: 80_000,
      educatorExpensesDollars: 900,
      selfEmploymentTaxDeductionDollars: 0,
    });
    // Rev. Proc. 2025-32, section 4.12: $350 per educator for 2026.
    expect(res.educatorExpenses).toBe(700);
    expect(res.checks.join(' ')).toContain('both spouses are eligible educators');
    const one = calculateSchedule1Adjustments({
      taxYear: 2026,
      filingStatus: 'married_joint',
      taxpayerAge: 40,
      spouseAge: 40,
      earnedIncomeDollars: 80_000,
      modifiedAgiBeforeStudentLoanDollars: 80_000,
      educatorExpensesDollars: 900,
      educatorCount: 1,
      selfEmploymentTaxDeductionDollars: 0,
    });
    expect(one.educatorExpenses).toBe(350);
  });

  it('phases out student loan interest and bars MFS filers', () => {
    const mfs = calculateSchedule1Adjustments({
      taxYear: 2025,
      filingStatus: 'married_separate',
      taxpayerAge: 32,
      earnedIncomeDollars: 40_000,
      modifiedAgiBeforeStudentLoanDollars: 40_000,
      selfEmploymentTaxDeductionDollars: 0,
      studentLoanInterestPaidDollars: 1_500,
    });
    expect(mfs.studentLoanInterestDeduction).toBe(0);

    const phased = calculateSchedule1Adjustments({
      taxYear: 2025,
      filingStatus: 'single',
      taxpayerAge: 32,
      earnedIncomeDollars: 92_500,
      modifiedAgiBeforeStudentLoanDollars: 92_500,
      selfEmploymentTaxDeductionDollars: 0,
      studentLoanInterestPaidDollars: 2_000,
    });
    // Halfway between 85k and 100k -> 50% remaining = $1,000
    expect(phased.studentLoanInterestDeduction).toBe(1_000);
  });
});

describe('Form 2441 CDCC', () => {
  it('caps at $3,000 for 1 dependent and applies 35% at <= $15,000 AGI', () => {
    const res = calculateForm2441Credit({
      filingStatus: 'single',
      agiDollars: 14_000,
      qualifyingExpensesDollars: 5_000,
      qualifyingPersonsCount: 1,
      taxpayerEarnedIncomeDollars: 14_000,
    });
    expect(res.cappedExpensesDollars).toBe(3_000);
    expect(res.creditRatePercent).toBe(35);
    expect(res.nonrefundableCreditBeforeLimitDollars).toBe(1_050);
  });

  it('caps at $6,000 and lower spouse earned income for MFJ at 20% floor', () => {
    const res = calculateForm2441Credit({
      filingStatus: 'married_joint',
      agiDollars: 60_000,
      qualifyingExpensesDollars: 7_000,
      qualifyingPersonsCount: 2,
      taxpayerEarnedIncomeDollars: 55_000,
      spouseEarnedIncomeDollars: 4_000,
    });
    expect(res.cappedExpensesDollars).toBe(4_000);
    expect(res.creditRatePercent).toBe(20);
    expect(res.nonrefundableCreditBeforeLimitDollars).toBe(800);
  });
});

describe('Form 8962 Premium Tax Credit', () => {
  it('gives 0% contribution at <= 150% FPL in 2025', () => {
    const res = calculateForm8962Ptc({
      taxYear: 2025,
      filingStatus: 'single',
      householdSize: 1,
      householdIncomeDollars: 20_000,
      enrollmentPremiumDollars: 6_000,
      slcspPremiumDollars: 6_500,
      advancePtcDollars: 5_000,
    });
    expect(res.applicableFigurePercent).toBe(0);
    expect(res.totalPtcDollars).toBe(6_000);
    expect(res.netPtcDollars).toBe(1_000);
    expect(res.excessAptcRepaymentDollars).toBe(0);
  });

  it('caps excess APTC repayment under 400% FPL in 2025', () => {
    const res = calculateForm8962Ptc({
      taxYear: 2025,
      filingStatus: 'single',
      householdSize: 1,
      householdIncomeDollars: 28_000,
      enrollmentPremiumDollars: 5_000,
      slcspPremiumDollars: 5_000,
      advancePtcDollars: 5_000,
    });
    expect(res.excessAptcRepaymentDollars).toBeGreaterThan(0);
    expect(res.excessAptcRepaymentDollars).toBeLessThanOrEqual(375);
  });

  it('requires full APTC repayment above 400% FPL in 2026', () => {
    const res = calculateForm8962Ptc({
      taxYear: 2026,
      filingStatus: 'single',
      householdSize: 1,
      householdIncomeDollars: 80_000,
      enrollmentPremiumDollars: 6_000,
      slcspPremiumDollars: 6_000,
      advancePtcDollars: 3_600,
    });
    expect(res.netPtcDollars).toBe(0);
    expect(res.excessAptcRepaymentDollars).toBe(3_600);
  });
});
