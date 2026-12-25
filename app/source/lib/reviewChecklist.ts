/**
 * The reviewer's checklist form (Pub 5838 section 5-3, 18 items from Pub 4012). The wording and the
 * rules about which items may be "not applicable" come from shared/qualityReviewChecklist.ts, the same
 * file the server uses, so the screen and the server cannot drift apart.
 */
import { QUALITY_REVIEW_CHECKLIST, type ChecklistAnswer, type ChecklistAnswerValue } from '@shared/qualityReviewChecklist';

export type ChoiceValue = '' | ChecklistAnswerValue;

export interface ItemState {
  choice: ChoiceValue;
  reason: string;
}

export type ChecklistState = Record<string, ItemState>;

/** The server's own minimum for a reason, in characters. */
export const MIN_REASON_LENGTH = 10;

export const emptyChecklistState = (): ChecklistState =>
  Object.fromEntries(QUALITY_REVIEW_CHECKLIST.map((item) => [item.id, { choice: '' as ChoiceValue, reason: '' }]));

export function validateChecklistState(state: ChecklistState): Record<string, string> {
  const errors: Record<string, string> = {};
  QUALITY_REVIEW_CHECKLIST.forEach((item) => {
    const entry = state[item.id] ?? { choice: '', reason: '' };
    if (entry.choice === '') {
      errors[item.id] = 'Choose an answer.';
    } else if (entry.choice === 'not_applicable' && !item.canBeNotApplicable) {
      errors[item.id] = 'This item applies to every return. Choose pass or fail.';
    } else if (entry.choice !== 'pass' && entry.reason.trim().length < MIN_REASON_LENGTH) {
      errors[item.id] =
        entry.choice === 'fail'
          ? `Say what was wrong, at least ${MIN_REASON_LENGTH} characters.`
          : `Say why it does not apply, at least ${MIN_REASON_LENGTH} characters.`;
    }
  });
  return errors;
}

export function toAnswers(state: ChecklistState): ChecklistAnswer[] {
  return QUALITY_REVIEW_CHECKLIST.map((item) => {
    const entry = state[item.id];
    const answer = entry.choice as ChecklistAnswerValue;
    return answer === 'pass' ? { itemId: item.id, answer } : { itemId: item.id, answer, reason: entry.reason.trim() };
  });
}

/** The review is recorded and current when none of these codes is missing. */
const REVIEW_CODES = ['quality_review', 'quality_review_matches_return', 'quality_review_checklist', 'preparer_attestation', 'form1040_xml'];

export function reviewIsCurrent(missing: string[]): boolean {
  return !REVIEW_CODES.some((code) => missing.includes(code));
}

export function maskSsn(ssn: string): string {
  const digits = ssn.replace(/\D/g, '');
  return digits.length === 9 ? `***-**-${digits.slice(5)}` : '***-**-****';
}
