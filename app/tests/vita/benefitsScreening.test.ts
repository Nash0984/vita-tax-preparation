import { describe, expect, it } from 'vitest';
import { evaluateHouseholdBenefits } from '../../server/vita/tools/benefitsScreening';

describe('tax-to-benefits cross-enrollment screening', () => {
  it('identifies SNAP, SSI, and PA PTRR eligibility for a low-income PA senior', () => {
    const res = evaluateHouseholdBenefits({
      intakeSessionId: 'in-senior-pa',
      taxYear: 2025,
      stateCode: 'PA',
      householdSize: 1,
      childrenCount: 0,
      isJoint: false,
      annualIncomeDollars: 14_000,
      earnedIncomeDollars: 0,
      socialSecurityDollars: 12_000,
      hasSenior65Plus: true,
    });

    const snap = res.programs.find((p) => p.program === 'snap');
    const sebt = res.programs.find((p) => p.program === 'summer_ebt');
    const ssi = res.programs.find((p) => p.program === 'ssi');
    const ptrr = res.programs.find((p) => p.program === 'pa_ptrr');

    expect(snap?.likelyEligible).toBe(true);
    expect(snap?.estimatedBenefitDollars).toBeGreaterThan(0);
    expect(sebt?.likelyEligible).toBe(false);
    // Countable monthly = round(14000/12) - 20 = 1147 >= 967 FBR
    expect(ssi?.likelyEligible).toBe(false);
    // PA PTRR counts 50% of SS -> 14000 - 6000 = 8000 -> $1,000 tier!
    expect(ptrr?.likelyEligible).toBe(true);
    expect(ptrr?.estimatedBenefitDollars).toBe(1_000);
    expect(res.disclaimer).toMatch(/screening estimate/i);
  });

  it('screens Summer EBT for low-income family with children and excludes PA PTRR outside PA', () => {
    const res = evaluateHouseholdBenefits({
      intakeSessionId: 'in-family-md',
      taxYear: 2026,
      stateCode: 'MD',
      householdSize: 4,
      childrenCount: 2,
      isJoint: true,
      annualIncomeDollars: 32_000,
      earnedIncomeDollars: 32_000,
      socialSecurityDollars: 0,
      hasSenior65Plus: false,
    });
    const sebt = res.programs.find((p) => p.program === 'summer_ebt');
    expect(sebt?.likelyEligible).toBe(true);
    expect(sebt?.estimatedBenefitDollars).toBe(240);
    expect(res.programs.find((p) => p.program === 'pa_ptrr')).toBeUndefined();
  });

  it('marks high-income household ineligible for SNAP, Summer EBT, and PA PTRR', () => {
    const res = evaluateHouseholdBenefits({
      intakeSessionId: 'in-high-pa',
      taxYear: 2025,
      stateCode: 'PA',
      householdSize: 2,
      childrenCount: 1,
      isJoint: false,
      annualIncomeDollars: 120_000,
      earnedIncomeDollars: 120_000,
      socialSecurityDollars: 0,
      hasSenior65Plus: true,
    });
    expect(res.programs.every((p) => !p.likelyEligible)).toBe(true);
  });
});
