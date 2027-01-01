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
    checkedOn: '2027-01-01',
    title: '2026 returns cannot be filed yet',
    summary:
      'You can prepare, review and sign a 2026 return here, but not file it. The amounts come from the final 2026 Form 1040, its final schedules and the IRS tax tables.',
    waitsOn: [
      'Schedule 3-A (Form 1040), the form for the refunded part of four credits, is still an IRS draft.',
      'T.D. 10064 (91 FR 85190, published Dec. 23, 2026) takes effect Feb. 22, 2027 (applicable to tax years ending on or after Dec. 23, 2026).',
      'Pending litigation challenging the rule: Center for Taxpayer Rights v. IRS (D.D.C. No. 1:26-cv-04508, filed Dec. 22, 2026) and Cambridge Economic Opportunity Committee v. IRS (CEOC v. IRS, D. Mass. No. 1:26-cv-15634, filed Dec. 23, 2026).',
      'A separate lawsuit challenges the citizenship question on page 1 of the 2026 Form 1040: League of United Latin American Citizens v. IRS (LULAC v. IRS, D.D.C. No. 1:26-cv-04317, filed Dec. 9, 2026).',
      'The 2026 Form 1040 instructions are still an IRS draft.',
      'The IRS has not opened e-file for 2026 returns.',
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
