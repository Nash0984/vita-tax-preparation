/**
 * The e-file rejects a VITA site sees most, by IRS rule number, with what to tell
 * the taxpayer and what a volunteer does.
 *
 * Source, read 2026-12-26: Publication 4012 (Rev. 10-2026), "Top Reject Codes"
 * and "IP PIN Guidance", https://www.irs.gov/pub/irs-pdf/p4012.pdf . Rule names
 * were checked at https://www.irs.gov/filing/free-file-fillable-forms/<rule>.
 *
 * Match on the rule number, never on words in the IRS message. Most messages say
 * "SSN", so words cannot tell a wrong number from a return someone else filed.
 */
export interface CommonReject {
  /** IRS rule numbers without the version at the end: R0000-500, not R0000-500-01. */
  rules: readonly string[];
  explanation: string;
  next: string;
  steps: readonly string[];
}

const PAPER_OR_IP_PIN =
  'If the taxpayer is right, they can get an Identity Protection PIN (IP PIN) from the IRS and e-file again with it, or mail a paper return.';

export const COMMON_REJECTS: readonly CommonReject[] = [
  {
    rules: ['F8962-070'],
    explanation: 'IRS records show health insurance from the Marketplace, but Form 8962 is not on the return.',
    next: 'A volunteer will ask about health insurance for everyone on the return, add the form if it is needed, and send your return again. If you got Form 1095-A, bring it.',
    steps: [
      'Ask if anyone on the return had Marketplace health insurance at any time in the tax year. Look for Form 1095-A.',
      'If someone did, add Form 8962.',
      'If no one did, answer the health insurance questions again to say so.',
      'Send the return again.',
    ],
  },
  {
    rules: ['IND-180', 'IND-181', 'IND-182', 'IND-183', 'IND-995', 'IND-996'],
    explanation: 'The IRS expects an Identity Protection PIN (IP PIN) for someone on the return. It was missing or did not match.',
    next: 'Find the six-digit IP PIN the IRS sent for this calendar year, or get it at IRS.gov. A volunteer will add it and send your return again.',
    steps: [
      'Read the reject to see who needs the IP PIN: the taxpayer, the spouse or a dependent.',
      'Ask for the six-digit IP PIN for this calendar year, even if the return is for an earlier year.',
      'Enter it and send the return again.',
      'If they cannot get the IP PIN, prepare the paper return.',
    ],
  },
  {
    rules: ['F1040-065'],
    explanation: 'Every total on the return is zero. The IRS does not take a return like that by e-file.',
    next: 'A volunteer will check that all of your income and tax withheld is on the return. If the zeros are right, you can mail a paper return.',
    steps: [
      'Check that all income and all tax withheld was entered.',
      'If something was missed, add it and send the return again.',
      'If every total really is zero, prepare the paper return.',
    ],
  },
  {
    rules: ['R0000-500'],
    explanation: 'Your name or Social Security number did not match IRS records.',
    next: 'Bring your Social Security card. A volunteer will look at your name and number, fix the mistake, and send your return again.',
    steps: [
      "Compare the taxpayer's name on the return with the Social Security card or ITIN letter.",
      'Compare the number digit by digit.',
      'Correct the return and send it again.',
    ],
  },
  {
    rules: ['R0000-503'],
    explanation: "Your spouse's name or Social Security number did not match IRS records.",
    next: "Bring your spouse's Social Security card. A volunteer will look at the name and number, fix the mistake, and send your return again.",
    steps: [
      "Ask to see the spouse's Social Security card or ITIN letter.",
      'Compare the last name and the number digit by digit. After a recent marriage, the IRS may still have the earlier last name.',
      'Correct the return and send it again.',
    ],
  },
  {
    rules: ['FW2-502'],
    explanation: "The employer's number on a Form W-2 did not match IRS records.",
    next: 'A volunteer will check the employer number on each W-2, fix the mistake, and send your return again.',
    steps: [
      'Compare the employer number (EIN) with box b of each Form W-2, digit by digit.',
      'If a number was carried over from last year, check that it is still the same.',
      'If the return matches the W-2, ask the taxpayer to check the number with the employer.',
      'Correct the return and send it again. If the number cannot be fixed, prepare the paper return.',
    ],
  },
  {
    rules: ['R0000-902'],
    explanation: 'The IRS already accepted a return for this year with this Social Security number.',
    next: 'If you already filed for this year, tell a volunteer. If you did not, someone else may have used your number. A volunteer will explain the next steps.',
    steps: [
      'Check that the Social Security number is right.',
      'Ask if the taxpayer already filed for this year. If they did, a change goes on an amended return.',
      'If they did not file, someone may have used the number. Ask the site coordinator about the identity theft steps.',
      'Prepare the paper return if the number is right.',
    ],
  },
  {
    rules: ['R0000-504'],
    explanation: "A dependent's name or Social Security number did not match IRS records.",
    next: "Bring the Social Security card for each child or other person you claim. A volunteer will fix the mistake and send your return again.",
    steps: [
      "Ask to see each dependent's Social Security card or ITIN letter.",
      'Compare each last name and number digit by digit.',
      'Correct the return and send it again.',
    ],
  },
  {
    rules: ['R0000-507'],
    explanation: 'Another return for this year already claimed a dependent on your return.',
    next: 'A volunteer will go over your dependents with you and explain your choices. You may be able to e-file with an IP PIN, or mail a paper return.',
    steps: [
      "Check that the dependent's Social Security number is right.",
      'Go over who the dependent lived with and who can claim them.',
      PAPER_OR_IP_PIN,
    ],
  },
  {
    rules: ['SEIC-F1040-501'],
    explanation: "A child's name or Social Security number on Schedule EIC did not match IRS records.",
    next: "A volunteer will check the child's name, number and birth year, fix the mistake, and send your return again.",
    steps: [
      "Compare the child's name and number on Schedule EIC with the Social Security card.",
      "Check the child's year of birth with the taxpayer.",
      'Correct the return and send it again.',
    ],
  },
];

/** The entry for an IRS rule number, with or without its version: R0000-500 or R0000-500-01. */
export function commonRejectFor(code: string | null | undefined): CommonReject | undefined {
  const rule = (code ?? '').trim().toUpperCase().replace(/^(.*-\d{3})-\d{1,2}$/, '$1');
  return COMMON_REJECTS.find((r) => r.rules.includes(rule));
}
