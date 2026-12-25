/**
 * Rules from Pub 5838 (VITA/TCE Intake/Interview and Quality Review Handbook), chapter 6.
 *
 * - The taxpayer is told about a rejection within 24 hours.
 * - A rejected return can be corrected and sent again without new signatures only when "Total income"
 *   or "AGI" changed by no more than $50, and "Total tax", "Federal income tax withheld", "Refund" and
 *   "Amount you owe" each changed by no more than $14.
 *
 * Both rules fail closed. A missing time or a missing figure counts as overdue or as needing signatures.
 */

export const REJECT_NOTICE_HOURS = 24;
const MS_PER_HOUR = 3_600_000;
const MS_PER_MINUTE = 60_000;

export const REJECT_RESIGNATURE_LIMITS = { incomeDollars: 50, taxDollars: 14 } as const;

export function rejectNoticeDueAt(rejectedAt: Date): Date {
  return new Date(rejectedAt.getTime() + REJECT_NOTICE_HOURS * MS_PER_HOUR);
}

/** The columns to write whenever a return becomes rejected, whichever path settles it. */
export function rejectClockFields(rejectedAt: Date) {
  return {
    rejectedAt,
    rejectNoticeDueAt: rejectNoticeDueAt(rejectedAt),
    // A new rejection starts a new notice. Earlier advice no longer counts.
    rejectNoticeAdvisedAt: null,
    rejectNoticeAdvisedBy: null,
  };
}

export type RejectNoticeFields = {
  efileStatus: string;
  rejectedAt: Date | null;
  rejectNoticeDueAt: Date | null;
  rejectNoticeAdvisedAt: Date | null;
};

export type RejectNoticeState =
  | { state: 'not_rejected' }
  | { state: 'due'; dueAt: Date }
  | { state: 'overdue'; dueAt: Date | null; overdueMinutes: number | null; reason?: 'no_due_time' }
  | { state: 'advised'; dueAt: Date; advisedAt: Date }
  | { state: 'advised_late'; dueAt: Date; advisedAt: Date };

export function rejectNoticeStatus(ret: RejectNoticeFields, now: Date): RejectNoticeState {
  if (ret.efileStatus !== 'rejected') return { state: 'not_rejected' };
  const dueAt = ret.rejectNoticeDueAt ?? (ret.rejectedAt ? rejectNoticeDueAt(ret.rejectedAt) : null);
  if (!dueAt) return { state: 'overdue', dueAt: null, overdueMinutes: null, reason: 'no_due_time' };
  if (ret.rejectNoticeAdvisedAt) {
    const advisedAt = ret.rejectNoticeAdvisedAt;
    return advisedAt.getTime() <= dueAt.getTime() ? { state: 'advised', dueAt, advisedAt } : { state: 'advised_late', dueAt, advisedAt };
  }
  if (now.getTime() <= dueAt.getTime()) return { state: 'due', dueAt };
  return { state: 'overdue', dueAt, overdueMinutes: Math.floor((now.getTime() - dueAt.getTime()) / MS_PER_MINUTE) };
}

export type ReturnFigures = {
  totalIncome?: number | null;
  adjustedGrossIncome?: number | null;
  totalTax?: number | null;
  federalWithholding?: number | null;
  refund?: number | null;
  amountOwed?: number | null;
};

const INCOME_FIGURES = ['totalIncome', 'adjustedGrossIncome'] as const;
const TAX_FIGURES = ['totalTax', 'federalWithholding', 'refund', 'amountOwed'] as const;

export function resignatureRequired(
  original: ReturnFigures,
  corrected: ReturnFigures,
): { required: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const check = (field: keyof ReturnFigures, limit: number) => {
    const before = original[field];
    const after = corrected[field];
    const known = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
    if (!known(before) || !known(after) || Math.abs(after - before) > limit) reasons.push(field);
  };
  INCOME_FIGURES.forEach(field => check(field, REJECT_RESIGNATURE_LIMITS.incomeDollars));
  TAX_FIGURES.forEach(field => check(field, REJECT_RESIGNATURE_LIMITS.taxDollars));
  return { required: reasons.length > 0, reasons };
}
