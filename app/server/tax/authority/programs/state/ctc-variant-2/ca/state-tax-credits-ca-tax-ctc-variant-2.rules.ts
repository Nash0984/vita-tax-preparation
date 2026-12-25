import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_CA_TAX_CTC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_ca_tax_ctc_yctc_agi_ceiling',
    jurisdictionCode: 'ca',
    programCode: 'TAX_CTC',
    ruleName: 'California Young Child Tax Credit — Tax-year income limit (Cal. Rev. & Tax. Code § 17052.1)',
    description:
      'California Young Child Tax Credit: income must be below the tax-year YCTC limit ' +
      'from California policy parameters. The credit amount is resolved from approved ' +
      'tax-year calculation parameters.',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (> numberOfQualifyingChildrenUnder6 0))',
      '(assert (< adjustedGrossIncome yctcincomelimitcents))',
      '(assert (< earnedIncome yctcincomelimitcents))',
    ].join('\n'),
    statutoryCitation:
      'Cal. Rev. & Tax. Code § 17052.1; Cal. Rev. & Tax. Code § 17052(b)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
