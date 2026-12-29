/**
 * IRS MeF (Modernized e-File) transmission client.
 *
 * - transmit: POSTs to jawn_vita_efile_diy_mef_endpoint, which
 *   must be an https URL. If unset or not https, throws an explicit "not
 *   configured" error (NEVER a silent mock success).
 * - Response classification:
 *     transient (network error / 5xx) -> schedule retry with exponential backoff,
 *       capped by MAX_RETRIES; persisted on the return + an efileTransmissions row.
 *     permanent rejection (4xx, or an acknowledgement with
 *       AcceptanceStatusTxt "Rejected") -> status 'rejected', store
 *       rejectCode/rejectReason, no auto-retry.
 *     acceptance -> only an acknowledgement that parses, has the MeF
 *       Acknowledgement elements, says "Accepted" and carries a 20-character
 *       IRS Submission ID (IRS Publication 4164) that matches the ID already
 *       assigned and persisted before sending.
 *     anything else with a 2xx (no acknowledgement, a malformed one, a wrong
 *       Submission ID) -> unknown status: the return stays 'transmitted' with
 *       no retry scheduled, because the IRS may have received it; staff must
 *       confirm its status with the IRS before doing anything else.
 *
 * Not done here: the MeF A2A SOAP envelope, WS-Security signing and the
 * agency's IRS-issued client certificate. Those need IRS e-Services
 * credentials, so this client is not a working MeF A2A client yet.
 * - recordAcknowledgement(returnId, tenantId, xml): settles a sent return
 *   from an acknowledgement staff retrieved from MeF. The same parser and
 *   rules apply; a hand-typed status is never accepted.
 * - createCorrection(returnId, reason): clones a rejected/accepted return as an
 *   amended return (isAmended, originalReturnId, amendmentReason). The amended
 *   return requires a NEW consent + signature before it can be queued.
 *
 * Every transition emits a tamper-evident audit entry.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { parseStringPromise, processors } from 'xml2js';
import { db, withTenantDatabaseContext } from '../platform/db';
import { federalTaxReturns, efileTransmissions } from '@shared/schema';
import type { FederalTaxReturn } from '@shared/schema';
import { recordRequiredAudit } from '../compliance/audit';
import { createLogger } from '../platform/logger.service';
import { rejectClockFields } from './rejectClock';
import {
  createMefSubmissionId,
  isMefSubmissionId,
  MEF_SUBMISSION_ID_HEADER,
} from './mefSubmissionId';

const logger = createLogger('mefTransmission');

const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 30_000; // 30s base, exponential

export type TransmissionClassification =
  'accepted' | 'rejected' | 'transient_error' | 'permanent_error';

export interface TransmitResult {
  returnId: string;
  classification: TransmissionClassification;
  status: string;
  submissionId?: string;
  rejectCode?: string;
  rejectReason?: string;
  retryScheduledAt?: string;
  attempt: number;
}

interface ReservedTransmission {
  returnId: string;
  tenantId: string;
  endpoint: string;
  submissionId: string;
  attemptId: string;
  attempt: number;
}

function backoffMs(attempt: number): number {
  return BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempt - 1));
}

/** Error code for a send that never left the server: no https endpoint. */
export const MEF_NOT_CONFIGURED = 'MEF_NOT_CONFIGURED';

function getEndpoint(): string {
  const endpoint = process.env.jawn_vita_efile_diy_mef_endpoint;
  let protocol = '';
  const HTTPS_PROTOCOL = 'https:';
  try {
    protocol = endpoint ? new URL(endpoint).protocol : '';
  } catch {
    protocol = '';
  }
  if (!endpoint || protocol !== HTTPS_PROTOCOL) {
    throw Object.assign(
      new Error(
        'MeF transmission is not configured. Set jawn_vita_efile_diy_mef_endpoint to the approved HTTPS filing bridge. ' +
          'Transmission will not proceed (no mock/simulated submissions).',
      ),
      { code: MEF_NOT_CONFIGURED },
    );
  }
  return endpoint;
}

function getEfin(): string {
  const efin = process.env.jawn_vita_efile_diy_mef_efin;
  if (!efin || !/^\d{6}$/.test(efin)) {
    throw Object.assign(new Error('MeF transmission is not configured with a six-digit EFIN'), {
      code: MEF_NOT_CONFIGURED,
    });
  }
  return efin;
}

/** AcceptanceStatusTxt values in a MeF acknowledgement. */
const ACCEPTANCE_STATUS = {
  accepted: 'Accepted',
  rejected: 'Rejected',
} as const;

