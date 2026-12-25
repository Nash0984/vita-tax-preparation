import table2025 from './ty2025-tax-table.json';

const columns = {
  single: 2,
  married_joint: 3,
  married_separate: 4,
  head_of_household: 5,
} as const;

export function getFederalTaxTableCents(
  taxYear: number,
  taxableDollars: number,
  filingStatus: keyof typeof columns,
): number | undefined {
  if (taxYear !== table2025.taxYear || taxableDollars >= 100_000) return undefined;
  let lo = 0;
  let hi = table2025.rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const row = table2025.rows[mid];
    if (taxableDollars < row[0]) hi = mid;
    else if (taxableDollars >= row[1]) lo = mid + 1;
    else return row[columns[filingStatus]] * 100;
  }
  throw new Error('The IRS Tax Table does not cover this taxable income');
}
