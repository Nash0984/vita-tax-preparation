/**
 * Schedule 3-A (Form 1040), Federal Public Benefit, tax year 2026.
 *
 * Follows the IRS DRAFT created 6/24/26, read 2026-12-26:
 * https://www.irs.gov/pub/irs-dft/f1040s3a--dft.pdf
 * No final form is posted. The rule behind it is T.D. 10064, 91 FR 85190
 * (26 CFR 1.23-2, 1.24-3, 1.25A-7 and 1.32-4). Lawsuits ask a court to stop it, so the
 * arithmetic sits in this file alone and `ruleInForce: false` turns it off.
 *
 * Only the part of four credits that would be paid out is affected: the earned
 * income credit, the additional child tax credit, the refundable American
 * opportunity credit and the refundable adoption credit. The credits still
 * reduce tax for everyone, and withholding is never affected.
 *
 * This file never decides or guesses who qualifies. It applies the filer's own
 * answers to lines 7 and 8 and says when an answer is still needed.
 */

/** The filer's own answers. `eligible` is asked only when the filer wants the benefit. */
export type RefundedCreditAnswer =
  | { receive: false }
  | { receive: true; eligible: boolean };

export interface Schedule3AInput {
  /** Form 1040, line 32a. */
  line32a: number;
  /** Form 1040, line 31 (Schedule 3, line 15). */
  line31: number;
  /** Form 1040, line 24a. */
  line24a: number;
  /** Schedule 2, line 20. */
  schedule2Line20: number;
  ruleInForce: boolean;
  answer?: RefundedCreditAnswer;
}

export interface Schedule3AResult {
  /** 'final' only after the IRS posts the final form and this file is checked against it. */
  formStatus: 'draft';
  ruleInForce: boolean;
  line1a: number;
  line1b: number;
  line2: number;
  line3: number;
  line4: number;
  line5: number;
  /** The refunded part of the credits. Zero means no question is asked. */
  line6: number;
  answerNeeded: boolean;
  /** The amount for Form 1040, line 32b. null while the filer's answer is missing. */
  line32b: number | null;
}

export function calculateSchedule3A(input: Schedule3AInput): Schedule3AResult {
  const line2 = input.line32a - input.line31;
  const line5 = input.line24a - input.schedule2Line20;
  const amounts = [input.line32a, input.line31, input.line24a, input.schedule2Line20, line2, line5];
  if (amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0)) {
    throw new RangeError('Schedule 3-A amounts must be whole dollars, zero or more.');
  }
  const line6 = Math.max(0, line2 - line5);
  const applies = input.ruleInForce && line6 > 0;
  const lines = {
    formStatus: 'draft' as const,
    ruleInForce: input.ruleInForce,
    line1a: input.line32a,
    line1b: input.line31,
    line2,
    line3: input.line24a,
    line4: input.schedule2Line20,
    line5,
    line6,
  };
  if (!applies) return { ...lines, answerNeeded: false, line32b: 0 };
  if (!input.answer) return { ...lines, answerNeeded: true, line32b: null };
  const keepsBenefit = input.answer.receive && input.answer.eligible;
  return { ...lines, answerNeeded: false, line32b: keepsBenefit ? 0 : line6 };
}
