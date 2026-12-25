import { QUALITY_REVIEW_CHECKLIST, type ChecklistAnswer } from '../../shared/qualityReviewChecklist';

/** Every item answered "pass". */
export const passingChecklist = (): ChecklistAnswer[] =>
  QUALITY_REVIEW_CHECKLIST.map(item => ({ itemId: item.id, answer: 'pass' as const }));

/** All pass, except the listed items, which take the given answer. */
export const checklistWith = (overrides: Record<string, ChecklistAnswer>): ChecklistAnswer[] =>
  passingChecklist().map(answer => overrides[answer.itemId] ?? answer);
