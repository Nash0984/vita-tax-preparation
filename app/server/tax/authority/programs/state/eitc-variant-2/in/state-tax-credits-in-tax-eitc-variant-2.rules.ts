import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_IN_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_in_tax_eitc_agi_ceiling',
    jurisdictionCode: 'in',
    programCode: 'TAX_EITC',
    ruleName:
      'Indiana EITC — Case-specific income limit (IC 6-3.1-21-6)',
    description:
      'Indiana EITC: adjusted gross income must not exceed the applicable IN income ' +
      'ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'The TY2025 credit is 10% of federal EITC and refundable under IC 6-3.1-21-6(c). ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'IC 6-3.1-21-6(a); IRC § 32(b)(2)(A)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
