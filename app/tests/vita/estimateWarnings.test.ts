/**
 * When the estimate warns that the refundable child tax credit may be too high.
 * Schedule 8812 (2025) and its instructions: with 3 or more qualifying children
 * Credit Limit Worksheet B applies. A qualifying child is under 17.
 *
 * 2024 uses the older calculation, which does not model it. 2025 follows Schedule 8812 line by line.
 */
import { describe, expect, it } from 'vitest';
import { estimateFederalTax, estimateRequestSchema } from '../../server/vita/tools/estimate';

const child = (age: number) => ({ age, relationship: 'child' });
const warnings = async (dependents: { age: number; relationship: string }[], taxYear = 2024) =>
  (await estimateFederalTax(estimateRequestSchema.parse({ taxYear, filingStatus: 'head_of_household', dependents, wages: 24000 }))).warnings;
const WORKSHEET_B = /Credit Limit Worksheet B/;

describe('estimate warnings about Credit Limit Worksheet B', () => {
  it.each([
    ['3 children under 17', [child(5), child(9), child(16)], true],
    ['4 children under 17', [child(2), child(5), child(9), child(16)], true],
    ['2 children under 17', [child(5), child(9)], false],
    ['2 children under 17 and one who is 17', [child(5), child(9), child(17)], false],
    ['2 children under 17 and another relative of 10', [child(5), child(9), { age: 10, relationship: 'other_dependent' }], false],
  ])('%s', async (_name, dependents, warned) => {
    expect((await warnings(dependents)).some((w) => WORKSHEET_B.test(w))).toBe(warned);
  });

  it('gives no child tax credit warning when there are no children', async () => {
    expect(await warnings([])).toEqual([]);
  });

  it('for 2025 says the credit can be too low with 3 children, and never too high', async () => {
    const three = (await warnings([child(5), child(9), child(16)], 2025)).join(' ');
    expect(three).toMatch(/With 3 or more children, the additional child tax credit can be higher/);
    expect(three).not.toMatch(WORKSHEET_B);
    expect((await warnings([child(5), child(9)], 2025)).join(' ')).not.toMatch(/additional child tax credit/);
  });
});
