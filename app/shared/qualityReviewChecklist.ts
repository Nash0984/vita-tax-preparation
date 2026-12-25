/**
 * Quality Review Checklist, IRS Publication 4012 as quoted in IRS Publication 5838
 * (Rev. 10-2026), section 5-3: "Reviewers must address every question on the
 * Quality Review Checklist".
 *
 * A review is accepted only when every item has one answer. A failed item sends
 * the return back to the preparer. The text of each item is the publication's
 * wording, so a later revision can be compared line by line.
 */

export type ChecklistAnswerValue = 'pass' | 'fail' | 'not_applicable';

export interface ChecklistItem {
  id: string;
  /** The publication's wording. */
  text: string;
  /** False when the item applies to every return, so "not applicable" is refused. */
  canBeNotApplicable: boolean;
}

export const CHECKLIST_SOURCE = 'IRS Publication 5838 (Rev. 10-2026), section 5-3, from Publication 4012';

export const QUALITY_REVIEW_CHECKLIST: readonly ChecklistItem[] = [
  {
    id: 'photo_id_reverified',
    text: "During quality review process, taxpayer's (and spouse's, if married filing jointly) photo ID is verified again by quality reviewer.",
    canBeNotApplicable: false,
  },
  {
    id: 'certification_and_scope',
    text: 'Verify volunteer return preparer and quality reviewer are certified to prepare/review this return and return is within scope of the program.',
    canBeNotApplicable: false,
  },
  {
    id: 'form_13614c_pages_answered',
    text: 'Verify all applicable questions on Form 13614-C, Pages 1 through 3 were answered. Any errors or incomplete information were: discussed with the taxpayer, corrected, notated on Form 13614-C',
    canBeNotApplicable: false,
  },
  {
    id: 'form_13614c_certified_area',
    text: 'All applicable information in the "must be completed by certified volunteer" gray-shaded area of Form 13614-C is completed.',
    canBeNotApplicable: false,
  },
  {
    id: 'form_13614c_preparer_comments',
    text: 'Check Form 13614-C for additional comments left by the return preparer.',
    canBeNotApplicable: false,
  },
  {
    id: 'identifiers_verified',
    text: 'Names, addresses, SSNs, ITINs, and EINs are verified and correct on the return.',
    canBeNotApplicable: false,
  },
  { id: 'filing_status', text: 'Filing status is correct.', canBeNotApplicable: false },
  {
    id: 'dependency_determinations',
    text: "Dependency determinations are correct. If Taxpayer can be claimed as a dependent on someone else's return, verify that it is properly recorded in the basic information section.",
    canBeNotApplicable: true,
  },
  {
    id: 'income_verified',
    text: 'All Income on Form 13614-C (with or without source documents) indicated on Pages 2 and 3 is verified and correct.',
    canBeNotApplicable: false,
  },
  {
    id: 'adjustments_to_income',
    text: 'All applicable adjustments to income are verified and correct.',
    canBeNotApplicable: true,
  },
  { id: 'deductions', text: 'Standard or itemized deductions are correct.', canBeNotApplicable: false },
  { id: 'credits', text: 'All eligible credits are correct.', canBeNotApplicable: false },
  {
    id: 'aca_provisions',
    text: 'All applicable provisions of Affordable Care Act (ACA) were considered for each person named on the tax return and are correct.',
    canBeNotApplicable: false,
  },
  {
    id: 'withholding_and_estimates',
    text: 'Federal income tax withholding and estimated tax payments are correct.',
    canBeNotApplicable: true,
  },
  {
    id: 'direct_deposit',
    text: 'Direct deposit/debit and checking/saving routing and account numbers are correct .',
    canBeNotApplicable: true,
  },
  {
    id: 'return_types',
    text: 'Confirm federal and state return types are correct (for example, e-file or paper).',
    canBeNotApplicable: false,
  },
  { id: 'sidn', text: 'SIDN is included and correct on the return.', canBeNotApplicable: true },
  {
    id: 'taxpayer_advised_of_responsibility',
    text: 'Advise taxpayers before they sign the return of their responsibility for information on their return. This must be done after the quality review process.',
    canBeNotApplicable: false,
  },
];

export interface ChecklistAnswer {
  itemId: string;
  answer: ChecklistAnswerValue;
  /** Required for "fail" (what was wrong) and for "not_applicable" (why). */
  reason?: string;
}

export type ChecklistStatus = 'passed' | 'failed' | 'incomplete' | 'invalid';

export interface ChecklistEvaluation {
  status: ChecklistStatus;
  /** Item ids with no answer. */
  missing: string[];
  /** Item ids answered "fail". */
  failed: string[];
  /** Plain problems: unknown id, duplicate, bad answer, missing reason. */
  problems: string[];
}

const MIN_REASON_LENGTH = 10;
const ANSWERS: readonly string[] = ['pass', 'fail', 'not_applicable'];

/**
 * Decides what a set of answers means. Fails closed: anything that is not a
 * complete set with no "fail" is not "passed". "invalid" wins over "incomplete"
 * wins over "failed" wins over "passed".
 */
export function evaluateChecklist(answers: unknown): ChecklistEvaluation {
  const problems: string[] = [];
  if (!Array.isArray(answers)) {
    return { status: 'invalid', missing: QUALITY_REVIEW_CHECKLIST.map(i => i.id), failed: [], problems: ['answers must be a list'] };
  }
  const byId = new Map<string, ChecklistAnswer>();
  answers.forEach((raw: unknown) => {
    const entry = (raw ?? {}) as Partial<ChecklistAnswer>;
    const item = QUALITY_REVIEW_CHECKLIST.find(i => i.id === entry.itemId);
    if (!item) {
      problems.push(`unknown item: ${String(entry.itemId)}`);
      return;
    }
    if (byId.has(item.id)) {
      problems.push(`duplicate answer: ${item.id}`);
      return;
    }
    if (typeof entry.answer !== 'string' || !ANSWERS.includes(entry.answer)) {
      problems.push(`bad answer for ${item.id}`);
      return;
    }
    const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
    if (entry.answer === 'not_applicable' && !item.canBeNotApplicable) {
      problems.push(`${item.id} applies to every return and cannot be not_applicable`);
      return;
    }
    if (entry.answer === 'not_applicable' && reason.length < MIN_REASON_LENGTH) {
      problems.push(`${item.id} needs a reason of at least ${MIN_REASON_LENGTH} characters`);
      return;
    }
    if (entry.answer === 'fail' && reason.length === 0) {
      problems.push(`${item.id} needs a reason that says what was wrong`);
      return;
    }
    byId.set(item.id, entry as ChecklistAnswer);
  });
  const missing = QUALITY_REVIEW_CHECKLIST.filter(i => !byId.has(i.id)).map(i => i.id);
  const failed = QUALITY_REVIEW_CHECKLIST.filter(i => byId.get(i.id)?.answer === 'fail').map(i => i.id);
  let status: ChecklistStatus = 'passed';
  if (failed.length > 0) status = 'failed';
  if (missing.length > 0) status = 'incomplete';
  if (problems.length > 0) status = 'invalid';
  return { status, missing, failed, problems };
}
