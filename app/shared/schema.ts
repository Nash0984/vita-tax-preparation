/**
 * VITA E-File — Local Drizzle Schema (Postgres / pg-core)
 *
 * This schema is OWNED by the standalone vita-efile-app product. It intentionally
 * has NO dependency on the root JAWN app. It defines exactly the tables this
 * product needs for VITA intake, tax preparation, e-filing, consent/signature,
 * separation-of-duties, retention, and tamper-evident auditing.
 *
 * SECURITY NOTE: audit + FTI access logs NEVER persist Federal Tax Information
 * (FTI) values. Audit `detailsJson` and `ftiAccessLogs.fieldKeys` store keys /
 * metadata only.
 */

import {
  pgSchema,
  text,
  varchar,
  boolean,
  integer,
  bigserial,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  foreignKey,
  customType,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';

/** Technical database boundary for jawn_vita_efile_diy; never use the shared public schema. */
export const vitaSchema = pgSchema('jawn_vita_efile_diy');

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => nanoid());

// ---------------------------------------------------------------------------
// Users & AuthN
// ---------------------------------------------------------------------------

export const users = vitaSchema.table('users', {
  id: id(),
  username: varchar('username', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  // taxpayer | vita_preparer | vita_quality_reviewer | vita_site_coordinator | admin
  role: varchar('role', { length: 40 }).notNull().default('taxpayer'),
  tenantId: varchar('tenant_id', { length: 128 }).notNull(),
  active: boolean('active').notNull().default(true),
  sessionVersion: integer('session_version').notNull().default(0),
  // Privileged VITA roles may not become usable until an organization-approved,
  // phishing-resistant authenticator has been enrolled.
  mfaEnrolledAt: timestamp('mfa_enrolled_at'),
  // VITA certification (used by certification validation service)
  vitaCertificationLevel: varchar('vita_certification_level', { length: 40 }),
  vitaCertificationDate: timestamp('vita_certification_date'),
  vitaCertificationExpiry: timestamp('vita_certification_expiry'),
  vitaCertificationNumber: varchar('vita_certification_number', {
    length: 128,
  }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

/**
 * The registrar ceremony is intentionally separate from users.  There is no
 * public "first user" path: an operator appoints a tenant authority from an
 * approved external record, then the appointee activates a one-time invitation.
 * Tokens are stored as digests and are never recoverable from this database.
 */
export const vitaAuthorityAppointments = vitaSchema.table(
  'vita_authority_appointments',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    username: varchar('username', { length: 255 }).notNull(),
    approvalReference: varchar('approval_reference', { length: 255 }).notNull(),
    approvalDigest: varchar('approval_digest', { length: 128 }).notNull(),
    appointedBy: varchar('appointed_by', { length: 255 }).notNull(),
    status: varchar('status', { length: 24 }).notNull().default('issued'),
    expiresAt: timestamp('expires_at').notNull(),
    activatedAt: timestamp('activated_at'),
    activatedUserId: text('activated_user_id'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantStatusIdx: index('vita_authority_appointments_tenant_status_idx').on(
      t.tenantId,
      t.status,
    ),
    approvalIdx: uniqueIndex('vita_authority_appointments_approval_idx').on(
      t.approvalDigest,
    ),
  }),
);

export const vitaAuthorityInvitations = vitaSchema.table(
  'vita_authority_invitations',
  {
    id: id(),
    appointmentId: text('appointment_id').notNull(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    tokenDigest: varchar('token_digest', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    tokenIdx: uniqueIndex('vita_authority_invitation_token_idx').on(
      t.tokenDigest,
    ),
    tenantIdx: index('vita_authority_invitation_tenant_idx').on(t.tenantId),
  }),
);

export const vitaAccountInvitations = vitaSchema.table(
  'vita_account_invitations',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    username: varchar('username', { length: 255 }).notNull(),
    role: varchar('role', { length: 40 }).notNull(),
    tokenDigest: varchar('token_digest', { length: 128 }).notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    invitedBy: text('invited_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tenantUsernameIdx: index('vita_account_invitations_tenant_username_idx').on(t.tenantId, t.username),
  }),
);

export const vitaWebauthnCredentials = vitaSchema.table(
  'vita_webauthn_credentials',
  {
    id: id(),
    userId: text('user_id').notNull(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    credentialId: varchar('credential_id', { length: 512 }).notNull(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: jsonb('transports'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at'),
  },
  (t) => ({
    credentialIdx: uniqueIndex('vita_webauthn_credential_idx').on(
      t.credentialId,
    ),
    userIdx: index('vita_webauthn_user_idx').on(t.tenantId, t.userId),
  }),
);

export const vitaWebauthnChallenges = vitaSchema.table(
  'vita_webauthn_challenges',
  {
    id: id(),
    userId: text('user_id').notNull(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    challenge: varchar('challenge', { length: 512 }).notNull(),
    purpose: varchar('purpose', { length: 32 }).notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    activeIdx: index('vita_webauthn_challenge_active_idx').on(
      t.tenantId,
      t.userId,
      t.purpose,
    ),
  }),
);

// ---------------------------------------------------------------------------
// VITA site operations (authoritative tenant-local records)
// ---------------------------------------------------------------------------

export const vitaSponsors = vitaSchema.table(
  'vita_sponsors',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    contactName: varchar('contact_name', { length: 255 }),
    contactEmail: varchar('contact_email', { length: 255 }),
    contactPhone: varchar('contact_phone', { length: 64 }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('vita_sponsors_tenant_idx').on(t.tenantId),
    nameIdx: uniqueIndex('vita_sponsors_tenant_name_idx').on(
      t.tenantId,
      t.name,
    ),
  }),
);

export const vitaSites = vitaSchema.table(
  'vita_sites',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    sponsorId: text('sponsor_id').notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    addressLine1: text('address_line1').notNull(),
    addressLine2: text('address_line2'),
    city: varchar('city', { length: 128 }).notNull(),
    state: varchar('state', { length: 2 }).notNull(),
    postalCode: varchar('postal_code', { length: 20 }).notNull(),
    contactName: varchar('contact_name', { length: 255 }),
    contactEmail: varchar('contact_email', { length: 255 }),
    contactPhone: varchar('contact_phone', { length: 64 }),
    active: boolean('active').notNull().default(true),
    appointmentCapacity: integer('appointment_capacity').notNull().default(0),
    concurrentCapacity: integer('concurrent_capacity').notNull().default(0),
    seasonEndsAt: timestamp('season_ends_at', { withTimezone: true }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('vita_sites_tenant_idx').on(t.tenantId),
    sponsorIdx: index('vita_sites_sponsor_idx').on(t.sponsorId),
    nameIdx: uniqueIndex('vita_sites_tenant_name_idx').on(t.tenantId, t.name),
  }),
);

export const volunteerCertifications = vitaSchema.table(
  'volunteer_certifications',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    volunteerUserId: text('volunteer_user_id').notNull(),
    level: varchar('level', { length: 40 }).notNull(),
    certificationNumber: varchar('certification_number', {
      length: 128,
    }).notNull(),
    issuedAt: timestamp('issued_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    verificationStatus: varchar('verification_status', { length: 32 })
      .notNull()
      .default('pending'),
    verifiedByUserId: text('verified_by_user_id'),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('volunteer_certifications_tenant_idx').on(t.tenantId),
    volunteerIdx: index('volunteer_certifications_volunteer_idx').on(
      t.volunteerUserId,
    ),
    numberIdx: uniqueIndex('volunteer_certifications_tenant_number_idx').on(
      t.tenantId,
      t.certificationNumber,
    ),
  }),
);

export const volunteerSiteAssignments = vitaSchema.table(
  'volunteer_site_assignments',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    volunteerUserId: text('volunteer_user_id').notNull(),
    siteId: text('site_id').notNull(),
    role: varchar('role', { length: 40 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('active'),
    startsAt: timestamp('starts_at').notNull(),
    endsAt: timestamp('ends_at'),
    weeklyCapacityHours: integer('weekly_capacity_hours').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('volunteer_assignments_tenant_idx').on(t.tenantId),
    siteIdx: index('volunteer_assignments_site_idx').on(t.siteId),
    volunteerIdx: index('volunteer_assignments_volunteer_idx').on(
      t.volunteerUserId,
    ),
    activeIdx: index('volunteer_assignments_active_idx').on(
      t.tenantId,
      t.status,
    ),
  }),
);

export const vitaSiteHours = vitaSchema.table(
  'vita_site_hours',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    siteId: text('site_id').notNull(),
    weekday: integer('weekday').notNull(),
    openTime: varchar('open_time', { length: 5 }),
    closeTime: varchar('close_time', { length: 5 }),
    closed: boolean('closed').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('vita_site_hours_tenant_idx').on(t.tenantId),
    siteIdx: uniqueIndex('vita_site_hours_site_weekday_idx').on(
      t.siteId,
      t.weekday,
    ),
  }),
);

// ---------------------------------------------------------------------------
// VITA Intake Sessions
// ---------------------------------------------------------------------------

export const vitaIntakeSessions = vitaSchema.table(
  'vita_intake_sessions',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    taxpayerUserId: text('taxpayer_user_id'),
    assignedVolunteerId: text('assigned_volunteer_id'),

    taxYear: integer('tax_year').notNull().default(2024),

    // Workflow
    workflowState: varchar('workflow_state', { length: 64 })
      .notNull()
      .default('intake_before_consent'),

    // Taxpayer identity (minimal; NOT FTI-heavy fields)
    primaryFirstName: text('primary_first_name'),
    primaryLastName: text('primary_last_name'),
    maritalStatusDec31: varchar('marital_status_dec31', { length: 32 }),

    // Identity verification (statuses & confidence, NOT the documents themselves)
    primaryIdVerificationStatus: varchar('primary_id_verification_status', {
      length: 32,
    }),
    primaryIdVerificationConfidence: integer(
      'primary_id_verification_confidence',
    ),
    primaryIdVerifiedAt: timestamp('primary_id_verified_at'),
    primarySsnVerificationStatus: varchar('primary_ssn_verification_status', {
      length: 32,
    }),
    primarySsnVerificationConfidence: integer(
      'primary_ssn_verification_confidence',
    ),
    primarySsnVerifiedAt: timestamp('primary_ssn_verified_at'),
    primarySelfieMatchStatus: varchar('primary_selfie_match_status', {
      length: 32,
    }),
    primarySelfieMatchConfidence: integer('primary_selfie_match_confidence'),
    primarySelfieMatchedAt: timestamp('primary_selfie_matched_at'),
    spouseIdVerificationStatus: varchar('spouse_id_verification_status', {
      length: 32,
    }),
    documentVerificationComplete: boolean(
      'document_verification_complete',
    ).default(false),
    documentVerificationScore: integer('document_verification_score'),
    documentVerificationFlags: jsonb('document_verification_flags').$type<
      string[]
    >(),

    // SLA tracking (used by vitaSlaBreachTracker.ts)
    lastOutgoingCommunicationAt: timestamp('last_outgoing_communication_at'),
    lastIncomingCommunicationAt: timestamp('last_incoming_communication_at'),
    slaBreachAt: timestamp('sla_breach_at'),
    isSlaCritical: boolean('is_sla_critical').default(false),

    // Retention
    retentionCategory: varchar('retention_category', { length: 32 })
      .notNull()
      .default('tax_7yr'),
    retentionDeadline: timestamp('retention_deadline'),
    purgeEligibleAt: timestamp('purge_eligible_at'),
    purgedAt: timestamp('purged_at'),
    legalHold: boolean('legal_hold').notNull().default(false),

    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('vita_intake_tenant_idx').on(t.tenantId),
    workflowIdx: index('vita_intake_workflow_idx').on(t.workflowState),
  }),
);

