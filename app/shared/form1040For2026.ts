/**
 * The 2026 Form 1040 as the app stores and shows it, in whole dollars.
 * Line numbers and order follow the final 2026 form (created 11/17/26).
 */
export const FORM_1040_LINES_2026 = [
  { key: 'line1z', line: '1z', label: 'Wages' },
  { key: 'lines2bTo7a', line: '2b to 7a', label: 'Interest, dividends and other taxable income' },
  { key: 'line8', line: '8', label: 'Business income and other income from Schedule 1' },
  { key: 'line9', line: '9', label: 'Total income' },
  { key: 'line10', line: '10', label: 'Adjustments to income' },
  { key: 'line11a', line: '11a', label: 'Adjusted gross income' },
  { key: 'line12e', line: '12e', label: 'Standard deduction' },
  { key: 'line13a', line: '13a', label: 'Schedule 1-A deductions, such as the senior deduction' },
  { key: 'line15', line: '15', label: 'Taxable income' },
  { key: 'line16', line: '16', label: 'Tax' },
  { key: 'line19', line: '19', label: 'Child tax credit or credit for other dependents' },
  { key: 'line20', line: '20', label: 'Credits from Schedule 3' },
  { key: 'line23', line: '23', label: 'Other taxes, such as self-employment tax' },
  { key: 'line24a', line: '24a', label: 'Total tax' },
  { key: 'line25d', line: '25d', label: 'Federal income tax withheld' },
  { key: 'line27a', line: '27a', label: 'Earned income credit' },
  { key: 'line28', line: '28', label: 'Additional child tax credit' },
  { key: 'line29', line: '29', label: 'American opportunity credit, refundable part' },
  { key: 'line32a', line: '32a', label: 'Refundable credits' },
  { key: 'line32b', line: '32b', label: 'Amount from Schedule 3-A' },
  { key: 'line34', line: '34', label: 'Refund' },
  { key: 'line37', line: '37', label: 'Amount you owe' },
] as const;

export type Form1040LineKey2026 = (typeof FORM_1040_LINES_2026)[number]['key'];

/** Kept with the return after it is calculated. Holds amounts only, never the filer's own answers. */
export interface StoredForm1040For2026 {
  taxYear: 2026;
  /** null while the Schedule 3-A answer is missing. */
  lines: Record<Form1040LineKey2026, number | null>;
  schedule3A: {
    formStatus: 'draft';
    ruleInForce: boolean;
    /** Line 6: the part of the credits that would be paid out. */
    refundedPart: number;
    answerNeeded: boolean;
  };
  /** Refund (positive) or amount owed (negative) for each Schedule 3-A result. */
  refundOrOwed: { creditsPaidOut: number; creditsNotPaidOut: number };
  /** Things the preparer checks by hand because the app does not ask. */
  checks: string[];
  /** Line 6b taxable Social Security and net premium tax credit (Form 8962 line 26), whole dollars. */
  taxableSocialSecurity?: number;
  premiumTaxCredit?: number;
}

/** The stored 2026 figures of a return, or null when it has none. */
export function storedForm1040For2026(form1040Data: unknown): StoredForm1040For2026 | null {
  const stored = (form1040Data as { form1040For2026?: StoredForm1040For2026 } | null | undefined)?.form1040For2026;
  return stored?.taxYear === 2026 && stored.lines ? stored : null;
}
