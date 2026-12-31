/**
 * IRS consent capture + e-signature ceremony (Form 8879-style).
 *
 * - captureConsent: records an IRS consent (form version, IP, userAgent). A
 *   'use' or 'disclosure' consent must carry its IRC 7216 details; the checks
 *   and revokeConsent are in taxpayerConsent.service.ts.
 * - recordSignature: performs the signature ceremony — documentHash = sha256 of
 *   the return XML/PDF, HMAC using AUDIT_HMAC_KEY (fallback jawn_vita_efile_diy_signature_key).
 * - verifySignature: recompute + timing-safe compare.
 * - assertReadyForQueue: a return CANNOT enter the e-file queue without:
 *     consent record + a taxpayer signature that verifies against the exact
 *     stored Form 1040 XML that will be sent + preparer attestation + quality
 *     review by a DIFFERENT user (separation of duties).
 * - voidFilingApprovals: any change to a return's content clears its XML
 *     and preparer attestation; the review hash and signature stop matching,
 *     so the return must be rebuilt, reviewed and signed again before it
 *     can be sent.
 */

import { eFileIsOpenFor } from '@shared/taxYears';
import { unansweredSigners } from '@shared/clientQuestions2026';
import { clientQuestionsStatus } from './clientAnswers';
import { TAX_YEAR_2026 } from './taxYear2026Return';
import { getDiySelfSelectPinStatus, isDiyReturn } from './diySelfFiling.service';
import { sodDenialReason } from '../vita/sod/separationOfDuties';
import { evaluateChecklist } from '@shared/qualityReviewChecklist';
import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '../platform/db';
import {
  consentRecords,
  signatureRecords,
  eroAttestations,
  federalTaxReturns,
  marylandTaxReturns,
} from '@shared/schema';
import type {
  ConsentRecord,
  FederalTaxReturn,
  SignatureRecord,
} from '@shared/schema';
import { recordAudit, recordRequiredAudit } from '../compliance/audit';
import { createLogger } from '../platform/logger.service';
import { vitaCertificationValidationService } from '../tax/vitaCertificationValidation.service';
import { requireProductTenantId } from '../platform/tenantContext';
import {
  assertTaxpayerConsentDetails,
  detailColumns,
  type TaxpayerConsentDetails,
} from './taxpayerConsent.service';

const logger = createLogger('consentSignature');

const BENEFITS_ARTIFACT_PAYLOAD = {
  artifactVersion: '1.0.0',
  recipient: 'jawn_iee',
  purpose: 'VITA_FTI_TO_BENEFITS_CROSS_ENROLLMENT',
  disclosedFields: [
    'annualIncome',
    'householdSize',
    'children',
    'adults',
    'hasElderlyMember',
    'jurisdictionCode',
    'taxYear',
  ],
  validityHours: 24,
} as const;
const BENEFITS_ARTIFACT_DIGEST = crypto
  .createHash('sha256')
  .update(JSON.stringify(BENEFITS_ARTIFACT_PAYLOAD), 'utf8')
  .digest('hex');

/** Server-governed consent language identity; never accept a client replacement. */
export const BENEFITS_CROSS_ENROLLMENT_CONSENT_ARTIFACT = {
  ...BENEFITS_ARTIFACT_PAYLOAD,
  digest: `sha256:${BENEFITS_ARTIFACT_DIGEST}`,
} as const;
export const BENEFITS_CROSS_ENROLLMENT_FORM_VERSION =
  `benefits-cross-enrollment:${BENEFITS_CROSS_ENROLLMENT_CONSENT_ARTIFACT.artifactVersion}:${BENEFITS_CROSS_ENROLLMENT_CONSENT_ARTIFACT.digest}` as const;

/**
 * Consent purposes are intentionally distinct.  `irs_efile` is the only
 * purpose that can satisfy the transmission gate; disclosure/use consents
 * must never be treated as an e-file authorization by string similarity.
 */
export const VITA_CONSENT_TYPES = [
  'irs_efile',
  'disclosure',
  'use',
  'benefits_cross_enrollment',
] as const;
export type VitaConsentType = (typeof VITA_CONSENT_TYPES)[number];

function signingKey(): string {
  const key =
    process.env.AUDIT_HMAC_KEY || process.env.jawn_vita_efile_diy_signature_key;
  if (!key) {
    throw new Error(
      'Signature key not configured. Set AUDIT_HMAC_KEY (or jawn_vita_efile_diy_signature_key) before signing.',
    );
  }
  return key;
}

