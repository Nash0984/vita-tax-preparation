import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_VA_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_va_tax_eitc_earned_income',
    jurisdictionCode: 'va',
    programCode: 'TAX_EITC',
    ruleName: 'Virginia EITC — Positive Earned Income (Va. Code § 58.1-339.8)',
    description:
      'Virginia TY2025 earned income credit offers a 20% refundable or 20% nonrefundable federal EITC option. ' +
      'Filer must have at least $1 of qualifying earned income under IRC § 32 and must be ' +
      'eligible for the federal EITC. The taxpayer chooses the permitted option benefiting them most ' +
      'under the 2025 Schedule ADJ; only the nonrefundable option is liability-capped. ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'Va. Code § 58.1-339.8',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