// ---------------------------------------------------------------------------
// Federal Tax Returns (Form 1040)
// ---------------------------------------------------------------------------

export const federalTaxReturns = vitaSchema.table(
  'federal_tax_returns',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    intakeSessionId: text('intake_session_id'),
    taxpayerUserId: text('taxpayer_user_id'),
    // Joint returns: the spouse's own account, which gives the spouse signature.
    spouseUserId: text('spouse_user_id'),

    taxYear: integer('tax_year').notNull().default(2024),
    filingStatus: varchar('filing_status', { length: 32 }),

    // Calculated figures (stored as integers, cents)
    adjustedGrossIncome: integer('adjusted_gross_income'),
    taxableIncome: integer('taxable_income'),
    totalTax: integer('total_tax'),
    refundAmount: integer('refund_amount'),

    // Form payloads (structured; may contain FTI — never logged)
    form1040Data: jsonb('form1040_data'),
    form1040Xml: text('form1040_xml'),

    // E-file lifecycle
    // draft | ready | queued | transmitted | accepted | rejected
    efileStatus: varchar('efile_status', { length: 32 })
      .notNull()
      .default('draft'),
    efileTransmissionId: text('efile_transmission_id'),
    submissionId: text('submission_id'),
    efileSubmittedAt: timestamp('efile_submitted_at'),
    efileAcceptedAt: timestamp('efile_accepted_at'),
    efileRejectionReason: text('efile_rejection_reason'),
    rejectCode: varchar('reject_code', { length: 64 }),
    rejectReason: text('reject_reason'),
    // Pub 5838 chapter 6: the taxpayer is told within 24 hours of a rejection.
    rejectedAt: timestamp('rejected_at'),
    rejectNoticeDueAt: timestamp('reject_notice_due_at'),
    rejectNoticeAdvisedAt: timestamp('reject_notice_advised_at'),
    rejectNoticeAdvisedBy: text('reject_notice_advised_by'),
    retryCount: integer('retry_count').notNull().default(0),
    nextRetryAt: timestamp('next_retry_at'),

    // Amendment / correction chain
    isAmended: boolean('is_amended').notNull().default(false),
    originalReturnId: text('original_return_id'),
    amendmentReason: text('amendment_reason'),

    // Validation & review metadata (NOT FTI values)
    validationErrors: jsonb('validation_errors'),
    qualityReview: jsonb('quality_review'),

    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('fed_return_tenant_idx').on(t.tenantId),
    statusIdx: index('fed_return_status_idx').on(t.efileStatus),
    submissionIdUnique: uniqueIndex('fed_return_submission_id_unique').on(t.submissionId),
  }),
);

