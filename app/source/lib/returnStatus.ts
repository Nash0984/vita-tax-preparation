/**
 * returnStatus.ts
 *
 * Plain-language mapping for tax return statuses and the standard timeline:
 * prepared -> reviewed -> signed -> transmitted -> accepted/rejected.
 */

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
  const raw = `${code || ''} ${reason || ''}`.toLowerCase();

  if (
    raw.includes('ssn') ||
    raw.includes('social security') ||
    raw.includes('r0000-500')
  ) {
    return {
      explanation:
        'A name or Social Security number on the return did not match IRS records.',
      next: 'A volunteer will double-check the names and Social Security numbers, fix the mistake, and send your return again.',
    };
  }
  if (
    raw.includes('dependent') ||
    raw.includes('already claimed') ||
    raw.includes('r0000-504')
  ) {
    return {
      explanation:
        'Someone else may have already claimed a dependent listed on your return.',
      next: 'A volunteer will review your dependents with you and explain your options, which may include mailing a paper return.',
    };
  }
  if (
    raw.includes('agi') ||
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
