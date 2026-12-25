/**
 * Small pure test helpers (no DB, no network).
 */

/** Convert a dollar amount to integer cents. */
export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

/** Convert integer cents back to dollars. */
export function fromCents(cents: number): number {
  return cents / 100;
}

/** Format an integer-cents amount as USD currency (e.g. 4500000 -> "$45,000.00"). */
export function formatCurrency(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}

/** Assert (return boolean) that a string contains no SSN-like sequences. */
export function hasSsnLike(text: string): boolean {
  return /\b\d{3}-?\d{2}-?\d{4}\b/.test(text);
}
