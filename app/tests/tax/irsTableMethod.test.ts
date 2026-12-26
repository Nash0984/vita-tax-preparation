import { describe, expect, it } from 'vitest';
import { getFederalEitcParameters, getFederalIncomeTaxBrackets } from '@workspace/policy-parameters';
import {
  earnedIncomeCreditTableAmount,
  regularIncomeTax,
} from '../../server/tax/authority/programs/federal/income-tax/irs-table-method';
import taxTable2025 from '../fixtures/irs-2025-tax-table.json';
import taxTable2026 from '../fixtures/irs-2026-tax-table.json';
import eicTable2025 from '../fixtures/irs-2025-earned-income-credit-table.json';
import eicTable2026 from '../fixtures/irs-2026-earned-income-credit-table.json';

const STATUSES = ['single', 'married_filing_jointly', 'married_filing_separately', 'head_of_household'];

describe.each([[2025, taxTable2025], [2026, taxTable2026]])('%i Tax Table', (year, taxTable) => {
  it('has every published row, with no gap from $0 to $100,000', () => {
    expect(taxTable.rows).toHaveLength(2062);
    expect(taxTable.rows[0]![0]).toBe(0);
    expect(taxTable.rows.at(-1)![1]).toBe(100_000);
    taxTable.rows.slice(1).forEach((row, i) => expect(row[0]).toBe(taxTable.rows[i]![1]));
  });

  it.each(STATUSES)('gives the published tax at both ends of every row, %s', (status) => {
    const column = STATUSES.indexOf(status) + 2;
    const brackets = getFederalIncomeTaxBrackets(year, status);
    const wrong = taxTable.rows.filter(
      (row) =>
        regularIncomeTax(row[0]!, brackets) !== row[column] ||
        regularIncomeTax(row[1]! - 1, brackets) !== row[column],
    );
    expect(wrong).toEqual([]);
  });
});

describe('Tax Computation Worksheet, $100,000 and more', () => {
  // 2026 Tax Computation Worksheet, Publication 1040 (2026): multiply, then subtract.
  it.each([
    ['single', 100_000, 0.22, 5_288],
    ['single', 150_000, 0.24, 7_402],
    ['married_filing_jointly', 100_500, 0.12, 496],
    ['married_filing_jointly', 250_000, 0.24, 14_804],
    ['married_filing_separately', 400_000, 0.37, 38_917.75],
  ])('matches the Tax Computation Worksheet, %s $%i', (status, income, rate, subtract) => {
    expect(regularIncomeTax(income, getFederalIncomeTaxBrackets(2026, status))).toBe(
      Math.round(income * rate - subtract),
    );
  });

  it.each([-1, 10.5, Number.NaN])('refuses %s', (income) => {
    expect(() => regularIncomeTax(income, getFederalIncomeTaxBrackets(2026, 'single'))).toThrow(RangeError);
  });
});

describe.each([[2025, eicTable2025, 1374, 68_700], [2026, eicTable2026, 1405, 70_250]])('%i EIC Table', (year, eicTable, rowCount, lastIncome) => {
  const parameters = getFederalEitcParameters(year);
  const columns = (['other', 'joint'] as const).flatMap((range, r) =>
    [0, 1, 2, 3].map((children) => ({ range, children, column: 2 + r * 4 + children })),
  );

  it('has every published row, with no gap from $1', () => {
    expect(eicTable.rows).toHaveLength(rowCount);
    expect(eicTable.rows[0]![0]).toBe(1);
    expect(eicTable.rows.at(-1)![1]).toBe(lastIncome);
    eicTable.rows.slice(1).forEach((row, i) => expect(row[0]).toBe(eicTable.rows[i]![1]));
    expect(eicTable.rows.flat().filter((cell) => cell === null)).toHaveLength(eicTable.partialBands.length);
  });

  it.each(columns)('gives the published credit at both ends of every row, $range $children', ({ range, children, column }) => {
    const wrong = eicTable.rows.filter((row) => {
      const published = row[column];
      if (published === null) return false; // checked with its own end amount below
      return (
        earnedIncomeCreditTableAmount(row[0]!, parameters[children]!, range) !== published ||
        earnedIncomeCreditTableAmount(row[1]! - 1, parameters[children]!, range) !== published
      );
    });
    expect(wrong).toEqual([]);
  });

  it.each(eicTable.partialBands)('ends the credit part way through a row: $children children under $lessThan', (band) => {
    const range = parameters[band.children]!.phaseOutEnd.joint === band.lessThan ? 'joint' : 'other';
    const amount = (income: number) => earnedIncomeCreditTableAmount(income, parameters[band.children]!, range);
    expect(parameters[band.children]!.phaseOutEnd[range]).toBe(band.lessThan);
    expect(amount(band.atLeast)).toBe(band.credit);
    expect(amount(band.lessThan - 1)).toBe(band.credit);
    expect(amount(band.lessThan)).toBe(0);
  });

  it('is zero with no income', () => {
    expect(earnedIncomeCreditTableAmount(0, parameters[1]!, 'other')).toBe(0);
  });
});
