import type { StateAxiom } from '../../rule-types';
import { JURISDICTION_EITC_TAX_YEAR } from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_OH_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_oh_tax_eitc_earned_income',
    jurisdictionCode: 'oh',
    programCode: 'TAX_EITC',
    ruleName: 'Ohio EITC — Positive Earned Income (R.C. 5747.71)',
    description:
      'Ohio Earned Income Tax Credit: 30% of the federal EITC, nonrefundable. The credit ' +
      'cannot exceed the Ohio income tax due under R.C. 5747.02 after the nonrefundable ' +
      'credits that come before it in the R.C. 5747.98 order (R.C. 5747.71, effective ' +
      '2019-07-03, codes.ohio.gov read 2026-10-23). Filer must be an eligible individual ' +
      'under IRC § 32 with at least $1 of qualifying earned income. ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'R.C. 5747.71; R.C. 5747.98',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
