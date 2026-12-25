/**
 * Written training tracks for VITA volunteers, used in place of videos.
 *
 * Each step names an IRS publication or form by its published title and says
 * what to do with it. No step states a tax rule. The IRS revises these each
 * season, so the page tells the reader to use the current-year revision from
 * irs.gov. Local steps belong to the site coordinator.
 */
export type TrackId = 'preparer' | 'quality_reviewer' | 'site_coordinator';

export interface TrainingStep {
  id: string;
  title: string;
  /** What the volunteer does. */
  action: string;
  /** The IRS document, by title. */
  reference?: string;
  /** Who confirms the step. */
  confirmedBy: 'volunteer' | 'site_coordinator';
}

export interface TrainingTrack {
  id: TrackId;
  title: string;
  summary: string;
  steps: TrainingStep[];
}

const standards: TrainingStep = {
  id: 'standards',
  title: 'Sign the Volunteer Standards of Conduct',
  action: 'Read the standards, then sign the agreement. The coordinator keeps the signed copy.',
  reference: 'Form 13615, Volunteer Standards of Conduct Agreement',
  confirmedBy: 'site_coordinator',
};
const privacy: TrainingStep = {
  id: 'privacy',
  title: 'Learn how to protect taxpayer information',
  action: 'Read the safeguarding guidance. Keep returns and documents on site equipment only.',
  reference: 'Publication 4557, Safeguarding Taxpayer Data',
  confirmedBy: 'volunteer',
};
const intake: TrainingStep = {
  id: 'intake',
  title: 'Study the intake and interview process',
  action: 'Read the intake and interview training and practice the interview with a partner.',
  reference: 'Publication 5101, Intake/Interview & Quality Review Training',
  confirmedBy: 'volunteer',
};
const guide: TrainingStep = {
  id: 'guide',
  title: 'Read the volunteer resource guide',
  action: 'Read the sections for the certification you are taking. Keep the guide open while you prepare.',
  reference: 'Publication 4012, VITA/TCE Volunteer Resource Guide',
  confirmedBy: 'volunteer',
};
const manual: TrainingStep = {
  id: 'manual',
  title: 'Work through the training guide',
  action: 'Complete the lessons for your certification level in order.',
  reference: 'Publication 4491, VITA/TCE Training Guide',
  confirmedBy: 'volunteer',
};
const certify: TrainingStep = {
  id: 'certify',
  title: 'Take the certification test',
  action: 'Take the test for your level. Give the result and the certification number to the coordinator.',
  reference: 'The IRS volunteer certification test (Link & Learn Taxes on irs.gov)',
  confirmedBy: 'site_coordinator',
};

export const TRAINING_TRACKS: readonly TrainingTrack[] = [
  {
    id: 'preparer',
    title: 'Return preparer',
    summary: 'For volunteers who interview taxpayers and prepare returns.',
    steps: [
      standards,
      privacy,
      manual,
      guide,
      intake,
      certify,
      {
        id: 'practice',
        title: 'Prepare practice returns',
        action: 'Prepare practice returns on this system with a reviewer. Use practice data only.',
        confirmedBy: 'site_coordinator',
      },
    ],
  },
  {
    id: 'quality_reviewer',
    title: 'Quality reviewer',
    summary: 'For volunteers who check a finished return with the taxpayer before it is filed.',
    steps: [
      standards,
      privacy,
      intake,
      guide,
      certify,
      {
        id: 'separation',
        title: 'Learn the separation of duties rule',
        action:
          'A reviewer may never review a return they prepared. The system refuses it. Ask the coordinator if you are unsure who prepared a return.',
        confirmedBy: 'volunteer',
      },
      {
        id: 'practice-review',
        title: 'Review practice returns',
        action: 'Review practice returns prepared by someone else. Use practice data only.',
        confirmedBy: 'site_coordinator',
      },
    ],
  },
  {
    id: 'site_coordinator',
    title: 'Site coordinator',
    summary: 'For volunteers who run a site, assign volunteers and keep records.',
    steps: [
      standards,
      privacy,
      {
        id: 'handbook',
        title: 'Read the site coordinator handbook',
        action: 'Read the handbook sections on site operations, records and reporting.',
        reference: 'Publication 1084, IRC 501(c)(3) Volunteer Site Coordinator Handbook',
        confirmedBy: 'volunteer',
      },
      guide,
      certify,
      {
        id: 'records',
        title: 'Set up site records on this system',
        action: 'Add the sponsor, the site, its hours and each volunteer certification under Site administration.',
        confirmedBy: 'volunteer',
      },
    ],
  },
];

export function trackById(id: string): TrainingTrack | undefined {
  return TRAINING_TRACKS.find((t) => t.id === id);
}

/** A volunteer's duty readiness from the site records. Pure, so both server and page can test it. */
export interface ReadinessInput {
  volunteer: { id: string; role: string; active: boolean };
  certifications: Array<{ volunteerUserId: string; verificationStatus: string; expiresAt: string | Date }>;
  assignments: Array<{ volunteerUserId: string; effectiveStatus?: string; status: string }>;
  now: Date;
}

export type ReadinessGap = 'account_inactive' | 'no_certification' | 'certification_unverified' | 'certification_expired' | 'no_active_assignment';

/** Gaps in the order a coordinator should fix them. An empty list means ready for duty. */
export function readinessGaps({ volunteer, certifications, assignments, now }: ReadinessInput): ReadinessGap[] {
  const gaps: ReadinessGap[] = [];
  if (!volunteer.active) gaps.push('account_inactive');
  const own = certifications.filter((c) => c.volunteerUserId === volunteer.id);
  if (own.length === 0) {
    gaps.push('no_certification');
  } else {
    const verified = own.filter((c) => c.verificationStatus === 'verified');
    if (verified.length === 0) gaps.push('certification_unverified');
    else if (!verified.some((c) => new Date(c.expiresAt).getTime() > now.getTime())) gaps.push('certification_expired');
  }
  const active = assignments.some(
    (a) => a.volunteerUserId === volunteer.id && (a.effectiveStatus ?? a.status) === 'active',
  );
  if (!active) gaps.push('no_active_assignment');
  return gaps;
}

export const GAP_LABELS: Record<ReadinessGap, string> = {
  account_inactive: 'Account is turned off',
  no_certification: 'No certification recorded',
  certification_unverified: 'Certification not yet verified',
  certification_expired: 'Certification has expired',
  no_active_assignment: 'No active site assignment',
};
