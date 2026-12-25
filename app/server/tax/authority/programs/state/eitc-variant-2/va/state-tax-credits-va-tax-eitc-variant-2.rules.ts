import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_VA_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_va_tax_eitc_agi_ceiling',
    jurisdictionCode: 'va',
    programCode: 'TAX_EITC',
    ruleName:
      'Virginia EITC — Case-specific income limit (Va. Code § 58.1-339.8)',
    description:
      'Virginia EITC: adjusted gross income must not exceed the applicable Virginia ' +
      'income ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'TY2025 offers a 20% refundable or 20% nonrefundable federal EITC option under Schedule ADJ. ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'Va. Code § 58.1-339.8(D); IRC § 32(b)(2)(A)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
