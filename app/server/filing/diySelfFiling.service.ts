/**
 * DIY self-filing helpers shared between diyFiling.routes.ts, consent.routes.ts,
 * and consentSignature.service.ts.
 *
 * A return enters DIY mode only when created through POST /api/diy/returns from
 * an unassigned intake session marked `metadata.filingMode === 'diy'`. VITA
 * staff-prepared returns never satisfy `isDiyReturn(ret)` and continue through
 * every Pub 5838 / Form 8879 / separation-of-duties gate unchanged.
 */
import { and, eq } from 'drizzle-orm';
import { diySelfSelectPins, type FederalTaxReturn } from '@shared/schema';
import { isUsStateCode } from '@shared/usStates';
import { db } from '../platform/db';
import {
  vitaTaxRulesEngine,
  type VITATaxInput,
} from '../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { calculateAndStore2026Return } from './calculate2026Return';
import { form1040ReturnFacts } from './form1040ReturnFacts';
import { figuresToStoreFor2025, TAX_YEAR_2025 } from './taxYear2025Return';
import { TAX_YEAR_2026 } from './taxYear2026Return';
import { record } from './returnDocumentData';
import { storage } from '../intake/storage';

export function isDiyReturn(
  ret: Pick<FederalTaxReturn, 'form1040Data'> | null | undefined,
): boolean {
  if (!ret?.form1040Data || typeof ret.form1040Data !== 'object') return false;
  return (ret.form1040Data as { filingMode?: unknown }).filingMode === 'diy';
}

export async function getDiySelfSelectPinStatus(
  returnId: string,
  tenantId: string,
  ret: Pick<FederalTaxReturn, 'filingStatus'>,
  documentHash: string | null,
): Promise<{
  taxpayerSigned: boolean;
  spouseRequired: boolean;
  spouseSigned: boolean;
  complete: boolean;
}> {
  const spouseRequired = ret.filingStatus === 'married_joint';
  const rows = await db
    .select({
      signerRole: diySelfSelectPins.signerRole,
      documentHash: diySelfSelectPins.documentHash,
    })
    .from(diySelfSelectPins)
    .where(
      and(
        eq(diySelfSelectPins.tenantId, tenantId),
        eq(diySelfSelectPins.returnId, returnId),
      ),
    );
  const matches = (role: 'taxpayer' | 'spouse') =>
    Boolean(documentHash) &&
    rows.some((row) => row.signerRole === role && row.documentHash === documentHash);
  const taxpayerSigned = matches('taxpayer');
  const spouseSigned = spouseRequired ? matches('spouse') : true;
  return {
    taxpayerSigned,
    spouseRequired,
    spouseSigned,
    complete: taxpayerSigned && spouseSigned,
  };
}

/**
 * Shared calculation routine used by DIY self-filing returns so TY2025 and TY2026
 * returns compute the exact same Form 1040 lines as VITA staff returns.
 */
export async function calculateAndStoreDiyReturn(ret: FederalTaxReturn) {
  const data = record(ret.form1040Data);
  const state = String(data.address?.state ?? '').trim().toUpperCase();
  if (state !== '' && !isUsStateCode(state)) {
    const err = new Error(
      `The address state "${state.slice(0, 40)}" is not a 2-letter state code.`,
    ) as Error & { code?: string; status?: number };
    err.code = 'STATE_NOT_RECOGNIZED';
    err.status = 422;
    throw err;
  }
  if (ret.taxYear === TAX_YEAR_2026) {
    return calculateAndStore2026Return(ret);
  }
  const county = state === 'MD' ? String(data.address?.county ?? '').trim() : '';
  if (state === 'MD' && !county) {
    const err = new Error(
      'A Maryland address needs its county before Maryland tax can be calculated.',
    ) as Error & { code?: string; status?: number };
    err.code = 'MARYLAND_COUNTY_REQUIRED';
    err.status = 422;
    throw err;
  }
  const facts = form1040ReturnFacts(ret, TAX_YEAR_2025);
  const input: VITATaxInput = {
    ...facts,
    marylandCounty: county,
    marylandResidentMonths: Number(data.marylandResidentMonths ?? 12),
  };
  const calc = county
    ? {
        ...(await vitaTaxRulesEngine.calculateTax(input)),
        stateSupport: 'maryland' as const,
      }
    : await (async () => {
        const { marylandCounty: _county, marylandResidentMonths: _months, ...fedInput } = input;
        const federalTax = await vitaTaxRulesEngine.calculateFederalOnly(fedInput);
        return {
          federalTax,
          totalRefund: federalTax.totalFederalTax < 0 ? Math.abs(federalTax.totalFederalTax) : 0,
          stateSupport: 'federal_only' as const,
        };
      })();
  const { form1040 } = calc.federalTax;
  const figures2025 =
    form1040?.taxYear === TAX_YEAR_2025 ? figuresToStoreFor2025(form1040) : null;
  await storage.updateFederalTaxReturn(
    ret.id,
    figures2025
      ? {
          ...figures2025.columns,
          form1040Data: {
            ...data,
            filingMode: 'diy',
            form1040For2025: figures2025.stored,
          },
        }
      : {
          adjustedGrossIncome: calc.federalTax.adjustedGrossIncome,
          taxableIncome: calc.federalTax.taxableIncome,
          totalTax: calc.federalTax.totalFederalTax,
          refundAmount: calc.totalRefund,
        },
  );
  return calc;
}
