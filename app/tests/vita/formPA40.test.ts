import { beforeEach, describe, expect, it } from 'vitest';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
import { FormPA40Generator } from '../../server/vita/pa40/formPA40Generator';
import {
  federalResult,
  householdInput,
  paInputHighIncome,
  personalInfo,
  phillyPersonalInfo,
} from './paFixtures';

describe('FormPA40Generator.calculatePATax', () => {
  let gen: FormPA40Generator;
  beforeEach(() => {
    gen = new FormPA40Generator();
  });

  it('applies the 3.07% flat rate and rounds tax to whole dollars', () => {
    const r = gen.calculatePATax(federalResult(), paInputHighIncome, 2025);
    expect(r.paFlatTaxRate).toBe(0.0307);
    expect(r.totalPATaxableIncome).toBe(30000);
    expect(r.paStateTax).toBe(921); // 30000 * 0.0307 = 921
    expect(r.taxAfterCredits).toBe(921);
  });

  it('rounds half dollars up: 12345 * 0.0307 = 379.0 and 10000.5 stays whole', () => {
    const r = gen.calculatePATax(
      federalResult(),
      { ...paInputHighIncome, compensationIncome: 12345 },
      2025,
    );
    expect(r.paStateTax).toBe(Math.round(12345 * 0.0307));
    expect(Number.isInteger(r.paStateTax)).toBe(true);
  });

  it('sums all eight PA income classes', () => {
    const r = gen.calculatePATax(
      federalResult(),
      {
        ...paInputHighIncome,
        compensationIncome: 10000,
        interestIncome: 100,
        dividendIncome: 200,
        netBusinessProfit: 300,
        netGainFromProperty: 400,
        rentalRoyaltyIncome: 500,
        estateTrustIncome: 600,
        gamblingWinnings: 700,
      },
      2025,
    );
    expect(r.income.totalPAIncome).toBe(12800);
  });

  it('defaults compensation to federal total income when not given', () => {
    const { compensationIncome: _omit, ...rest } = paInputHighIncome;
    const r = gen.calculatePATax(federalResult({ totalIncome: 22222 }), rest, 2025);
    expect(r.income.compensationIncome).toBe(22222);
  });

  it('counts a business loss as zero and leaves compensation untouched (61 Pa. Code 121.13)', () => {
    const r = gen.calculatePATax(
      federalResult(),
      { ...paInputHighIncome, compensationIncome: 1000, netBusinessProfit: -5000 },
      2025,
    );
    expect(r.income.totalPAIncome).toBe(1000);
    expect(r.paStateTax).toBe(Math.round(1000 * 0.0307));
  });

  it('has no tax when every class is zero or a loss', () => {
    const r = gen.calculatePATax(
      federalResult(),
      { ...paInputHighIncome, compensationIncome: 0, netBusinessProfit: -5000 },
      2025,
    );
    expect(r.income.totalPAIncome).toBe(0);
    expect(r.paStateTax).toBe(0);
    expect(r.effectivePARate).toBe(0);
  });

  describe('Schedule SP tax forgiveness (TY2025 tiers)', () => {
    const sp = (income: number, category: 'unmarried_separated_deceased' | 'married', kids = 0) => ({
      ...paInputHighIncome,
      compensationIncome: 6000,
      taxForgivenessEligibilityIncomeDollars: income,
      taxForgivenessFilingCategory: category,
      taxForgivenessDependentChildren: kids,
    });

    it('forgives 100% at or below the first single tier (6,500)', () => {
      const r = gen.calculatePATax(federalResult(), sp(6500, 'unmarried_separated_deceased'), 2025);
      expect(r.credits.forgivenessPct).toBe(1);
      expect(r.credits.paTaxForgiveness).toBe(r.paStateTax);
      expect(r.taxAfterCredits).toBe(0);
    });

    it('drops to 90% one dollar over the first tier (6,501)', () => {
      const r = gen.calculatePATax(federalResult(), sp(6501, 'unmarried_separated_deceased'), 2025);
      expect(r.credits.forgivenessPct).toBe(0.9);
    });

    it('forgives nothing above the last tier (8,751 single, no children)', () => {
      const r = gen.calculatePATax(federalResult(), sp(8751, 'unmarried_separated_deceased'), 2025);
      expect(r.credits.forgivenessPct).toBe(0);
      expect(r.credits.paTaxForgiveness).toBe(0);
    });

    it('uses the married table: 13,000 with no children is 100%', () => {
      const r = gen.calculatePATax(federalResult(), sp(13000, 'married'), 2025);
      expect(r.credits.forgivenessPct).toBe(1);
    });

    it('uses the dependent-child row: 16,000 with 1 child is 100%', () => {
      const r = gen.calculatePATax(federalResult(), sp(16000, 'unmarried_separated_deceased', 1), 2025);
      expect(r.credits.forgivenessPct).toBe(1);
    });

    it('applies the resident credit before the forgiveness percentage', () => {
      const input = { ...sp(6500, 'unmarried_separated_deceased'), compensationIncome: 10000, paResidentCredit: 100 };
      const r = gen.calculatePATax(federalResult(), input, 2025);
      expect(r.paStateTax).toBe(307);
      expect(r.credits.paTaxForgiveness).toBe(207); // (307 - 100) * 100%
      expect(r.taxAfterCredits).toBe(0);
    });

    it.each([
      ['income missing', { taxForgivenessEligibilityIncomeDollars: undefined }],
      ['income not whole dollars', { taxForgivenessEligibilityIncomeDollars: 6500.5 }],
      ['income negative', { taxForgivenessEligibilityIncomeDollars: -1 }],
      ['category missing', { taxForgivenessFilingCategory: undefined }],
      ['children missing', { taxForgivenessDependentChildren: undefined }],
      ['children above 9', { taxForgivenessDependentChildren: 10 }],
      ['children fractional', { taxForgivenessDependentChildren: 1.5 }],
    ])('fails closed to manual review when %s', (_label, patch) => {
      expect(() =>
        gen.calculatePATax(federalResult(), { ...paInputHighIncome, ...patch }, 2025),
      ).toThrow(ManualReviewRequiredError);
    });
  });

  describe('Working Pennsylvanians Tax Credit', () => {
    it('is 10% of federal EITC and counts as a payment', () => {
      const r = gen.calculatePATax(federalResult({ eitc: 1000 }), paInputHighIncome, 2025);
      expect(r.credits.workingPennsylvaniansTaxCreditPercent).toBe(10);
      expect(r.credits.workingPennsylvaniansTaxCredit).toBe(100);
      expect(r.totalPayments).toBe(1000 + 100); // withholding + WPTC
    });

    it('is 0 with no federal EITC', () => {
      const r = gen.calculatePATax(federalResult({ eitc: 0 }), paInputHighIncome, 2025);
      expect(r.credits.workingPennsylvaniansTaxCredit).toBe(0);
    });

    it('rounds to whole dollars (EITC 555 gives 56)', () => {
      const r = gen.calculatePATax(federalResult({ eitc: 555 }), paInputHighIncome, 2025);
      expect(r.credits.workingPennsylvaniansTaxCredit).toBe(56);
    });
  });

  describe('refund', () => {
    it('is payments minus tax after credits (positive refund)', () => {
      const r = gen.calculatePATax(
        federalResult(),
        { ...paInputHighIncome, paWithholding: 1500, estimatedPayments: 100 },
        2025,
      );
      expect(r.totalPayments).toBe(1600);
      expect(r.refund).toBe(1600 - 921);
    });

    it('is negative when tax is owed', () => {
      const r = gen.calculatePATax(federalResult(), { ...paInputHighIncome, paWithholding: 0 }, 2025);
      expect(r.refund).toBe(-921);
    });
  });

  describe('resident credit (PA-40 line 22)', () => {
    it.each([
      ['missing', undefined],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['negative', -1],
    ])('fails closed when %s', (_l, value) => {
      expect(() =>
        gen.calculatePATax(
          federalResult(),
          { ...paInputHighIncome, paResidentCredit: value as number | undefined },
          2025,
        ),
      ).toThrow(ManualReviewRequiredError);
    });
  });

  it('throws for a tax year with no published parameters', () => {
    expect(() => gen.calculatePATax(federalResult(), paInputHighIncome, 1990)).toThrow();
  });
});

