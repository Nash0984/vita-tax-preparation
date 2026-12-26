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
      "Bring a photo ID. Bring Social Security cards for everyone on your return. Bring all your income forms, like W-2 and 1099. Bring last year's tax return if you have it.",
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
