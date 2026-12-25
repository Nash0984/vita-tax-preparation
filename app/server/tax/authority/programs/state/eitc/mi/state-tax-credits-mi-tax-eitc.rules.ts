import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_MI_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_mi_tax_eitc_earned_income',
    jurisdictionCode: 'mi',
    programCode: 'TAX_EITC',
    ruleName: 'Michigan EITC — Positive Earned Income (MCL § 206.272)',
    description:
      'Michigan Earned Income Tax Credit: 30% of the federal EITC amount, fully refundable ' +
      '(raised from 6% to 30% by Public Act 4 of 2023, effective TY2022). ' +
      'Filer must have at least $1 of qualifying earned income under IRC § 32 and must be ' +
      'eligible for the federal EITC. Credit is computed as a percentage of the federally ' +
      'determined EITC (MCL § 206.272(1)). ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'MCL § 206.272; 2023 PA 4',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
