/**
 * The tax years this app prepares, and what each one still waits on.
 *
 * A year is listed here once its federal amounts come from final IRS forms and
 * tables. `eFileOpen` stays false until the IRS opens its production system for
 * the year. To update a year: read each source again, then change the text and
 * `checkedOn` together.
 */
export const PREPARED_TAX_YEARS = [2026, 2025] as const;

export interface TaxYearNotice {
  taxYear: number;
  /** Date the sources were read, YYYY-MM-DD. */
  checkedOn: string;
  title: string;
  /** For everyone who sees the return. */
  summary: string;
  /** What is not out yet. */
  waitsOn: string[];
}

const NOTICES: Record<number, TaxYearNotice> = {
  2026: {
    taxYear: 2026,
    checkedOn: '2026-12-26',
    title: '2026 returns cannot be filed yet',
    summary:
      'You can prepare, review and practice signing a 2026 return here. The amounts come from the final 2026 Form 1040, its final schedules and the IRS tax tables.',
    waitsOn: [
      'Schedule 3-A, the form for the refunded part of four credits, is still an IRS draft.',
      'The 2026 Form 1040 instructions are still an IRS draft.',
      'The IRS has not opened e-file for 2026 returns.',
      'The Form 8879 text on the signing page is from an earlier IRS revision. The IRS revised it in December 2026.',
    ],
  },
};

/** What a return for this year still waits on, or null when nothing is known to be missing. */
export function taxYearNotice(taxYear: number): TaxYearNotice | null {
  return NOTICES[taxYear] ?? null;
}

/** False while the IRS does not take returns for the year. Such a return never reads as ready to send. */
export function eFileIsOpenFor(taxYear: number): boolean {
  return !(taxYear in NOTICES);
}

/** The year an intake gets when nobody chose one: last year. */
export function defaultTaxYear(now: Date): number {
  return now.getUTCFullYear() - 1;
}

export function isPreparedTaxYear(taxYear: number): boolean {
  return (PREPARED_TAX_YEARS as readonly number[]).includes(taxYear);
}