describe('FormPA40Generator.calculatePhillyWageTax', () => {
  const gen = new FormPA40Generator();
  const wages = (first: number, second: number) => ({
    ...paInputHighIncome,
    phillyTaxableWagesBeforeJuly1: first,
    phillyTaxableWagesOnOrAfterJuly1: second,
    phillyWageTaxWithheld: 0,
  });

  it('resident rates for TY2025: 3.75% before July 1, 3.74% on or after', () => {
    const r = gen.calculatePhillyWageTax(wages(10000, 10000), phillyPersonalInfo, 2025);
    expect(r.isResident).toBe(true);
    expect(r.taxableWages).toBe(20000);
    expect(r.grossWageTaxLiability).toBeCloseTo(10000 * 0.0375 + 10000 * 0.0374, 6);
    expect(r.rate).toBeCloseTo(r.grossWageTaxLiability / 20000, 10);
  });

  it('nonresident rates for TY2025: 3.44% then 3.43%', () => {
    const r = gen.calculatePhillyWageTax(
      wages(10000, 10000),
      { ...personalInfo, philadelphiaNonResidentWorker: true },
      2025,
    );
    expect(r.isResident).toBe(false);
    expect(r.grossWageTaxLiability).toBeCloseTo(10000 * 0.0344 + 10000 * 0.0343, 6);
  });

  it('balance is withheld minus liability', () => {
    const r = gen.calculatePhillyWageTax(
      { ...wages(10000, 0), phillyWageTaxWithheld: 400 },
      phillyPersonalInfo,
      2025,
    );
    expect(r.balanceDueOrRefund).toBeCloseTo(400 - 375, 6);
  });

  it('rate is 0 when there are no wages', () => {
    expect(gen.calculatePhillyWageTax(wages(0, 0), phillyPersonalInfo, 2025).rate).toBe(0);
  });

  it.each([
    ['first-half wages missing', { phillyTaxableWagesBeforeJuly1: undefined }],
    ['second-half wages missing', { phillyTaxableWagesOnOrAfterJuly1: undefined }],
    ['negative wages', { phillyTaxableWagesBeforeJuly1: -1 }],
    ['NaN wages', { phillyTaxableWagesOnOrAfterJuly1: Number.NaN }],
  ])('fails closed to manual review when %s', (_l, patch) => {
    expect(() =>
      gen.calculatePhillyWageTax({ ...wages(1000, 1000), ...patch }, phillyPersonalInfo, 2025),
    ).toThrow(ManualReviewRequiredError);
  });

  it('fails closed when the stated total differs from the two halves', () => {
    expect(() =>
      gen.calculatePhillyWageTax(
        { ...wages(1000, 1000), phillyTaxableWages: 2500 },
        phillyPersonalInfo,
        2025,
      ),
    ).toThrow(ManualReviewRequiredError);
  });

  it('accepts a stated total that matches within a cent', () => {
    expect(() =>
      gen.calculatePhillyWageTax(
        { ...wages(1000, 1000), phillyTaxableWages: 2000.004 },
        phillyPersonalInfo,
        2025,
      ),
    ).not.toThrow();
  });
});

