import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_CA_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_ca_tax_eitc_agi_ceiling',
    jurisdictionCode: 'ca',
    programCode: 'TAX_EITC',
    ruleName: 'California CalEITC — Case-specific income limit (Cal. Rev. & Tax. Code § 17052(b))',
    description:
      'California earned income and adjusted gross income must be below the California ' +
      'CalEITC income limit selected for the case tax year and qualifying-child count. ' +
      'The limit is bound from California tax-year policy parameters. Fully refundable ' +
      '(Cal. Rev. & Tax. Code § 17052(h)).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome stateeitcincomelimitcents))',
      '(assert (< earnedIncome stateeitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation:
      'Cal. Rev. & Tax. Code § 17052(b); Cal. Rev. & Tax. Code § 17052(h)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
