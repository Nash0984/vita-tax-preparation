import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_NM_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_nm_tax_eitc_agi_ceiling',
    jurisdictionCode: 'nm',
    programCode: 'TAX_EITC',
    ruleName:
      'New Mexico EITC — Case-specific income limit (NMSA § 7-2-18.15)',
    description:
      'New Mexico EITC: adjusted gross income must not exceed the applicable NM income ' +
      'ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'Credit is 25% of federal EITC amount and is fully refundable. ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'NMSA § 7-2-18.15(B); IRC § 32(b)(2)(A)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
