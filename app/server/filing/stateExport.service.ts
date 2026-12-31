/**
 * Direct File-style federal-to-state transfer payload generator (PA-40 and MD 502).
 *
 * Refuses Maryland TY2026 with 422 MANUAL_REVIEW_REQUIRED until the Comptroller
 * resolves the published 2026 resident booklet / standard deduction conflict.
 * Nothing here transmits to any state agency.
 */
import { and, eq } from 'drizzle-orm';
import {
  consentRecords,
  paTaxReturns,
  type FederalTaxReturn,
  type MarylandTaxReturn,
} from '@shared/schema';
import { eFileIsOpenFor } from '@shared/taxYears';
import { isNull, or } from 'drizzle-orm';
import { db } from '../platform/db';
import { storage } from '../intake/storage';
import { buildReturnDocumentData, record } from './returnDocumentData';
import { Form502XmlGenerator } from '../tax/form502XmlGenerator';
import type {
  Form502PersonalInfo,
  MarylandSpecificInput,
  MarylandTaxResult,
} from '../tax/form502Generator';
import { FormPA40XmlGenerator } from '../vita/pa40/formPA40XmlGenerator';
import type { FormPA40PersonalInfo } from '../vita/pa40/formPA40Generator';
import { paCalculationInputs, paEstimateRequestSchema } from '../vita/tools/paEstimate';

export type SupportedExportState = 'PA' | 'MD';

export interface DirectFileStateExport {
  formatVersion: 'direct-file-state-export-v1';
  state: SupportedExportState;
  taxYear: number;
  federalReturnId: string;
  filingStatus: string | null;
  federalSummary: {
    adjustedGrossIncomeCents: number;
    taxableIncomeCents: number;
    earnedIncomeCreditCents: number;
    childTaxCreditCents: number;
    federalWithholdingCents: number;
    refundAmountCents: number;
  };
  exportedFields: string[];
  stateXml: string;
  notices: string[];
}

export class StateExportError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'StateExportError';
    this.status = status;
    this.code = code;
  }
}

