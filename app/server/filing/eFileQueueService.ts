import { db, withTenantDatabaseContext } from '../platform/db';
import { buildReturnDocumentData } from './returnDocumentData';
import { clientAnswerSeals } from './clientAnswers';
import { reviewDocumentFor2026, TAX_YEAR_2026 } from './taxYear2026Return';
import { storage } from '../intake/storage';
import {
  federalTaxReturns,
  marylandTaxReturns,
  efileTransmissions,
} from '@shared/schema';
import type { FederalTaxReturn, MarylandTaxReturn } from '@shared/schema';
import { Form1040XmlGenerator } from '../tax/form1040XmlGenerator';
import { Form502XmlGenerator } from '../tax/form502XmlGenerator';
import { readMefIdentity } from './mefIdentity';
import { eq, desc, and, or, isNotNull, isNull } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { logger } from '../platform/logger.service';
import {
  assertReadyForQueue,
  filingDocumentFor,
} from '../filing/consentSignature.service';
import {
  mefTransmissionService,
  MEF_NOT_CONFIGURED,
} from '../filing/mefTransmission.service';
import { SENT_RETURN_STATUSES } from '../filing/returnAccess';
import { rejectNoticeStatus, type RejectNoticeState } from './rejectClock';

/**
 * E-File Queue Service for IRS/Maryland Tax Return Submission Management
 *
 * Manages the electronic filing workflow for federal (Form 1040) and state (Form 502) tax returns.
 *
 * Features:
 * - Queue management for tax return e-file submissions
 * - Validation of tax return data before submission
 * - XML generation for IRS MeF and Maryland iFile formats
 * - Status tracking and retry logic
 * - Integration points for IRS/Maryland APIs (placeholder)
 *
 * E-File Status Flow:
 * 1. draft → ready (after validation + XML generation)
 * 2. ready → transmitted (after submission to IRS/MD)
 * 3. transmitted → accepted OR rejected (based on acknowledgment)
 * 4. rejected → ready (after retry)
 *
 * Note: Actual IRS/Maryland transmission requires production credentials.
 * This service provides the queue management foundation.
 */

interface ValidationResult {
  isValid: boolean;
  errors: Array<{
    field: string;
    message: string;
    severity: 'error' | 'warning';
  }>;
}

interface SubmissionResult {
  success: boolean;
  federalReturnId: string;
  efileStatus: string;
  transmissionId?: string;
  errors?: string[];
  xmlGenerated?: boolean;
}

export class EFileQueueService {
  private form1040Generator: Form1040XmlGenerator;
  private form502Generator: Form502XmlGenerator;
  private readonly MAX_RETRY_ATTEMPTS = 3;

  constructor() {
    this.form1040Generator = new Form1040XmlGenerator();
    this.form502Generator = new Form502XmlGenerator();
  }

