import type { StateAxiom } from '../../rule-types';
import {
  JURISDICTION_EITC_TAX_YEAR,
} from '../../jurisdiction-eitc-tables';

export const STATE_TAX_CREDITS_DC_TAX_EITC_VARIANT_2_RULES: StateAxiom[] = [
  {
    id: 'fr_state_dc_tax_eitc_agi_ceiling',
    jurisdictionCode: 'dc',
    programCode: 'TAX_EITC',
    ruleName:
      'DC EITC — Case-specific income limit (D.C. Code § 47-1806.04)',
    description:
      'District of Columbia EITC: adjusted gross income must not exceed the applicable ' +
      'DC income ceiling for its tax year, filing status, and qualifying-child category. ' +
      'Childless filers use the separate DC worksheet; a federal childless limit is not a substitute. ' +
      'The TY2025 qualifying-child credit is 100% of federal EITC and refundable. ' +
      'D.C. Code § 47-1806.04(f)(1), (f)(3)(A) set the rate; the codified (f)(1) text says 85%. ' +
      'The TY2025 100% rate comes from D.C. Act 26-214 (emergency) and D.C. Act 26-217 ' +
      '(temporary, enacted 2025-12-20). Pub. L. 119-78 (2026-02-18) disapproved Act 26-217; ' +
      'OTR still publishes 100% for TY2025 (DC EITC page and FAQs; 2025 D-40 booklet, read 2026-10-23). ' +
      'Variable: adjustedGrossIncome (cents integer, lowercased from AdjustedGrossIncome predicate).',
    eligibilityDomain: 'income',
    ruleType: 'eligibility_test',
    z3Logic: [
      '(assert (< adjustedGrossIncome stateeitcincomelimitcents))',
      '(assert (< earnedIncome stateeitcincomelimitcents))',
    ].join('\n'),
    statutoryCitation:
      'D.C. Code § 47-1806.04(f); D.C. Act 26-214; D.C. Act 26-217; Pub. L. 119-78; IRC § 32(b)(2)(A)',
    taxYear: JURISDICTION_EITC_TAX_YEAR,
  },
];