// ---------------------------------------------------------------------------
// Maryland Tax Returns (Form 502)
// ---------------------------------------------------------------------------

export const paTaxReturns = vitaSchema.table(
  'pa_tax_returns',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    federalReturnId: text('federal_return_id').notNull(),
    taxYear: integer('tax_year').notNull(),
    status: text('status').notNull().default('draft'),
    paInput: jsonb('pa_input').notNull(),
    paResult: jsonb('pa_result').notNull(),
    createdBy: text('created_by').notNull(),
    retainUntil: timestamp('retain_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    fedIdx: index('pa_tax_returns_federal_idx').on(t.federalReturnId),
  }),
);
export type PaTaxReturn = typeof paTaxReturns.$inferSelect;

export const marylandTaxReturns = vitaSchema.table(
  'maryland_tax_returns',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    federalReturnId: text('federal_return_id').notNull(),

    taxYear: integer('tax_year').notNull().default(2024),
    filingStatus: varchar('filing_status', { length: 32 }),
    countyCode: varchar('county_code', { length: 64 }),

    marylandAGI: integer('maryland_agi'),
    marylandTax: integer('maryland_tax'),
    countyTax: integer('county_tax'),
    stateRefund: integer('state_refund'),

    form502Data: jsonb('form502_data'),
    form502Xml: text('form502_xml'),

    efileStatus: varchar('efile_status', { length: 32 })
      .notNull()
      .default('draft'),
    efileTransmissionId: text('efile_transmission_id'),
    submissionId: text('submission_id'),
    efileSubmittedAt: timestamp('efile_submitted_at'),
    efileAcceptedAt: timestamp('efile_accepted_at'),
    efileRejectionReason: text('efile_rejection_reason'),
    rejectCode: varchar('reject_code', { length: 64 }),
    rejectReason: text('reject_reason'),
    retryCount: integer('retry_count').notNull().default(0),

    isAmended: boolean('is_amended').notNull().default(false),
    originalReturnId: text('original_return_id'),
    amendmentReason: text('amendment_reason'),

    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    fedIdx: index('md_return_fed_idx').on(t.federalReturnId),
  }),
);