/**
 * Return states an acknowledgement may settle. 'queued' covers a send whose
 * bookkeeping failed after the request may have reached MeF.
 */
const AWAITING_ACKNOWLEDGEMENT: readonly string[] = ['transmitted', 'queued'];

export interface MefAcknowledgement {
  submissionId: string;
  status: 'accepted' | 'rejected';
  rejectCode?: string;
  rejectReason?: string;
}

function elementText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (value && typeof value === 'object' && '_' in value) {
    const text = (value as { _: unknown })._;
    return typeof text === 'string' ? text.trim() || undefined : undefined;
  }
  return undefined;
}

/**
 * Parse a MeF acknowledgement. Returns null unless the reply is well-formed
 * XML whose root is Acknowledgement, with a valid SubmissionId and an
 * AcceptanceStatusTxt of Accepted, or Rejected with at least one
 * ValidationErrorGrp RuleNum. Element names follow the MeF acknowledgement
 * schema described in IRS Publication 4164 (Rev. 12-2025).
 */
export async function parseMefAcknowledgement(
  body: string,
): Promise<MefAcknowledgement | null> {
  if (!body) return null;
  let parsed: unknown;
  try {
    parsed = await parseStringPromise(body, {
      explicitArray: false,
      strict: true,
      tagNameProcessors: [processors.stripPrefix],
      xmlns: true,
    });
  } catch {
    return null;
  }
  const ack = (parsed as { Acknowledgement?: unknown } | null)?.Acknowledgement;
  if (!ack || typeof ack !== 'object') return null;
  const fields = ack as Record<string, unknown>;
  const namespace = 'http://www.irs.gov/efile';
  const inNamespace = (field: unknown): boolean =>
    (field as { $ns?: { uri?: string } } | null)?.$ns?.uri === namespace;
  const read = (field: unknown) => inNamespace(field) ? elementText(field) : undefined;
  if (!inNamespace(ack)) return null;
  const submissionId = read(fields.SubmissionId);
  const status = read(fields.AcceptanceStatusTxt);
  if (!submissionId || !isMefSubmissionId(submissionId) ||
      read(fields.EFIN) !== submissionId.slice(0, 6) ||
      read(fields.ExtndGovernmentCd) !== 'IRS' ||
      read(fields.SubmissionTyp) !== '1040') return null;
  if (status === ACCEPTANCE_STATUS.accepted) {
    return { submissionId, status: 'accepted' };
  }
  if (status !== ACCEPTANCE_STATUS.rejected) return null;
  const list = fields.ValidationErrorList as
    { ValidationErrorGrp?: unknown } | undefined;
  const groups = Array.isArray(list?.ValidationErrorGrp)
    ? list.ValidationErrorGrp
    : list?.ValidationErrorGrp
      ? [list.ValidationErrorGrp]
      : [];
  const first = groups[0] as Record<string, unknown> | undefined;
  const rejectCode = read(first?.RuleNum);
  if (!rejectCode) return null;
  return {
    submissionId,
    status: 'rejected',
    rejectCode,
    rejectReason:
      read(first?.ErrorMessageTxt) ?? 'Return rejected by MeF',
  };
}

class MefTransmissionService {
  /** Called within the queue's tenant transaction, after readiness and claim. */
  async reserve(ret: FederalTaxReturn, xml: string): Promise<ReservedTransmission> {
    const endpoint = getEndpoint();
    const efin = getEfin();
    const signedReturn = await parseStringPromise(xml, { explicitArray: false, strict: true });
    if (elementText(signedReturn?.Return?.ReturnHeader?.OriginatorGrp?.EFIN) !== efin) {
      throw Object.assign(
        new Error('The signed return has a different or missing EFIN. Prepare, sign and review it again before sending.'),
        { code: MEF_NOT_CONFIGURED },
      );
    }
    const date = new Date();
    const submissionId = ret.submissionId ?? createMefSubmissionId(efin, date);
    if (
      !isMefSubmissionId(submissionId) ||
      !submissionId.startsWith(`${efin}${date.getUTCFullYear()}`)
    ) {
      throw Object.assign(
        new Error('The previous submission ID is not valid for this EFIN and processing year; reconcile it before sending.'),
        { code: MEF_NOT_CONFIGURED },
      );
    }
    const attempt = (ret.retryCount || 0) + 1;
    const [{ id: attemptId }] = await db.insert(efileTransmissions).values({
      tenantId: ret.tenantId,
      returnId: ret.id,
      returnType: 'federal',
      attempt,
      status: 'pending',
      submissionId,
      endpoint: new URL(endpoint).origin,
      requestBytes: Buffer.byteLength(xml, 'utf8'),
    }).returning({ id: efileTransmissions.id });
    await db.update(federalTaxReturns)
      .set({ submissionId, efileTransmissionId: attemptId, nextRetryAt: null })
      .where(and(eq(federalTaxReturns.id, ret.id), eq(federalTaxReturns.tenantId, ret.tenantId)));
    return { returnId: ret.id, tenantId: ret.tenantId, endpoint, submissionId, attemptId, attempt };
  }

