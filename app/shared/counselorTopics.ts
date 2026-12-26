/**
 * Situations where a volunteer needs more than the standard interview script.
 *
 * The assistant does not decide any of them. For each one it names the IRS
 * documents to read and says when to stop and ask. It states no tax rule, so
 * it cannot drift from the current-year rules. URLs are IRS publication pages.
 * A topic about a brand-new rule can have a dated notice, kept apart from the
 * topic with its own sources: see refundedCreditRule.ts.
 */
export interface CounselorReference {
  title: string;
  url: string;
}

export interface CounselorTopic {
  id: string;
  title: string;
  /** The situation, in plain words. */
  situation: string;
  /** Questions to settle with the taxpayer before looking anything up. */
  askTheTaxpayer: string[];
  references: CounselorReference[];
}

const P4012: CounselorReference = {
  title: 'Publication 4012, VITA/TCE Volunteer Resource Guide',
  url: 'https://www.irs.gov/publications/p4012',
};
const P4491: CounselorReference = {
  title: 'Publication 4491, VITA/TCE Training Guide',
  url: 'https://www.irs.gov/publications/p4491',
};

export const COUNSELOR_TOPICS: readonly CounselorTopic[] = [
  {
    id: 'qualifying-child',
    title: 'More than one person could claim a child',
    situation: 'Two or more people may be able to claim the same child.',
    askTheTaxpayer: [
      'Who did the child live with, and for how many nights?',
      'Who paid for most of the child’s support?',
      'Has anyone else already filed, or said they will claim the child?',
    ],
    references: [
      P4012,
      { title: 'Publication 501, Dependents, Standard Deduction, and Filing Information', url: 'https://www.irs.gov/publications/p501' },
      { title: 'Publication 596, Earned Income Credit (EIC)', url: 'https://www.irs.gov/publications/p596' },
    ],
  },
  {
    id: 'self-employment',
    title: 'Self-employment income',
    situation: 'The taxpayer earned money from their own work and has no employer withholding.',
    askTheTaxpayer: [
      'What kind of work was it, and who paid for it?',
      'Do they have records of what came in and what they spent?',
      'Did they receive a Form 1099 or were they paid in cash?',
    ],
    references: [P4012, { title: 'Publication 334, Tax Guide for Small Business', url: 'https://www.irs.gov/publications/p334' }],
  },
  {
    id: 'filing-status',
    title: 'Which filing status applies',
    situation: 'The taxpayer’s marital or household situation does not fit an obvious filing status.',
    askTheTaxpayer: [
      'What was their marital status on the last day of the tax year?',
      'Who lived in the home, and for how long?',
      'Did the taxpayer pay more than half the cost of keeping up the home?',
    ],
    references: [P4012, P4491],
  },
  {
    id: 'multi-state',
    title: 'Income in more than one state',
    situation: 'The taxpayer lived or worked in more than one state during the year.',
    askTheTaxpayer: [
      'Which states did they live in, and on what dates?',
      'Which states appear on their W-2 forms?',
    ],
    references: [P4012],
  },
  {
    id: 'disability-income',
    title: 'Disability or other benefit income',
    situation: 'The taxpayer received disability pay, a pension, or another benefit and is unsure if it is taxable.',
    askTheTaxpayer: [
      'What is the exact name of the payer and of the form they received?',
      'Who paid for the plan the benefit came from?',
    ],
    references: [P4012, P4491],
  },
  {
    id: 'refunded-credits-2026',
    title: 'Refunded part of a credit (2026 returns only)',
    situation:
      'The return is for tax year 2026 and claims the Earned Income Tax Credit, the Additional Child Tax Credit, the American Opportunity Tax Credit or the adoption credit.',
    askTheTaxpayer: [
      'Which tax year is this return for? If it is 2025 or earlier, stop here. This topic does not apply.',
      'Is it a joint return?',
      'Has the taxpayer already filed a 2026 return that claims any of these credits?',
      'Can the taxpayer answer the status question on Schedule 3-A? Read it with them. Do not answer it for them.',
    ],
    references: [
      {
        title: 'Refundable tax credits, with what is new for tax year 2026',
        url: 'https://www.irs.gov/credits-deductions/individuals/refundable-tax-credits',
      },
      P4012,
      P4491,
    ],
  },
  {
    id: 'out-of-scope',
    title: 'It may be outside what VITA can prepare',
    situation: 'The return has features that VITA sites do not prepare.',
    askTheTaxpayer: ['What forms and schedules would the return need?'],
    references: [
      { title: 'Publication 4012, scope of service pages', url: 'https://www.irs.gov/publications/p4012' },
      { title: 'Publication 5101, Intake/Interview & Quality Review Training', url: 'https://www.irs.gov/publications/p5101' },
    ],
  },
];

export const ASK_WHEN_UNSURE =
  'If the facts are unclear, if two sources seem to disagree, or if the situation is not in the references, stop. Ask your site coordinator or a certified quality reviewer. Do not guess, and do not prepare the return until you have an answer.';
