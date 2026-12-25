import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_MI_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_mi_tax_eitc_agi_ceiling',
    jurisdictionCode: 'mi',
    programCode: 'TAX_EITC',
    ruleName:
      'Michigan EITC — Case-specific income limit (MCL § 206.272)',
    description:
      'Michigan EITC: adjusted gross income must not exceed the applicable MI income ' +
      'ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'Credit is 30% of federal EITC amount and is fully refundable (2023 PA 4). ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'MCL § 206.272(1); IRC § 32(b)(2)(A); 2023 PA 4',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