export async function hasActiveTaxpayerTransferConsent(
  returnId: string,
  tenantId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: consentRecords.id })
    .from(consentRecords)
    .where(
      and(
        eq(consentRecords.tenantId, tenantId),
        eq(consentRecords.returnId, returnId),
        isNull(consentRecords.revokedAt),
        or(
          eq(consentRecords.consentType, 'disclosure'),
          eq(consentRecords.consentType, 'use'),
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

function paWithholdingDollars(form1040Data: Record<string, unknown>): number {
  const docs = record(form1040Data.sourceDocuments);
  const w2s = Array.isArray(docs.w2s) ? docs.w2s : [];
  return Math.round(
    w2s.reduce((sum: number, item: unknown) => {
      const w2 = record(item);
      if (String(w2.stateCode ?? '').trim().toUpperCase() !== 'PA') return sum;
      const amt = Number(w2.stateWithholding ?? 0);
      return sum + (Number.isFinite(amt) && amt > 0 ? amt : 0);
    }, 0),
  );
}

export async function buildDirectFileStateExportFromData(
  ret: FederalTaxReturn,
  state: SupportedExportState,
  deps: {
    marylandReturn?: MarylandTaxReturn | null;
    paInputOverride?: unknown;
  } = {},
): Promise<DirectFileStateExport> {
  if (!ret.form1040Data || typeof ret.form1040Data !== 'object') {
    throw new StateExportError(
      422,
      'RETURN_NOT_READY',
      'Complete the federal return data before generating a state export.',
    );
  }

  const form1040Data = record(ret.form1040Data);
  const docData = buildReturnDocumentData(ret, deps.marylandReturn ?? undefined);
  const federalSummary = {
    adjustedGrossIncomeCents: Math.round(docData.taxResult.adjustedGrossIncome),
    taxableIncomeCents: Math.round(docData.taxResult.taxableIncome),
    earnedIncomeCreditCents: Math.round(docData.taxResult.eitc),
    childTaxCreditCents: Math.round(docData.taxResult.childTaxCredit),
    federalWithholdingCents: Math.round(docData.taxResult.federalWithholding),
    refundAmountCents: Math.round(docData.taxResult.refund),
  };

  if (state === 'MD') {
    if (ret.taxYear === 2026) {
      throw new StateExportError(
        422,
        'MANUAL_REVIEW_REQUIRED',
        'Maryland 2026 export is paused until the Comptroller publishes the final 2026 resident booklet and standard deduction.',
      );
    }

    const mdPersonalInfo: Form502PersonalInfo = docData.mdPersonalInfo ?? {
      ...docData.personalInfo,
      county: String(record(form1040Data.address).county || ''),
      marylandResident: true,
      dependents: docData.personalInfo.dependents?.map(
        ({ firstName, lastName, ssn, relationship }) => ({
          firstName,
          lastName,
          ssn,
          relationship,
        }),
      ),
    };

    const draftMdResult: MarylandTaxResult = {
      federalAGI: docData.taxResult.adjustedGrossIncome,
      marylandAdditions: 0,
      marylandSubtractions: 0,
      marylandAGI: docData.taxResult.adjustedGrossIncome,
      marylandStandardDeduction: 0,
      marylandItemizedDeduction: 0,
      marylandDeduction: 0,
      marylandTaxableIncome: docData.taxResult.taxableIncome,
      marylandStateTax: 0,
      countyTax: 0,
      totalMarylandTax: 0,
      marylandEITC: 0,
      povertyLevelCredit: 0,
      propertyTaxCredit: 0,
      rentersTaxCredit: 0,
      totalMarylandCredits: 0,
      taxAfterCredits: 0,
      marylandWithholding: 0,
      marylandRefund: 0,
      countyRate: 0,
      effectiveMarylandRate: 0,
    };

    const mdInput: MarylandSpecificInput = docData.mdInput ?? {
      stateTaxRefund: 0,
      socialSecurityBenefits: 0,
      railroadRetirement: 0,
      pensionIncome: 0,
      propertyTaxPaid: 0,
      rentPaid: 0,
      childcareExpenses: 0,
    };
    const mdResult: MarylandTaxResult = docData.mdInput
      ? { ...draftMdResult, ...(docData.mdInput as Partial<MarylandTaxResult>) }
      : draftMdResult;

    let stateXml: string;
    try {
      stateXml = await new Form502XmlGenerator().generateForm502XML(
        mdPersonalInfo,
        docData.taxInput,
        docData.taxResult,
        mdResult,
        mdInput,
        { taxYear: ret.taxYear },
      );
    } catch (err) {
      throw new StateExportError(
        422,
        'MD_EXPORT_INCOMPLETE',
        err instanceof Error ? err.message : 'Maryland return data is incomplete.',
      );
    }

    return {
      formatVersion: 'direct-file-state-export-v1',
      state: 'MD',
      taxYear: ret.taxYear,
      federalReturnId: ret.id,
      filingStatus: ret.filingStatus ?? null,
      federalSummary,
      exportedFields: [
        'federalSummary.adjustedGrossIncomeCents',
        'federalSummary.taxableIncomeCents',
        'federalSummary.earnedIncomeCreditCents',
        'federalSummary.childTaxCreditCents',
        'federalSummary.federalWithholdingCents',
        'federalSummary.refundAmountCents',
        'stateXml.Form502',
      ],
      stateXml,
      notices: [
        'Draft state-transfer package only. This app cannot send returns to Maryland yet.',
      ],
    };
  }

  // Pennsylvania PA-40
  if (!eFileIsOpenFor(ret.taxYear)) {
    throw new StateExportError(
      422,
      'STATE_EXPORT_NOT_OPEN_FOR_TAX_YEAR',
      `Pennsylvania PA-40 export is not open for ${ret.taxYear} yet.`,
    );
  }

  const compDollars = Math.max(
    0,
    Math.round(
      ((docData.taxInput.w2Income?.taxpayerWages ?? 0) +
        (docData.taxInput.w2Income?.spouseWages ?? 0)) /
        100,
    ),
  );
  const intDollars = Math.max(0, Math.round((docData.taxInput.interestIncome ?? 0) / 100));
  const rawPaInput = deps.paInputOverride ?? {
    taxYear: ret.taxYear,
    compensationIncome: compDollars,
    interestIncome: intDollars,
    paWithholding: paWithholdingDollars(form1040Data),
    paResidentCredit: 0,
    federalEarnedIncomeCredit: Math.max(0, Math.round(docData.taxResult.eitc / 100)),
    taxForgiveness: {
      eligibilityIncomeDollars: compDollars + intDollars,
      filingCategory:
        ret.filingStatus === 'married_joint' || ret.filingStatus === 'married_separate'
          ? 'married'
          : 'unmarried_separated_deceased',
      dependentChildren: Math.min(9, docData.taxInput.dependents?.length ?? 0),
    },
  };

  const parsedPa = paEstimateRequestSchema.safeParse(rawPaInput);
  if (!parsedPa.success) {
    throw new StateExportError(
      422,
      'PA_EXPORT_INCOMPLETE',
      'Pennsylvania figures are incomplete for state export.',
    );
  }
  const calc = paCalculationInputs(parsedPa.data);
  const personalInfo: FormPA40PersonalInfo = {
    ...docData.personalInfo,
    philadelphiaResident: Boolean(parsedPa.data.philadelphia?.resident),
    dependents: docData.personalInfo.dependents?.map(
      ({ firstName, lastName, ssn, relationship }) => ({
        firstName,
        lastName,
        ssn,
        relationship,
      }),
    ),
  };
  const paTaxResult = {
    ...calc.result.pennsylvania,
    ...(calc.result.philadelphia ? { phillyWageTax: calc.result.philadelphia } : {}),
  };

  let stateXml: string;
  try {
    stateXml = await new FormPA40XmlGenerator().generateFormPA40XML(
      personalInfo,
      docData.taxInput,
      calc.federalStub,
      paTaxResult,
      calc.paInput,
      { taxYear: ret.taxYear },
    );
  } catch (err) {
    throw new StateExportError(
      422,
      'PA_EXPORT_INCOMPLETE',
      err instanceof Error ? err.message : 'Pennsylvania return data is incomplete.',
    );
  }

  return {
    formatVersion: 'direct-file-state-export-v1',
    state: 'PA',
    taxYear: ret.taxYear,
    federalReturnId: ret.id,
    filingStatus: ret.filingStatus ?? null,
    federalSummary,
    exportedFields: [
      'federalSummary.adjustedGrossIncomeCents',
      'federalSummary.taxableIncomeCents',
      'federalSummary.earnedIncomeCreditCents',
      'federalSummary.childTaxCreditCents',
      'federalSummary.federalWithholdingCents',
      'federalSummary.refundAmountCents',
      'stateXml.PA40',
    ],
    stateXml,
    notices: [
      'Draft state-transfer package only. This app cannot send returns to Pennsylvania yet.',
    ],
  };
}

export async function buildDirectFileStateExport(
  ret: FederalTaxReturn,
  state: SupportedExportState,
): Promise<DirectFileStateExport> {
  if (state === 'MD') {
    const marylandReturn = await storage.getMarylandTaxReturnByFederalId(ret.id);
    return buildDirectFileStateExportFromData(ret, state, { marylandReturn });
  }
  const [paRow] = await db
    .select()
    .from(paTaxReturns)
    .where(
      and(
        eq(paTaxReturns.tenantId, ret.tenantId),
        eq(paTaxReturns.federalReturnId, ret.id),
      ),
    )
    .limit(1);
  return buildDirectFileStateExportFromData(ret, state, {
    paInputOverride: paRow?.paInput,
  });
}
