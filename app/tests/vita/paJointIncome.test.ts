import { describe, expect, it } from 'vitest';
import { estimatePennsylvania, paEstimateRequestSchema } from '../../server/vita/tools/paEstimate';
import { combineSpouseClass } from '../../server/vita/pa40/jointIncome';

/**
 * Rule, 2025 PA-40 instructions (PA-40 IN), "Joint Income - Joint Returns", read 2026-12-26 at
 * https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40in.pdf :
 *   "PA law does not allow spouses to offset income and losses with each other, even when both have activity in the
 *   same income class. 1. If each realizes a net profit, gain, or income, add the net income amounts together and
 *   report that total on the appropriate line. 2. If each realizes a net loss, add the net losses and report that
 *   total on the appropriate line. 3. If one spouse has a net profit, income or gain and the other spouse has a net
 *   loss, report only the net income on the appropriate line. Do not take into account the spouse's loss."
 */
describe('combineSpouseClass', () => {
  it.each([
    [10000, 5000, 15000, 'both have income: add'],
    [-3000, -2000, -5000, 'both have a loss: add the losses'],
    [10000, -4000, 10000, 'income and a loss: only the income, the loss is ignored'],
    [-4000, 10000, 10000, 'the same, other way round'],
    [0, -4000, -4000, 'a loss and nothing: nothing is offset, the loss stands on its own (the instructions do not say this case in words)'],
    [-4000, 0, -4000, 'the same, other way round'],
    [0, 7000, 7000, 'income and nothing'],
    [0, 0, 0, 'nothing'],
  ])('taxpayer %i and spouse %i report %i (%s)', (taxpayer, spouse, reported) => {
    expect(combineSpouseClass(taxpayer, spouse)).toBe(reported);
  });
});

/**
 * The instructions' own worked example (checked by the parent session in the full PDF, sha256
 * e8996504a4302a65055e697ba6301a3e41a411a4802645a5fc5f653f7538c172): Mary has 5,000 and Ben has 35,000 of
 * business income, and a joint store loses 8,000. The joint loss is split equally, 4,000 each, so Mary has 1,000
 * and Ben has 31,000. Line 4 reports 32,000.
 */
describe('the worked example in the instructions', () => {
  it('combines Mary 1,000 and Ben 31,000 into 32,000 on line 4', () => {
    const mary = 5000 - 8000 / 2;
    const ben = 35000 - 8000 / 2;
    expect([mary, ben]).toEqual([1000, 31000]);
    expect(combineSpouseClass(mary, ben)).toBe(32000);
  });

  it('gives the same PA income through the estimate as a single 32,000 of business income', () => {
    const joint = estimatePennsylvania(paEstimateRequestSchema.parse({ ...baseRequest, netBusinessProfit: 1000, spouse: { netBusinessProfit: 31000 } }));
    const single = estimatePennsylvania(paEstimateRequestSchema.parse({ ...baseRequest, netBusinessProfit: 32000 }));
    expect(joint.jointIncome?.netBusinessProfit).toEqual({ taxpayer: 1000, spouse: 31000, reported: 32000 });
    expect(joint.pennsylvania.income.totalPAIncome).toBe(single.pennsylvania.income.totalPAIncome);
  });
});

const baseRequest = {
  taxYear: 2025,
  compensationIncome: 0,
  paResidentCredit: 0,
  federalEarnedIncomeCredit: 0,
  taxForgiveness: { eligibilityIncomeDollars: 32000, filingCategory: 'married', dependentChildren: 0 },
} as const;

const base = {
  taxYear: 2025,
  compensationIncome: 30000,
  paResidentCredit: 0,
  federalEarnedIncomeCredit: 0,
  taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'married', dependentChildren: 0 },
} as const;
const run = (overrides: Record<string, unknown> = {}) => estimatePennsylvania(paEstimateRequestSchema.parse({ ...base, ...overrides }));

describe('Pennsylvania estimate with the spouse kept separate', () => {
  it('does not let a spouse loss reduce the taxpayer income', () => {
    const joint = run({ netBusinessProfit: 10000, spouse: { netBusinessProfit: -4000 } });
    const alone = run({ netBusinessProfit: 10000 });
    expect(joint.pennsylvania.income.totalPAIncome).toBe(alone.pennsylvania.income.totalPAIncome);
    expect(joint.pennsylvania.paStateTax).toBe(alone.pennsylvania.paStateTax);
    // The same numbers netted together would lower the income. They must not.
    const netted = run({ netBusinessProfit: 6000 });
    expect(joint.pennsylvania.income.totalPAIncome).toBeGreaterThan(netted.pennsylvania.income.totalPAIncome);
  });

  it('adds two incomes in the same class', () => {
    const joint = run({ rentalRoyaltyIncome: 2000, spouse: { rentalRoyaltyIncome: 3000 } });
    expect(joint.pennsylvania.income.totalPAIncome).toBe(run({ rentalRoyaltyIncome: 5000 }).pennsylvania.income.totalPAIncome);
  });

  it('keeps two losses as one total loss that does not reduce other classes', () => {
    const joint = run({ netGainFromProperty: -1000, spouse: { netGainFromProperty: -500 } });
    expect(joint.pennsylvania.income.totalPAIncome).toBe(run().pennsylvania.income.totalPAIncome);
    expect(joint.jointIncome?.netGainFromProperty).toEqual({ taxpayer: -1000, spouse: -500, reported: -1500 });
  });

  it('shows each spouse and the reported line for the three classes that allow a loss', () => {
    const joint = run({ netBusinessProfit: 10000, spouse: { netBusinessProfit: -4000, rentalRoyaltyIncome: 1200 } });
    expect(joint.jointIncome).toEqual({
      netBusinessProfit: { taxpayer: 10000, spouse: -4000, reported: 10000 },
      netGainFromProperty: { taxpayer: 0, spouse: 0, reported: 0 },
      rentalRoyaltyIncome: { taxpayer: 0, spouse: 1200, reported: 1200 },
    });
  });

  it('is unchanged when no spouse amounts are sent', () => {
    expect(run({ netBusinessProfit: 8000 }).jointIncome).toBeUndefined();
  });

  it('refuses a spouse field it does not know, and a non whole number', () => {
    expect(() => paEstimateRequestSchema.parse({ ...base, spouse: { compensationIncome: 1 } })).toThrow();
    expect(() => paEstimateRequestSchema.parse({ ...base, spouse: { netBusinessProfit: 1.5 } })).toThrow();
  });
});
