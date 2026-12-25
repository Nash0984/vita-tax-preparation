import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_PA_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_pa_tax_eitc_earned_income',
    jurisdictionCode: 'pa',
    programCode: 'TAX_EITC',
    ruleName: 'Pennsylvania Working Pennsylvanians Tax Credit — Positive Earned Income',
    description:
      'Pennsylvania TY2025 Working Pennsylvanians Tax Credit: 10% of federal EITC, refundable. ' +
      'Filer must have at least $1 of qualifying earned income under IRC § 32 and must be ' +
      'eligible for the federal EITC. The state credit may be paid even when no PA income tax is owed. ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'Pennsylvania Department of Revenue, Working Pennsylvanians Tax Credit, TY2025',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
