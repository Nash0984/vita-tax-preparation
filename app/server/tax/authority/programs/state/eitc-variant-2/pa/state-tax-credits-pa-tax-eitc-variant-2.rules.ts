import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_PA_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_pa_tax_eitc_agi_ceiling',
    jurisdictionCode: 'pa',
    programCode: 'TAX_EITC',
    ruleName:
      'Pennsylvania Working Pennsylvanians Tax Credit — Case-specific income limit',
    description:
      'Pennsylvania EITC: adjusted gross income must not exceed the applicable PA ' +
      'income ceiling, which follows the federal EITC limits per IRC § 32(b)(2)(A). ' +
      'The federal limit is selected for this case tax year, filing status, and qualifying-child count. ' +
      'The TY2025 Working Pennsylvanians Tax Credit is 10% of federal EITC and refundable. ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      '(assert (< earnedIncome federaleitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'Pennsylvania Department of Revenue, Working Pennsylvanians Tax Credit, TY2025; IRC § 32',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
