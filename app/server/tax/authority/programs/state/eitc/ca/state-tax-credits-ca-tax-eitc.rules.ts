import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_CA_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_ca_tax_eitc_earned_income',
    jurisdictionCode: 'ca',
    programCode: 'TAX_EITC',
    ruleName:
      'California CalEITC — Positive Earned Income (Cal. Rev. & Tax. Code § 17052)',
    description:
      'California Earned Income Tax Credit (CalEITC): filer must have at least $1 of ' +
      'California earned income — wages, salaries, tips, and net self-employment income. ' +
      'Earned income from investment, pensions, or annuities does not qualify. ' +
      'CalEITC has its own income ceilings independent of federal EITC (Cal. Rev. & Tax. Code § 17052(b)). ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'Cal. Rev. & Tax. Code § 17052',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
