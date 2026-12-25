import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_NM_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_nm_tax_eitc_earned_income',
    jurisdictionCode: 'nm',
    programCode: 'TAX_EITC',
    ruleName: 'New Mexico EITC — Positive Earned Income (NMSA § 7-2-18.15)',
    description:
      'New Mexico Earned Income Tax Credit: 25% of the federal EITC amount, fully refundable. ' +
      'Filer must have at least $1 of qualifying earned income under IRC § 32 and must be ' +
      'eligible for the federal EITC. Refundable portion paid as a credit against NM personal ' +
      'income tax with excess refunded (NMSA § 7-2-18.15(B)). ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'NMSA § 7-2-18.15',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