export function hashDocument(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function computeHmac(
  documentHash: string,
  signerUserId: string,
  signerRole: string,
): string {
  return crypto
    .createHmac('sha256', signingKey())
    .update(`${documentHash}:${signerUserId}:${signerRole}`, 'utf8')
    .digest('hex');
}

export interface CaptureConsentInput {
  tenantId: string;
  intakeSessionId?: string;
  returnId?: string;
  userId?: string;
  consentType: VitaConsentType;
  formVersion: string;
  ip?: string;
  userAgent?: string;
  /** Required for 'use' and 'disclosure'; refused for other types. */
  details?: TaxpayerConsentDetails;
  /** Signing time; the server clock. Never taken from the client. */
  signedAt?: Date;
}

function assertKnownConsentArtifact(input: CaptureConsentInput): void {
  if (!VITA_CONSENT_TYPES.includes(input.consentType)) {
    throw new Error(`Unsupported VITA consent type: ${input.consentType}`);
  }
  if (
    input.consentType === 'benefits_cross_enrollment' &&
    input.formVersion !== BENEFITS_CROSS_ENROLLMENT_FORM_VERSION
  ) {
    throw Object.assign(
      new Error(
        'Benefits cross-enrollment consent must use the server-governed artifact',
      ),
      { code: 'INVALID_BENEFITS_CONSENT_ARTIFACT', statusCode: 422 },
    );
  }
}

function consentRow(
  input: CaptureConsentInput,
  tenantId: string,
  signedAt: Date,
) {
  return {
    tenantId,
    intakeSessionId: input.intakeSessionId ?? null,
    returnId: input.returnId ?? null,
    userId: input.userId ?? null,
    consentType: input.consentType,
    formVersion: input.formVersion,
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    grantedAt: signedAt,
    ...detailColumns(input.details),
  };
}

export async function captureConsent(
  input: CaptureConsentInput,
): Promise<ConsentRecord> {
  const tenantId = requireProductTenantId(input.tenantId);
  assertKnownConsentArtifact(input);
  const signedAt = input.signedAt ?? new Date();
  assertTaxpayerConsentDetails(input.consentType, input.details, signedAt);
  const rows = await db
    .insert(consentRecords)
    .values(consentRow(input, tenantId, signedAt))
    .returning();
  const record = rows[0];
  // Scope the audit event to the return (when known) so a return's full history
  // — including consent — can be reconstructed. Falls back to the consent id.
  // Keys and dates only: the audit row never stores the typed name or free text.
  await recordRequiredAudit({
    tenantId: record.tenantId,
    userId: record.userId,
    action: 'VITA_CONSENT_CAPTURED',
    resourceType: record.returnId ? 'return' : 'consent',
    resourceId: record.returnId ?? record.id,
    outcome: 'success',
    details: {
      consentType: input.consentType,
      formVersion: input.formVersion,
      consentId: record.id,
      expiresAt: record.expiresAt,
      copyGivenAt: record.copyGivenAt,
    },
  });
  return record;
}

export interface RecordSignatureInput {
  tenantId: string;
  returnId: string;
  intakeSessionId?: string;
  signerUserId: string;
  signerRole: 'taxpayer' | 'spouse' | 'preparer' | 'ero';
  documentContent: string; // server-derived return XML / canonical JSON
  signatureMethod: 'typed_name' | 'pin' | 'click_to_sign';
  typedName?: string;
  ip?: string;
  userAgent?: string;
}

export async function recordSignature(
  input: RecordSignatureInput,
): Promise<SignatureRecord> {
  const tenantId = requireProductTenantId(input.tenantId);
  const documentHash = hashDocument(input.documentContent);
  const hmac = computeHmac(documentHash, input.signerUserId, input.signerRole);

  const rows = await db
    .insert(signatureRecords)
    .values({
      tenantId,
      returnId: input.returnId,
      intakeSessionId: input.intakeSessionId ?? null,
      signerUserId: input.signerUserId,
      signerRole: input.signerRole,
      documentHash,
      signatureMethod: input.signatureMethod,
      typedName: input.typedName ?? null,
      // Stamped here, not by the database default, because the order rules compare this time.
      signedAt: new Date(),
      hmac,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    })
    .returning();

  const record = rows[0];
  await recordRequiredAudit({
    tenantId: record.tenantId,
    userId: input.signerUserId,
    action: 'VITA_SIGNATURE_RECORDED',
    resourceType: 'return',
    resourceId: input.returnId,
    outcome: 'success',
    details: {
      signerRole: input.signerRole,
      signatureMethod: input.signatureMethod,
    },
  });
  return record;
}

/**
 * Pub 5838 5-5: on a joint return both spouses sign before the return is
 * e-filed or a copy is given. Returns the readiness codes still missing for
 * the spouse: no linked spouse account, no signature by that account, or a
 * signature that no longer matches the stored XML. A return that is not joint
 * has none.
 */
export async function jointSignatureMissing(
  ret: FederalTaxReturn,
  tenantId: string,
): Promise<string[]> {
  if (ret.filingStatus !== 'married_joint') return [];
  if (!ret.spouseUserId) return ['spouse_not_linked'];
  const tenant = requireProductTenantId(tenantId);
  const rows = await db
    .select()
    .from(signatureRecords)
    .where(
      and(
        eq(signatureRecords.returnId, ret.id),
        eq(signatureRecords.tenantId, tenant),
        eq(signatureRecords.signerRole, 'spouse'),
      ),
    );
  const own = rows.filter((row) => row.signerUserId === ret.spouseUserId);
  if (own.length === 0) return ['spouse_signature'];
  const document = filingDocumentFor(ret);
  if (!document || !own.some((row) => verifySignature(row, document))) {
    return ['spouse_signature_matches_return'];
  }
  return [];
}

/**
 * True when a copy of the return may be given to the taxpayers. A joint return
 * needs the owner's and the spouse's signatures, both matching the stored XML.
 * A return that is not joint has no such hold.
 */
export async function jointCopyMayBeGiven(
  ret: FederalTaxReturn,
  tenantId: string,
): Promise<boolean> {
  if (ret.filingStatus !== 'married_joint') return true;
  const tenant = requireProductTenantId(tenantId);
  const document = filingDocumentFor(ret);
  if (!document || !ret.taxpayerUserId) return false;
  const rows = await db
    .select()
    .from(signatureRecords)
    .where(
      and(
        eq(signatureRecords.returnId, ret.id),
        eq(signatureRecords.tenantId, tenant),
        eq(signatureRecords.signerRole, 'taxpayer'),
      ),
    );
  const ownerSigned = rows.some(
    (row) => row.signerUserId === ret.taxpayerUserId && verifySignature(row, document),
  );
  return ownerSigned && (await jointSignatureMissing(ret, tenant)).length === 0;
}

/**
 * The document a taxpayer signs and the IRS receives: the stored Form 1040
 * XML. There is no fallback; a return without XML cannot be signed or sent.
 */
export function filingDocumentFor(
  ret: Pick<FederalTaxReturn, 'form1040Xml'>,
): string | null {
  return ret.form1040Xml ? ret.form1040Xml : null;
}

/**
 * The return content a quality review covers: the stored Form 1040 XML when
 * it exists, otherwise the figures and form data in a fixed order. The
 * reviewed hash stops matching when the return changes after review.
 * Signatures cover filingDocumentFor only.
 */
export function signedReturnContent(ret: FederalTaxReturn): string {
  const xml = filingDocumentFor(ret);
  if (xml) return xml;
  return JSON.stringify({
    id: ret.id,
    taxYear: ret.taxYear,
    filingStatus: ret.filingStatus ?? null,
    adjustedGrossIncome: ret.adjustedGrossIncome ?? null,
    taxableIncome: ret.taxableIncome ?? null,
    totalTax: ret.totalTax ?? null,
    refundAmount: ret.refundAmount ?? null,
    form1040Data: ret.form1040Data ?? null,
  });
}

/** Verify a signature record against the current document content. */
export function verifySignature(
  record: SignatureRecord,
  documentContent: string,
): boolean {
  const documentHash = hashDocument(documentContent);
  if (documentHash !== record.documentHash) return false;
  const expected = computeHmac(
    documentHash,
    record.signerUserId || '',
    record.signerRole,
  );
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(record.hmac, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Record a preparer attestation for a return.
 */
export async function recordPreparerAttestation(
  returnId: string,
  preparerUserId: string,
  attestationText: string,
  tenantId: string,
) {
  const tenant = requireProductTenantId(tenantId);
  // One attestation row per return. A new attestation is for newly built XML,
  // so any earlier quality review no longer applies.
  const values = {
    preparerUserId,
    attestationText,
    attestedAt: new Date(),
    reviewerUserId: null,
    reviewedAt: null,
  };
  const canTransact =
    typeof (db as unknown as { transaction?: unknown }).transaction === 'function';
  let rows;
  if (canTransact) {
    rows = await db
      .insert(eroAttestations)
      .values({ tenantId: tenant, returnId, ...values })
      .onConflictDoUpdate({
        target: [eroAttestations.tenantId, eroAttestations.returnId],
        set: values,
      })
      .returning();
  } else {
    const existing = await db
      .select({ id: eroAttestations.id })
      .from(eroAttestations)
      .where(
        and(
          eq(eroAttestations.returnId, returnId),
          eq(eroAttestations.tenantId, tenant),
        ),
      );
    rows =
      existing.length > 0
        ? await db
            .update(eroAttestations)
            .set(values)
            .where(
              and(
                eq(eroAttestations.returnId, returnId),
                eq(eroAttestations.tenantId, tenant),
              ),
            )
            .returning()
        : await db
            .insert(eroAttestations)
            .values({ tenantId: tenant, returnId, ...values })
            .returning();
  }
  await recordRequiredAudit({
    tenantId: tenant,
    userId: preparerUserId,
    action: 'VITA_PREPARER_ATTESTATION',
    resourceType: 'return',
    resourceId: returnId,
    outcome: 'success',
  });
  return rows[0];
}

/**
 * Clear everything that approved a return's earlier content: its Form 1040
 * and Form 502 XML, the preparer attestation and the quality review. Earlier
 * signatures stay as evidence but no longer verify, because they were made
 * over XML that is gone. Call after any change to a return that is not sent.
 */
export async function voidFilingApprovals(
  returnId: string,
  tenantId: string,
): Promise<void> {
  const tenant = requireProductTenantId(tenantId);
  await db
    .update(federalTaxReturns)
    .set({ form1040Xml: null, efileStatus: 'draft', updatedAt: new Date() })
    .where(
      and(
        eq(federalTaxReturns.id, returnId),
        eq(federalTaxReturns.tenantId, tenant),
      ),
    );
  await db
    .update(marylandTaxReturns)
    .set({ form502Xml: null, updatedAt: new Date() })
    .where(
      and(
        eq(marylandTaxReturns.federalReturnId, returnId),
        eq(marylandTaxReturns.tenantId, tenant),
      ),
    );
  // Only the preparer attestation is cleared. reviewed_at stays: it records
  // that the completed return was given for signature, a fact the consent
  // guard (26 CFR 301.7216-3(b)(2)) reads and that must never be erased. The
  // review itself goes stale because reviewedReturnHash no longer matches.
  await db
    .update(eroAttestations)
    .set({ attestedAt: null })
    .where(
      and(
        eq(eroAttestations.returnId, returnId),
        eq(eroAttestations.tenantId, tenant),
      ),
    );
}

/**
 * Record a quality review by a reviewer. Enforces SoD: reviewer !== preparer.
 */
export async function recordQualityReview(
  returnId: string,
  reviewerUserId: string,
  tenantId: string,
  checklistAnswers: unknown,
) {
  const tenant = requireProductTenantId(tenantId);
  // Pub 5838 section 5-3: every checklist question is addressed. An unreadable,
  // partial or contradictory set is refused before anything is stored.
  const checklist = evaluateChecklist(checklistAnswers);
  if (checklist.status === 'invalid' || checklist.status === 'incomplete') {
    const e = new Error(
      [
        checklist.missing.length > 0 ? `Unanswered checklist items: ${checklist.missing.join(', ')}` : '',
        ...checklist.problems,
      ]
        .filter(Boolean)
        .join('; '),
    );
    (e as Error & { code?: string }).code = 'CHECKLIST_INVALID';
    throw e;
  }
  const existing = await db
    .select()
    .from(eroAttestations)
    .where(
      and(
        eq(eroAttestations.returnId, returnId),
        eq(eroAttestations.tenantId, tenant),
      ),
    )
    .limit(1);

  // Fail closed: a blank recorded preparer cannot be compared, so it is a denial too.
  if (
    existing.length > 0 &&
    sodDenialReason({
      preparerId: existing[0].preparerUserId,
      reviewerId: reviewerUserId,
    }) === 'reviewer_is_preparer'
  ) {
    await recordAudit({
      tenantId: tenant,
      userId: reviewerUserId,
      action: 'VITA_SOD_VIOLATION',
      resourceType: 'return',
      resourceId: returnId,
      outcome: 'denied',
      details: { reason: 'reviewer_equals_preparer' },
    });
    const e = new Error(
      'Separation of duties: quality reviewer cannot be the preparer',
    );
    (e as Error & { code?: string }).code = 'SOD_VIOLATION';
    throw e;
  }

  if (
    existing.length > 0 &&
    (!existing[0].attestedAt ||
      sodDenialReason({
        preparerId: existing[0].preparerUserId,
        reviewerId: reviewerUserId,
      }) === 'preparer_unknown')
  ) {
    const e = new Error(
      'Cannot record quality review: the preparer has not attested to the current return',
    );
    (e as Error & { code?: string }).code = 'NO_PREPARER';
    throw e;
  }

  if (existing.length > 0) {
    const returnRows = await db
      .select()
      .from(federalTaxReturns)
      .where(
        and(
          eq(federalTaxReturns.id, returnId),
          eq(federalTaxReturns.tenantId, tenant),
        ),
      )
      .limit(1);
    const certification =
      await vitaCertificationValidationService.validateReviewerCertification(
        reviewerUserId,
        returnRows[0]?.form1040Data ?? {},
        tenant,
      );
    if (!certification.isValid) {
      await recordAudit({
        tenantId: tenant,
        userId: reviewerUserId,
        action: 'VITA_CERTIFICATION_DENIED',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'denied',
        details: {
          requiredCertification: certification.requiredCertification,
          reviewerCertification: certification.reviewerCertification,
        },
      });
      const e = new Error(
        certification.errorMessage ??
          `Active ${certification.requiredCertification} VITA certification is required`,
      );
      (e as Error & { code?: string }).code = 'CERTIFICATION_REQUIRED';
      throw e;
    }

    const reviewedReturn = returnRows[0];
    if (!reviewedReturn) {
      const e = new Error('Cannot record quality review: return not found');
      (e as Error & { code?: string }).code = 'NOT_FOUND';
      throw e;
    }
    const reviewedReturnHash = hashDocument(signedReturnContent(reviewedReturn));
    const recordedAt = new Date().toISOString();
    const recordedChecklist = {
      outcome: checklist.status,
      reviewerUserId,
      reviewedReturnHash,
      recordedAt,
      answers: checklistAnswers,
    };
    // A new review starts the order again: the taxpayer is advised after this review, not an earlier one.
    const { advice: _priorAdvice, ...priorReview } =
      (reviewedReturn.qualityReview as Record<string, unknown> | null) ?? {};
    const priorReturn = priorReview.returnedToPreparer as Record<string, unknown> | undefined;
    // Pub 5838 sections 5-2 and 5-4: errors go back to the preparer, who
    // corrects them, and the quality review is done again. A failed review
    // opens the return-to-preparer record. A passing review closes it.
    const returnedToPreparer =
      checklist.status === 'failed'
        ? { at: recordedAt, byReviewerId: reviewerUserId, failedItems: checklist.failed }
        : priorReturn && !priorReturn.resolvedAt
          ? { ...priorReturn, resolvedAt: recordedAt }
          : priorReturn;
    // The answers sit beside the other review facts on the return. They are
    // bound to the reviewer and to the exact return content by the hash, so a
    // later edit leaves them stale and the queue refuses the return.
    await db
      .update(federalTaxReturns)
      .set({
        qualityReview: {
          ...priorReview,
          checklist: recordedChecklist,
          ...(returnedToPreparer ? { returnedToPreparer } : {}),
        },
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(federalTaxReturns.id, returnId),
          eq(federalTaxReturns.tenantId, tenant),
        ),
      );
    if (checklist.status === 'failed') {
      // A failed item is not a review. The return goes back to the preparer.
      await recordRequiredAudit({
        tenantId: tenant,
        userId: reviewerUserId,
        action: 'VITA_QUALITY_REVIEW_FAILED',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'denied',
        details: { failedItems: checklist.failed },
      });
      // The earlier approvals no longer describe the return the reviewer
      // rejected: clear the XML and the preparer attestation so the preparer
      // corrects it, attests again and the taxpayer signs again.
      await voidFilingApprovals(returnId, tenant);
      const e = new Error(`Quality review failed on: ${checklist.failed.join(', ')}`);
      (e as Error & { code?: string; failedItems?: string[] }).code = 'CHECKLIST_FAILED';
      (e as Error & { failedItems?: string[] }).failedItems = checklist.failed;
      throw e;
    }
    await db
      .update(eroAttestations)
      .set({
        reviewerUserId,
        reviewedAt: new Date(),
        reviewedReturnHash,
      })
      .where(
        and(
          eq(eroAttestations.id, existing[0].id),
          eq(eroAttestations.tenantId, tenant),
        ),
      );
  } else {
    // No attestation yet — cannot review a return with no preparer.
    const e = new Error(
      'Cannot record quality review: no preparer attestation exists for this return',
    );
    (e as Error & { code?: string }).code = 'NO_PREPARER';
    throw e;
  }

  await recordRequiredAudit({
    tenantId: tenant,
    userId: reviewerUserId,
    action: 'VITA_QUALITY_REVIEW',
    resourceType: 'return',
    resourceId: returnId,
    outcome: 'success',
  });
}

export const ADVICE_CONTACT_METHODS = ['in_person', 'phone', 'video'] as const;

export interface TaxpayerAdvice {
  advisedAt: string;
  advisedBy: string;
  reviewedReturnHash: string;
  idRechecked: true;
  contactMethod: (typeof ADVICE_CONTACT_METHODS)[number];
}

function adviceFailure(code: string, message: string): Error {
  const e = new Error(message);
  (e as Error & { code?: string }).code = code;
  return e;
}

/**
 * Pub 5838 sections 5-2 and 5-3: after the quality review, the reviewer re-checks
 * the taxpayer's photo ID and contacts the taxpayer to go over their
 * responsibilities. This must come after the review and before the taxpayer
 * signs. Only the reviewer who recorded the passing review can record it, on the
 * review that is current for this exact return.
 */
export async function recordTaxpayerAdvice(
  returnId: string,
  reviewerUserId: string,
  tenantId: string,
  input: { idRechecked?: unknown; contactMethod?: unknown },
): Promise<{ advisedAt: string }> {
  const tenant = requireProductTenantId(tenantId);
  if (
    input.idRechecked !== true ||
    !ADVICE_CONTACT_METHODS.includes(input.contactMethod as never)
  ) {
    throw adviceFailure(
      'ADVICE_INVALID',
      'Confirm the photo ID was checked again and say how the taxpayer was contacted (in person, phone or video).',
    );
  }
  const [ret] = await db
    .select()
    .from(federalTaxReturns)
    .where(and(eq(federalTaxReturns.id, returnId), eq(federalTaxReturns.tenantId, tenant)))
    .limit(1);
  if (!ret) throw adviceFailure('NOT_FOUND', 'Return not found');
  const [att] = await db
    .select()
    .from(eroAttestations)
    .where(and(eq(eroAttestations.returnId, returnId), eq(eroAttestations.tenantId, tenant)))
    .limit(1);
  const review = (ret.qualityReview as { checklist?: Record<string, unknown> } | null)?.checklist;
  const reviewIsCurrent =
    !!att?.reviewedAt &&
    !!att.reviewedReturnHash &&
    att.reviewedReturnHash === hashDocument(signedReturnContent(ret)) &&
    review?.outcome === 'passed' &&
    review?.reviewedReturnHash === att.reviewedReturnHash;
  if (!att || !reviewIsCurrent) {
    throw adviceFailure(
      'REVIEW_REQUIRED',
      'The taxpayer is advised after a passing quality review of the current return.',
    );
  }
  if (att.reviewerUserId !== reviewerUserId) {
    throw adviceFailure('NOT_REVIEWER', 'Only the quality reviewer who reviewed this return records the advice.');
  }
  // Signing before the advice breaks the order. A signature on the current return is already too late.
  const document = filingDocumentFor(ret);
  const signed = await db
    .select()
    .from(signatureRecords)
    .where(and(eq(signatureRecords.returnId, returnId), eq(signatureRecords.tenantId, tenant)));
  // A signature older than the current review is left over from an earlier round and does not count.
  const reviewedAtMs = new Date(att.reviewedAt as Date).getTime();
  if (
    document &&
    signed.some(
      (row) =>
        ['taxpayer', 'spouse'].includes(row.signerRole) &&
        new Date(row.signedAt).getTime() >= reviewedAtMs &&
        verifySignature(row, document),
    )
  ) {
    throw adviceFailure(
      'ADVICE_TOO_LATE',
      'The taxpayer already signed this return. Advice comes before signing, so the return needs a new review.',
    );
  }
  const advice: TaxpayerAdvice = {
    advisedAt: new Date().toISOString(),
    advisedBy: reviewerUserId,
    reviewedReturnHash: att.reviewedReturnHash!,
    idRechecked: true,
    contactMethod: input.contactMethod as TaxpayerAdvice['contactMethod'],
  };
  await db
    .update(federalTaxReturns)
    .set({
      qualityReview: { ...((ret.qualityReview as Record<string, unknown> | null) ?? {}), advice },
      updatedAt: new Date(),
    })
    .where(and(eq(federalTaxReturns.id, returnId), eq(federalTaxReturns.tenantId, tenant)));
  await recordRequiredAudit({
    tenantId: tenant,
    userId: reviewerUserId,
    action: 'VITA_TAXPAYER_ADVISED',
    resourceType: 'return',
    resourceId: returnId,
    outcome: 'success',
    details: { contactMethod: advice.contactMethod, idRechecked: true },
  });
  return { advisedAt: advice.advisedAt };
}

/**
 * The reason the taxpayer may not sign yet, as a readiness code, or null.
 * `taxpayer_advice` when the advice is missing, incomplete or for an older
 * review. `advice_before_review` when it is dated before the review it follows.
 */
export async function taxpayerAdviceProblem(
  ret: FederalTaxReturn,
  tenantId: string,
): Promise<'taxpayer_advice' | 'advice_before_review' | null> {
  const tenant = requireProductTenantId(tenantId);
  const advice = (ret.qualityReview as { advice?: Partial<TaxpayerAdvice> } | null)?.advice;
  const [att] = await db
    .select()
    .from(eroAttestations)
    .where(and(eq(eroAttestations.returnId, ret.id), eq(eroAttestations.tenantId, tenant)))
    .limit(1);
  if (
    !advice ||
    !att?.reviewerUserId ||
    !att.reviewedAt ||
    advice.idRechecked !== true ||
    !ADVICE_CONTACT_METHODS.includes(advice.contactMethod as never) ||
    advice.advisedBy !== att.reviewerUserId ||
    !advice.reviewedReturnHash ||
    advice.reviewedReturnHash !== att.reviewedReturnHash ||
    Number.isNaN(Date.parse(advice.advisedAt ?? ''))
  ) {
    return 'taxpayer_advice';
  }
  if (Date.parse(advice.advisedAt!) < new Date(att.reviewedAt).getTime()) return 'advice_before_review';
  return null;
}

/**
 * True when the return owner gave an IRS e-file consent that is not revoked.
 * Use and disclosure consents never count here: they are not a condition of
 * filing (26 CFR 301.7216-3(a)(1)).
 */
function hasOwnerEfileConsent(
  consents: ConsentRecord[],
  ownerId: string | null,
): boolean {
  if (!ownerId) return false;
  return consents.some(
    (c) =>
      c.consentType === 'irs_efile' && !c.revokedAt && c.userId === ownerId,
  );
}

/** Readiness codes for the 2026 questions that a signer has not answered. Fails closed. */
export async function openClientQuestions(ret: FederalTaxReturn): Promise<string[]> {
  if (ret.taxYear !== TAX_YEAR_2026) return [];
  const code = { taxpayer: 'client_questions', spouse: 'spouse_client_questions' } as const;
  try {
    return unansweredSigners(await clientQuestionsStatus(ret, null)).map(role => code[role]);
  } catch (error) {
    // The key is missing or the table cannot be read. The return is not ready either way.
    logger.error('Client questions could not be checked', {
      returnId: ret.id,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return [code.taxpayer];
  }
}

export interface QueueReadiness {
  ready: boolean;
  missing: string[];
}

/**
 * Determine whether a return satisfies all gates required to enter the e-file
 * queue: consent + taxpayer signature + preparer attestation + quality review by
 * a DIFFERENT user.
 *
 * Identity is validated, not merely existence: the IRS e-file consent must be
 * the 'irs_efile' type AND authored by the return's OWNING taxpayer, and the
 * taxpayer signature must be signed by that same owning taxpayer. This defends
 * against forged/legacy artifacts whose userIds do not match the return owner.
 */
/**
 * The Form 8879 ceremony check. The default builds the production ceremony
 * service and asks whether both signatures are present and bound to the
 * current return. Any failure, including a missing PIN key, counts as not
 * complete, so the gate fails closed.
 */
export type Form8879Gate = (returnId: string, tenantId: string) => Promise<boolean>;

const productionForm8879Gate: Form8879Gate = async (returnId) => {
  try {
    const { buildProductionRuntime } = await import('../vita/ceremony/form8879.routes');
    const runtime = await buildProductionRuntime();
    return await runtime.service.isForm8879Complete(returnId);
  } catch {
    return false;
  }
};

let form8879Gate: Form8879Gate = productionForm8879Gate;

/** Replace the ceremony check. Pass nothing to restore the production check. */
export function setForm8879Gate(gate?: Form8879Gate): void {
  form8879Gate = gate ?? productionForm8879Gate;
}

export async function assertReadyForQueue(
  returnId: string,
  tenantId: string,
): Promise<QueueReadiness> {
  const tenant = requireProductTenantId(tenantId);
  const missing: string[] = [];

  const retRows = await db
    .select()
    .from(federalTaxReturns)
    .where(
      and(
        eq(federalTaxReturns.id, returnId),
        eq(federalTaxReturns.tenantId, tenant),
      ),
    )
    .limit(1);
  const ret = retRows[0];
  const ownerId = ret?.taxpayerUserId ?? null;
  if (!ret) missing.push('return');
  if (!ownerId) missing.push('return_owner');
  // The IRS does not take returns for this tax year yet, whatever else is done.
  if (ret && !eFileIsOpenFor(ret.taxYear)) missing.push('efile_not_open_for_tax_year');
  if (ret) missing.push(...(await openClientQuestions(ret)));

  const consents = await db
    .select()
    .from(consentRecords)
    .where(
      and(
        eq(consentRecords.returnId, returnId),
        eq(consentRecords.tenantId, tenant),
      ),
    );
  // A valid e-file consent must be the intended type AND authored by the owner.
  const validConsent = hasOwnerEfileConsent(consents, ownerId);
  if (!validConsent) missing.push('consent_record');

  const taxpayerSigs = await db
    .select()
    .from(signatureRecords)
    .where(
      and(
        eq(signatureRecords.returnId, returnId),
        eq(signatureRecords.tenantId, tenant),
        eq(signatureRecords.signerRole, 'taxpayer'),
      ),
    );
  // The taxpayer signature must be signed by the return's owning taxpayer
  // and must verify against the exact XML that will be sent (IRS Pub 1345:
  // the taxpayer signs Form 8879 for the return as transmitted).
  const document = ret ? filingDocumentFor(ret) : null;
  if (!document) missing.push('form1040_xml');
  const ownerSigs = taxpayerSigs.filter(
    (s) => !!ownerId && s.signerUserId === ownerId,
  );
  if (ownerSigs.length === 0) {
    missing.push('taxpayer_signature');
  } else if (
    !document ||
    !ownerSigs.some((s) => verifySignature(s, document))
  ) {
    // The XML changed or was voided after the taxpayer signed.
    missing.push('taxpayer_signature_matches_return');
  }
  if (ret) missing.push(...(await jointSignatureMissing(ret, tenant)));

  if (ret && isDiyReturn(ret)) {
    const docHash = document ? hashDocument(document) : null;
    const pinStatus = await getDiySelfSelectPinStatus(returnId, tenant, ret, docHash);
    if (!pinStatus.complete) missing.push('diy_self_select_pin');
    const ready = missing.length === 0;
    if (!ready) {
      logger.warn('DIY return not ready for queue', { returnId, missing });
    }
    return { ready, missing };
  }

  const attestations = await db
    .select()
    .from(eroAttestations)
    .where(
      and(
        eq(eroAttestations.returnId, returnId),
        eq(eroAttestations.tenantId, tenant),
      ),
    )
    .limit(1);

  if (attestations.length === 0 || !attestations[0].attestedAt) {
    missing.push('preparer_attestation');
  }
  const att = attestations[0];
  if (!att || !att.reviewerUserId || !att.reviewedAt) {
    missing.push('quality_review');
  } else if (att.reviewerUserId === att.preparerUserId) {
    missing.push('quality_review_different_user');
  } else {
    // The review covers the return as it was approved; a later change
    // needs a new review.
    if (
      !ret ||
      att.reviewedReturnHash !== hashDocument(signedReturnContent(ret))
    ) {
      missing.push('quality_review_matches_return');
    }
    const certification =
      await vitaCertificationValidationService.validateReviewerCertification(
        att.reviewerUserId,
        ret?.form1040Data ?? {},
        tenant,
      );
    if (!certification.isValid) {
      missing.push('reviewer_certification');
    }
    // Pub 5838 section 5-3: every checklist question answered, none failed, by
    // this reviewer, on this exact return content.
    const recorded = (ret?.qualityReview as { checklist?: Record<string, unknown> } | null)?.checklist;
    if (
      !recorded ||
      recorded.outcome !== 'passed' ||
      recorded.reviewerUserId !== att.reviewerUserId ||
      recorded.reviewedReturnHash !== att.reviewedReturnHash ||
      evaluateChecklist(recorded.answers).status !== 'passed'
    ) {
      missing.push('quality_review_checklist');
    }
  }

  if (ret && !(await form8879Gate(returnId, tenant))) missing.push('form_8879_ceremony');

  // Pub 5838 5-2 and 5-3: the reviewer advises the taxpayer after the review and before the
  // taxpayer signs. Review, then advice, then each signature.
  if (ret && att?.reviewerUserId && att.reviewedAt) {
    const problem = await taxpayerAdviceProblem(ret, tenant);
    if (problem) {
      missing.push(problem);
    } else {
      const advisedAt = Date.parse(
        (ret.qualityReview as { advice: TaxpayerAdvice }).advice.advisedAt,
      );
      const spouseSigs = ret.spouseUserId
        ? await db
            .select()
            .from(signatureRecords)
            .where(
              and(
                eq(signatureRecords.returnId, returnId),
                eq(signatureRecords.tenantId, tenant),
                eq(signatureRecords.signerRole, 'spouse'),
              ),
            )
        : [];
      // Each signer needs a signature on the current return made after the advice. A signature
      // from before it, even on identical content, does not satisfy the order.
      const late = (rows: typeof ownerSigs) =>
        rows.some(
          (s) =>
            !!document &&
            verifySignature(s, document) &&
            new Date(s.signedAt).getTime() >= advisedAt,
        );
      const hasEarly = (rows: typeof ownerSigs) =>
        rows.some((s) => !!document && verifySignature(s, document)) && !late(rows);
      const spouseOwn = spouseSigs.filter((s) => s.signerUserId === ret.spouseUserId);
      if (hasEarly(ownerSigs) || (ret.filingStatus === 'married_joint' && hasEarly(spouseOwn))) {
        missing.push('signed_before_advice');
      }
    }
  }

  // A return sent back by a failed quality review stays out of the queue until
  // a later passing review closes the record.
  const sentBack = (ret?.qualityReview as { returnedToPreparer?: { resolvedAt?: string } } | null)
    ?.returnedToPreparer;
  if (sentBack && !sentBack.resolvedAt) missing.push('returned_to_preparer');

  const ready = missing.length === 0;
  if (!ready) {
    logger.warn('Return not ready for queue', { returnId, missing });
  }
  return { ready, missing };
}

export const consentSignatureService = {
  captureConsent,
  recordSignature,
  verifySignature,
  recordPreparerAttestation,
  recordQualityReview,
  assertReadyForQueue,
  signedReturnContent,
  voidFilingApprovals,
  filingDocumentFor,
  hashDocument,
  computeHmac,
};

export default consentSignatureService;
