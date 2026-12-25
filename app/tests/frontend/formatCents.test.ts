import { describe, expect, it } from 'vitest';
import { formatCents } from '../../source/lib/format';

describe('formatCents', () => {
  it('shows whole cents as dollars', () => {
    expect(formatCents(492951)).toBe('$4,929.51');
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(5)).toBe('$0.05');
    expect(formatCents('1250')).toBe('$12.50');
    expect(formatCents(-4000)).toBe('-$40.00');
  });

  it('shows a dash when there is no amount', () => {
    for (const none of [null, undefined, '', 'abc']) expect(formatCents(none as never)).toBe('—');
  });
});
