import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_IN_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_in_tax_eitc_earned_income',
    jurisdictionCode: 'in',
    programCode: 'TAX_EITC',
    ruleName: 'Indiana EITC — Positive Earned Income (IC 6-3.1-21-6)',
    description:
      'Indiana TY2025 Earned Income Tax Credit: 10% of the federal EITC amount, refundable. ' +
      'Filer must have at least $1 of qualifying earned income under IRC § 32 and must be ' +
      'eligible for the federal EITC. The 2025 Schedule IN-EIC line A-3 applies 10%; ' +
      'IC 6-3.1-21-6(c) provides for refund of excess credit. ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'IC 6-3.1-21-6',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
