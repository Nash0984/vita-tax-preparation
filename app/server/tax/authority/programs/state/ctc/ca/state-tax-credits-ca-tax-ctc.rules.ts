import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_CA_TAX_CTC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_ca_tax_ctc_yctc_qualifying_child',
    jurisdictionCode: 'ca',
    programCode: 'TAX_CTC',
    ruleName:
      'California Young Child Tax Credit — Qualifying young child required (Cal. Rev. & Tax. Code § 17052.1)',
    description:
      'California Young Child Tax Credit: requires at least one qualifying child under age six ' +
      'and the California tax-year income limit. The amount is resolved from approved ' +
      'California tax-year parameters. This state credit is separate from federal CTC rules.',
    eligibilityDomain: 'eligibility',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (> numberOfQualifyingChildrenUnder6 0))',
      '(assert (< adjustedGrossIncome yctcincomelimitcents))',
      '(assert (< earnedIncome yctcincomelimitcents))',
    ].join('\n'),
    statutoryCitation: 'Cal. Rev. & Tax. Code § 17052.1',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