describe('FormPA40Generator.generateFormPA40 (PDF)', () => {
  const gen = new FormPA40Generator();

  it('returns a PDF buffer and the tax result', async () => {
    const { pdf, paTaxResult } = await gen.generateFormPA40(
      personalInfo,
      householdInput,
      federalResult(),
      paInputHighIncome,
      { taxYear: 2025 },
    );
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    expect(paTaxResult.paStateTax).toBe(921);
    expect(paTaxResult.phillyWageTax).toBeUndefined();
  });

  it('adds the Philadelphia schedule for a Philadelphia resident', async () => {
    const withPhilly = await gen.generateFormPA40(
      phillyPersonalInfo,
      householdInput,
      federalResult(),
      { ...paInputHighIncome, phillyTaxableWagesBeforeJuly1: 10000, phillyTaxableWagesOnOrAfterJuly1: 10000 },
      { taxYear: 2025 },
    );
    const without = await gen.generateFormPA40(
      personalInfo,
      householdInput,
      federalResult(),
      paInputHighIncome,
      { taxYear: 2025 },
    );
    expect(withPhilly.paTaxResult.phillyWageTax?.taxableWages).toBe(20000);
    expect(withPhilly.pdf.length).toBeGreaterThan(without.pdf.length);
  });

  it('skips the schedule when includePhillySchedule is false', async () => {
    const { paTaxResult } = await gen.generateFormPA40(
      phillyPersonalInfo,
      householdInput,
      federalResult(),
      paInputHighIncome,
      { taxYear: 2025, includePhillySchedule: false },
    );
    expect(paTaxResult.phillyWageTax).toBeUndefined();
  });

  it('fails closed for a Philadelphia resident with no wage split', async () => {
    await expect(
      gen.generateFormPA40(phillyPersonalInfo, householdInput, federalResult(), paInputHighIncome, {
        taxYear: 2025,
      }),
    ).rejects.toBeInstanceOf(ManualReviewRequiredError);
  });

  // Owner decision: a preview is not a filing. Only the last four digits print.
  // The full SSN appears only in the XML payload.
  it('masks every SSN on the preview PDF to the last four digits', async () => {
    const { pdf } = await gen.generateFormPA40(
      {
        ...personalInfo,
        spouseFirstName: 'Spouse',
        spouseLastName: 'Practice',
        spouseSSN: '900-70-0002',
        dependents: [{ firstName: 'Kid', lastName: 'Practice', ssn: '900-70-0003', relationship: 'child' }],
      },
      { ...householdInput, filingStatus: 'married_joint' },
      federalResult(),
      paInputHighIncome,
      { taxYear: 2025, includeWatermark: false },
    );
    const text = pdf.toString('latin1');
    expect(text).toContain('SSN: XXX-XX-0001');
    expect(text).toContain('SSN: XXX-XX-0002');
    expect(text).not.toMatch(/\d{3}-\d{2}-\d{4}/);
    expect(text).not.toMatch(/\b\d{9}\b/);
    expect(text).not.toContain('900-70-0003');
  });

  it('masks the SSN on the Philadelphia schedule page too', async () => {
    const { pdf } = await gen.generateFormPA40(
      phillyPersonalInfo,
      householdInput,
      federalResult(),
      { ...paInputHighIncome, phillyTaxableWagesBeforeJuly1: 1000, phillyTaxableWagesOnOrAfterJuly1: 1000 },
      { taxYear: 2025 },
    );
    const text = pdf.toString('latin1');
    expect(text.match(/SSN: XXX-XX-0001/g)?.length).toBeGreaterThanOrEqual(2);
    expect(text).not.toMatch(/\d{3}-\d{2}-\d{4}/);
  });
});
