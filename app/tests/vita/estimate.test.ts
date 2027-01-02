import { describe, expect, it } from 'vitest';
import {
  EstimateInputError,
  estimateFederalTax,
  estimateRequestSchema,
  toHouseholdInput,
} from '../../server/vita/tools/estimate';
import { computeFederalEitc } from '../../server/vita/tools/eitc';

const valid = {
  taxYear: 2025,
  filingStatus: 'head_of_household',
  marylandCounty: 'baltimore_city',
  dependents: [{ age: 5, relationship: 'child' }],
  wages: 30000,
  federalWithholding: 1500,
};
const parse = (patch: Record<string, unknown> = {}) => estimateRequestSchema.parse({ ...valid, ...patch });
const issues = (patch: Record<string, unknown>) => {
  const r = estimateRequestSchema.safeParse({ ...valid, ...patch });
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('estimateRequestSchema', () => {
  it('defaults year, ages, dependents and amounts', () => {
    const r = estimateRequestSchema.parse({ filingStatus: 'single', marylandCounty: 'allegany' });
    expect(r).toMatchObject({ taxYear: 2025, taxpayerAge: 40, dependents: [], wages: 0 });
  });

  it('requires a spouse age for married filing jointly', () => {
    expect(issues({ filingStatus: 'married_joint' }).join()).toMatch(/spouseAge/);
    expect(issues({ filingStatus: 'married_joint', spouseAge: 38 })).toEqual([]);
  });

  it('refuses spouse wages unless married filing jointly', () => {
    expect(issues({ spouseWages: 5000 }).join()).toMatch(/spouseWages/);
  });

  it('refuses expenses above gross self-employment income', () => {
    expect(issues({ selfEmploymentGross: 1000, selfEmploymentExpenses: 2000 }).join()).toMatch(/selfEmploymentExpenses/);
  });

  it.each(['Baltimore City', 'nowhere', ''])('refuses county %j', (county) => {
    expect(issues({ marylandCounty: county }).length).toBeGreaterThan(0);
  });

  it('does not need a county', () => {
    const { marylandCounty: _omitted, ...withoutCounty } = valid;
    expect(estimateRequestSchema.safeParse(withoutCounty).success).toBe(true);
  });

  it('accepts a county in any letter case', () => {
    expect(issues({ marylandCounty: 'Baltimore_City' })).toEqual([]);
  });

  it.each([
    ['negative wages', { wages: -1 }],
    ['fractional wages', { wages: 100.5 }],
    ['huge wages', { wages: 10_000_001 }],
    ['unknown filing status', { filingStatus: 'qualifying_widow' }],
    ['year out of range', { taxYear: 2019 }],
    ['unknown field', { ssn: '900-70-0001' }],
    ['11 dependents', { dependents: Array.from({ length: 11 }, () => ({ age: 1, relationship: 'child' })) }],
  ])('refuses %s', (_l, patch) => {
    expect(issues(patch).length).toBeGreaterThan(0);
  });
});

describe('toHouseholdInput', () => {
  it('converts dollars to cents and maps fields', () => {
    const input = toHouseholdInput(parse({ interestIncome: 12, selfEmploymentGross: 1000, selfEmploymentExpenses: 250 }));
    expect(input.w2Income?.taxpayerWages).toBe(3_000_000);
    expect(input.w2Income?.federalWithholding).toBe(150_000);
    expect(input.interestIncome).toBe(1200);
    expect(input.selfEmploymentIncome).toEqual({ gross: 100_000, expenses: 25_000 });
    // The federal estimate reads no state.
    expect(input.jurisdictionCode).toBe('US');
    expect(input.marylandCounty).toBeUndefined();
  });

  it('omits self-employment when there is none', () => {
    expect(toHouseholdInput(parse()).selfEmploymentIncome).toBeUndefined();
  });
});

describe('the federal estimate does not depend on a state or county', () => {
  const { marylandCounty: _omitted, ...withoutCounty } = valid;
  const counties = ['baltimore_city', 'allegany', 'montgomery'];
  counties.forEach(county => {
    it(`gives the same figures with no county and with ${county}`, async () => {
      const bare = await estimateFederalTax(estimateRequestSchema.parse(withoutCounty));
      const withCounty = await estimateFederalTax(estimateRequestSchema.parse({ ...valid, marylandCounty: county }));
      expect(bare.federal).toEqual(withCounty.federal);
    });
  });
});

describe('estimateFederalTax TY2025 head of household, 1 child, Baltimore City', () => {
  const run = (wages: number) => estimateFederalTax(parse({ wages }));

  it('returns whole-dollar federal amounts with the 2025 standard deduction', async () => {
    const r = await run(30000);
    expect(r.estimateOnly).toBe(true);
    expect(r.federal.standardDeduction).toBe(23625);
    expect(r.federal.taxableIncome).toBe(30000 - 23625);
    expect(r.federal.incomeTaxBeforeCredits).toBe(638);
  });

  it('agrees with the EIC Table lookup', async () => {
    for (const wages of [10000, 20000, 30000, 45000, 60000]) {
      const r = await run(wages);
      const formula = computeFederalEitc({
        taxYear: 2025,
        qualifyingChildren: 1,
        marriedFilingJointly: false,
        earnedIncome: wages,
        adjustedGrossIncome: wages,
      });
      expect(r.federal.earnedIncomeCredit).toBe(formula.credit);
    }
  });

  it('owes tax when credits do not cover it', async () => {
    const r = await run(60000);
    expect(r.federal.totalFederalTax).toBe(1825);
    expect(r.federal.refundOrOwed).toBe(-325);
  });

  it('marks verified federal citations approved and keeps pending ones unapproved_reference_candidate', async () => {
    const r = await run(30000);
    expect(r.citations.map((c) => c.citation)).toContain('26 U.S.C. § 32');
    const approvedIds = new Set(['us-01', 'us-02', 'us-03', 'us-05', 'us-08', 'us-14']);
    for (const c of r.citations) {
      if (approvedIds.has(c.id)) {
        expect(c.approvalStatus, `${c.id} should be approved`).toBe('approved');
      } else {
        expect(c.approvalStatus, `${c.id} should remain unapproved_reference_candidate`).toBe('unapproved_reference_candidate');
      }
    }
  });

  describe('refundable child tax credit earned income limit (IRC 24(d))', () => {
    // Expected values follow Credit Limit Worksheet B, lines 2 to 5, in the
    // 2025 Schedule 8812 instructions: the lesser of $1,700 per child and
    // 15% of earned income over $2,500. The instructions carry no numeric example.
    const hoh = (wages: number, kids: number) =>
      estimateFederalTax(
        parse({ wages, dependents: Array.from({ length: kids }, () => ({ age: 5, relationship: 'child' })) }),
      );

    it('limits head of household, 1 child, $10,000 wages to $1,125', async () => {
      const r = await hoh(10000, 1);
      expect(r.federal.incomeTaxBeforeCredits).toBe(0);
      expect(r.federal.childTaxCredit).toBe(1125);
    });

    it.each([
      [2000, 1, 0],
      [2500, 1, 0],
      [2501, 1, 0],
      [2510, 1, 2],
      [10000, 2, 1125],
      [20000, 1, 1700],
      [23000, 2, 3075],
    ])('wages %i with %i child(ren) give a child credit of %f', async (wages, kids, expected) => {
      const r = await hoh(wages, kids);
      expect(r.federal.incomeTaxBeforeCredits).toBe(0);
      expect(r.federal.childTaxCredit).toBeCloseTo(expected, 2);
    });

    it('limits by the 15% test with 3 or more children too, and says the credit can be higher', async () => {
      // Schedule 8812, Part II-B needs W-2 boxes 4 and 6, which the estimate does not ask for.
      const r = await hoh(10000, 3);
      expect(r.federal.childTaxCredit).toBe(1125);
      expect(r.warnings.join()).toMatch(/can be too low/);
    });

    it('says that no person has compared all the 2025 amounts yet', async () => {
      expect((await hoh(10000, 1)).warnings.join()).toMatch(/No person has compared all of them/);
    });
  });

  it('does not echo personal data and states it is only an estimate', async () => {
    const r = await run(30000);
    expect(JSON.stringify(r)).not.toMatch(/ssn|name|address/i);
    expect(r.notice).toMatch(/not a tax return/);
  });

  it('refuses a year whose rules are not approved', async () => {
    await expect(estimateFederalTax({ ...parse(), taxYear: 2027 })).rejects.toBeInstanceOf(EstimateInputError);
  });

  it('estimates 2026 with the EIC Table, the extra deduction at 65 and the Schedule 3-A result', async () => {
    const parent = await estimateFederalTax(parse({ taxYear: 2026, interestIncome: 100 }));
    expect(parent.taxYear).toBe(2026);
    expect(parent.federal.standardDeduction).toBe(24150);
    expect(parent.refundedCredits?.refundedPart).toBeGreaterThan(0);
    expect(parent.warnings.join(' ')).toMatch(/No person has compared them/);
    const retiree = await estimateFederalTax(
      parse({ taxYear: 2026, filingStatus: 'single', taxpayerAge: 68, dependents: [], wages: 0, interestIncome: 900 }),
    );
    expect(retiree.federal.standardDeduction).toBe(24150);
    expect(retiree.refundedCredits?.refundedPart).toBe(0);
  });

  it('gives the 2026 EIC Table amount in Publication 596, Example 2', () => {
    expect(
      computeFederalEitc({
        taxYear: 2026, qualifyingChildren: 2, marriedFilingJointly: true,
        earnedIncome: 33030, adjustedGrossIncome: 33555, investmentIncome: 525,
      }),
    ).toEqual({ credit: 6807, reason: 'credit' });
  });
});