// ---------------------------------------------------------------------------
// E-file transmissions (per-attempt log)
// ---------------------------------------------------------------------------

export const efileTransmissions = vitaSchema.table(
  'efile_transmissions',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    returnId: text('return_id').notNull(),
    returnType: varchar('return_type', { length: 16 })
      .notNull()
      .default('federal'),
    attempt: integer('attempt').notNull().default(1),
    // pending | transmitted | accepted | rejected | transient_error | permanent_error
    status: varchar('status', { length: 32 }).notNull().default('pending'),
    submissionId: text('submission_id'),
    endpoint: text('endpoint'),
    httpStatus: integer('http_status'),
    classification: varchar('classification', { length: 32 }),
    rejectCode: varchar('reject_code', { length: 64 }),
    rejectReason: text('reject_reason'),
    rejectionDetails: jsonb('rejection_details'),
    acknowledgementId: text('acknowledgement_id'),
    acknowledgementStatus: varchar('acknowledgement_status', { length: 32 }),
    acknowledgedAt: timestamp('acknowledged_at'),
    errorMessage: text('error_message'),
    requestBytes: integer('request_bytes'),
    responseSnippet: text('response_snippet'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    returnIdx: index('efile_tx_return_idx').on(t.returnId),
  }),
);

// ---------------------------------------------------------------------------
// Consent records
// ---------------------------------------------------------------------------

export const consentRecords = vitaSchema.table(
  'consent_records',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    intakeSessionId: text('intake_session_id'),
    returnId: text('return_id'),
    userId: text('user_id'),
    // irs_efile | use | disclosure | benefits_cross_enrollment
    consentType: varchar('consent_type', { length: 64 }).notNull(),
    formVersion: varchar('form_version', { length: 128 }).notNull(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    grantedAt: timestamp('granted_at').notNull().defaultNow(),
    revokedAt: timestamp('revoked_at'),
    // IRC 7216 consent details (26 CFR 301.7216-3). Required for 'use' and
    // 'disclosure' consents; migration 0004 enforces this for new rows.
    preparerName: text('preparer_name'),
    purpose: text('purpose'),
    // Disclosure consents only: who receives the information.
    recipientName: text('recipient_name'),
    informationCovered: text('information_covered'),
    // One year after signing when the taxpayer sets no date (301.7216-3(b)(5)).
    expiresAt: timestamp('expires_at'),
    // The name the taxpayer typed to sign (Rev. Proc. 2013-14 section 6.02(b)).
    signedName: text('signed_name'),
    // When the taxpayer was given the signed copy (301.7216-3(c)(3)).
    copyGivenAt: timestamp('copy_given_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    sessionIdx: index('consent_session_idx').on(t.intakeSessionId),
    returnIdx: index('consent_return_idx').on(t.returnId),
  }),
);

// ---------------------------------------------------------------------------
// Signature records (Form 8879-style e-signature ceremony)
// ---------------------------------------------------------------------------

export const signatureRecords = vitaSchema.table(
  'signature_records',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    returnId: text('return_id').notNull(),
    intakeSessionId: text('intake_session_id'),
    signerUserId: text('signer_user_id'),
    // taxpayer | spouse | preparer | ero
    signerRole: varchar('signer_role', { length: 32 }).notNull(),
    documentHash: text('document_hash').notNull(),
    // typed_name | pin | click_to_sign
    signatureMethod: varchar('signature_method', { length: 32 }).notNull(),
    // The typed name captured during a typed_name ceremony (never FTI).
    typedName: text('typed_name'),
    hmac: text('hmac').notNull(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    signedAt: timestamp('signed_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    returnIdx: index('signature_return_idx').on(t.returnId),
  }),
);

// ---------------------------------------------------------------------------
// ERO attestations (separation of duties: preparer !== reviewer)
// ---------------------------------------------------------------------------

export const eroAttestations = vitaSchema.table(
  'ero_attestations',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    returnId: text('return_id').notNull(),
    preparerUserId: text('preparer_user_id').notNull(),
    reviewerUserId: text('reviewer_user_id'),
    attestationText: text('attestation_text'),
    attestedAt: timestamp('attested_at'),
    reviewedAt: timestamp('reviewed_at'),
    // SHA-256 of the return as the quality reviewer approved it.
    reviewedReturnHash: text('reviewed_return_hash'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    returnIdx: index('ero_attest_return_idx').on(t.returnId),
  }),
);

