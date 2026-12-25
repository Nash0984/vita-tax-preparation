import { describe, expect, it } from 'vitest';
import { QUALITY_REVIEW_CHECKLIST, evaluateChecklist } from '../../shared/qualityReviewChecklist';
import {
  MIN_REASON_LENGTH,
  emptyChecklistState,
  maskSsn,
  reviewIsCurrent,
  toAnswers,
  validateChecklistState,
  type ChecklistState,
} from '../../source/lib/reviewChecklist';

const allPass = (): ChecklistState => {
  const state = emptyChecklistState();
  Object.keys(state).forEach((id) => {
    state[id] = { choice: 'pass', reason: '' };
  });
  return state;
};

describe('review checklist form', () => {
  it('starts with all 18 items unanswered, and asks for every one', () => {
    const state = emptyChecklistState();
    expect(Object.keys(state)).toHaveLength(18);
    expect(Object.keys(validateChecklistState(state))).toHaveLength(18);
  });

  it('accepts all pass, and the server accepts the answers it builds', () => {
    expect(validateChecklistState(allPass())).toEqual({});
    expect(evaluateChecklist(toAnswers(allPass())).status).toBe('passed');
  });

  it('sends a reason only for fail and not applicable', () => {
    const state = allPass();
    state.credits = { choice: 'fail', reason: '  EITC child does not qualify  ' };
    state.sidn = { choice: 'not_applicable', reason: 'No SIDN is needed in this state.' };
    const answers = toAnswers(state);
    expect(answers.find((a) => a.itemId === 'credits')).toEqual({ itemId: 'credits', answer: 'fail', reason: 'EITC child does not qualify' });
    expect(answers.find((a) => a.itemId === 'sidn')).toEqual({ itemId: 'sidn', answer: 'not_applicable', reason: 'No SIDN is needed in this state.' });
    expect(answers.find((a) => a.itemId === 'filing_status')).toEqual({ itemId: 'filing_status', answer: 'pass' });
    expect(evaluateChecklist(answers).status).toBe('failed');
  });

  it('asks for a reason of at least the server minimum on fail and on not applicable', () => {
    const short = 'x'.repeat(MIN_REASON_LENGTH - 1);
    const state = allPass();
    state.credits = { choice: 'fail', reason: short };
    state.sidn = { choice: 'not_applicable', reason: short };
    const errors = validateChecklistState(state);
    expect(Object.keys(errors).sort()).toEqual(['credits', 'sidn']);
    expect(errors.credits).toMatch(/what was wrong/);
    expect(errors.sidn).toMatch(/does not apply/);
  });

  it('refuses not applicable on every item that applies to every return', () => {
    QUALITY_REVIEW_CHECKLIST.filter((item) => !item.canBeNotApplicable).forEach((item) => {
      const state = allPass();
      state[item.id] = { choice: 'not_applicable', reason: 'This reason is long enough.' };
      expect(Object.keys(validateChecklistState(state)), item.id).toEqual([item.id]);
    });
  });
});

describe('review status', () => {
  it('is current only when no review related code is missing', () => {
    expect(reviewIsCurrent(['taxpayer_advice', 'taxpayer_signature'])).toBe(true);
    ['quality_review', 'quality_review_matches_return', 'quality_review_checklist', 'preparer_attestation', 'form1040_xml'].forEach((code) => {
      expect(reviewIsCurrent([code]), code).toBe(false);
    });
  });
});

describe('masking an SSN', () => {
  it.each([['900-70-0101', '***-**-0101'], ['900700101', '***-**-0101'], ['12345', '***-**-****'], ['', '***-**-****']])('%s', (input, shown) => {
    expect(maskSsn(input)).toBe(shown);
  });
});
