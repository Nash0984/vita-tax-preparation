import { describe, expect, it } from 'vitest';
import { computeRetentionDeadline } from '../../server/compliance/retention.service';

describe('computeRetentionDeadline', () => {
  it('keeps a tax record for seven years from the given date', () => {
    expect(computeRetentionDeadline('tax_7yr', new Date('2026-04-15T12:00:00Z')).toISOString()).toBe('2033-04-15T12:00:00.000Z');
  });

  it('keeps a record of an unknown kind just as long, never shorter', () => {
    expect(computeRetentionDeadline('unknown', new Date('2026-04-15T12:00:00Z')).getUTCFullYear()).toBe(2033);
  });

  it('starts from today when no date is given, and leaves the given date alone', () => {
    const base = new Date('2026-04-15T12:00:00Z');
    computeRetentionDeadline('tax_7yr', base);
    expect(base.toISOString()).toBe('2026-04-15T12:00:00.000Z');
    expect(computeRetentionDeadline('tax_7yr').getFullYear()).toBe(new Date().getFullYear() + 7);
  });
});