  /**
   * Submit a federal tax return for e-filing
   * Validates data, generates XML, and updates status to "ready"
   */
  async submitForEFile(federalReturnId: string): Promise<SubmissionResult> {
    try {
      // 1. Fetch the federal tax return
      const federalReturn = await storage.getFederalTaxReturn(federalReturnId);
      if (!federalReturn) {
        return {
          success: false,
          federalReturnId,
          efileStatus: 'draft',
          errors: ['Federal tax return not found'],
        };
      }
      // A return that has gone to the IRS keeps its sent XML and status.
      if (SENT_RETURN_STATUSES.includes(federalReturn.efileStatus)) {
        return {
          success: false,
          federalReturnId,
          efileStatus: federalReturn.efileStatus,
          errors: [
            `Return already ${federalReturn.efileStatus} - cannot rebuild its filing XML`,
          ],
        };
      }

      // 2. Validate the tax return data
      const validationResult = await this.validateTaxReturn(federalReturn);
      if (!validationResult.isValid) {
        // Store validation errors in the database
        await storage.updateFederalTaxReturn(federalReturnId, {
          validationErrors: validationResult.errors,
          efileStatus: 'draft',
        });

        return {
          success: false,
          federalReturnId,
          efileStatus: 'draft',
          errors: validationResult.errors.map(
            (e) => `${e.field}: ${e.message}`,
          ),
        };
      }

      // 3. Actually generate Form 1040 XML
      let form1040Xml: string | null = null;
      let xmlGenerationError: string | null = null;

      try {
        const form1040Data = federalReturn.form1040Data as any;
        // The stored return read through the same mapping as the PDF route: the
        // opened bank numbers, and Social Security from the SSA-1099 entry.
        const documentData = buildReturnDocumentData(federalReturn);

        // Extract personal info for XML generator
        const personalInfo = {
          taxpayerFirstName: form1040Data?.taxpayerInfo?.firstName || '',
          taxpayerLastName: form1040Data?.taxpayerInfo?.lastName || '',
          taxpayerSSN: form1040Data?.taxpayerInfo?.ssn || '',
          spouseFirstName: form1040Data?.spouseInfo?.firstName,
          spouseLastName: form1040Data?.spouseInfo?.lastName,
          spouseSSN: form1040Data?.spouseInfo?.ssn,
          streetAddress: form1040Data?.address?.street || '',
          aptNumber: form1040Data?.address?.apt,
          city: form1040Data?.address?.city || '',
          state: form1040Data?.address?.state || '',
          zipCode: form1040Data?.address?.zipCode || '',
          dependents: form1040Data?.dependents || [],
          virtualCurrency: form1040Data?.virtualCurrency || false,
          taxpayerPresidentialFund: form1040Data?.taxpayerPresidentialFund,
          spousePresidentialFund: form1040Data?.spousePresidentialFund,
          // Form 1040 lines 35b-35d; the generator validates them together.
          refundRoutingNumber: documentData.personalInfo.refundRoutingNumber,
          refundAccountType: documentData.personalInfo.refundAccountType,
          refundAccountNumber: documentData.personalInfo.refundAccountNumber,
          form8888Allocations: documentData.personalInfo.form8888Allocations,
        };

        // Extract tax input
        const taxInput = {
          taxYear: federalReturn.taxYear,
          filingStatus: (federalReturn.filingStatus || 'single') as
            | 'single'
            | 'married_joint'
            | 'married_separate'
            | 'head_of_household'
            | 'qualifying_widow',
          jurisdictionCode: 'MD',
          taxpayer: {
            age: form1040Data?.taxpayerInfo?.age || 40,
            isBlind: form1040Data?.taxpayerInfo?.isBlind,
            isDisabled: form1040Data?.taxpayerInfo?.isDisabled,
          },
          spouse: form1040Data?.spouseInfo
            ? {
                age: form1040Data.spouseInfo.age || 40,
                isBlind: form1040Data.spouseInfo.isBlind,
                isDisabled: form1040Data.spouseInfo.isDisabled,
              }
            : undefined,
          interestIncome: form1040Data?.income?.interest,
          dividendIncome: form1040Data?.income?.dividends,
          iraDistributions: form1040Data?.income?.iraDistributions,
          pensionDistributions: form1040Data?.income?.pensionDistributions,
          socialSecurityBenefits: documentData.taxInput.socialSecurityBenefits,
          capitalGains: form1040Data?.income?.capitalGains,
          unemploymentCompensation:
            form1040Data?.income?.unemploymentCompensation,
          selfEmploymentIncome: form1040Data?.income?.selfEmploymentIncome,
          standardDeduction: form1040Data?.deductions?.standardDeduction,
          itemizedDeductions: form1040Data?.deductions?.itemizedDeductions,
        };

        // The tax result comes from the stored return through the same
        // mapping as the PDF route, so every field the generator reads
        // (credits, withholding, refund, rates) is a number.
        const { taxResult, taxInput: normalizedInput } = documentData;

        // Generate XML
        // The IRS has no production schema for a year whose e-file is not open. The app's own
        // review document stands in, and readiness keeps that return out of the queue.
        form1040Xml = federalReturn.taxYear === TAX_YEAR_2026
          ? reviewDocumentFor2026(federalReturn, await clientAnswerSeals(federalReturn))
          : await this.form1040Generator.generateForm1040XML(
              personalInfo as any,
              { ...taxInput, w2Income: normalizedInput.w2Income },
              taxResult,
              {
                taxYear: federalReturn.taxYear,
                originatorEfin: process.env.jawn_vita_efile_diy_mef_efin,
                softwareId: readMefIdentity(process.env).softwareId,
                softwareVersion: '1.0',
              },
            );
      } catch (error) {
        logger.error('Form 1040 XML generation error', {
          error: error instanceof Error ? error.message : 'Unknown error',
          errorDetails: error,
          service: 'EFileQueueService',
        });
        xmlGenerationError =
          error instanceof Error
            ? error.message
            : 'Unknown XML generation error';
      }

      // 4. Check if Maryland return exists and generate Form 502 XML
      const marylandReturn =
        await storage.getMarylandTaxReturnByFederalId(federalReturnId);
      let form502Xml: string | null = null;

      if (marylandReturn) {
        try {
          const form1040Data = federalReturn.form1040Data as any;
          const form502Data = marylandReturn.form502Data as any;
          const documentData = buildReturnDocumentData(federalReturn);

          // Extract personal info for Maryland
          const personalInfo = {
            taxpayerFirstName: form1040Data?.taxpayerInfo?.firstName || '',
            taxpayerLastName: form1040Data?.taxpayerInfo?.lastName || '',
            taxpayerSSN: form1040Data?.taxpayerInfo?.ssn || '',
            spouseFirstName: form1040Data?.spouseInfo?.firstName,
            spouseLastName: form1040Data?.spouseInfo?.lastName,
            spouseSSN: form1040Data?.spouseInfo?.ssn,
            streetAddress: form1040Data?.address?.street || '',
            aptNumber: form1040Data?.address?.apt,
            city: form1040Data?.address?.city || '',
            state: form1040Data?.address?.state || '',
            zipCode: form1040Data?.address?.zipCode || '',
            county: form502Data?.countyName || marylandReturn.countyCode || '',
            marylandResident: form502Data?.marylandResident ?? true,
          };

          const taxInput = {
            taxYear: federalReturn.taxYear,
            filingStatus: (federalReturn.filingStatus || 'single') as
              | 'single'
              | 'married_joint'
              | 'married_separate'
              | 'head_of_household'
              | 'qualifying_widow',
            jurisdictionCode: 'MD',
            taxpayer: {
              age: form1040Data?.taxpayerInfo?.age || 40,
              isBlind: form1040Data?.taxpayerInfo?.isBlind,
              isDisabled: form1040Data?.taxpayerInfo?.isDisabled,
            },
            spouse: form1040Data?.spouseInfo
              ? {
                  age: form1040Data.spouseInfo.age || 40,
                  isBlind: form1040Data.spouseInfo.isBlind,
                  isDisabled: form1040Data.spouseInfo.isDisabled,
                }
              : undefined,
            w2Income: form1040Data?.income?.w2Income,
            interestIncome: form1040Data?.income?.interest,
            dividendIncome: form1040Data?.income?.dividends,
          };

          const totalIncome =
            form1040Data?.calculations?.totalIncome ||
            federalReturn.adjustedGrossIncome ||
            0;
          const federalTaxResult = {
            totalIncome,
            adjustedGrossIncome: federalReturn.adjustedGrossIncome || 0,
            taxableIncome: federalReturn.taxableIncome || 0,
            totalTax: federalReturn.totalTax || 0,
            taxableSocialSecurity: documentData.taxResult.taxableSocialSecurity || 0,
            deductionBreakdown: {
              usedStandardDeduction:
                form1040Data?.deductions?.usedStandardDeduction ?? true,
              standardDeductionAmount:
                form1040Data?.deductions?.standardDeductionAmount || 0,
              itemizedDeductions:
                form1040Data?.deductions?.itemizedDeductions || {},
            },
            credits: form1040Data?.credits || {},
            refundAmount: federalReturn.refundAmount || 0,
            amountOwed: Math.abs(Math.min(federalReturn.refundAmount || 0, 0)),
            effectiveTaxRate: form1040Data?.calculations?.effectiveTaxRate || 0,
          };

          const marylandTaxResult = {
            marylandAGI: marylandReturn.marylandAGI || 0,
            marylandTaxableIncome: form502Data?.taxableIncome || 0,
            stateTax: marylandReturn.marylandTax || 0,
            countyTax: marylandReturn.countyTax || 0,
            totalMarylandTax:
              (marylandReturn.marylandTax || 0) +
              (marylandReturn.countyTax || 0),
            marylandEITC: form502Data?.credits?.eitc || 0,
            povertyLevelCredit: form502Data?.credits?.povertyLevel || 0,
            stateRefund: marylandReturn.stateRefund || 0,
            stateAmountOwed: Math.abs(
              Math.min(marylandReturn.stateRefund || 0, 0),
            ),
            effectiveStateRate: form502Data?.effectiveStateRate || 0,
            effectiveCountyRate: form502Data?.effectiveCountyRate || 0,
          };

          const marylandInput = {
            countyCode: marylandReturn.countyCode || '',
            localTaxRate: form502Data?.localTaxRate || 0,
            childcareExpenses: form502Data?.childcareExpenses || 0,
            studentLoanInterest: form502Data?.studentLoanInterest || 0,
            // Form 502 line 11, from the same stored figures as the federal return.
            socialSecurityBenefits: documentData.taxResult.taxableSocialSecurity || undefined,
          };

          form502Xml = await this.form502Generator.generateForm502XML(
            personalInfo as any,
            taxInput as any,
            federalTaxResult as any,
            marylandTaxResult as any,
            marylandInput as any,
            {
              taxYear: federalReturn.taxYear,
              softwareId: 'MD-BENEFITS-PLATFORM',
              softwareVersion: '1.0',
            },
          );
        } catch (error) {
          logger.error('Form 502 XML generation error', {
            error: error instanceof Error ? error.message : 'Unknown error',
            errorDetails: error,
            service: 'EFileQueueService',
          });
          // Never store a placeholder as Form 502 XML; the Maryland return
          // keeps no XML until generation succeeds.
          form502Xml = null;
        }
      }

      // 5. Check if XML generation succeeded
      if (xmlGenerationError) {
        // XML generation failed - keep in draft status
        await storage.updateFederalTaxReturn(federalReturnId, {
          efileStatus: 'draft',
          validationErrors: {
            xmlGenerationFailed: true,
            error: xmlGenerationError,
          },
        });

        return {
          success: false,
          federalReturnId,
          efileStatus: 'draft',
          errors: [`XML generation failed: ${xmlGenerationError}`],
        };
      }

      // 6. Only generate transmission ID if XML succeeded
      const transmissionId = `TX-${Date.now()}-${nanoid(10)}`;

      // 7. Merge quality review metadata (preserve existing data). The XML
      // itself lives only in form1040Xml / form502Xml, the one copy that is
      // signed and sent.
      const {
        generatedXml: _legacyXmlCopy,
        ...existingReview
      } = (federalReturn.qualityReview as Record<string, any>) || {};
      const mergedReview = {
        ...existingReview,
        xmlGenerated: true,
        form1040XmlLength: form1040Xml?.length || 0,
        form502XmlLength: form502Xml?.length || 0,
        validatedAt: new Date().toISOString(),
        transmissionId,
      };

      // 8. Store the XML and mark the return "ready". New XML means any
      // earlier signature no longer matches, so it must be signed again.
      await storage.updateFederalTaxReturn(federalReturnId, {
        efileStatus: 'ready',
        efileTransmissionId: transmissionId,
        form1040Xml,
        validationErrors: null,
        qualityReview: mergedReview,
      });
      if (marylandReturn && form502Xml) {
        await storage.updateMarylandTaxReturn(marylandReturn.id, {
          form502Xml,
        });
      }

      // Building XML never sends it. queueForTransmission sends only after
      // consent, a verified signature, attestation and quality review.

      return {
        success: true,
        federalReturnId,
        efileStatus: 'ready',
        transmissionId,
        xmlGenerated: true,
      };
    } catch (error) {
      logger.error('E-file submission error', {
        error: error instanceof Error ? error.message : 'Unknown error',
        errorDetails: error,
        federalReturnId,
        service: 'EFileQueueService',
      });

      const safeMessage = 'E-file submission failed due to an internal error.';
      // Store error in database without echoing raw driver/query details.
      await storage.updateFederalTaxReturn(federalReturnId, {
        efileStatus: 'draft',
        efileRejectionReason: safeMessage,
      });

      return {
        success: false,
        federalReturnId,
        efileStatus: 'draft',
        errors: [safeMessage],
      };
    }
  }

