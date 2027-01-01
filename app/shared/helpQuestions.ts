/**
 * Help-center questions and answers (one copy, read by the browser page and by
 * the public help search route).
 *
 * Data handled: public help text only. No taxpayer data, no tax return
 * information.
 * Access: public. The help page and GET /api/vita/search need no sign-in.
 *
 * Each `url` points to the IRS page the answer comes from. Answers stay at a
 * grade 8 reading level.
 */

export interface HelpQuestion {
  id: string;
  title: string;
  summary: string;
  url?: string;
}

export const COMMON_QUESTIONS: readonly HelpQuestion[] = [
  {
    id: 'what-to-bring',
    title: 'What should I bring to my VITA appointment?',
    summary:
      "Bring a photo ID. Bring Social Security cards or ITIN letters for everyone on your return. If anyone has an ITIN, make sure it has not expired. An ITIN expires if it is not used on a federal return for 3 tax years in a row. Bring all your income forms, like W-2 and 1099. Bring last year's tax return if you have it.",
    url: 'https://www.irs.gov/individuals/checklist-for-free-tax-return-preparation',
  },
  // Checked 2026-11-06 against the IRS page "Free tax return preparation for
  // qualifying taxpayers" (Page Last Reviewed or Updated: 19-Oct-2026): "People
  // who generally make about $70,244 or less" and "the IRS does not set a
  // program-wide income limit, individual VITA sites may establish their own."
  {
    id: 'who-qualifies',
    title: 'Who can use free VITA tax help?',
    summary:
      'VITA offers free tax help to people who generally make about $70,244 or less, people with disabilities, and people who speak limited English. The IRS does not set one income limit for all of VITA. Each site can set its own.',
    url: 'https://www.irs.gov/individuals/free-tax-return-preparation-for-qualifying-taxpayers',
  },
  // Checked 2026-12-26. irs.gov/refunds: "E-filed return - 3 weeks from the
  // date you e-filed". The credit hold is on the page linked by "refund-hold"
  // (Page Last Reviewed or Updated: 11-Dec-2026): "the IRS cannot issue these
  // refunds before mid-February. This applies to the entire refund, even the
  // portion not associated with these credits."
  {
    id: 'refund-time',
    title: 'How long until I get my refund?',
    summary:
      'If you e-file and choose direct deposit, most refunds arrive within 21 days after the IRS accepts your return. There is one big exception. If your return claims the Earned Income Tax Credit or the Additional Child Tax Credit, the IRS cannot send your refund before mid-February. The wait covers your whole refund.',
    url: 'https://www.irs.gov/refunds',
  },
  {
    id: 'refund-hold',
    title: 'Why is my refund held until mid-February?',
    summary:
      'The law makes the IRS wait if your return claims the Earned Income Tax Credit (EITC) or the Additional Child Tax Credit (ACTC). The wait covers your whole refund, even the part that does not come from these credits. After mid-February, you can expect your refund if you filed online, chose direct deposit, and the IRS found no problems with your return. Your bank may need more time to post it.',
    url: 'https://www.irs.gov/credits-deductions/individuals/earned-income-tax-credit/when-to-expect-your-refund-if-you-claimed-the-earned-income-tax-credit-or-additional-child-tax-credit',
  },
  {
    id: 'rejected',
    title: 'My return was rejected. What now?',
    summary:
      'A rejection usually means a small mismatch, like a name or number. A volunteer will fix it and send your return again. You usually do not need to do anything.',
  },
  // Checked 2026-12-27. TY2025 gross income filing thresholds from IRS Rev. Proc.
  // 2024-40 / Publication 501 (under age 65).
  {
    id: 'who-must-file',
    title: 'Do I have to file a tax return for 2025?',
    summary:
      'For 2025, most adults under age 65 must file if their pay meets a set limit. For single filers, it is $15,750. For head of household, it is $23,625. For joint filers, it is $31,500. You should still file if tax was taken from your pay. That is how you get a refund back.',
    url: 'https://www.irs.gov/individuals/check-if-you-need-to-file-a-tax-return',
  },
  // Checked 2026-12-27. IRS EITC eligibility rules (26 U.S.C. § 32).
  {
    id: 'eitc-rules',
    title: 'Who can claim the EITC?',
    summary:
      'You must have pay from work, like a job or gig work. You need a valid Social Security number for work. Your pay must fall below the yearly limit for your family size. Most people who invest must stay under the yearly investment cap. Even workers with no kids may qualify.',
    url: 'https://www.irs.gov/credits-deductions/individuals/earned-income-tax-credit/who-qualifies-for-the-earned-income-tax-credit-eitc',
  },
  // Checked 2026-12-27. IRS Child Tax Credit rules (Schedule 8812).
  {
    id: 'child-tax-credit',
    title: 'Who counts as a child for the Child Tax Credit?',
    summary:
      'The child must be under age 17 at the end of the year. The child must live with you for more than half the year. You must claim the child as your dependent. The child must have a valid Social Security number for work. The child must be your son, daughter, stepchild, or other close kin.',
    url: 'https://www.irs.gov/credits-deductions/individuals/child-tax-credit',
  },
  // Checked 2026-12-27. IRS filing status guidance.
  {
    id: 'filing-status',
    title: 'How do I pick my filing status?',
    summary:
      'Your status depends on your marital state on December 31. If you are not married, you may pick single. You may pick head of household if you pay over half the home cost for a child or kin. If you are married, you may file jointly with your spouse. You can also file separately if you need to.',
    url: 'https://www.irs.gov/help/ita/what-is-my-filing-status',
  },
  // Checked 2026-12-27. IRS Form 8863 / 1098-T guidance.
  {
    id: 'education-credits',
    title: 'Can I claim a break for college costs?',
    summary:
      'You may get money back for college tuition and required fees. Bring Form 1098-T from your school. Keep receipts for books and tools too. Two federal rules cover school costs. A volunteer will check which one saves you more. For 2026 returns, strict Social Security number rules apply.',
    url: 'https://www.irs.gov/credits-deductions/individuals/education-credits-aotc-llc',
  },
  // Checked 2026-12-27. IRS direct deposit guidance.
  {
    id: 'direct-deposit',
    title: 'How does direct deposit work?',
    summary:
      'Direct deposit puts your refund right into your bank account. It is safe and fast. Bring your bank routing number and account number. You can copy them from a check or your bank app. Check the digits twice with your volunteer. You can even split your refund into up to three accounts.',
    url: 'https://www.irs.gov/refunds/get-your-refund-faster-tell-irs-to-direct-deposit-your-refund-to-one-two-or-three-accounts',
  },
  // Checked 2026-12-27. IRS Form 1040-X amended return guidance.
  {
    id: 'amend-return',
    title: 'How do I fix a mistake after I file?',
    summary:
      'Wait until the IRS finishes your first return. Do not file a second regular return. Use Form 1040-X to fix a mistake, like a missed W-2 or wrong status. A VITA site can help you file it. Bring a copy of your first return and any new papers.',
    url: 'https://www.irs.gov/filing/file-an-amended-return',
  },
  // Checked 2026-12-27. IRS VITA checklist for identity verification.
  {
    id: 'id-check',
    title: 'Why do volunteers check my ID and card?',
    summary:
      'The IRS asks sites to check who you are before preparing a return. This keeps you safe from theft and fake filings. Volunteers match your photo ID to your name. They also check Social Security cards or ITIN letters. Small typos in names or numbers can cause the IRS to reject your return.',
    url: 'https://www.irs.gov/individuals/checklist-for-free-tax-return-preparation',
  },
  // Checked 2026-12-27. PA Act 2 of 1971, § 304 (72 P.S. § 7304) and PA PIT Guide.
  {
    id: 'pa-tax-forgiveness',
    title: 'What is Pennsylvania Tax Forgiveness (Schedule SP)?',
    summary:
      'Pennsylvania can lower or wipe out your state tax if your pay is low. You claim it on Schedule SP with your PA-40 return. Under 72 P.S. § 7304, the limit starts at $6,500 if single, or $13,000 if married. It goes up by $9,500 for each dependent child. A full wipeout can turn into a partial break above that limit.',
    url: 'https://www.pa.gov/agencies/revenue/forms-and-publications/pa-personal-income-tax-guide/tax-forgiveness',
  },
  // Checked 2026-12-27. MD Tax-General § 10-704 and Comptroller local tax rates.
  {
    id: 'md-local-tax-and-credit',
    title: 'How do Maryland county tax and state EITC work?',
    summary:
      'Maryland adds a local county tax on top of state tax. Each county and Baltimore City sets its own rate. Maryland also gives a state match for the federal EITC under MD Tax-General § 10-704. That match can lower your state tax or add to your refund. A volunteer checks your county using where you lived on December 31.',
    url: 'https://www.marylandtaxes.gov/individual/income/tax-info/local-tax-rates.php',
  },
];

