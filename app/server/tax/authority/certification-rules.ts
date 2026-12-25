/** VITA-local governed certification rule projection; publication input, not a runtime seed. */

/** Pure VITA certification policy source data. */

import { VITA_RULE_CITATIONS } from './citations/vita-rule-citations';

export interface Z3RuleRow {
  ruleId: string;
  programCode: string;
  axiomSmtlib: string;
  description: string;
  cfr_citation: string;
  isCritical: boolean;
}

export const VITA_Z3_RULES: Z3RuleRow[] = [
  {
    ruleId: 'TAX_VITA_001',
    programCode: 'VITA',
    axiomSmtlib: `
(declare-const cert_tier_level Int)
(declare-const required_tier_level Int)
(assert (>= cert_tier_level required_tier_level))
(assert (>= cert_tier_level 1))
; basic=1, advanced=2, military=3, international=3, hsa=4, puerto_rico=4, foreign_student=4
`.trim(),
    description:
      'VITA preparer certification tier must meet or exceed the minimum tier required for the return type. IRS Pub 1084 §4.1; IRC § 6695(b).',
    cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_001'],
    isCritical: true,
  },
  {
    ruleId: 'TAX_VITA_002',
    programCode: 'VITA',
    axiomSmtlib: `
(declare-const is_quality_reviewer Bool)
(declare-const cert_tier_level Int)
; Quality reviewer must hold advanced (level>=2) or higher certification per IRS Pub 5101 §3
(assert (=> is_quality_reviewer (>= cert_tier_level 2)))
`.trim(),
    description:
      'Quality reviewers at VITA sites must hold Advanced certification or higher. IRS Pub 5101 §3.',
    cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_002'],
    isCritical: true,
  },
  {
    ruleId: 'TAX_VITA_003',
    programCode: 'VITA',
    axiomSmtlib: `
(declare-const has_hsa_contributions Bool)
(declare-const cert_is_hsa Bool)
(declare-const cert_tier_level Int)
; Returns with HSA/MSA contributions require HSA cert tier (level 4) per IRS Pub 969
(assert (=> has_hsa_contributions (or cert_is_hsa (>= cert_tier_level 4))))
`.trim(),
    description:
      'Returns with HSA or Archer MSA contributions (Form 8889) require HSA certification tier. IRS Pub 969; IRS Pub 1084 §4.3.',
    cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_003'],
    isCritical: true,
  },
  {
    ruleId: 'TAX_VITA_004',
    programCode: 'VITA',
    axiomSmtlib: `
(declare-const is_puerto_rico_return Bool)
(declare-const cert_is_puerto_rico Bool)
(declare-const cert_tier_level Int)
; Puerto Rico returns require puerto_rico cert tier (level 4) per IRS Pub 570
(assert (=> is_puerto_rico_return (or cert_is_puerto_rico (>= cert_tier_level 4))))
`.trim(),
    description:
      'Returns for taxpayers with Puerto Rico source income require Puerto Rico certification. IRS Pub 570.',
    cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_004'],
    isCritical: true,
  },
  {
    ruleId: 'TAX_VITA_005',
    programCode: 'VITA',
    axiomSmtlib: `
(declare-const is_foreign_student Bool)
(declare-const cert_is_foreign_student Bool)
(declare-const cert_tier_level Int)
; Foreign student / nonresident alien returns require foreign_student cert per IRS Pub 519
(assert (=> is_foreign_student (or cert_is_foreign_student (>= cert_tier_level 4))))
`.trim(),
    description:
      'Returns for nonresident aliens and foreign students (Form 1040-NR) require Foreign Student certification. IRS Pub 519.',
    cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_005'],
    isCritical: true,
  },
];

/**
 * RAC-compatible projection. The certification seed uses a legacy row shape
 * because it writes directly to formal_rules. Keep that persistence shape
 * intact, but expose a pure source projection for the typed registry.
 *
 * These rows intentionally have no effective date or external locator yet.
 * The registry therefore keeps them blocked until the IRS source revision and
 * effective period are independently reconciled.
 */
export const VITA_RAC_RULES = VITA_Z3_RULES.map((rule) => ({
  id: rule.ruleId,
  jurisdictionCode: 'us',
  programCode: rule.programCode,
  ruleName: rule.ruleId,
  description: rule.description,
  eligibilityDomain: 'tax',
  ruleType: 'certification_requirement',
  z3Logic: rule.axiomSmtlib,
  statutoryCitation: rule.cfr_citation,
  effectiveDate: null,
  payload: {
    isCritical: rule.isCritical,
  },
}));