  /**
   * Queue a return for transmission and send it. Steps:
   * 1. Claim the return with one compare-and-set UPDATE: it moves to 'queued'
   *    only from 'ready', or from 'transmitted' with a scheduled transient
   *    retry. PostgreSQL locks the row for the UPDATE and re-checks the WHERE
   *    clause for a concurrent caller, so two callers can never both send it.
   *    Accepted, rejected, queued and unknown-status returns are refused.
   * 2. Check consent, the taxpayer signature over the stored XML, the preparer
   *    attestation and the quality review (separation of duties). On a miss,
   *    release the claim. Otherwise commit the submission ID and attempt.
   * 3. Send exactly the XML the verified signature covers.
   */
  async queueForTransmission(federalReturnId: string, tenantId: string): Promise<{
    success: boolean;
    federalReturnId: string;
    efileStatus: string;
    errors?: string[];
    classification?: string;
  }> {
    const prepared = await withTenantDatabaseContext(
      tenantId,
      () => this.prepareTransmission(federalReturnId, tenantId),
      { isolated: true },
    );
    if (prepared.result) return prepared.result;
    try {
      const result = await mefTransmissionService.transmit(prepared.reservation, prepared.xml);
      return {
        success:
          result.classification === 'accepted' ||
          result.classification === 'transient_error',
        federalReturnId,
        efileStatus: result.status,
        classification: result.classification,
      };
    } catch {
      // The persisted claim still carries the ID, even if recording the reply
      // failed. Reconcile against that ID instead of sending again.
      logger.error('MeF outcome could not be recorded', { federalReturnId });
      return {
        success: false,
        federalReturnId,
        efileStatus: 'queued',
        errors: ['Sending failed partway; confirm the filing status with the filing bridge'],
        classification: 'unknown_status',
      };
    }
  }

