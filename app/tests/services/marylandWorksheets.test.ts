import {describe, expect, it} from 'vitest';
import {ManualReviewRequiredError} from '@workspace/policy-parameters';
import {
  calculateMarylandCountyTax,
  calculateMarylandEitc,
  calculateMarylandTaxableIncome,
  getMarylandPublishedStateTaxCents,
} from '../../server/tax/authority/programs/maryland/income-tax/current/maryland-worksheets';

describe('Maryland Form 502 effective worksheet parameters', () => {
  it('uses published state-table amounts and the owner-approved boundary correction', () => {
    for (const year of [2024, 2025]) {
      expect(getMarylandPublishedStateTaxCents(0, year)).toBe(0);
      expect(getMarylandPublishedStateTaxCents(5000, year)).toBe(100);
      expect(getMarylandPublishedStateTaxCents(7500, year)).toBe(200);
      expect(getMarylandPublishedStateTaxCents(3595000, year)).toBe(165600);
      expect(getMarylandPublishedStateTaxCents(3599999, year)).toBe(165600);
      expect(getMarylandPublishedStateTaxCents(3600000, year)).toBe(165900);
      expect(getMarylandPublishedStateTaxCents(10000000, year)).toBeUndefined();
    }
    expect(() => getMarylandPublishedStateTaxCents(10000, 2023)).toThrow(
      ManualReviewRequiredError,
    );
  });
  it('applies the published 2024 variable and 2025 fixed standard deductions', () => {
    const input = {
      federalAgiCents: 2000000,
      filingStatus: 'single' as const,
      dependents: 0,
    };
    expect(calculateMarylandTaxableIncome({...input, taxYear: 2024})).toEqual({
      deductionCents: 270000,
      exemptionCents: 320000,
      taxableIncomeCents: 1410000,
    });
    expect(calculateMarylandTaxableIncome({...input, taxYear: 2025})).toEqual({
      deductionCents: 335000,
      exemptionCents: 320000,
      taxableIncomeCents: 1345000,
    });
    expect(
      calculateMarylandTaxableIncome({
        federalAgiCents: 3000000,
        filingStatus: 'head_of_household',
        dependents: 2,
        taxYear: 2025,
      }),
    ).toEqual({
      deductionCents: 670000,
      exemptionCents: 960000,
      taxableIncomeCents: 1370000,
    });
  });

  it('subtracts Social Security from Maryland AGI, but reads the exemption chart by federal AGI', () => {
    // Federal AGI $110,000, of which $20,000 is taxable Social Security (Form 502 line 11).
    const result = calculateMarylandTaxableIncome({
      federalAgiCents: 11_000_000,
      subtractionsCents: 2_000_000,
      filingStatus: 'single',
      dependents: 0,
      taxYear: 2025,
    });
    // Federal AGI over $100,000 gives the $1,600 single exemption (instruction 10A).
    expect(result.exemptionCents).toBe(160000);
    expect(result.deductionCents).toBe(335000);
    expect(result.taxableIncomeCents).toBe(9_000_000 - 335000 - 160000);
  });

  it('phases exemptions by federal AGI and filing status, not taxable income', () => {
    const base = {
      filingStatus: 'single' as const,
      dependents: 0,
      taxYear: 2025,
    };
    expect(
      calculateMarylandTaxableIncome({...base, federalAgiCents: 10000000})
        .exemptionCents,
    ).toBe(320000);
    expect(
      calculateMarylandTaxableIncome({...base, federalAgiCents: 10000001})
        .exemptionCents,
    ).toBe(160000);
    expect(
      calculateMarylandTaxableIncome({...base, federalAgiCents: 15000001})
        .exemptionCents,
    ).toBe(0);
  });

  it('uses all county changes in the exact year instead of a generic rate', () => {
    const base = {taxableIncomeCents: 1000000, filingStatus: 'single' as const};
    for (const [county, rates] of [
      ['calvert', [0.03, 0.032]],
      ['cecil', [0.0275, 0.0274]],
      ['dorchester', [0.032, 0.033]],
      ['st_marys', [0.03, 0.032]],
    ] as const) {
      for (const [index, taxYear] of [2024, 2025].entries()) {
        expect(
          calculateMarylandCountyTax({...base, county, taxYear}).taxCents,
        ).toBe(Math.round(base.taxableIncomeCents * rates[index]));
      }
    }
  });

  it('uses marginal Anne Arundel schedules, with a separate local-credit rate', () => {
    const base = {
      taxableIncomeCents: 10000000,
      filingStatus: 'single' as const,
      county: 'anne_arundel',
    };
    expect(calculateMarylandCountyTax({...base, taxYear: 2024})).toEqual({
      taxCents: 275500,
      creditRate: 0.027,
    });
    expect(calculateMarylandCountyTax({...base, taxYear: 2025})).toEqual({
      taxCents: 282000,
      creditRate: 0.027,
    });
    expect(
      calculateMarylandCountyTax({
        ...base,
        filingStatus: 'head_of_household',
        taxYear: 2025,
      }).taxCents,
    ).toBe(276000);
  });

  it('uses Frederick whole-income rate bands, not marginal brackets', () => {
    const base = {
      county: 'frederick',
      filingStatus: 'single' as const,
      taxYear: 2025,
    };
    expect(
      calculateMarylandCountyTax({...base, taxableIncomeCents: 5000000})
        .taxCents,
    ).toBe(137500);
    expect(
      calculateMarylandCountyTax({...base, taxableIncomeCents: 5000001})
        .taxCents,
    ).toBe(148000);
    expect(
      calculateMarylandCountyTax({
        ...base,
        filingStatus: 'married_joint',
        taxableIncomeCents: 5000001,
      }).taxCents,
    ).toBe(137500);
  });

  it('does not turn the nonrefundable state or local EIC into a refund', () => {
    expect(
      calculateMarylandEitc({
        federalEitcCents: 100000,
        stateTaxCents: 40000,
        countyTaxCents: 20000,
        countyCreditRate: 0.032,
        qualifyingChildren: 1,
        filingStatus: 'single',
        taxYear: 2025,
      }),
    ).toEqual({
      nonrefundableStateCents: 40000,
      refundableStateCents: 5000,
      nonrefundableLocalCents: 20000,
    });
  });

  it('distinguishes unmarried childless filers from married childless filers', () => {
    const base = {
      federalEitcCents: 50000,
      stateTaxCents: 20000,
      countyTaxCents: 10000,
      countyCreditRate: 0.032,
      qualifyingChildren: 0,
      taxYear: 2025,
    };
    expect(
      calculateMarylandEitc({...base, filingStatus: 'single'})
        .refundableStateCents,
    ).toBe(30000);
    expect(
      calculateMarylandEitc({...base, filingStatus: 'married_joint'})
        .refundableStateCents,
    ).toBe(2500);
  });

  it('rejects unknown counties, unsupported periods, and invalid amounts', () => {
    expect(() =>
      calculateMarylandCountyTax({
        taxableIncomeCents: 10000,
        county: 'unknown',
        filingStatus: 'single',
        taxYear: 2025,
      }),
    ).toThrow(ManualReviewRequiredError);
    expect(() =>
      calculateMarylandCountyTax({
        taxableIncomeCents: 10000,
        county: 'baltimore_city',
        filingStatus: 'single',
        taxYear: 2026,
      }),
    ).toThrow(ManualReviewRequiredError);
    expect(() =>
      calculateMarylandTaxableIncome({
        federalAgiCents: 100000,
        filingStatus: 'single',
        dependents: 1.5,
        taxYear: 2025,
      }),
    ).toThrow(RangeError);
  });
});
