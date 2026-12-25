import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_MD_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_md_tax_eitc_agi_ceiling',
    jurisdictionCode: 'md',
    programCode: 'TAX_EITC',
    ruleName: 'Maryland EITC — Case-specific income limit (Md. Tax-Gen. § 10-704)',
    description:
      'Maryland EITC: adjusted gross income must not exceed the applicable Maryland ' +
      'income ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'Nonrefundable, refundable, and unmarried childless credits use their separate ' +
      'approved Maryland tax-year worksheet rates. ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'Md. Tax-Gen. § 10-704; IRC § 32(b)(2)(A)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
