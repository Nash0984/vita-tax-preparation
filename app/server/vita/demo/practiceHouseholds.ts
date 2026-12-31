import { db } from '../../platform/db';
import {
  efileTransmissions,
  federalTaxReturns,
  postFilingCases,
  vitaSites,
  vitaSponsors,
  volunteerSiteAssignments,
} from '@shared/schema';

const PRACTICE_TENANT_ID = 'practice-vita';
const PRACTICE_SPONSOR_ID = 'practice-sponsor-01';
const PRACTICE_SITE_ID = 'practice-site-01';

/**
 * Idempotently seeds a practice VITA sponsor, site, 3 volunteer assignments,
 * 8 practice households across real filing stages (including carryforward anchor
 * 900-70-0001), 2 e-file transmission rows, and 2 post-filing cases.
 */
export async function seedPracticeHouseholds(
  tenantId: string = PRACTICE_TENANT_ID,
): Promise<void> {
  const now = new Date();
  const seasonEndsAt = new Date(Date.UTC(2027, 3, 18, 23, 59, 59));
  const rejectedAt = new Date(now.getTime() - 2 * 60 * 60 * 1000);
  const rejectNoticeDueAt = new Date(rejectedAt.getTime() + 24 * 60 * 60 * 1000);

  await db
    .insert(vitaSponsors)
    .values({
      id: PRACTICE_SPONSOR_ID,
      tenantId,
      name: 'Practice Community VITA Coalition',
    })
    .onConflictDoNothing();

  await db
    .insert(vitaSites)
    .values({
      id: PRACTICE_SITE_ID,
      tenantId,
      sponsorId: PRACTICE_SPONSOR_ID,
      name: 'Practice Downtown VITA Site',
      addressLine1: '100 Main St',
      city: 'Philadelphia',
      state: 'PA',
      postalCode: '19102',
      appointmentCapacity: 24,
      concurrentCapacity: 6,
      seasonEndsAt,
    })
    .onConflictDoNothing();

  const assignments = [
    {
      id: 'practice-assign-preparer',
      tenantId,
      siteId: PRACTICE_SITE_ID,
      volunteerUserId: 'practice-preparer-01',
      role: 'vita_preparer',
      startsAt: now,
    },
    {
      id: 'practice-assign-reviewer',
      tenantId,
      siteId: PRACTICE_SITE_ID,
      volunteerUserId: 'practice-reviewer-01',
      role: 'vita_quality_reviewer',
      startsAt: now,
    },
    {
      id: 'practice-assign-coordinator',
      tenantId,
      siteId: PRACTICE_SITE_ID,
      volunteerUserId: 'practice-coordinator-01',
      role: 'vita_site_coordinator',
      startsAt: now,
    },
  ];
  for (const row of assignments) {
    await db.insert(volunteerSiteAssignments).values(row).onConflictDoNothing();
  }

  // 8 practice households across real workflow stages:
  // 1. practice-2026-single-wages: in-progress intake (no return row yet)
  // 2. practice-2025-draft: draft 2025 return
  // 3. practice-2026-draft: calculated 2026 return
  // 4. practice-2025-ready: pending quality review (ready)
  // 5. practice-2025-rejected-ind516: rejected (IND-516-01)
  // 6. practice-2025-rejected-f1040: rejected (F1040-071-07)
  // 7. practice-2025-transmitted: transmitted
  // 8. practice-2025-accepted: accepted
  // + dedicated 2024 accepted carryforward match return (SSN 900-70-0001)
  const returns = [
    {
      id: 'practice-2025-draft',
      tenantId,
      taxYear: 2025,
      filingStatus: 'single',
      status: 'draft',
    },
    {
      id: 'practice-2026-draft',
      tenantId,
      taxYear: 2026,
      filingStatus: 'single',
      status: 'calculated',
    },
    {
      id: 'practice-2025-ready',
      tenantId,
      taxYear: 2025,
      filingStatus: 'head_of_household',
      status: 'ready',
    },
    {
      id: 'practice-2025-rejected-ind516',
      tenantId,
      taxYear: 2025,
      filingStatus: 'married_filing_jointly',
      status: 'rejected',
      rejectedAt,
      rejectNoticeDueAt,
    },
    {
      id: 'practice-2025-rejected-f1040',
      tenantId,
      taxYear: 2025,
      filingStatus: 'single',
      status: 'rejected',
      rejectedAt,
      rejectNoticeDueAt,
    },
    {
      id: 'practice-2025-transmitted',
      tenantId,
      taxYear: 2025,
      filingStatus: 'single',
      status: 'transmitted',
    },
    {
      id: 'practice-2025-accepted',
      tenantId,
      taxYear: 2025,
      filingStatus: 'married_filing_jointly',
      status: 'accepted',
    },
    {
      id: 'practice-2024-carryforward-900-70-0001',
      tenantId,
      taxYear: 2024,
      filingStatus: 'single',
      status: 'accepted',
    },
  ];
  for (const row of returns) {
    await db.insert(federalTaxReturns).values(row).onConflictDoNothing();
  }

  const transmissions = [
    {
      id: 'practice-tx-ind516',
      tenantId,
      returnId: 'practice-2025-rejected-ind516',
      submissionId: 'PRACTICE-SUB-IND516-01',
      status: 'rejected',
      rejectCode: 'IND-516-01',
      rejectMessage: 'Primary SSN or Name Control does not match IRS records.',
    },
    {
      id: 'practice-tx-f1040',
      tenantId,
      returnId: 'practice-2025-rejected-f1040',
      submissionId: 'PRACTICE-SUB-F1040-071',
      status: 'rejected',
      rejectCode: 'F1040-071-07',
      rejectMessage: 'Dependent SSN was already claimed on another return.',
    },
  ];
  for (const row of transmissions) {
    await db.insert(efileTransmissions).values(row).onConflictDoNothing();
  }

  const cases = [
    {
      id: 'practice-case-ind516',
      tenantId,
      taxpayerUserId: 'practice-taxpayer-ind516',
      returnId: 'practice-2025-rejected-ind516',
      category: 'other',
      status: 'open',
      priority: 'high',
      safeSummary: 'E-file rejection IND-516-01: verify primary SSN and name control.',
      safeDescription: 'IRS rejected the transmission with IND-516-01. Confirm primary SSN and name control.',
      createdByUserId: 'practice-coordinator-01',
    },
    {
      id: 'practice-case-cp75',
      tenantId,
      taxpayerUserId: 'practice-taxpayer-accepted',
      returnId: 'practice-2025-accepted',
      category: 'irs_notice',
      status: 'in_progress',
      priority: 'normal',
      safeSummary: 'IRS Notice CP75: EITC documentation review in progress.',
      safeDescription: 'Taxpayer received IRS Notice CP75 requesting EITC supporting documentation.',
      createdByUserId: 'practice-coordinator-01',
      dueAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000),
    },
  ];
  for (const row of cases) {
    await db.insert(postFilingCases).values(row).onConflictDoNothing();
  }
}
