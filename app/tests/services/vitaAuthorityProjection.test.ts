import { describe, expect, it } from 'vitest';
import {
  VITA_RAC_RULES,
  VITA_RULE_CITATIONS,
  VITA_Z3_RULES,
  STATE_TAX_CREDIT_AXIOMS,
} from '../../server/tax/authority';

describe('VITA authority projection', () => {
  it('keeps certification rules and citations product-local', () => {
    expect(VITA_Z3_RULES).toHaveLength(5);
    expect(VITA_RAC_RULES).toHaveLength(VITA_Z3_RULES.length);
    for (const rule of VITA_Z3_RULES) {
      expect(VITA_RULE_CITATIONS[rule.ruleId]).toEqual(rule.cfr_citation);
      expect(rule.effectiveDate ?? null).toBeNull();
    }
    expect(STATE_TAX_CREDIT_AXIOMS.length).toBeGreaterThan(0);
    expect(
      new Set(
        STATE_TAX_CREDIT_AXIOMS.map(
          (rule) => `${rule.programCode}:${rule.jurisdictionCode}`,
        ),
      ).size,
    ).toBeGreaterThan(1);
  });
});

describe('jurisdiction EITC rules', () => {
  // The income ceiling is the case's federal EITC limit for its tax year,
  // filing status and qualifying-child count, bound at evaluation time.
  it('checks income below the case-specific federal EITC limit', () => {
    const ceilingRules = STATE_TAX_CREDIT_AXIOMS.filter(
      (rule) =>
        rule.z3Logic.includes('adjustedGrossIncome') &&
        rule.z3Logic.includes('federaleitcincomelimitcents'),
    );
    expect(ceilingRules.map((rule) => rule.jurisdictionCode)).toContain('oh');
    ceilingRules.forEach((rule) => {
      expect(rule.z3Logic).toContain(
        '(assert (< adjustedGrossIncome federaleitcincomelimitcents))',
      );
    });
  });

  // R.C. 5747.71 (codes.ohio.gov, read 2026-10-23): 30% of federal EITC,
  // nonrefundable, limited to Ohio tax.
  it('includes the Ohio 30% nonrefundable EITC rules', () => {
    const ohioRules = STATE_TAX_CREDIT_AXIOMS.filter(
      (rule) => rule.jurisdictionCode === 'oh',
    );
    expect(ohioRules.map((rule) => rule.id).sort()).toEqual([
      'fr_state_oh_tax_eitc_agi_ceiling',
      'fr_state_oh_tax_eitc_earned_income',
    ]);
    ohioRules.forEach((rule) => {
      expect(rule.statutoryCitation).toContain('R.C. 5747.71');
      expect(rule.description).toContain('30% of');
      expect(rule.description).toContain('nonrefundable');
    });
  });
});