// ---------------------------------------------------------------------------
// Audit logs (tamper-evident hash chain, NEVER FTI values)
// ---------------------------------------------------------------------------

export const auditLogs = vitaSchema.table(
  'audit_logs',
  {
    id: id(),
    // Monotonic per-insert sequence — provides a total order for the hash chain
    // even when two entries share the same millisecond timestamp.
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    timestamp: timestamp('timestamp', { withTimezone: true })
      .notNull()
      .defaultNow(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    userId: text('user_id'),
    action: varchar('action', { length: 128 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }),
    resourceId: text('resource_id'),
    // success | failure | denied
    outcome: varchar('outcome', { length: 32 }).notNull().default('success'),
    // metadata / keys only — NEVER FTI values
    detailsJson: jsonb('details_json'),
    prevHash: text('prev_hash'),
    entryHash: text('entry_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tenantIdx: index('audit_tenant_idx').on(t.tenantId),
    tenantSeqIdx: index('audit_logs_tenant_seq_idx').on(t.tenantId, t.seq),
    resourceIdx: index('audit_resource_idx').on(t.resourceType, t.resourceId),
  }),
);

// ---------------------------------------------------------------------------
// FTI access logs (field KEYS only, never values)
// ---------------------------------------------------------------------------

export const ftiAccessLogs = vitaSchema.table(
  'fti_access_logs',
  {
    id: id(),
    timestamp: timestamp('timestamp', { withTimezone: true })
      .notNull()
      .defaultNow(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    userId: text('user_id'),
    // read | write | export
    operation: varchar('operation', { length: 32 }).notNull(),
    resourceType: varchar('resource_type', { length: 64 }),
    resourceId: text('resource_id'),
    fieldKeys: text('field_keys').array(),
    ip: varchar('ip', { length: 64 }),
    userAgent: text('user_agent'),
    sessionId: text('session_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tenantIdx: index('fti_tenant_idx').on(t.tenantId),
    resourceIdx: index('fti_resource_idx').on(t.resourceType, t.resourceId),
  }),
);

// ---------------------------------------------------------------------------
// Statutory sources (seeded)
// ---------------------------------------------------------------------------

export const statutorySources = vitaSchema.table('statutory_sources', {
  id: id(),
  jurisdictionCode: varchar('jurisdiction_code', { length: 16 }).notNull(),
  programCode: varchar('program_code', { length: 32 }).notNull(),
  sourceType: varchar('source_type', { length: 32 }).notNull(),
  citation: text('citation').notNull(),
  title: text('title').notNull(),
  fullText: text('full_text').notNull(),
  sourceUrl: text('source_url'),
  parentCitation: text('parent_citation'),
  crossReferences: jsonb('cross_references').$type<string[]>(),
  metadata: jsonb('metadata'),
  version: varchar('version', { length: 16 }).notNull().default('1.0'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// County tax rates
// ---------------------------------------------------------------------------

export const countyTaxRates = vitaSchema.table('county_tax_rates', {
  id: id(),
  countyName: varchar('county_name', { length: 128 }).notNull(),
  countyCode: varchar('county_code', { length: 64 }),
  taxYear: integer('tax_year').notNull(),
  rate: integer('rate_basis_points'), // basis points (e.g. 320 = 3.20%)
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Benefit programs (minimal — used to resolve VITA program + documents)
// ---------------------------------------------------------------------------

export const benefitPrograms = vitaSchema.table('benefit_programs', {
  id: id(),
  code: varchar('code', { length: 64 }).notNull().unique(),
  name: text('name').notNull(),
  jurisdictionCode: varchar('jurisdiction_code', { length: 16 }),
  active: boolean('active').notNull().default(true),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// ---------------------------------------------------------------------------
// Documents & chunks (knowledge base for local search / ingestion)
// ---------------------------------------------------------------------------

export const documents = vitaSchema.table('documents', {
  id: id(),
  tenantId: varchar('tenant_id', { length: 128 }).notNull(),
  benefitProgramId: text('benefit_program_id'),
  programId: text('program_id'),
  title: text('title'),
  filename: text('filename'),
  originalName: text('original_name'),
  status: varchar('status', { length: 32 }).notNull().default('processed'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const documentChunks = vitaSchema.table(
  'document_chunks',
  {
    id: id(),
    documentId: text('document_id').notNull(),
    content: text('content').notNull(),
    pageNumber: integer('page_number'),
    embeddings: text('embeddings'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    docIdx: index('doc_chunk_document_idx').on(t.documentId),
  }),
);

const pgVector1536 = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'pgvector_ext.vector(1536)';
  },
});

const pgTsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'tsvector';
  },
});

export const vitaKnowledgeChunks = vitaSchema.table(
  'vita_knowledge_chunks',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    sourceKey: text('source_key').notNull(),
    corpusKind: varchar('corpus_kind', { length: 40 }).notNull(),
    jurisdiction: varchar('jurisdiction', { length: 16 }).notNull(),
    taxYear: integer('tax_year'),
    approvalStatus: varchar('approval_status', { length: 40 }).notNull(),
    pubCode: varchar('pub_code', { length: 64 }).notNull().default(''),
    title: text('title').notNull(),
    sectionHeading: text('section_heading').notNull().default(''),
    citation: text('citation').notNull(),
    ruleId: text('rule_id'),
    pageNumber: integer('page_number'),
    chunkIndex: integer('chunk_index').notNull().default(0),
    content: text('content').notNull(),
    contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
    sourceUrl: text('source_url'),
    effectiveFrom: varchar('effective_from', { length: 10 }),
    verifiedAt: varchar('verified_at', { length: 10 }),
    embedding: pgVector1536('embedding'),
    embeddingModel: text('embedding_model'),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),
    contentTsv: pgTsvector('content_tsv'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tenantSourceUnique: uniqueIndex('vita_knowledge_chunks_tenant_source_unique').on(
      t.tenantId,
      t.sourceKey,
    ),
    tenantFiltersIdx: index('vita_knowledge_chunks_tenant_filters_idx').on(
      t.tenantId,
      t.jurisdiction,
      t.approvalStatus,
      t.taxYear,
    ),
  }),
);

export const taxpayerTaxDocuments = vitaSchema.table(
  'taxpayer_tax_documents',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    taxpayerUserId: text('taxpayer_user_id').notNull(),
    intakeSessionId: text('intake_session_id'),
    returnId: text('return_id'),
    returnType: varchar('return_type', { length: 16 }).default('federal'),
    documentType: varchar('document_type', { length: 64 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('uploaded'),
    originalFilename: text('original_filename').notNull(),
    contentType: varchar('content_type', { length: 128 }).notNull(),
    byteSize: integer('byte_size').notNull(),
    objectPath: text('object_path').notNull(),
    checksum: text('checksum'),
    reviewStatus: varchar('review_status', { length: 32 })
      .notNull()
      .default('pending'),
    reviewNotes: text('review_notes'),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at'),
    extractionStatus: varchar('extraction_status', { length: 32 })
      .notNull()
      .default('review_required'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('taxpayer_docs_tenant_idx').on(t.tenantId),
    ownerIdx: index('taxpayer_docs_owner_idx').on(t.tenantId, t.taxpayerUserId),
    intakeIdx: index('taxpayer_docs_intake_idx').on(t.intakeSessionId),
    returnIdx: index('taxpayer_docs_return_idx').on(t.returnId),
    objectPathIdx: uniqueIndex('taxpayer_docs_object_path_idx').on(
      t.objectPath,
    ),
    tenantOwnerIdIdx: uniqueIndex('taxpayer_docs_tenant_owner_id_idx').on(
      t.tenantId,
      t.taxpayerUserId,
      t.id,
    ),
  }),
);
export const sessionsTable = vitaSchema.table('session', {
  sid: varchar('sid').primaryKey(),
  sess: jsonb('sess').notNull(),
  expire: timestamp('expire', { precision: 6 }).notNull(),
});

// ---------------------------------------------------------------------------
// Post-filing case aggregate (the single product-local support record)
// ---------------------------------------------------------------------------
export const postFilingCases = vitaSchema.table(
  'post_filing_cases',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    taxpayerUserId: text('taxpayer_user_id').notNull(),
    federalReturnId: text('federal_return_id'),
    category: varchar('category', { length: 32 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('open'),
    priority: varchar('priority', { length: 16 }).notNull().default('normal'),
    safeSummary: varchar('safe_summary', { length: 500 }).notNull(),
    safeDescription: text('safe_description').notNull(),
    languageCode: varchar('language_code', { length: 16 })
      .notNull()
      .default('en'),
    assignedToUserId: text('assigned_to_user_id'),
    dueAt: timestamp('due_at'),
    escalationReason: varchar('escalation_reason', { length: 500 }),
    escalatedAt: timestamp('escalated_at'),
    resolutionCode: varchar('resolution_code', { length: 64 }),
    resolutionSummary: varchar('resolution_summary', { length: 500 }),
    resolvedAt: timestamp('resolved_at'),
    closedAt: timestamp('closed_at'),
    retentionDeadline: timestamp('retention_deadline'),
    legalHold: boolean('legal_hold').notNull().default(false),
    createdByUserId: text('created_by_user_id').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantStatusIdx: index('post_filing_cases_tenant_status_idx').on(
      t.tenantId,
      t.status,
    ),
    tenantCategoryIdx: index('post_filing_cases_tenant_category_idx').on(
      t.tenantId,
      t.category,
    ),
    taxpayerIdx: index('post_filing_cases_taxpayer_idx').on(
      t.tenantId,
      t.taxpayerUserId,
    ),
    dueIdx: index('post_filing_cases_due_idx').on(t.tenantId, t.dueAt),
  }),
);

export const postFilingCaseEvents = vitaSchema.table(
  'post_filing_case_events',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    caseId: text('case_id').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    eventType: varchar('event_type', { length: 32 }).notNull(),
    safeNote: varchar('safe_note', { length: 2000 }),
    taxpayerVisible: boolean('taxpayer_visible').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    caseIdx: index('post_filing_case_events_case_idx').on(
      t.tenantId,
      t.caseId,
      t.createdAt,
    ),
  }),
);

export const operationalEvidence = vitaSchema.table(
  'operational_evidence',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    kind: varchar('kind', { length: 64 }).notNull(),
    observedAt: timestamp('observed_at').notNull(),
    expiresAt: timestamp('expires_at'),
    result: varchar('result', { length: 16 }).notNull(),
    reference: varchar('reference', { length: 500 }),
    digest: varchar('digest', { length: 256 }),
    createdByUserId: text('created_by_user_id').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    kindIdx: index('operational_evidence_kind_idx').on(
      t.tenantId,
      t.kind,
      t.observedAt,
    ),
  }),
);

/**
 * Published VITA tax-screener authority. The JSON payload is a versioned
 * source projection; runtime readers only select published, effective rows.
 * Benefit-program authority is intentionally not part of this table.
 */
export const taxScreenerAuthorityPublications = vitaSchema.table(
  'tax_screener_authority_publications',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    contractVersion: varchar('contract_version', { length: 128 }).notNull(),
    taxYear: integer('tax_year').notNull(),
    status: varchar('status', { length: 24 }).notNull(),
    effectiveFrom: timestamp('effective_from').notNull(),
    effectiveTo: timestamp('effective_to'),
    authorityRevision: varchar('authority_revision', { length: 255 }).notNull(),
    authorityDigest: varchar('authority_digest', { length: 256 }).notNull(),
    sourceLocator: varchar('source_locator', { length: 500 }).notNull(),
    sourceRevision: varchar('source_revision', { length: 255 }).notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantYearStatusIdx: index(
      'tax_screener_authority_tenant_year_status_idx',
    ).on(t.tenantId, t.taxYear, t.status),
    effectiveIdx: index('tax_screener_authority_effective_idx').on(
      t.taxYear,
      t.effectiveFrom,
      t.effectiveTo,
    ),
  }),
);

