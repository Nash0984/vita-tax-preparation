import { describe, expect, it } from 'vitest';
import {
  CHECKLIST_SOURCE,
  QUALITY_REVIEW_CHECKLIST,
  evaluateChecklist,
  type ChecklistAnswer,
} from '../../shared/qualityReviewChecklist';
import { checklistWith, passingChecklist } from '../fixtures/qualityChecklist';

const ITEM_COUNT = 18;
const LONG_REASON = 'Not on this return, confirmed with the taxpayer.';

const withoutItem = (id: string): ChecklistAnswer[] => passingChecklist().filter(a => a.itemId !== id);
const neverNotApplicable = QUALITY_REVIEW_CHECKLIST.filter(i => !i.canBeNotApplicable);
const mayBeNotApplicable = QUALITY_REVIEW_CHECKLIST.filter(i => i.canBeNotApplicable);

describe('quality review checklist data', () => {
  it('has the 18 items of Pub 5838 section 5-3, with unique ids and the source named', () => {
    expect(QUALITY_REVIEW_CHECKLIST).toHaveLength(ITEM_COUNT);
    expect(new Set(QUALITY_REVIEW_CHECKLIST.map(i => i.id)).size).toBe(ITEM_COUNT);
    expect(CHECKLIST_SOURCE).toMatch(/5838/);
    QUALITY_REVIEW_CHECKLIST.forEach(item => expect(item.text.length).toBeGreaterThan(20));
  });

  it('ends with the advice to the taxpayer, which must come after the review', () => {
    expect(QUALITY_REVIEW_CHECKLIST.at(-1)?.id).toBe('taxpayer_advised_of_responsibility');
  });
});

describe('evaluateChecklist, one row per item missing', () => {
  QUALITY_REVIEW_CHECKLIST.forEach(item => {
    it(`${item.id} unanswered is incomplete`, () => {
      const result = evaluateChecklist(withoutItem(item.id));
      expect(result.status).toBe('incomplete');
      expect(result.missing).toEqual([item.id]);
    });
  });
});

describe('evaluateChecklist outcomes', () => {
  const rows: ReadonlyArray<{ name: string; answers: unknown; status: string }> = [
    { name: 'all pass', answers: passingChecklist(), status: 'passed' },
    { name: 'empty list', answers: [], status: 'incomplete' },
    { name: 'not a list', answers: { filing_status: 'pass' }, status: 'invalid' },
    { name: 'null', answers: null, status: 'invalid' },
    { name: 'one fail with a reason', answers: checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail', reason: 'Head of household, not single' } }), status: 'failed' },
    { name: 'a fail without a reason', answers: checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail' } }), status: 'invalid' },
    { name: 'a fail with a blank reason', answers: checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail', reason: '   ' } }), status: 'invalid' },
    { name: 'unknown item id', answers: [...passingChecklist(), { itemId: 'made_up', answer: 'pass' }], status: 'invalid' },
    { name: 'duplicate item', answers: [...passingChecklist(), { itemId: 'filing_status', answer: 'pass' }], status: 'invalid' },
    { name: 'an answer that is not allowed', answers: checklistWith({ credits: { itemId: 'credits', answer: 'maybe' as never } }), status: 'invalid' },
    { name: 'an entry with no item id', answers: [...passingChecklist(), {}], status: 'invalid' },
    { name: 'invalid wins over a fail', answers: [...checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail', reason: 'Wrong status' } }), { itemId: 'made_up', answer: 'pass' }], status: 'invalid' },
    { name: 'incomplete wins over a fail', answers: checklistWith({ filing_status: { itemId: 'filing_status', answer: 'fail', reason: 'Wrong status' } }).filter(a => a.itemId !== 'credits'), status: 'incomplete' },
  ];
  rows.forEach(row => {
    it(`${row.name} is ${row.status}`, () => {
      expect(evaluateChecklist(row.answers).status).toBe(row.status);
    });
  });
});

describe('evaluateChecklist, not applicable', () => {
  mayBeNotApplicable.forEach(item => {
    it(`${item.id} may be not applicable with a reason`, () => {
      const answers = checklistWith({ [item.id]: { itemId: item.id, answer: 'not_applicable', reason: LONG_REASON } });
      expect(evaluateChecklist(answers).status).toBe('passed');
    });
    it(`${item.id} not applicable without a reason is invalid`, () => {
      const answers = checklistWith({ [item.id]: { itemId: item.id, answer: 'not_applicable' } });
      expect(evaluateChecklist(answers).status).toBe('invalid');
    });
    it(`${item.id} not applicable with a short reason is invalid`, () => {
      const answers = checklistWith({ [item.id]: { itemId: item.id, answer: 'not_applicable', reason: 'n/a' } });
      expect(evaluateChecklist(answers).status).toBe('invalid');
    });
  });
  neverNotApplicable.forEach(item => {
    it(`${item.id} applies to every return and refuses not applicable`, () => {
      const answers = checklistWith({ [item.id]: { itemId: item.id, answer: 'not_applicable', reason: LONG_REASON } });
      const result = evaluateChecklist(answers);
      expect(result.status).toBe('invalid');
      expect(result.problems.join(' ')).toContain(item.id);
    });
  });
});
