import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_OH_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_oh_tax_eitc_agi_ceiling',
    jurisdictionCode: 'oh',
    programCode: 'TAX_EITC',
    ruleName:
      'Ohio EITC — Case-specific income limit (R.C. 5747.71)',
    description:
      'Ohio EITC: the credit follows the federal EITC, so adjusted gross income must be less ' +
      'than the federal EITC income limit (IRC § 32(a)(2), (b)). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'Credit is 30% of federal EITC, nonrefundable, limited to the Ohio tax after earlier ' +
      'nonrefundable credits (R.C. 5747.71; order in R.C. 5747.98). ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'R.C. 5747.71; IRC § 32(a)(2), (b)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
