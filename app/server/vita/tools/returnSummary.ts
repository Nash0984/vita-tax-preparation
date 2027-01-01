/**
 * The list view of a return. It carries status and money fields only.
 *
 * The full row holds the Form 1040 data and the signed XML (federal tax
 * information). A list that any allowed role loads must never carry them.
 * The detail route is where a role with a reason to see them gets them.
 */
import { withoutSealedDirectDeposit } from '../../filing/directDepositCrypto';
import type { FederalTaxReturn } from '@shared/schema';

/**
 * The screens speak in plain steps (prepared, reviewed, transmitted...). The
 * database stores e-file lifecycle values. "ready" means the Form 1040 XML was
 * generated. It reads "reviewed" only once a quality review passed; before that
 * it is still "prepared". The queue rechecks consent, signature, attestation and
 * review before it sends.
 */
export function uiStatusFor(efileStatus: string, reviewPassed = false): string {
  switch (efileStatus) {
    case 'draft':
      return 'prepared';
    case 'ready':
      // Built, but "reviewed" is true only after a quality reviewer passed it.
      return reviewPassed ? 'reviewed' : 'prepared';
    default:
      return efileStatus; // queued, transmitted, accepted, rejected
  }
}

export interface ReturnSummary {
  id: string;
  intakeSessionId: string | null;
  taxYear: number;
  filingStatus: string | null;
  /** Plain step for the screens. */
  status: string;
  /** Stored e-file lifecycle value. */
  efileStatus: string;
  /** The caller's part on this return: the filer, the linked spouse, or neither (staff). */
  signerRole: 'taxpayer' | 'spouse' | null;
  totalTax: number | null;
  refundAmount: number | null;
  rejectCode: string | null;
  rejectReason: string | null;
  retryCount: number;
  nextRetryAt: Date | null;
  submissionId: string | null;
  efileSubmittedAt: Date | null;
  efileAcceptedAt: Date | null;
  isAmended: boolean;
  originalReturnId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toReturnSummary(row: FederalTaxReturn, viewerUserId?: string): ReturnSummary {
  return {
    id: row.id,
    intakeSessionId: row.intakeSessionId ?? null,
    taxYear: row.taxYear,
    filingStatus: row.filingStatus ?? null,
    status: uiStatusFor(
      row.efileStatus,
      (row.qualityReview as { checklist?: { outcome?: unknown } } | null | undefined)?.checklist?.outcome === 'passed',
    ),
    efileStatus: row.efileStatus,
    signerRole:
      viewerUserId && row.taxpayerUserId === viewerUserId
        ? 'taxpayer'
        : viewerUserId && row.spouseUserId === viewerUserId
          ? 'spouse'
          : null,
    totalTax: row.totalTax ?? null,
    refundAmount: row.refundAmount ?? null,
    rejectCode: row.rejectCode ?? null,
    rejectReason: row.rejectReason ?? row.efileRejectionReason ?? null,
    retryCount: row.retryCount,
    nextRetryAt: row.nextRetryAt ?? null,
    submissionId: row.submissionId ?? null,
    efileSubmittedAt: row.efileSubmittedAt ?? null,
    efileAcceptedAt: row.efileAcceptedAt ?? null,
    isAmended: row.isAmended,
    originalReturnId: row.originalReturnId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Roles that may read the signed Form 1040 XML. A taxpayer reads the amounts, not the XML. */
const XML_ROLES = new Set(['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin']);

export interface ReturnDetail extends ReturnSummary {
  taxpayerUserId: string | null;
  adjustedGrossIncome: number | null;
  taxableIncome: number | null;
  form1040Data: unknown;
  validationErrors: unknown;
  /** Present only for staff roles. */
  form1040Xml?: string | null;
}

/**
 * The detail view of one return, for the route that returns "a return".
 * A closed list of fields: no tenant id, no transmission attempt id, no quality
 * review record and no amendment notes. The signed XML goes to staff only.
 */
export function toReturnDetail(row: FederalTaxReturn, role: string | undefined, viewerUserId?: string): ReturnDetail {
  return {
    ...toReturnSummary(row, viewerUserId),
    taxpayerUserId: row.taxpayerUserId ?? null,
    adjustedGrossIncome: row.adjustedGrossIncome ?? null,
    taxableIncome: row.taxableIncome ?? null,
    form1040Data: withoutSealedDirectDeposit(row.form1040Data ?? null),
    validationErrors: row.validationErrors ?? null,
    ...(role && XML_ROLES.has(role) ? { form1040Xml: row.form1040Xml ?? null } : {}),
  };
}
