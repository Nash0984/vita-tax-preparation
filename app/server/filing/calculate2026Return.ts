/**
 * Figures a stored 2026 return and keeps the result. The preparer's calculate step and the
 * client's answers both come here, so the figures always follow the answers on file.
 */
import type { FederalTaxReturn } from '@shared/schema';
import { storage } from '../intake/storage';
import { vitaTaxRulesEngine } from '../tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { refundedCreditAnswerFor } from './clientAnswers';
import { voidFilingApprovals } from './consentSignature.service';
import { record } from './returnDocumentData';
import { form1040ReturnFacts } from './form1040ReturnFacts';
import { figuresToStoreFor2026, TAX_YEAR_2026 } from './taxYear2026Return';

export async function calculateAndStore2026Return(ret: FederalTaxReturn) {
  const refundedCreditAnswer = await refundedCreditAnswerFor(ret);
  const federalTax = await vitaTaxRulesEngine.calculateFederalOnly({
    ...form1040ReturnFacts(ret, TAX_YEAR_2026),
    refundedCreditAnswer,
  });
  if (federalTax.form1040?.taxYear !== TAX_YEAR_2026) throw new Error('The 2026 calculation returned no form lines.');
  const { stored, columns } = figuresToStoreFor2026(federalTax.form1040);
  await storage.updateFederalTaxReturn(ret.id, {
    ...columns,
    form1040Data: { ...record(ret.form1040Data), form1040For2026: stored },
  });
  // New totals change the filing; the earlier review copy, review and signatures lapse.
  await voidFilingApprovals(ret.id, ret.tenantId);
  return { figures: stored, stateSupport: 'federal_only' as const };
}
