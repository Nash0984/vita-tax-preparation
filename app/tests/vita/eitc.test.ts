import { describe, expect, it } from 'vitest';
import { ManualReviewRequiredError } from '@workspace/policy-parameters';
import { buildEitcAtlas, computeFederalEitc } from '../../server/vita/tools/eitc';

const base = { taxYear: 2025, marriedFilingJointly: false, qualifyingChildren: 1 };
const at = (earned: number, extra: Partial<Parameters<typeof computeFederalEitc>[0]> = {}) =>
  computeFederalEitc({ ...base, earnedIncome: earned, adjustedGrossIncome: earned, ...extra });

describe('buildEitcAtlas TY2025', () => {
  const atlas = buildEitcAtlas(2025);

  it('lists 0 to 3 children with published maximum credits', () => {
    expect(atlas.federal.map((r) => [r.qualifyingChildren, r.maxCredit])).toEqual([
      [0, 649],
      [1, 4328],
      [2, 7152],
      [3, 8046],
    ]);
  });

  it('carries the phase-out ranges for joint and other filers', () => {
    const one = atlas.federal[1]!;
    expect(one.phaseOutStart).toEqual({ joint: 30470, other: 23350 });
    expect(one.phaseOutEnd).toEqual({ joint: 57554, other: 50434 });
  });

  it('includes the investment income limit', () => {
    expect(atlas.investmentIncomeLimit).toBeGreaterThan(10000);
  });

  it('includes the Pennsylvania percent and Maryland rates as published, not guessed', () => {
    expect(atlas.pennsylvaniaWorkingPennsylvaniansPercent).toBe(10);
    expect(atlas.maryland).toMatchObject({ stateRefundableRate: expect.any(Number) });
  });

  it('fails for a year with no approved EITC parameters', () => {
    expect(() => buildEitcAtlas(2031)).toThrow();
  });
});

// The amounts are rows of the 2025 EIC Table in the Form 1040 instructions.
describe('computeFederalEitc TY2025', () => {
  it('gives the table amount while the credit rises: 1 child, $10,000 earned', () => {
    expect(at(10000)).toEqual({ credit: 3409, reason: 'credit' });
  });

  it('reaches the maximum at the earned income limit: 1 child, $12,730', () => {
    expect(at(12730).credit).toBe(4328);
    expect(at(20000).credit).toBe(4328);
  });

  it('stays at the maximum up to the start of the phase-out: $23,350 single', () => {
    expect(at(23349).credit).toBe(4328);
    expect(at(23350).credit).toBe(4324);
  });

  it('gives the table amount while the credit falls: $40,000 single with 1 child', () => {
    expect(at(40000).credit).toBe(1663);
  });

  it('is 0 at the end of the phase-out and above it', () => {
    expect(at(50434)).toEqual({ credit: 0, reason: 'income_over_limit' });
    expect(at(80000).credit).toBe(0);
  });

  it('gives joint filers the higher phase-out range', () => {
    // $28,000 is before the joint start ($30,470) and after the other start ($23,350).
    expect(at(28000, { marriedFilingJointly: true }).credit).toBe(4328);
    expect(at(28000, { marriedFilingJointly: false }).credit).toBe(3581);
    expect(at(40000, { marriedFilingJointly: true }).credit).toBe(2801);
  });

  it('uses the greater of earned income and AGI for the phase-out', () => {
    expect(at(30000, { adjustedGrossIncome: 45000 }).credit).toBeLessThan(at(30000).credit);
  });

  it.each([
    [0, 8490, 649],
    [1, 12730, 4328],
    [2, 17880, 7152],
    [3, 17880, 8046],
  ])('reaches the published maximum for %i children at the earned income limit', (kids, income, max) => {
    expect(at(income, { qualifyingChildren: kids }).credit).toBe(max);
  });

  it('treats 4 or more children as 3', () => {
    expect(at(20000, { qualifyingChildren: 5 }).credit).toBe(at(20000, { qualifyingChildren: 3 }).credit);
  });

  it('is 0 with no earned income', () => {
    expect(at(0)).toEqual({ credit: 0, reason: 'no_earned_income' });
  });

  it('is 0 when investment income is over the limit', () => {
    const limit = buildEitcAtlas(2025).investmentIncomeLimit;
    expect(at(20000, { investmentIncome: limit }).credit).toBe(4328);
    expect(at(20000, { investmentIncome: limit + 1 })).toEqual({ credit: 0, reason: 'investment_income_over_limit' });
  });

  it('rounds to whole dollars', () => {
    expect(Number.isInteger(at(41234).credit)).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('rejects a non-finite income %s', (bad) => {
    expect(() => at(bad)).toThrow(RangeError);
  });

  it.each([-1, 1.5])('rejects %s qualifying children', (n) => {
    expect(() => at(20000, { qualifyingChildren: n })).toThrow(RangeError);
  });

  it('fails closed for an unapproved year', () => {
    expect(() => at(20000, { taxYear: 2031 })).toThrow(ManualReviewRequiredError);
  });
});
