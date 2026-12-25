import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_MD_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_md_tax_eitc_earned_income',
    jurisdictionCode: 'md',
    programCode: 'TAX_EITC',
    ruleName: 'Maryland EITC — Positive Earned Income (Md. Tax-Gen. § 10-704)',
    description:
      'Maryland Earned Income Credit has distinct nonrefundable, refundable, and unmarried ' +
      'childless worksheet rates resolved from the approved Maryland tax-year parameters. ' +
      'Filer must have at least $1 of earned income qualifying under IRC § 32 and must be ' +
      'eligible for the federal EITC. State credit computation follows Md. Tax-Gen. § 10-704; ' +
      'this rule anchors the independent state verification path. ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation: 'Md. Tax-Gen. § 10-704',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
