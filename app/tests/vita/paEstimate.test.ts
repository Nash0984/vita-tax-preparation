import { describe, expect, it } from 'vitest';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
import { estimatePennsylvania, paEstimateRequestSchema } from '../../server/vita/tools/paEstimate';

const CENT = 0.005;

const base = {
  taxYear: 2025,
  compensationIncome: 30000,
  paResidentCredit: 0,
  federalEarnedIncomeCredit: 0,
  taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
} as const;

const run = (overrides: Record<string, unknown> = {}) =>
  estimatePennsylvania(paEstimateRequestSchema.parse({ ...base, ...overrides }));

describe('Pennsylvania estimate, hand-computed rows', () => {
  const rows: ReadonlyArray<{
    name: string;
    input: Record<string, unknown>;
    tax: number;
    forgiveness: number;
    wptc: number;
    refund: number;
  }> = [
    { name: '30,000 wages, no forgiveness, withholding 1,000', input: { paWithholding: 1000 }, tax: 921, forgiveness: 0, wptc: 0, refund: 79 },
    {
      name: '6,500 wages at the first forgiveness tier forgives all of the tax',
      input: { compensationIncome: 6500, paWithholding: 150, taxForgiveness: { eligibilityIncomeDollars: 6500, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 } },
      tax: 200,
      forgiveness: 200,
      wptc: 0,
      refund: 150,
    },
    { name: 'a federal EITC of 3,000 gives a 10 percent state credit of 300', input: { federalEarnedIncomeCredit: 3000 }, tax: 921, forgiveness: 0, wptc: 300, refund: 300 - 921 },
    { name: 'interest and dividends are added to PA taxable income', input: { compensationIncome: 20000, interestIncome: 5000, dividendIncome: 5000 }, tax: 921, forgiveness: 0, wptc: 0, refund: -921 },
    { name: 'a resident credit lowers the tax', input: { paResidentCredit: 100 }, tax: 921, forgiveness: 0, wptc: 0, refund: -821 },
    { name: 'estimated payments count as payments', input: { estimatedPayments: 921 }, tax: 921, forgiveness: 0, wptc: 0, refund: 0 },
  ];
  rows.forEach(row => {
    it(row.name, () => {
      const result = run(row.input).pennsylvania;
      expect(result.paStateTax).toBe(row.tax);
      expect(result.credits.paTaxForgiveness).toBe(row.forgiveness);
      expect(result.credits.workingPennsylvaniansTaxCredit).toBe(row.wptc);
      expect(result.refund).toBe(row.refund);
    });
  });
});

describe('Pennsylvania estimate, Philadelphia wage tax', () => {
  const philly = (extra: Record<string, unknown>) => ({
    philadelphia: { resident: true, wagesBeforeJuly1: 10000, wagesOnOrAfterJuly1: 10000, wageTaxWithheld: 700, ...extra },
  });
  it('uses 3.75 percent before July 1 and 3.74 percent from July 1 for a resident', () => {
    const result = run(philly({})).philadelphia!;
    expect(result.grossWageTaxLiability).toBeCloseTo(749, 2);
    expect(result.balanceDueOrRefund).toBeCloseTo(-49, 2);
  });
  it('uses 3.44 and 3.43 percent for a non-resident worker', () => {
    const result = run(philly({ resident: false })).philadelphia!;
    expect(result.grossWageTaxLiability).toBeCloseTo(687, 2);
  });
  it('is absent when no Philadelphia wages are given', () => {
    expect(run().philadelphia).toBeUndefined();
  });
});

describe('Pennsylvania estimate for 2026', () => {
  it('uses the 3.07 percent rate, 10 percent of the federal credit and the 2004 and later forgiveness tables', () => {
    const result = run({
      taxYear: 2026,
      compensationIncome: 16250,
      federalEarnedIncomeCredit: 4427,
      taxForgiveness: { eligibilityIncomeDollars: 16250, filingCategory: 'unmarried_separated_deceased', dependentChildren: 1 },
    }).pennsylvania;
    expect(result.paStateTax).toBe(499); // 16,250 x 0.0307 = 498.88
    expect(result.credits.forgivenessPct).toBe(0.9);
    expect(result.credits.workingPennsylvaniansTaxCredit).toBe(443);
  });

  it('uses the Philadelphia rates before and after July 1, 2026', () => {
    const wages = { wagesBeforeJuly1: 10000, wagesOnOrAfterJuly1: 10000 };
    const wageTax = (resident: boolean) => run({ taxYear: 2026, philadelphia: { resident, ...wages } }).philadelphia!.grossWageTaxLiability;
    expect(wageTax(true)).toBeCloseTo(374 + 373.5, 2);
    expect(wageTax(false)).toBeCloseTo(343 + 342.5, 2);
  });
});

describe('Pennsylvania estimate fails closed', () => {
  const invalid: ReadonlyArray<{ name: string; input: Record<string, unknown> }> = [
    { name: 'no resident credit', input: { paResidentCredit: undefined } },
    { name: 'no federal EITC figure', input: { federalEarnedIncomeCredit: undefined } },
    { name: 'no tax forgiveness inputs', input: { taxForgiveness: undefined } },
    { name: 'a negative wage', input: { compensationIncome: -1 } },
    { name: 'a negative interest income (a loss is allowed only on lines 4, 5 and 6)', input: { interestIncome: -1 } },
    { name: 'a fractional eligibility income', input: { taxForgiveness: { eligibilityIncomeDollars: 100.5, filingCategory: 'married', dependentChildren: 0 } } },
    { name: 'ten dependent children', input: { taxForgiveness: { eligibilityIncomeDollars: 100, filingCategory: 'married', dependentChildren: 10 } } },
    { name: 'an unknown field such as an SSN', input: { ssn: '900-70-0001' } },
    { name: 'a year outside 2024 to 2026', input: { taxYear: 2030 } },
  ];
  invalid.forEach(row => {
    it(`${row.name} is refused by the schema`, () => {
      expect(paEstimateRequestSchema.safeParse({ ...base, ...row.input }).success).toBe(false);
    });
  });

  it('a year without approved parameters needs manual review, not a guess', () => {
    expect(() => run({ taxYear: 2024 })).toThrow(ManualReviewRequiredError);
  });

  it('Philadelphia wages given for only one half of the year are refused', () => {
    expect(
      paEstimateRequestSchema.safeParse({ ...base, philadelphia: { resident: true, wagesBeforeJuly1: 100 } }).success,
    ).toBe(false);
  });
});

describe('Pennsylvania estimate output', () => {
  it('is labelled an estimate and carries Pennsylvania citations with per-citation approval', () => {
    const result = run();
    expect(result.estimateOnly).toBe(true);
    expect(result.citations.length).toBeGreaterThan(0);
    expect(result.citations.every((c) => c.jurisdictionCode === 'PA')).toBe(true);
    const byId = new Map(result.citations.map((c) => [c.id, c.approvalStatus]));
    expect(byId.get('pa-23')).toBe('approved');
    expect(byId.get('pa-24')).toBe('approved');
    expect(byId.get('pa-26')).toBe('unapproved_reference_candidate');
    expect(Math.abs(result.pennsylvania.paFlatTaxRate - 0.0307)).toBeLessThan(CENT);
  });
});