// keep sql import referenced for potential raw defaults
void sql;

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type VitaSponsor = typeof vitaSponsors.$inferSelect;
export type NewVitaSponsor = typeof vitaSponsors.$inferInsert;
export type VitaSite = typeof vitaSites.$inferSelect;
export type NewVitaSite = typeof vitaSites.$inferInsert;
export type VolunteerCertification =
  typeof volunteerCertifications.$inferSelect;
export type NewVolunteerCertification =
  typeof volunteerCertifications.$inferInsert;
export type VolunteerSiteAssignment =
  typeof volunteerSiteAssignments.$inferSelect;
export type NewVolunteerSiteAssignment =
  typeof volunteerSiteAssignments.$inferInsert;
export type VitaSiteHours = typeof vitaSiteHours.$inferSelect;
export type NewVitaSiteHours = typeof vitaSiteHours.$inferInsert;

export type VitaIntakeSession = typeof vitaIntakeSessions.$inferSelect;
export type NewVitaIntakeSession = typeof vitaIntakeSessions.$inferInsert;

export type FederalTaxReturn = typeof federalTaxReturns.$inferSelect;
export type NewFederalTaxReturn = typeof federalTaxReturns.$inferInsert;

export type MarylandTaxReturn = typeof marylandTaxReturns.$inferSelect;
export type NewMarylandTaxReturn = typeof marylandTaxReturns.$inferInsert;

