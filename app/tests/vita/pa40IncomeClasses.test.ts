/**
 * Pennsylvania keeps the eight classes of income apart. Sources:
 * - PA-40 form, line 9: "Add only the positive income amounts from Lines 1c, 2, 3, 4, 5, 6, 7, and 8.
 *   DO NOT ADD any losses reported on Lines 4, 5, or 6."
 * - 2025 PA-40 instructions (PA-40 IN), income lines: "Under PA law, losses may only be reported on
 *   Lines 4, 5, and 6." and "You may not offset income in one PA income class with a loss in any other
 *   PA income class."
 * - 61 Pa. Code section 121.13(a) and (b): no offset of a gain in one class with a loss in another;
 *   a net loss in a class is entered as zero.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { FormPA40Generator, PennsylvaniaIncomeClassError } from '../../server/vita/pa40/formPA40Generator';
import { paEstimateRequestSchema } from '../../server/vita/tools/paEstimate';
import { federalResult, paInputHighIncome } from './paFixtures';

const base = { ...paInputHighIncome, compensationIncome: 30000 };
const FLAT_RATE = 0.0307;

describe('PA income classes stay apart', () => {
  let gen: FormPA40Generator;
  beforeEach(() => {
    gen = new FormPA40Generator();
  });

  const calc = (input: Record<string, number>) => gen.calculatePATax(federalResult(), { ...base, ...input }, 2025);

  const lossClasses = ['netBusinessProfit', 'netGainFromProperty', 'rentalRoyaltyIncome'] as const;

  lossClasses.forEach(field => {
    it(`a ${field} loss does not reduce compensation, and the loss stays visible on its line`, () => {
      const result = calc({ [field]: -5000 });
      expect(result.income[field]).toBe(-5000);
      expect(result.income.totalPAIncome).toBe(30000);
      expect(result.totalPATaxableIncome).toBe(30000);
      expect(result.paStateTax).toBe(Math.round(30000 * FLAT_RATE));
    });
  });

  it('a loss in one class does not reduce a gain in another class', () => {
    const result = calc({ netBusinessProfit: -8000, netGainFromProperty: 2500, rentalRoyaltyIncome: -100 });
    expect(result.income.totalPAIncome).toBe(30000 + 2500);
  });

  it('gains in classes 4, 5 and 6 still add', () => {
    expect(calc({ netBusinessProfit: 300, netGainFromProperty: 400, rentalRoyaltyIncome: 500 }).income.totalPAIncome).toBe(31200);
  });

  it('taxable income is never negative when only losses are reported', () => {
    const result = calc({ compensationIncome: 0, netBusinessProfit: -9000, netGainFromProperty: -1, rentalRoyaltyIncome: -20 });
    expect(result.income.totalPAIncome).toBe(0);
    expect(result.paStateTax).toBe(0);
  });

  const noLossClasses = ['compensationIncome', 'interestIncome', 'dividendIncome', 'estateTrustIncome', 'gamblingWinnings'] as const;

  noLossClasses.forEach(field => {
    it(`refuses a negative ${field}, because PA allows a loss only on lines 4, 5 and 6`, () => {
      const attempt = () => calc({ [field]: -1 });
      expect(attempt).toThrow(PennsylvaniaIncomeClassError);
      expect(attempt).toThrow(/lines 4, 5, and 6/);
    });
  });
});

describe('PA estimate request', () => {
  const request = {
    taxYear: 2025,
    paResidentCredit: 0,
    federalEarnedIncomeCredit: 0,
    taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
  };

  it('accepts a whole-dollar loss on lines 4, 5 and 6', () => {
    const parsed = paEstimateRequestSchema.safeParse({ ...request, netBusinessProfit: -500, netGainFromProperty: -1, rentalRoyaltyIncome: -20000 });
    expect(parsed.success).toBe(true);
  });

  it('still refuses a loss on any other line', () => {
    ['compensationIncome', 'interestIncome', 'dividendIncome', 'estateTrustIncome', 'gamblingWinnings'].forEach(field => {
      expect(paEstimateRequestSchema.safeParse({ ...request, [field]: -1 }).success).toBe(false);
    });
  });

  it('refuses a fractional loss', () => {
    expect(paEstimateRequestSchema.safeParse({ ...request, netBusinessProfit: -0.5 }).success).toBe(false);
  });
});
