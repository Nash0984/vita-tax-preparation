/** The 2025 form lines to keep with the return, and the four stored money columns in cents. */
import { FORM_1040_LINES_2025, type StoredForm1040For2025 } from '@shared/form1040For2025';
import type { Form1040Result2025 } from '../tax/authority/programs/federal/income-tax/form-1040-line-by-line';

export const TAX_YEAR_2025 = 2025;
const CENTS = 100;

export function figuresToStoreFor2025({ lines, checks, socialSecurity, premiumTaxCredit }: Form1040Result2025) {
  const stored: StoredForm1040For2025 = {
    taxYear: TAX_YEAR_2025,
    lines: Object.fromEntries(FORM_1040_LINES_2025.map(({ key }) => [key, lines[key]])) as StoredForm1040For2025['lines'],
    checks,
    taxableSocialSecurity: socialSecurity?.taxableBenefits ?? 0,
    premiumTaxCredit: premiumTaxCredit?.netPtcDollars ?? 0,
  };
  return {
    stored,
    columns: {
      adjustedGrossIncome: lines.line11a * CENTS,
      taxableIncome: lines.line15 * CENTS,
      totalTax: lines.line24 * CENTS,
      // The federal refund after tax withheld. Zero when tax is owed.
      refundAmount: lines.line34 * CENTS,
    },
  };
}
