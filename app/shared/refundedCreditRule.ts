/**
 * What the volunteer page says about the 2026 rule on the refunded part of four
 * credits, and the dated status of the form and the lawsuits.
 *
 * Counselor topics state no tax rule, so they cannot drift. This rule is new,
 * and the IRS volunteer guides do not explain it, so the page shows it here
 * instead: in one file, with the date it was checked and a source for each
 * statement. After `recheckOn` the page itself warns that the note may be old.
 *
 * To update: read each source again, change the text, then change both dates.
 */
export interface NoticeSource {
  title: string;
  url: string;
}

export interface NoticePoint {
  text: string;
  source?: NoticeSource;
}

export interface RuleNotice {
  /** Date every source below was read, YYYY-MM-DD. */
  checkedOn: string;
  /** Last day the note may be used without reading the sources again, YYYY-MM-DD. */
  recheckOn: string;
  appliesNote: string;
  sections: { title: string; points: NoticePoint[] }[];
}

const FINAL_RULE: NoticeSource = {
  title: 'Final rule, T.D. 10064, 91 FR 85190',
  url: 'https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm',
};

const FORM_1040: NoticeSource = { title: 'Form 1040 (2026)', url: 'https://www.irs.gov/pub/irs-pdf/f1040.pdf' };

const DRAFT_INSTRUCTIONS: NoticeSource = {
  title: 'Form 1040 instructions, 2026 draft',
  url: 'https://www.irs.gov/pub/irs-dft/i1040gi--dft.pdf',
};

export const REFUNDED_CREDIT_RULE: RuleNotice = {
  checkedOn: '2027-01-01',
  // The court hears the motion on the Form 1040 question that afternoon, so the note is old from January 5.
  recheckOn: '2027-01-04',
  appliesNote:
    'This topic is for 2026 returns only. It does not apply to 2025 returns.',
  sections: [
    {
      title: 'What the rule says',
      points: [
        {
          text: 'The rule was published on December 23, 2026. It takes effect on February 22, 2027. It covers tax years that end on or after December 23, 2026.',
          source: FINAL_RULE,
        },
        {
          text: 'It covers four credits: the Earned Income Tax Credit, the child tax credit, the American Opportunity Tax Credit and the adoption credit.',
          source: FINAL_RULE,
        },
        {
          text: 'Only the refunded part is affected. That is what is left of the credits after they bring the income tax to zero. The credits still lower the tax for everyone who can claim them. Tax withheld from pay can still be refunded.',
          source: FINAL_RULE,
        },
        {
          text: 'To receive the refunded part, a taxpayer has to be a U.S. citizen, a U.S. national or a "qualified alien". That is a legal term for certain immigration statuses, such as lawful permanent resident, refugee and person granted asylum. A Social Security number that allows work is not enough by itself.',
          source: FINAL_RULE,
        },
        {
          text: 'On a joint return, one spouse with one of these statuses is enough.',
          source: FINAL_RULE,
        },
        {
          text: 'What counts is the status on the day the taxpayer files the first return that claims the credit for that year. A later amended return does not change the result for that credit.',
          source: FINAL_RULE,
        },
      ],
    },
    {
      title: 'Who does what',
      points: [
        {
          text: "The taxpayer makes the declaration, under penalty of perjury. The rule does not ask a preparer to check immigration papers or to decide a person's status.",
          source: FINAL_RULE,
        },
        {
          text: 'In this app the taxpayer answers in their own account, before the preparer attests to the return. The app does not let a volunteer answer and shows staff only that an answer was given.',
        },
        {
          text: "Your site's document checks are a separate thing. Check photo ID and Social Security or ITIN documents the way your site always does.",
        },
        {
          text: 'If the taxpayer is not sure of their status, stop before the return is filed. They can ask an immigration lawyer or an accredited representative first.',
        },
      ],
    },
    {
      title: 'Status of the form',
      points: [
        {
          text: 'The declaration goes on Schedule 3-A (Form 1040). The copy on irs.gov is still a draft marked "do not file". Do not file a draft form.',
          source: {
            title: 'Schedule 3-A (Form 1040), 2026 draft',
            url: 'https://www.irs.gov/pub/irs-dft/f1040s3a--dft.pdf',
          },
        },
        {
          text: 'The final 2026 Form 1040 is out. It says to attach Schedule 3-A when the return claims any of the four credits.',
          source: FORM_1040,
        },
      ],
    },
    {
      title: 'The new question on Form 1040',
      points: [
        {
          text: 'Page 1 of the final 2026 Form 1040 asks whether the taxpayer, and the spouse on a joint return, is a U.S. citizen, a U.S. national or an alien lawfully authorized to work in the U.S. at the time they file. Each has their own Yes and No boxes.',
          source: FORM_1040,
        },
        {
          text: 'This is a different test from Schedule 3-A. The draft IRS instructions say that a person who is authorized to work may or may not be a "qualified alien". So one person can answer Yes to this question and No on Schedule 3-A.',
          source: DRAFT_INSTRUCTIONS,
        },
        {
          text: 'Only the client answers, each spouse for themselves. Do not answer for them, guess, or tell them what to choose. If they are not sure, stop and point them to an immigration lawyer or an accredited representative.',
        },
        {
          text: 'A lawsuit asks a court to block the question: League of United Latin American Citizens v. Internal Revenue Service, No. 1:26-cv-04317, federal court in Washington, D.C., filed December 9, 2026. The court set a hearing for January 4, 2027 at 4:00 PM on a motion to pause the question. The court record, last updated December 28, 2026, shows no order that blocks it.',
          source: {
            title: 'Court record, No. 1:26-cv-04317 (D.D.C.)',
            url: 'https://www.courtlistener.com/docket/75477384/league-of-united-latin-american-citizens-v-internal-revenue-service/',
          },
        },
      ],
    },
    {
      title: 'Status of the lawsuits over the credit rule',
      points: [
        {
          text: 'Two lawsuits ask a court to pause the rule and set it aside. The court records we read show no order that pauses it.',
        },
        {
          text: 'Center for Taxpayer Rights v. Internal Revenue Service, No. 1:26-cv-04508, federal court in Washington, D.C., filed December 22, 2026. The groups asked for an emergency stay on December 30. The government\'s answer is due January 6, 2027, and the court set a hearing for January 13, 2027 at 11:00 AM.',
          source: {
            title: 'Court record, No. 1:26-cv-04508 (D.D.C.)',
            url: 'https://www.courtlistener.com/docket/75563620/center-for-taxpayer-rights-v-internal-revenue-service/',
          },
        },
        {
          text: 'Cambridge Economic Opportunity Committee v. Internal Revenue Service, No. 1:26-cv-15634, federal court in Boston, filed December 23, 2026. The groups asked for a stay and a preliminary injunction the same day. An order of December 24 sets the government\'s answer for January 4, 2027 and the groups\' reply for January 8.',
          source: {
            title: 'Court record, No. 1:26-cv-15634 (D. Mass.)',
            url: 'https://www.courtlistener.com/docket/75565284/cambridge-economic-opportunity-committee-v-internal-revenue-service/',
          },
        },
      ],
    },
  ],
};

/** Notices by counselor topic id. */
const NOTICES: Readonly<Record<string, RuleNotice>> = {
  'refunded-credits-2026': REFUNDED_CREDIT_RULE,
};

export function ruleNoticeFor(topicId: string): RuleNotice | undefined {
  return NOTICES[topicId];
}

/** True from the day after `recheckOn`. */
export function needsRecheck(notice: RuleNotice, today: Date): boolean {
  return today.toISOString().slice(0, 10) > notice.recheckOn;
}
