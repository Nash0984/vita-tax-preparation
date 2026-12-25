import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_DC_TAX_EITC_RULES: StateAxiom[] = [
  {
    id: 'fr_state_dc_tax_eitc_earned_income',
    jurisdictionCode: 'dc',
    programCode: 'TAX_EITC',
    ruleName: 'DC EITC — Positive Earned Income (D.C. Code § 47-1806.04)',
    description:
      'District of Columbia TY2025 qualifying-child Earned Income Tax Credit: 100% of the federal EITC amount, ' +
      'fully refundable. Filer must have at least $1 of qualifying earned income under ' +
      'IRC § 32 and must be eligible for the federal EITC. Credit is computed as a ' +
      'percentage of the federally determined credit. ' +
      'Filers without a qualifying child use the separate DC D-40 worksheet. ' +
      'D.C. Code § 47-1806.04(f)(1), (f)(3)(A) set the rate; the codified (f)(1) text says 85%. ' +
      'The TY2025 100% rate comes from D.C. Act 26-214 (emergency) and D.C. Act 26-217 ' +
      '(temporary, enacted 2025-12-20). Pub. L. 119-78 (2026-02-18) disapproved Act 26-217; ' +
      'OTR still publishes 100% for TY2025 (DC EITC page and FAQs; 2025 D-40 booklet, read 2026-10-23). ' +
      'Variable: earnedIncome (cents integer, lowercased from EarnedIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: '(assert (> earnedIncome 0))',
    statutoryCitation:
      'D.C. Code § 47-1806.04(f); D.C. Act 26-214; D.C. Act 26-217; Pub. L. 119-78',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