  private async prepareTransmission(federalReturnId: string, tenantId: string) {
    const scope = and(
      eq(federalTaxReturns.id, federalReturnId),
      eq(federalTaxReturns.tenantId, tenantId),
    );
    const current = (
      await db.select().from(federalTaxReturns).where(scope).limit(1)
    )[0];
    if (!current) {
      return { result: {
        success: false,
        federalReturnId,
        efileStatus: 'draft',
        errors: ['Federal tax return not found'],
      } };
    }
    const priorStatus = current.efileStatus;
    const retry = mefTransmissionService.isRetryable(current);
    if (priorStatus !== 'ready' && !retry) {
      return { result: {
        success: false,
        federalReturnId,
        efileStatus: priorStatus,
        errors: [`Return is ${priorStatus} and cannot be sent`],
      } };
    }
    const claimed = (
      await db
        .update(federalTaxReturns)
        .set({ efileStatus: 'queued', updatedAt: new Date() })
        .where(
          and(
            scope,
            eq(federalTaxReturns.efileStatus, priorStatus),
            retry ? isNotNull(federalTaxReturns.nextRetryAt) : undefined,
          ),
        )
        .returning()
    )[0];
    if (!claimed) {
      return { result: {
        success: false,
        federalReturnId,
        efileStatus: priorStatus,
        errors: ['Return changed while it was being queued; try again'],
      } };
    }
    const release = (status: string) =>
      db
        .update(federalTaxReturns)
        .set({ efileStatus: status, updatedAt: new Date() })
        .where(and(scope, eq(federalTaxReturns.efileStatus, 'queued')));

    const readiness = await assertReadyForQueue(federalReturnId, tenantId);
    // Send exactly the XML the taxpayer's verified signature covers.
    const xml = filingDocumentFor(claimed);
    if (!readiness.ready || !xml) {
      await release(priorStatus);
      return { result: {
        success: false,
        federalReturnId,
        efileStatus: priorStatus,
        errors: readiness.ready
          ? ['No generated Form 1040 XML available; run submitForEFile first']
          : readiness.missing.map((m) => `missing_requirement:${m}`),
      } };
    }

    try {
      const reservation = await mefTransmissionService.reserve(claimed, xml);
      return { reservation, xml };
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== MEF_NOT_CONFIGURED) throw error;
      await release(priorStatus);
      return { result: {
        success: false,
        federalReturnId,
        efileStatus: priorStatus,
        errors: [
          error instanceof Error
            ? error.message
            : 'MeF transmission unavailable',
        ],
        classification: 'not_configured',
      } };
    }
  }

  /**
   * Filing status, including the outbound ID used to reconcile acknowledgements.
   */
  async getEFileStatus(federalReturnId: string): Promise<{
    status: string;
    submissionId: string | null;
    rejectCode?: string;
    rejectReason?: string;
    retryCount: number;
    rejectNotice: RejectNoticeState;
    attempts: Array<{
      attempt: number;
      status: string | null;
      submissionId: string | null;
      classification: string | null;
      httpStatus: number | null;
      rejectCode: string | null;
      rejectReason: string | null;
      acknowledgementId: string | null;
      acknowledgementStatus: string | null;
      acknowledgedAt: Date | null;
      createdAt: Date | null;
    }>;
  }> {
    const federalReturn = await storage.getFederalTaxReturn(federalReturnId);
    if (!federalReturn) {
      throw new Error('Federal tax return not found');
    }

    const rows = await db
      .select()
      .from(efileTransmissions)
      .where(and(
        eq(efileTransmissions.returnId, federalReturnId),
        eq(efileTransmissions.tenantId, federalReturn.tenantId),
        eq(efileTransmissions.returnType, 'federal'),
      ))
      .orderBy(desc(efileTransmissions.attempt));

    const attempts = rows.map((r) => ({
      attempt: r.attempt,
      status: r.status ?? null,
      submissionId: r.submissionId ?? null,
      classification: r.classification ?? null,
      httpStatus: r.httpStatus ?? null,
      rejectCode: r.rejectCode ?? null,
      rejectReason: r.rejectReason ?? null,
      acknowledgementId: r.acknowledgementId ?? null,
      acknowledgementStatus: r.acknowledgementStatus ?? null,
      acknowledgedAt: r.acknowledgedAt ?? null,
      createdAt: r.createdAt ?? null,
    }));

    return {
      status: federalReturn.efileStatus || 'draft',
      submissionId: federalReturn.submissionId ?? null,
      rejectCode: federalReturn.rejectCode || undefined,
      rejectReason: federalReturn.rejectReason || undefined,
      retryCount: federalReturn.retryCount || 0,
      rejectNotice: rejectNoticeStatus(federalReturn, new Date()),
      attempts,
    };
  }

  /**
   * Rejected returns with their reject notice state, oldest due time first.
   * With overdueOnly, only returns whose 24 hour notice is overdue (Pub 5838 chapter 6).
   */
  async listRejected(
    tenantId: string,
    options: { overdueOnly?: boolean; now?: Date } = {},
  ): Promise<Array<{
    id: string;
    rejectCode: string | null;
    rejectReason: string | null;
    rejectedAt: Date | null;
    rejectNotice: RejectNoticeState;
  }>> {
    const now = options.now ?? new Date();
    const rows = await db
      .select()
      .from(federalTaxReturns)
      .where(and(eq(federalTaxReturns.tenantId, tenantId), eq(federalTaxReturns.efileStatus, 'rejected')));
    return rows
      .map((row) => ({
        id: row.id,
        rejectCode: row.rejectCode ?? null,
        rejectReason: row.rejectReason ?? null,
        rejectedAt: row.rejectedAt ?? null,
        rejectNotice: rejectNoticeStatus(row, now),
      }))
      .filter((row) => !options.overdueOnly || row.rejectNotice.state === 'overdue')
      .sort((a, b) => {
        const due = (r: { rejectNotice: RejectNoticeState }) =>
          'dueAt' in r.rejectNotice && r.rejectNotice.dueAt ? r.rejectNotice.dueAt.getTime() : 0;
        return due(a) - due(b);
      });
  }

  /** Staff record that the taxpayer was told about the rejection. Only a rejected return, once. */
  async recordRejectNoticeAdvised(
    federalReturnId: string,
    tenantId: string,
    userId: string,
  ): Promise<{ advisedAt: Date; rejectNotice: RejectNoticeState }> {
    const advisedAt = new Date();
    const updated = await db
      .update(federalTaxReturns)
      .set({ rejectNoticeAdvisedAt: advisedAt, rejectNoticeAdvisedBy: userId, updatedAt: advisedAt })
      .where(
        and(
          eq(federalTaxReturns.id, federalReturnId),
          eq(federalTaxReturns.tenantId, tenantId),
          eq(federalTaxReturns.efileStatus, 'rejected'),
          isNull(federalTaxReturns.rejectNoticeAdvisedAt),
        ),
      )
      .returning();
    if (!updated[0]) {
      throw Object.assign(
        new Error('Only a rejected return that has not been marked as advised can take this record'),
        { statusCode: 409, code: 'REJECT_NOTICE_NOT_RECORDABLE', expose: true },
      );
    }
    return { advisedAt, rejectNotice: rejectNoticeStatus(updated[0], advisedAt) };
  }

  /**
   * Check the e-file status of a tax return
   */
  async checkStatus(federalReturnId: string): Promise<{
    federalReturn: FederalTaxReturn;
    marylandReturn?: MarylandTaxReturn;
  }> {
    const federalReturn = await storage.getFederalTaxReturn(federalReturnId);
    if (!federalReturn) {
      throw new Error('Federal tax return not found');
    }

    const marylandReturn =
      await storage.getMarylandTaxReturnByFederalId(federalReturnId);

    return {
      federalReturn,
      marylandReturn: marylandReturn || undefined,
    };
  }

  /**
   * Retry a failed e-file submission
   * Resets status and increments retry counter
   */
  async retryFailedSubmission(
    federalReturnId: string,
  ): Promise<SubmissionResult> {
    const federalReturn = await storage.getFederalTaxReturn(federalReturnId);
    if (!federalReturn) {
      return {
        success: false,
        federalReturnId,
        efileStatus: 'draft',
        errors: ['Federal tax return not found'],
      };
    }

    // Check retry attempts (preserve existing quality review data)
    const existingReview =
      (federalReturn.qualityReview as Record<string, any>) || {};
    const retryAttempts = existingReview.retryAttempts || 0;

    if (retryAttempts >= this.MAX_RETRY_ATTEMPTS) {
      return {
        success: false,
        federalReturnId,
        efileStatus: federalReturn.efileStatus || 'rejected',
        errors: [
          `Maximum retry attempts (${this.MAX_RETRY_ATTEMPTS}) exceeded`,
        ],
      };
    }

    // Reset status and increment retry counter (merge with existing data)
    const mergedReview = {
      ...existingReview,
      retryAttempts: retryAttempts + 1,
      lastRetryAt: new Date().toISOString(),
    };

    await storage.updateFederalTaxReturn(federalReturnId, {
      efileStatus: 'draft',
      qualityReview: mergedReview,
    });

    // Re-submit
    return await this.submitForEFile(federalReturnId);
  }

  /**
   * Get pending submissions (ready for transmission)
   */
  async getPendingSubmissions(): Promise<FederalTaxReturn[]> {
    return await storage.getFederalTaxReturns({ efileStatus: 'ready' });
  }

  /**
   * Get failed submissions (rejected)
   */
  async getFailedSubmissions(): Promise<FederalTaxReturn[]> {
    return await storage.getFederalTaxReturns({ efileStatus: 'rejected' });
  }

  /**
   * Get recent submissions (any status)
   */
  async getRecentSubmissions(limit: number = 50): Promise<FederalTaxReturn[]> {
    const returns = await db
      .select()
      .from(federalTaxReturns)
      .where(
        or(
          eq(federalTaxReturns.efileStatus, 'ready'),
          eq(federalTaxReturns.efileStatus, 'transmitted'),
          eq(federalTaxReturns.efileStatus, 'accepted'),
          eq(federalTaxReturns.efileStatus, 'rejected'),
        ),
      )
      .orderBy(desc(federalTaxReturns.updatedAt))
      .limit(limit);

    return returns;
  }

  /**
   * Submit a Maryland tax return for e-filing
   * Validates data, generates XML, and updates status to "ready"
   */
  async submitMarylandForEFile(marylandReturnId: string): Promise<{
    success: boolean;
    marylandReturnId: string;
    efileStatus: string;
    errors?: string[];
    xmlGenerated?: boolean;
  }> {
    try {
      // 1. Fetch the Maryland tax return
      const marylandReturn =
        await storage.getMarylandTaxReturn(marylandReturnId);
      if (!marylandReturn) {
        return {
          success: false,
          marylandReturnId,
          efileStatus: 'draft',
          errors: ['Maryland tax return not found'],
        };
      }

      // 2. Fetch associated federal return (required for Maryland)
      const federalReturn = await storage.getFederalTaxReturn(
        marylandReturn.federalReturnId,
      );
      if (!federalReturn) {
        return {
          success: false,
          marylandReturnId,
          efileStatus: 'draft',
          errors: ['Associated federal tax return not found'],
        };
      }

      // 3. Generate Form 502 XML
      const form502Xml = await this.generateForm502XML(
        federalReturn,
        marylandReturn,
      );

      // 4. Update Maryland return with XML and status
      await storage.updateMarylandTaxReturn(marylandReturnId, {
        form502Xml,
        efileStatus: 'ready',
        updatedAt: new Date(),
      });

      return {
        success: true,
        marylandReturnId,
        efileStatus: 'ready',
        xmlGenerated: true,
      };
    } catch (error) {
      logger.error('Error submitting Maryland return for e-file', {
        context: 'EFileQueueService.submitMarylandReturn',
        marylandReturnId,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        success: false,
        marylandReturnId,
        efileStatus: 'draft',
        errors: [
          error instanceof Error ? error.message : 'Unknown error occurred',
        ],
      };
    }
  }

  /**
   * Check Maryland e-file submission status
   */
  async checkMarylandStatus(marylandReturnId: string): Promise<{
    status: string;
    transmissionId?: string;
    submittedAt?: Date;
    acceptedAt?: Date;
  }> {
    const marylandReturn = await storage.getMarylandTaxReturn(marylandReturnId);
    if (!marylandReturn) {
      throw new Error('Maryland tax return not found');
    }

    return {
      status: marylandReturn.efileStatus || 'draft',
      transmissionId: marylandReturn.efileTransmissionId || undefined,
      submittedAt: marylandReturn.efileSubmittedAt || undefined,
      acceptedAt: marylandReturn.efileAcceptedAt || undefined,
    };
  }

  /**
   * Retry a failed Maryland e-file submission
   */
  async retryMarylandSubmission(marylandReturnId: string): Promise<{
    success: boolean;
    marylandReturnId: string;
    efileStatus: string;
    errors?: string[];
  }> {
    const marylandReturn = await storage.getMarylandTaxReturn(marylandReturnId);
    if (!marylandReturn) {
      return {
        success: false,
        marylandReturnId,
        efileStatus: 'draft',
        errors: ['Maryland tax return not found'],
      };
    }

    if (marylandReturn.efileStatus !== 'rejected') {
      return {
        success: false,
        marylandReturnId,
        efileStatus: marylandReturn.efileStatus || 'draft',
        errors: ['Only rejected submissions can be retried'],
      };
    }

    // Reset status and resubmit
    await storage.updateMarylandTaxReturn(marylandReturnId, {
      efileStatus: 'draft',
    });

    return await this.submitMarylandForEFile(marylandReturnId);
  }

  /** The totals rule F1040-065 looks at, read the way the filing XML reads them. */
  private everyTotalIsZero(federalReturn: FederalTaxReturn): boolean {
    const { taxResult } = buildReturnDocumentData(federalReturn);
    return [
      taxResult.totalIncome,
      taxResult.adjustedGrossIncome,
      taxResult.incomeTax,
      taxResult.totalCredits,
      taxResult.totalTax,
      taxResult.federalWithholding,
      taxResult.estimatedTaxPayments,
      taxResult.creditBreakdown.refundableCredits,
    ].every((amount) => !amount);
  }

  /**
   * Validate tax return data before e-filing
   */
  private async validateTaxReturn(
    federalReturn: FederalTaxReturn,
  ): Promise<ValidationResult> {
    const errors: Array<{
      field: string;
      message: string;
      severity: 'error' | 'warning';
    }> = [];
    const form1040Data = federalReturn.form1040Data as any;

    // 1. Required personal information
    if (!form1040Data?.taxpayerInfo?.firstName) {
      errors.push({
        field: 'taxpayerInfo.firstName',
        message: 'Taxpayer first name is required',
        severity: 'error',
      });
    }
    if (!form1040Data?.taxpayerInfo?.lastName) {
      errors.push({
        field: 'taxpayerInfo.lastName',
        message: 'Taxpayer last name is required',
        severity: 'error',
      });
    }
    if (!form1040Data?.taxpayerInfo?.ssn) {
      errors.push({
        field: 'taxpayerInfo.ssn',
        message: 'Taxpayer SSN is required',
        severity: 'error',
      });
    } else if (!this.isValidSSN(form1040Data.taxpayerInfo.ssn)) {
      errors.push({
        field: 'taxpayerInfo.ssn',
        message: 'Invalid SSN format',
        severity: 'error',
      });
    }

    // 2. Filing status validation
    if (!federalReturn.filingStatus) {
      errors.push({
        field: 'filingStatus',
        message: 'Filing status is required',
        severity: 'error',
      });
    }

    // 3. Spouse information (if married filing jointly)
    if (federalReturn.filingStatus === 'married_joint') {
      if (!form1040Data?.spouseInfo?.firstName) {
        errors.push({
          field: 'spouseInfo.firstName',
          message: 'Spouse first name required for joint filing',
          severity: 'error',
        });
      }
      if (!form1040Data?.spouseInfo?.lastName) {
        errors.push({
          field: 'spouseInfo.lastName',
          message: 'Spouse last name required for joint filing',
          severity: 'error',
        });
      }
      if (!form1040Data?.spouseInfo?.ssn) {
        errors.push({
          field: 'spouseInfo.ssn',
          message: 'Spouse SSN required for joint filing',
          severity: 'error',
        });
      } else if (!this.isValidSSN(form1040Data.spouseInfo.ssn)) {
        errors.push({
          field: 'spouseInfo.ssn',
          message: 'Invalid spouse SSN format',
          severity: 'error',
        });
      }
    }

    // 4. Address validation
    if (!form1040Data?.address?.street) {
      errors.push({
        field: 'address.street',
        message: 'Street address is required',
        severity: 'error',
      });
    }
    if (!form1040Data?.address?.city) {
      errors.push({
        field: 'address.city',
        message: 'City is required',
        severity: 'error',
      });
    }
    if (!form1040Data?.address?.state) {
      errors.push({
        field: 'address.state',
        message: 'State is required',
        severity: 'error',
      });
    }
    if (!form1040Data?.address?.zipCode) {
      errors.push({
        field: 'address.zipCode',
        message: 'ZIP code is required',
        severity: 'error',
      });
    }

    // 5. Income validation (at least some income should be reported)
    const agi = federalReturn.adjustedGrossIncome ?? 0;
    const hasIncome =
      agi > 0 ||
      (form1040Data?.income?.wages && form1040Data.income.wages > 0) ||
      (form1040Data?.income?.interest && form1040Data.income.interest > 0) ||
      (form1040Data?.income?.dividends && form1040Data.income.dividends > 0);

    // The IRS rejects a return whose totals are all zero (rule F1040-065;
    // Publication 4012, Rev. 10-2026, "Top Reject Codes").
    if (this.everyTotalIsZero(federalReturn)) {
      errors.push({
        field: 'income',
        message:
          'Every total on this return is zero, and the IRS does not take a return like that by e-file. ' +
          'Check that all income and tax withheld is entered, then calculate the return again. ' +
          'If the zeros are right, file on paper.',
        severity: 'error',
      });
    } else if (!hasIncome) {
      errors.push({
        field: 'income',
        message: 'No income reported - verify this is correct',
        severity: 'warning',
      });
    }

    // 6. Business rule: AGI consistency check
    if (agi < 0 && !form1040Data?.hasBusinessLoss) {
      errors.push({
        field: 'adjustedGrossIncome',
        message: 'Negative AGI without business loss indication',
        severity: 'warning',
      });
    }

    // 7. Dependent validation
    if (form1040Data?.dependents && Array.isArray(form1040Data.dependents)) {
      form1040Data.dependents.forEach((dep: any, index: number) => {
        if (!dep.firstName) {
          errors.push({
            field: `dependents[${index}].firstName`,
            message: 'Dependent first name is required',
            severity: 'error',
          });
        }
        if (!dep.ssn) {
          errors.push({
            field: `dependents[${index}].ssn`,
            message: 'Dependent SSN is required',
            severity: 'error',
          });
        } else if (!this.isValidSSN(dep.ssn)) {
          errors.push({
            field: `dependents[${index}].ssn`,
            message: 'Invalid dependent SSN format',
            severity: 'error',
          });
        }
      });
    }

    // 8. Check if return was already transmitted
    if (
      federalReturn.efileStatus === 'transmitted' ||
      federalReturn.efileStatus === 'accepted'
    ) {
      errors.push({
        field: 'efileStatus',
        message: `Return already ${federalReturn.efileStatus} - cannot resubmit`,
        severity: 'error',
      });
    }

    return {
      isValid: errors.filter((e) => e.severity === 'error').length === 0,
      errors,
    };
  }

  /**
   * PLACEHOLDER: Generate Form 1040 XML for IRS e-filing
   *
   * Note: This is a simplified placeholder. Actual XML generation requires:
   * - Complete Form1040PersonalInfo structure with all required fields
   * - Complete TaxHouseholdInput with taxpayer, spouse, dependents
   * - Complete TaxCalculationResult from PolicyEngine
   *
   * For now, this service focuses on queue management workflow.
   * Full XML generation will be implemented when complete tax form data is available.
   */
  private async generateForm1040XML(
    federalReturn: FederalTaxReturn,
  ): Promise<string> {
    // Placeholder XML structure
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Form 1040 XML Placeholder -->
<Return xmlns="http://www.irs.gov/efile">
  <ReturnId>${federalReturn.id}</ReturnId>
  <TaxYear>${federalReturn.taxYear}</TaxYear>
  <FilingStatus>${federalReturn.filingStatus}</FilingStatus>
  <AGI>${federalReturn.adjustedGrossIncome ?? 0}</AGI>
  <TaxableIncome>${federalReturn.taxableIncome ?? 0}</TaxableIncome>
  <TotalTax>${federalReturn.totalTax ?? 0}</TotalTax>
  <RefundAmount>${federalReturn.refundAmount ?? 0}</RefundAmount>
  <Note>This is a placeholder XML. Full implementation requires complete form data structure.</Note>
</Return>`;

    return xml;
  }

  /**
   * PLACEHOLDER: Generate Maryland Form 502 XML for state e-filing
   *
   * Note: This is a simplified placeholder. Actual XML generation requires:
   * - Complete Form502PersonalInfo with county and Maryland residency info
   * - Complete Maryland-specific input data
   * - County-specific tax calculations
   *
   * For now, this service focuses on queue management workflow.
   * Full XML generation will be implemented when complete tax form data is available.
   */
  private async generateForm502XML(
    federalReturn: FederalTaxReturn,
    marylandReturn: MarylandTaxReturn,
  ): Promise<string> {
    // Placeholder XML structure
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Maryland Form 502 XML Placeholder -->
<MarylandReturn xmlns="http://www.marylandtaxes.gov/ifile">
  <ReturnId>${marylandReturn.id}</ReturnId>
  <FederalReturnId>${federalReturn.id}</FederalReturnId>
  <TaxYear>${federalReturn.taxYear}</TaxYear>
  <CountyCode>${marylandReturn.countyCode}</CountyCode>
  <MarylandAGI>${marylandReturn.marylandAGI ?? 0}</MarylandAGI>
  <MarylandTax>${marylandReturn.marylandTax ?? 0}</MarylandTax>
  <CountyTax>${marylandReturn.countyTax ?? 0}</CountyTax>
  <StateRefund>${marylandReturn.stateRefund ?? 0}</StateRefund>
  <Note>This is a placeholder XML. Full implementation requires complete form data structure.</Note>
</MarylandReturn>`;

    return xml;
  }

  /**
   * Validate SSN format (XXX-XX-XXXX)
   */
  private isValidSSN(ssn: string): boolean {
    if (!ssn) return false;
    const ssnPattern = /^\d{3}-\d{2}-\d{4}$/;
    return ssnPattern.test(ssn);
  }
}

// Export singleton instance
export const eFileQueueService = new EFileQueueService();