export type EfileTransmission = typeof efileTransmissions.$inferSelect;
export type NewEfileTransmission = typeof efileTransmissions.$inferInsert;

export type ConsentRecord = typeof consentRecords.$inferSelect;
export type NewConsentRecord = typeof consentRecords.$inferInsert;

export type SignatureRecord = typeof signatureRecords.$inferSelect;
export type NewSignatureRecord = typeof signatureRecords.$inferInsert;

export type EroAttestation = typeof eroAttestations.$inferSelect;
export type NewEroAttestation = typeof eroAttestations.$inferInsert;

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;

export type FtiAccessLog = typeof ftiAccessLogs.$inferSelect;
export type NewFtiAccessLog = typeof ftiAccessLogs.$inferInsert;

export type StatutorySource = typeof statutorySources.$inferSelect;
export type NewStatutorySource = typeof statutorySources.$inferInsert;

export type CountyTaxRate = typeof countyTaxRates.$inferSelect;
export type BenefitProgram = typeof benefitPrograms.$inferSelect;

export type Document = typeof documents.$inferSelect;
export type DocumentChunk = typeof documentChunks.$inferSelect;
export type VitaKnowledgeChunk = typeof vitaKnowledgeChunks.$inferSelect;
export type NewVitaKnowledgeChunk = typeof vitaKnowledgeChunks.$inferInsert;

export type TaxpayerTaxDocument = typeof taxpayerTaxDocuments.$inferSelect;
export type PostFilingCase = typeof postFilingCases.$inferSelect;
export type NewPostFilingCase = typeof postFilingCases.$inferInsert;
export type PostFilingCaseEvent = typeof postFilingCaseEvents.$inferSelect;
export type OperationalEvidence = typeof operationalEvidence.$inferSelect;

export type NewTaxpayerDocumentRequest =
  typeof taxpayerDocumentRequests.$inferInsert;

