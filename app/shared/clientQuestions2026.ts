/**
 * The questions on a 2026 return that only the client may answer.
 *
 * A volunteer never answers them, prefills them or tells the client what to choose.
 * "I am not sure" is never sent or stored: the page stops and points to legal help.
 *
 * Wording: the first question is on the final 2026 Form 1040 (created 11/17/26).
 * Lines 7 and 8 are on Schedule 3-A, an IRS draft created 6/24/26. The help text
 * follows the draft 2026 Form 1040 instructions. All read 2026-12-26.
 */
export type YesNo = 'yes' | 'no';

export interface ClientAnswers2026 {
  /** Form 1040, page 1. Each spouse answers for themselves. */
  citizenOrAuthorizedToWork: YesNo;
  /** Schedule 3-A, line 7. The filer answers for the return. */
  receiveFederalPublicBenefit?: YesNo;
  /** Schedule 3-A, line 8. Asked only after "yes" on line 7. */
  eligibleForFederalPublicBenefit?: YesNo;
}

export type SignerRole = 'taxpayer' | 'spouse';

export const WORK_QUESTION = {
  title: 'Citizenship and work question',
  source: '2026 Form 1040, page 1 (final)',
  text: 'At the time you file your return, are you, and your spouse if filing jointly, a U.S. citizen, U.S. national, or an alien lawfully authorized to work in the U.S.?',
  help: 'The IRS draft instructions say someone is lawfully authorized to work if they have, or are eligible to receive, a Social Security number that is valid for employment. A lawful permanent resident is one example.',
};

export const RECEIVE_QUESTION = {
  title: 'Schedule 3-A, line 7',
  source: 'Schedule 3-A (IRS draft)',
  text: 'Do you want to receive your federal public benefit?',
  help: 'The IRS uses "federal public benefit" for the part of your credits that is left after they bring your tax to zero. If you answer No, that part is not paid to you. The credits still lower your tax, and tax withheld from your pay is not affected.',
};

export const ELIGIBLE_QUESTION = {
  title: 'Schedule 3-A, line 8',
  source: 'Schedule 3-A (IRS draft)',
  text: 'Are you or your spouse a U.S. citizen, U.S. national, or qualified alien?',
  help: 'This is not the same as the work question. "Qualified alien" is a legal term for certain statuses, such as lawful permanent resident, refugee and person granted asylum. A person can be allowed to work or be lawfully present and still not be a qualified alien. On a joint return, one spouse is enough.',
};

export const NOT_SURE = {
  title: 'Stop here and get advice first',
  text: 'Nothing was saved. Talk to an immigration lawyer or an accredited representative before you answer or file. Volunteers here cannot tell you which answer is right.',
  link: { title: 'USCIS: how to find legal services', url: 'https://www.uscis.gov/scams-fraud-and-misconduct/avoid-scams/find-legal-services' },
};

/** What the server tells a caller about the questions. Dates only, never an answer. */
export interface ClientQuestionsStatus {
  taxYear: number;
  /** False until the preparer has calculated the return. */
  calculated: boolean;
  /** Schedule 3-A lines 7 and 8 are asked: the rule is in force and some credit would be paid out. */
  asksAboutRefundedCredits: boolean;
  /** Line 6, whole dollars. */
  refundedPart: number;
  signers: { role: SignerRole; answeredAt: string | null; accountLinked: boolean }[];
  /** Which signer the caller is. Null for staff, who can never answer. */
  viewer: SignerRole | null;
}

/** Signers whose answers are still missing. */
export function unansweredSigners(status: Pick<ClientQuestionsStatus, 'signers'>): SignerRole[] {
  return status.signers.filter(signer => signer.answeredAt === null).map(signer => signer.role);
}
