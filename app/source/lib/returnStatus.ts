/**
 * returnStatus.ts
 *
 * Plain-language mapping for tax return statuses and the standard timeline:
 * prepared -> reviewed -> signed -> transmitted -> accepted/rejected.
 */

import { commonRejectFor } from '@shared/commonRejects';

export type ReturnStatus =
  | 'prepared'
  | 'reviewed'
  | 'signed'
  | 'transmitted'
  | 'accepted'
  | 'rejected'
  | string;

export interface TimelineStep {
  key: string;
  label: string;
  description: string;
}

export const TIMELINE_STEPS: TimelineStep[] = [
  {
    key: 'prepared',
    label: 'Return prepared',
    description: 'Your tax return has been filled out.',
  },
  {
    key: 'reviewed',
    label: 'Reviewed',
    description: 'A second volunteer checked your return for accuracy.',
  },
  {
    key: 'signed',
    label: 'Signed',
    description: 'You gave your consent and signed your return.',
  },
  {
    key: 'transmitted',
    label: 'Sent to the IRS',
    description: 'Your return was sent to the IRS electronically.',
  },
  {
    key: 'accepted',
    label: 'Accepted by the IRS',
    description: 'The IRS accepted your return. You are all done.',
  },
];

const ORDER: Record<string, number> = {
  prepared: 0,
  reviewed: 1,
  signed: 2,
  transmitted: 3,
  accepted: 4,
  rejected: 3, // rejection happens after transmission
};

export type StepState = 'done' | 'current' | 'upcoming' | 'rejected';

/** Compute the visual state of each timeline step for a given status. */
export function computeTimeline(status: ReturnStatus): Array<{
  step: TimelineStep;
  state: StepState;
}> {
  const rejected = status === 'rejected';
  const currentIndex = ORDER[status] ?? 0;

  return TIMELINE_STEPS.map((step, i) => {
    let state: StepState;
    if (rejected && step.key === 'accepted') {
      state = 'rejected';
    } else if (i < currentIndex) {
      state = 'done';
    } else if (i === currentIndex && !rejected) {
      state = 'current';
    } else if (rejected && i <= ORDER.transmitted) {
      state = 'done';
    } else {
      state = 'upcoming';
    }
    return { step, state };
  });
}

export interface StatusMeta {
  label: string;
  tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  plain: string;
}

export function statusMeta(status: ReturnStatus): StatusMeta {
  switch (status) {
    case 'prepared':
      return {
        label: 'Prepared',
        tone: 'info',
        plain: 'Your return is ready for a volunteer to review.',
      };
    case 'reviewed':
      return {
        label: 'Reviewed',
        tone: 'info',
        plain: 'Your return passed review. Next you will sign it.',
      };
    case 'signed':
      return {
        label: 'Signed',
        tone: 'info',
        plain: 'You signed your return. It is ready to be sent to the IRS.',
      };
    case 'transmitted':
      return {
        label: 'Sent to the IRS',
        tone: 'warning',
        plain:
          'Your return was sent to the IRS. We are waiting for their answer.',
      };
    case 'accepted':
      return {
        label: 'Accepted',
        tone: 'success',
        plain: 'The IRS accepted your return. Nothing else is needed.',
      };
    case 'rejected':
      return {
        label: 'Needs a fix',
        tone: 'danger',
        plain:
          'The IRS could not accept your return yet. See the reason below.',
      };
    default:
      return {
        label: String(status || 'In progress'),
        tone: 'neutral',
        plain: 'Your return is in progress.',
      };
  }
}

/**
 * Turn a raw IRS rejection code/reason into a friendly explanation plus a
 * "what happens next" note. Falls back gracefully for unknown codes.
 */
export function explainRejection(
  reason?: string | null,
  code?: string | null,
): {
  explanation: string;
  next: string;
} {
  const known = commonRejectFor(code);
  if (known) return { explanation: known.explanation, next: known.next };
  const raw = `${code || ''} ${reason || ''}`.toLowerCase();

  if (raw.includes('ssn') || raw.includes('social security')) {
    return {
      explanation:
        'A name or Social Security number on the return did not match IRS records.',
      next: 'A volunteer will double-check the names and Social Security numbers, fix the mistake, and send your return again.',
    };
  }
  if (raw.includes('dependent') || raw.includes('already claimed')) {
    return {
      explanation:
        'Someone else may have already claimed a dependent listed on your return.',
      next: 'A volunteer will review your dependents with you and explain your options, which may include mailing a paper return.',
    };
  }
  if (
    raw.includes('prior year') ||
    raw.includes('ind-031') ||
    raw.includes('ind-032')
  ) {
    return {
      explanation:
        "The income amount from last year's return did not match IRS records.",
      next: "A volunteer will confirm last year's numbers and resend your return.",
    };
  }

  return {
    explanation:
      reason || 'The IRS returned an error while processing your return.',
    next: 'A VITA volunteer will look into the reason, fix what is needed, and send your return again. You do not need to do anything right now.',
  };
}

const TELL_TAXPAYER = 'Tell the taxpayer what happened and what comes next, then record that they were told.';

/**
 * Steps a volunteer follows after a rejection. The common rejects are looked up
 * by rule number (shared/commonRejects.ts). The rest restate the process that
 * explainRejection promises the taxpayer. No tax figures here.
 */
export function fixSteps(reason?: string | null, code?: string | null): string[] {
  const known = commonRejectFor(code);
  if (known) return [...known.steps, TELL_TAXPAYER];
  const raw = `${code || ''} ${reason || ''}`.toLowerCase();
  if (raw.includes('ssn') || raw.includes('social security')) {
    return [
      'Compare every name on the return with the Social Security card.',
      'Compare every Social Security number digit by digit with the card.',
      'Correct the return and send it again.',
      TELL_TAXPAYER,
    ];
  }
  if (raw.includes('dependent') || raw.includes('already claimed')) {
    return [
      'Review each dependent with the taxpayer: who lived with them and who can claim the dependent.',
      'If the taxpayer is the right person to claim the dependent, explain the options, which may include a paper return.',
      'Correct the return, or prepare the paper return, as the taxpayer decides.',
      TELL_TAXPAYER,
    ];
  }
  if (raw.includes('prior year') || raw.includes('ind-031') || raw.includes('ind-032')) {
    return [
      "Confirm last year's income amount from last year's return or the IRS record the taxpayer brings.",
      'Enter the confirmed amount and send the return again.',
      TELL_TAXPAYER,
    ];
  }
  return [
    'Read the reject reason and code on the return.',
    'Fix what the reason names, then send the return again.',
    TELL_TAXPAYER,
  ];
}