  /**
   * Send only after the queue commits its reservation. The bridge must put the
   * header ID into the MeF submission manifest and archive name; the signed
   * return XML is the request body and remains byte-for-byte unchanged.
   */
  async transmit(
    reservation: ReservedTransmission,
    xml: string,
  ): Promise<TransmitResult> {
    const { returnId, tenantId, endpoint, submissionId, attemptId, attempt } = reservation;

    let httpStatus = 0;
    let bodyText = '';
    let networkError: Error | null = null;

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/xml',
          [MEF_SUBMISSION_ID_HEADER]: submissionId,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
        body: xml,
      });
      httpStatus = resp.status;
      bodyText = await readBoundedText(resp, 2 * 1024 * 1024).catch(() => '');
    } catch (err) {
      networkError = err instanceof Error ? err : new Error(String(err));
    }

    let classification: TransmissionClassification;
    let status: string;
    let rejectCode: string | undefined;
    let rejectReason: string | undefined;
    let unknownStatus = false;
    let verifiedAck: MefAcknowledgement | undefined;

    if (networkError || httpStatus >= 500) {
      classification = 'transient_error';
      status = 'transmitted';
    } else if (httpStatus >= 400) {
      classification = 'permanent_error';
      status = 'rejected';
      rejectCode = `HTTP_${httpStatus}`;
      rejectReason =
        this.extractReason(bodyText) ||
        `Permanent rejection (HTTP ${httpStatus})`;
    } else if (httpStatus >= 200 && httpStatus < 300) {
      const ack = await parseMefAcknowledgement(bodyText);
      if (ack && ack.submissionId === submissionId) {
        verifiedAck = ack;
        classification = ack.status;
        status = ack.status;
        rejectCode = ack.rejectCode;
        rejectReason = ack.rejectReason;
      } else {
        // A 2xx reply without a valid acknowledgement: the IRS may or may not
        // hold this return. Never call it accepted and never resend it.
        classification = 'permanent_error';
        status = 'transmitted';
        unknownStatus = true;
      }
    } else {
      classification = 'permanent_error';
      status = 'transmitted';
      unknownStatus = true;
    }

    let retryScheduledAt: Date | undefined;
    if (classification === 'transient_error') {
      if (attempt < MAX_RETRIES) {
        retryScheduledAt = new Date(Date.now() + backoffMs(attempt));
      } else {
        classification = 'permanent_error';
        status = 'rejected';
        rejectCode = 'MAX_RETRIES_EXCEEDED';
        rejectReason = 'Transient transmission failures exceeded retry cap';
      }
    }

    const now = new Date();
    // A separate transaction keeps filing evidence even if the HTTP request
    // rolls back. If this write fails, the committed reservation still exists.
    await withTenantDatabaseContext(
      tenantId,
      async () => {
        const updated = await db.update(federalTaxReturns).set({
          efileStatus: status,
          ...(httpStatus > 0 ? { efileSubmittedAt: now } : {}),
          ...(status === 'accepted' ? { efileAcceptedAt: now } : {}),
          ...(status === 'rejected' ? rejectClockFields(now) : {}),
          rejectCode: rejectCode ?? null,
          rejectReason: rejectReason ?? null,
          efileRejectionReason: rejectReason ?? null,
          retryCount: attempt,
          nextRetryAt: retryScheduledAt ?? null,
          updatedAt: now,
        }).where(and(
          eq(federalTaxReturns.id, returnId),
          eq(federalTaxReturns.tenantId, tenantId),
          eq(federalTaxReturns.efileStatus, 'queued'),
          eq(federalTaxReturns.efileTransmissionId, attemptId),
          eq(federalTaxReturns.submissionId, submissionId),
        )).returning({ id: federalTaxReturns.id });
        if (!updated.length) throw new Error('The transmission was already reconciled');

        await db.update(efileTransmissions).set({
          status: unknownStatus ? 'transmitted' : classification,
          httpStatus: httpStatus || null,
          classification,
          rejectCode: rejectCode ?? null,
          rejectReason: rejectReason ?? null,
          errorMessage: networkError
            ? 'The filing bridge did not complete the HTTPS request'
            : unknownStatus
              ? 'No matching MeF acknowledgement; filing status unknown'
              : null,
          acknowledgementId: verifiedAck?.submissionId ?? null,
          acknowledgementStatus: verifiedAck?.status ?? null,
          acknowledgedAt: verifiedAck ? now : null,
          rejectionDetails: verifiedAck?.rejectCode
            ? { ruleNum: verifiedAck.rejectCode, message: verifiedAck.rejectReason }
            : null,
        }).where(and(eq(efileTransmissions.id, attemptId), eq(efileTransmissions.tenantId, tenantId)));

        await recordRequiredAudit({
          tenantId,
          action: 'VITA_MEF_TRANSMISSION',
          resourceType: 'return',
          resourceId: returnId,
          outcome: classification === 'accepted' ? 'success' : 'failure',
          details: {
            classification, attempt, httpStatus, rejectCode,
            hasNetworkError: Boolean(networkError),
            acknowledgementVerified: Boolean(verifiedAck),
          },
          useExistingTransaction: true,
        });
      },
      { isolated: true },
    );

    logger.info('MeF transmission processed', {
      returnId,
      classification,
      attempt,
      httpStatus,
    });

    return {
      returnId,
      classification,
      status,
      submissionId,
      rejectCode,
      rejectReason,
      retryScheduledAt: retryScheduledAt?.toISOString(),
      attempt,
    };
  }

  /**
   * Settle a sent return from a MeF acknowledgement that staff retrieved
   * from the IRS (for example after an unknown-status reply). Only a parsed,
   * schema-shaped acknowledgement counts. The return must be 'transmitted',
   * or already settled with the same Submission ID and status (a repeat
   * delivery, which changes nothing).
   */
  async recordAcknowledgement(
    returnId: string,
    tenantId: string,
    acknowledgementXml: string,
  ): Promise<{ status: 'accepted' | 'rejected'; idempotent: boolean }> {
    const ack = await parseMefAcknowledgement(acknowledgementXml);
    if (!ack) {
      throw Object.assign(
        new Error(
          'Send the MeF acknowledgement XML exactly as the IRS returned it',
        ),
        { statusCode: 422, code: 'INVALID_MEF_ACKNOWLEDGEMENT', expose: true },
      );
    }
    const scope = and(
      eq(federalTaxReturns.id, returnId),
      eq(federalTaxReturns.tenantId, tenantId),
    );
    const ret = (
      await db.select().from(federalTaxReturns).where(scope).limit(1)
    )[0];
    if (!ret) throw new Error(`Return not found: ${returnId}`);
    if (!ret.submissionId || ret.submissionId !== ack.submissionId) {
      throw Object.assign(
        new Error('This acknowledgement is for a different submission'),
        { statusCode: 409, code: 'ACKNOWLEDGEMENT_MISMATCH', expose: true },
      );
    }
    const attemptScope = and(
      eq(efileTransmissions.id, ret.efileTransmissionId ?? ''),
      eq(efileTransmissions.returnId, returnId),
      eq(efileTransmissions.tenantId, tenantId),
      eq(efileTransmissions.returnType, 'federal'),
      eq(efileTransmissions.submissionId, ack.submissionId),
    );
    const [attempt] = await db.select().from(efileTransmissions).where(attemptScope).limit(1);
    if (!attempt) {
      throw Object.assign(
        new Error('This return has no matching outbound transmission record'),
        { statusCode: 409, code: 'ACKNOWLEDGEMENT_NOT_EXPECTED', expose: true },
      );
    }
    if (
      ret.efileStatus === ack.status &&
      attempt.acknowledgementStatus === ack.status
    ) {
      return { status: ack.status, idempotent: true };
    }
    if (!AWAITING_ACKNOWLEDGEMENT.includes(ret.efileStatus)) {
      throw Object.assign(
        new Error(`A ${ret.efileStatus} return cannot take an acknowledgement`),
        { statusCode: 409, code: 'ACKNOWLEDGEMENT_NOT_EXPECTED', expose: true },
      );
    }
    const settledAt = new Date();
    const settled = await db
      .update(federalTaxReturns)
      .set(
        ack.status === 'accepted'
          ? {
              efileStatus: 'accepted',
              nextRetryAt: null,
              efileAcceptedAt: new Date(),
              efileRejectionReason: null,
              rejectCode: null,
              rejectReason: null,
              updatedAt: new Date(),
            }
          : {
              efileStatus: 'rejected',
              nextRetryAt: null,
              ...rejectClockFields(settledAt),
              rejectCode: ack.rejectCode,
              rejectReason: ack.rejectReason,
              efileRejectionReason: ack.rejectReason,
              updatedAt: new Date(),
            },
      )
      .where(
        and(
          scope,
          eq(federalTaxReturns.submissionId, ack.submissionId),
          eq(federalTaxReturns.efileTransmissionId, attempt.id),
          inArray(federalTaxReturns.efileStatus, [...AWAITING_ACKNOWLEDGEMENT]),
        ),
      )
      .returning();
    if (!settled[0]) {
      throw Object.assign(
        new Error('The return changed while the acknowledgement was recorded'),
        { statusCode: 409, code: 'ACKNOWLEDGEMENT_NOT_EXPECTED', expose: true },
      );
    }
    await db
      .update(efileTransmissions)
      .set({
        status: ack.status,
        acknowledgementId: ack.submissionId,
        acknowledgementStatus: ack.status,
        acknowledgedAt: new Date(),
        rejectionDetails: ack.rejectCode
          ? { ruleNum: ack.rejectCode, message: ack.rejectReason }
          : null,
      })
      .where(attemptScope);
    await recordRequiredAudit({
      tenantId: ret.tenantId,
      action: 'VITA_MEF_ACKNOWLEDGEMENT',
      resourceType: 'return',
      resourceId: returnId,
      outcome: ack.status === 'accepted' ? 'success' : 'failure',
      details: { status: ack.status, rejectCode: ack.rejectCode ?? null },
    });
    return { status: ack.status, idempotent: false };
  }

  /**
   * Only a transient failure with a scheduled retry may be resent. Accepted,
   * rejected, queued and unknown-status returns (transmitted with no retry
   * scheduled) are never resent.
   */
  isRetryable(
    ret: Pick<FederalTaxReturn, 'efileStatus' | 'nextRetryAt' | 'retryCount'>,
  ): boolean {
    if ((ret.retryCount || 0) >= MAX_RETRIES) return false;
    return ret.efileStatus === 'transmitted' && ret.nextRetryAt != null;
  }

  /**
   * Create an amended (correction) return cloning a rejected/accepted return.
   * The amended return starts in 'draft' and requires a NEW consent + signature
   * before it can be queued.
   */
  async createCorrection(
    returnId: string,
    reason: string,
    tenantId: string,
  ): Promise<FederalTaxReturn> {
    const rows = await db
      .select()
      .from(federalTaxReturns)
      .where(
        and(
          eq(federalTaxReturns.id, returnId),
          eq(federalTaxReturns.tenantId, tenantId),
        ),
      )
      .limit(1);
    const original = rows[0];
    if (!original) {
      throw Object.assign(new Error(`Return not found: ${returnId}`), {
        statusCode: 404,
        code: 'NOT_FOUND',
        expose: true,
      });
    }
    if (!['rejected', 'accepted'].includes(original.efileStatus)) {
      throw Object.assign(
        new Error(
          `Only rejected or accepted returns can be corrected (current status: ${original.efileStatus})`,
        ),
        { statusCode: 409, code: 'RETURN_NOT_CORRECTABLE', expose: true },
      );
    }

    const inserted = await db
      .insert(federalTaxReturns)
      .values({
        tenantId: original.tenantId,
        intakeSessionId: original.intakeSessionId,
        taxpayerUserId: original.taxpayerUserId,
        spouseUserId: original.spouseUserId,
        taxYear: original.taxYear,
        filingStatus: original.filingStatus,
        adjustedGrossIncome: original.adjustedGrossIncome,
        taxableIncome: original.taxableIncome,
        totalTax: original.totalTax,
        refundAmount: original.refundAmount,
        form1040Data: original.form1040Data,
        efileStatus: 'draft',
        isAmended: true,
        originalReturnId: original.id,
        amendmentReason: reason,
        retryCount: 0,
      })
      .returning();

    const amended = inserted[0];

    await recordRequiredAudit({
      tenantId: original.tenantId,
      action: 'VITA_CREATE_CORRECTION',
      resourceType: 'return',
      resourceId: amended.id,
      outcome: 'success',
      details: { originalReturnId: original.id, reason },
    });

    return amended;
  }

  private extractReason(body: string): string | undefined {
    if (!body) return undefined;
    const m = body.match(/<(?:ErrorMessage|StatusMessage|Message)>([^<]+)</i);
    return m ? m[1] : undefined;
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`MeF response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export const mefTransmissionService = new MefTransmissionService();

export default mefTransmissionService;
