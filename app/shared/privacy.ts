/**
 * One privacy filter for free text, used by the server and the browser.
 *
 * It finds Social Security and ITIN numbers, employer ID numbers (EIN), email
 * addresses and phone numbers. Free-text fields that are not meant to hold
 * personal details (help search, correction notes, case notes) refuse text that
 * matches. The check runs before the text is sent, stored or searched, and the
 * refusal never echoes the text back.
 *
 * Names and street addresses are not detected. A number of nine digits is
 * treated as a taxpayer ID even when it is not, because a false refusal costs
 * one retyped question and a missed number costs a leak.
 *
 * Ported from the tax-roundtable-companion-site privacy filter, with the same
 * patterns, plus a kind per match so a message can say what was found.
 */

export type PersonalDetailKind = 'taxpayer_id' | 'ein' | 'email' | 'phone';

// Matches "123-45-6789". Rejects "12-345-6789" and "1234-56-7890".
const TAXPAYER_ID_DASHED = /\b\d{3}-\d{2}-\d{4}\b/;
// Matches "900 12 3456". Rejects "90 012 3456".
const TAXPAYER_ID_SPACED = /\b\d{3}\s\d{2}\s\d{4}\b/;
// Matches "900.12.3456". Rejects "900.123.456".
const TAXPAYER_ID_DOTTED = /\b\d{3}\.\d{2}\.\d{4}\b/;
// Matches "900123456" on its own. Rejects "9001234567" (ten digits) and "90012345".
const NINE_DIGIT_SEQUENCE = /\b\d{9}\b/;
// Matches "12-3456789". Rejects "123-456789".
const EIN_PATTERN = /\b\d{2}-\d{7}\b/;
// Matches "volunteer@example.org". Rejects "volunteer at example dot org".
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
// Matches "(555) 123-4567", "555-123-4567" and "+1-555-123-4567". Rejects "Pub 4012" and "2025-32".
const PHONE_PATTERN = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/;

const DETECTORS: readonly { kind: PersonalDetailKind; patterns: readonly RegExp[] }[] = [
  { kind: 'taxpayer_id', patterns: [TAXPAYER_ID_DASHED, TAXPAYER_ID_SPACED, TAXPAYER_ID_DOTTED, NINE_DIGIT_SEQUENCE] },
  { kind: 'ein', patterns: [EIN_PATTERN] },
  { kind: 'email', patterns: [EMAIL_PATTERN] },
  { kind: 'phone', patterns: [PHONE_PATTERN] },
];

/** Which kinds of personal detail the text appears to hold. Empty when none. */
export function findPersonalDetails(text: string): PersonalDetailKind[] {
  return DETECTORS.filter(({ patterns }) => patterns.some((p) => p.test(text))).map(({ kind }) => kind);
}

export function containsPersonalDetails(text: string): boolean {
  return findPersonalDetails(text).length > 0;
}

/** Shown when text is refused. It names no value from the text. */
export const PERSONAL_DETAILS_MESSAGE =
  'Remove Social Security numbers, ITINs, employer ID numbers, email addresses and phone numbers, then try again.';