export const taxpayerDocumentRequests = vitaSchema.table(
  'taxpayer_document_requests',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    taxpayerUserId: text('taxpayer_user_id').notNull(),
    intakeSessionId: text('intake_session_id'),
    returnId: text('return_id'),
    returnType: varchar('return_type', { length: 16 }).default('federal'),
    documentType: varchar('document_type', { length: 64 }).notNull(),
    status: varchar('status', { length: 32 }).notNull().default('requested'),
    dueDate: timestamp('due_date'),
    notes: text('notes'),
    requestedByUserId: text('requested_by_user_id').notNull(),
    fulfilledByDocumentId: text('fulfilled_by_document_id'),
    fulfilledAt: timestamp('fulfilled_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    tenantIdx: index('taxpayer_doc_requests_tenant_idx').on(t.tenantId),
    ownerIdx: index('taxpayer_doc_requests_owner_idx').on(
      t.tenantId,
      t.taxpayerUserId,
    ),
    intakeIdx: index('taxpayer_doc_requests_intake_idx').on(t.intakeSessionId),
    returnIdx: index('taxpayer_doc_requests_return_idx').on(t.returnId),
    statusIdx: index('taxpayer_doc_requests_status_idx').on(
      t.tenantId,
      t.status,
    ),
    fulfilledDocumentFk: foreignKey({
      name: 'taxpayer_doc_requests_fulfilled_document_fk',
      columns: [t.tenantId, t.taxpayerUserId, t.fulfilledByDocumentId],
      foreignColumns: [
        taxpayerTaxDocuments.tenantId,
        taxpayerTaxDocuments.taxpayerUserId,
        taxpayerTaxDocuments.id,
      ],
    }),
  }),
);

export const issuedUploadCapabilities = vitaSchema.table(
  'issued_upload_capabilities',
  {
    nonce: varchar('nonce', { length: 64 }).primaryKey(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    userId: text('user_id').notNull(),
    objectPath: text('object_path').notNull(),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    contentType: varchar('content_type', { length: 128 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tenantPathIdx: index('issued_upload_capabilities_tenant_path_idx').on(
      t.tenantId,
      t.objectPath,
    ),
  }),
);
export type NewTaxpayerTaxDocument = typeof taxpayerTaxDocuments.$inferInsert;

export type TaxpayerDocumentRequest =
  typeof taxpayerDocumentRequests.$inferSelect;

// ---------------------------------------------------------------------------
// Product settings (product-wide, no tenant_id)
// ---------------------------------------------------------------------------

/**
 * Owner-editable settings that apply to the whole product, such as
 * password_minimum_length. Row security opens only inside a transaction that
 * sets app.product_id, so read it through withProductSettingsContext.
 */
export const productSettings = vitaSchema.table('product_settings', {
  settingKey: text('setting_key').primaryKey(),
  settingValue: jsonb('setting_value').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', {withTimezone: true})
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// Client notifications (closed template keys; never free-text FTI/PII)
// ---------------------------------------------------------------------------

export const vitaClientNotifications = vitaSchema.table(
  'vita_client_notifications',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    recipientUserId: text('recipient_user_id').notNull(),
    intakeSessionId: text('intake_session_id'),
    returnId: text('return_id'),
    templateKey: varchar('template_key', { length: 64 }).notNull(),
    channel: varchar('channel', { length: 24 }).notNull().default('in_app'),
    locale: varchar('locale', { length: 8 }).notNull().default('en'),
    deliveryStatus: varchar('delivery_status', { length: 24 })
      .notNull()
      .default('recorded'),
    createdByUserId: text('created_by_user_id'),
    readAt: timestamp('read_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    retainUntil: timestamp('retain_until', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    recipientCreatedIdx: index(
      'vita_client_notifications_recipient_created_idx',
    ).on(t.tenantId, t.recipientUserId, t.createdAt),
    retainUntilIdx: index('vita_client_notifications_retain_until_idx').on(
      t.tenantId,
      t.retainUntil,
    ),
  }),
);

export type VitaClientNotification = typeof vitaClientNotifications.$inferSelect;
export type NewVitaClientNotification =
  typeof vitaClientNotifications.$inferInsert;

// ---------------------------------------------------------------------------
// DIY online self-select PINs (AES-256-GCM envelope; never plaintext PIN)
// ---------------------------------------------------------------------------

export const diySelfSelectPins = vitaSchema.table(
  'diy_self_select_pins',
  {
    id: id(),
    tenantId: varchar('tenant_id', { length: 128 }).notNull(),
    returnId: text('return_id').notNull(),
    signerRole: varchar('signer_role', { length: 16 }).notNull(),
    signerUserId: text('signer_user_id').notNull(),
    documentHash: varchar('document_hash', { length: 64 }).notNull(),
    pinCiphertext: jsonb('pin_ciphertext').notNull(),
    birthDate: varchar('birth_date', { length: 10 }).notNull(),
    priorYearAgiCents: integer('prior_year_agi_cents').notNull().default(0),
    signedAt: timestamp('signed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    retainUntil: timestamp('retain_until', { withTimezone: true }).notNull(),
  },
  (t) => ({
    tenantReturnRoleUnique: uniqueIndex(
      'diy_self_select_pins_tenant_return_role_unique',
    ).on(t.tenantId, t.returnId, t.signerRole),
    retainUntilIdx: index('diy_self_select_pins_retain_until_idx').on(
      t.tenantId,
      t.retainUntil,
    ),
  }),
);

export type DiySelfSelectPin = typeof diySelfSelectPins.$inferSelect;
export type NewDiySelfSelectPin = typeof diySelfSelectPins.$inferInsert;