/** Longest question the help search accepts, in characters. */
export const HELP_SEARCH_MAX_LENGTH = 200;

/** Common words that would match every question, so search skips them. */
const SKIPPED_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'can',
  'do',
  'does',
  'for',
  'how',
  'i',
  'if',
  'in',
  'is',
  'it',
  'my',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'when',
  'with',
  'you',
  'your',
]);

function words(text: string): string[] {
  // Runs of lowercase letters, digits and "$". "W-2 refund?" gives
  // ["w", "2", "refund"]; "-?" gives no words.
  // Tester: https://regex101.com/?regex=%5Ba-z0-9%24%5D%2B&flags=g&testString=w-2%20refund%3F
  return text.toLowerCase().match(/[a-z0-9$]+/g) ?? [];
}

/**
 * Rank the help questions by how many words of the query appear in each
 * question's title or answer. Questions that match no word are left out.
 * Ties keep the list order.
 */
export function searchHelpQuestions(
  query: string,
  questions: readonly HelpQuestion[] = COMMON_QUESTIONS,
): HelpQuestion[] {
  const queryWords = [
    ...new Set(words(query).filter((w) => !SKIPPED_WORDS.has(w))),
  ];
  if (queryWords.length === 0) return [];
  return questions
    .map((question, index) => {
      const text = new Set(words(`${question.title} ${question.summary}`));
      const score = queryWords.filter((w) => text.has(w)).length;
      return { question, index, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ question }) => question);
}
