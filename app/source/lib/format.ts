/**
 * format.ts - small display helpers. None of these persist data.
 */

/** Mask an SSN so only the last 4 digits are shown, e.g. "***-**-1234". */
export function maskSsn(value: string | null | undefined): string {
  if (!value) return '';
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '•••';
  const last4 = digits.slice(-4);
  return `•••-••-${last4}`;
}

/** Format a number as US currency for display. */
export function formatCurrency(
  value: number | string | null | undefined,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = typeof value === 'string' ? Number(value) : value;
  if (Number.isNaN(num)) return '—';
  return num.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Whole cents (how returns store money) shown as dollars. */
export function formatCents(
  value: number | string | null | undefined,
): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = typeof value === 'string' ? Number(value) : value;
  if (Number.isNaN(num)) return '—';
  return formatCurrency(num / 100);
}

/** Format an ISO date/time for display; falls back gracefully. */
export function formatDate(
  value: string | number | Date | null | undefined,
): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
