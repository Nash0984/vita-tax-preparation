/**
 * Pub 5838 chapter 6: "inform the taxpayer of the rejection within 24 hours". Rejected data can be
 * corrected and retransmitted without new signatures only if "Total income" or "AGI" changes by no
 * more than $50, or "Total tax", "Federal income tax withheld", "Refund" or "Amount you owe" by no
 * more than $14.
 */
import { describe, expect, it } from 'vitest';

import {
  REJECT_NOTICE_HOURS,
  REJECT_RESIGNATURE_LIMITS,
  rejectClockFields,
  rejectNoticeDueAt,
  rejectNoticeStatus,
  resignatureRequired,
  type ReturnFigures,
} from '../../server/filing/rejectClock';

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const REJECTED_AT = new Date('2026-02-10T15:00:00.000Z');
const at = (offsetMs: number) => new Date(REJECTED_AT.getTime() + offsetMs);

describe('reject notice due time', () => {
  it('is 24 hours after the rejection', () => {
    expect(REJECT_NOTICE_HOURS).toBe(24);
    expect(rejectNoticeDueAt(REJECTED_AT).toISOString()).toBe('2026-02-11T15:00:00.000Z');
  });
});

describe('reject clock columns', () => {
  it('start the clock and clear any earlier advice', () => {
    expect(rejectClockFields(REJECTED_AT)).toEqual({
      rejectedAt: REJECTED_AT,
      rejectNoticeDueAt: new Date('2026-02-11T15:00:00.000Z'),
      rejectNoticeAdvisedAt: null,
      rejectNoticeAdvisedBy: null,
    });
  });
});

describe('reject notice status', () => {
  const rejected = { efileStatus: 'rejected', rejectedAt: REJECTED_AT, rejectNoticeDueAt: rejectNoticeDueAt(REJECTED_AT), rejectNoticeAdvisedAt: null };

  const rows: ReadonlyArray<{ name: string; now: Date; state: string }> = [
    { name: 'one minute after the rejection', now: at(MS_PER_MINUTE), state: 'due' },
    { name: 'at 23:59', now: at(24 * MS_PER_HOUR - MS_PER_MINUTE), state: 'due' },
    { name: 'at exactly 24:00', now: at(24 * MS_PER_HOUR), state: 'due' },
    { name: 'at 24:01', now: at(24 * MS_PER_HOUR + MS_PER_MINUTE), state: 'overdue' },
  ];
  rows.forEach(row => {
    it(`is ${row.state} ${row.name}`, () => {
      expect(rejectNoticeStatus(rejected, row.now).state).toBe(row.state);
    });
  });

  it('reports how many minutes overdue', () => {
    expect(rejectNoticeStatus(rejected, at(24 * MS_PER_HOUR + 5 * MS_PER_MINUTE))).toMatchObject({ state: 'overdue', overdueMinutes: 5 });
  });

  it('is advised when the taxpayer was told in time, and advised_late when told after the due time', () => {
    const inTime = { ...rejected, rejectNoticeAdvisedAt: at(2 * MS_PER_HOUR) };
    const late = { ...rejected, rejectNoticeAdvisedAt: at(25 * MS_PER_HOUR) };
    expect(rejectNoticeStatus(inTime, at(30 * MS_PER_HOUR)).state).toBe('advised');
    expect(rejectNoticeStatus(late, at(30 * MS_PER_HOUR)).state).toBe('advised_late');
    // Told exactly at the due time is still in time.
    const atDue = { ...rejected, rejectNoticeAdvisedAt: at(24 * MS_PER_HOUR) };
    expect(rejectNoticeStatus(atDue, at(30 * MS_PER_HOUR)).state).toBe('advised');
  });

  it('has no clock for a return that is not rejected', () => {
    ['draft', 'queued', 'transmitted', 'accepted'].forEach(efileStatus => {
      expect(rejectNoticeStatus({ ...rejected, efileStatus }, at(MS_PER_HOUR)).state).toBe('not_rejected');
    });
  });

  it('fails closed: a rejected return with no due time is overdue', () => {
    const state = rejectNoticeStatus({ efileStatus: 'rejected', rejectedAt: null, rejectNoticeDueAt: null, rejectNoticeAdvisedAt: null }, at(MS_PER_MINUTE));
    expect(state).toMatchObject({ state: 'overdue', reason: 'no_due_time' });
  });
});

describe('re-signature rule', () => {
  const original: ReturnFigures = { totalIncome: 40000, adjustedGrossIncome: 40000, totalTax: 3000, federalWithholding: 3500, refund: 500, amountOwed: 0 };

  it('states the limits as 50 and 14 dollars', () => {
    expect(REJECT_RESIGNATURE_LIMITS).toEqual({ incomeDollars: 50, taxDollars: 14 });
  });

  it('does not require new signatures when nothing changed', () => {
    expect(resignatureRequired(original, original)).toEqual({ required: false, reasons: [] });
  });

  const incomeFields = ['totalIncome', 'adjustedGrossIncome'] as const;
  incomeFields.forEach(field => {
    it(`${field}: a change of 50 is allowed and 51 needs new signatures, up or down`, () => {
      expect(resignatureRequired(original, { ...original, [field]: original[field]! + 50 }).required).toBe(false);
      expect(resignatureRequired(original, { ...original, [field]: original[field]! - 50 }).required).toBe(false);
      expect(resignatureRequired(original, { ...original, [field]: original[field]! + 51 })).toEqual({ required: true, reasons: [field] });
      expect(resignatureRequired(original, { ...original, [field]: original[field]! - 51 })).toEqual({ required: true, reasons: [field] });
    });
  });

  const taxFields = ['totalTax', 'federalWithholding', 'refund', 'amountOwed'] as const;
  taxFields.forEach(field => {
    it(`${field}: a change of 14 is allowed and 15 needs new signatures, up or down`, () => {
      expect(resignatureRequired(original, { ...original, [field]: original[field]! + 14 }).required).toBe(false);
      expect(resignatureRequired(original, { ...original, [field]: original[field]! + 15 })).toEqual({ required: true, reasons: [field] });
      expect(resignatureRequired(original, { ...original, [field]: original[field]! - 15 })).toEqual({ required: true, reasons: [field] });
    });
  });

  it('lists every figure that went over its limit', () => {
    const result = resignatureRequired(original, { ...original, totalIncome: 40100, totalTax: 3020 });
    expect(result).toEqual({ required: true, reasons: ['totalIncome', 'totalTax'] });
  });

  it('fails closed when a figure is missing on either side', () => {
    const { totalTax: _omit, ...partial } = original;
    expect(resignatureRequired(original, partial as ReturnFigures)).toEqual({ required: true, reasons: ['totalTax'] });
    expect(resignatureRequired(partial as ReturnFigures, original)).toEqual({ required: true, reasons: ['totalTax'] });
  });

  it('fails closed on a figure that is not a finite number', () => {
    expect(resignatureRequired(original, { ...original, refund: Number.NaN }).required).toBe(true);
  });
});
