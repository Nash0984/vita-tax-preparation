/**
 * The list view of a return. It carries status and money fields only.
 *
 * The full row holds the Form 1040 data and the signed XML (federal tax
 * information). A list that every signed-in role loads must never carry them.
 * The detail route is where a role with a reason to see them gets them.
 */
import type { FederalTaxReturn } from '@shared/schema';

/**
 * The screens speak in plain steps (prepared, reviewed, transmitted...). The
 * database stores e-file lifecycle values. "ready" means the Form 1040 XML was
 * generated, so the return is ready for review and queueing; the queue itself
 * rechecks consent, signature, attestation and review before it sends.
 */
export function uiStatusFor(efileStatus: string): string {
  switch (efileStatus) {
    case 'draft':
      return 'prepared';
    case 'ready':
      return 'reviewed';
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

export function toReturnSummary(row: FederalTaxReturn): ReturnSummary {
  return {
    id: row.id,
    intakeSessionId: row.intakeSessionId ?? null,
    taxYear: row.taxYear,
    filingStatus: row.filingStatus ?? null,
    status: uiStatusFor(row.efileStatus),
    efileStatus: row.efileStatus,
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
