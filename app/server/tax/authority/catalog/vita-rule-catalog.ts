export interface VitaRuleTypeDefinition {
  ruleType: string;
  ruleSet: string;
  label: string;
  authorityFamilies: string[];
  applicabilityFields: string[];
  description: string;
}

/**
 * VITA owns the tax vocabulary. Tax year is an applicability field, not the
 * identity of the rule set. This keeps filing, credit, deduction, validation,
 * and MeF constraints reviewable as separate rule families.
 */
export const VITA_RULE_CATALOG: readonly VitaRuleTypeDefinition[] = [
  {
    ruleType: 'federal_income_tax',
    ruleSet: 'federal_income_tax',
    label: 'Federal income tax',
    authorityFamilies: ['26 USC', 'IRS tax tables'],
    applicabilityFields: ['taxYear', 'filingStatus'],
    description:
      'Progressive federal tax brackets and taxable-income calculation.',
  },
  {
    ruleType: 'standard_deduction',
    ruleSet: 'standard_deduction',
    label: 'Standard deduction',
    authorityFamilies: ['26 USC §63', 'IRS revenue procedures'],
    applicabilityFields: ['taxYear', 'filingStatus'],
    description: 'Standard deduction amounts by filing status and tax year.',
  },
  {
    ruleType: 'self_employment_tax',
    ruleSet: 'self_employment_tax',
    label: 'Self-employment tax',
    authorityFamilies: ['26 USC §§1401–1402', 'IRS Publication 334'],
    applicabilityFields: ['taxYear', 'businessType'],
    description: 'Schedule C net-profit and self-employment-tax rules.',
  },
  {
    ruleType: 'earned_income_credit',
    ruleSet: 'earned_income_credit',
    label: 'Earned Income Tax Credit',
    authorityFamilies: ['26 USC §32', 'IRS Publication 596'],
    applicabilityFields: ['taxYear', 'filingStatus', 'qualifyingChildren'],
    description:
      'EITC eligibility, phase-ins, phase-outs, and maximum credits.',
  },
  {
    ruleType: 'child_tax_credit',
    ruleSet: 'child_tax_credit',
    label: 'Child Tax Credit',
    authorityFamilies: ['26 USC §24', 'IRS Publication 972'],
    applicabilityFields: ['taxYear', 'filingStatus', 'qualifyingChildren'],
    description: 'CTC and refundable additional child tax credit rules.',
  },
  {
    ruleType: 'education_credits',
    ruleSet: 'education_credits',
    label: 'Education credits',
    authorityFamilies: ['26 USC §25A', 'IRS Publication 970'],
    applicabilityFields: ['taxYear', 'studentCount', 'qualifiedExpenses'],
    description: 'American Opportunity and Lifetime Learning credit rules.',
  },
  {
    ruleType: 'maryland_income_tax',
    ruleSet: 'maryland_income_tax',
    label: 'Maryland income tax',
    authorityFamilies: ['Maryland Form 502 instructions'],
    applicabilityFields: ['taxYear', 'filingStatus', 'residencyMonths'],
    description: 'Maryland taxable-income and state tax-bracket rules.',
  },
  {
    ruleType: 'maryland_county_tax',
    ruleSet: 'maryland_county_tax',
    label: 'Maryland county tax',
    authorityFamilies: ['Maryland Comptroller county tax rates'],
    applicabilityFields: ['taxYear', 'marylandCounty', 'residencyMonths'],
    description: 'County surtax rates and local residency applicability.',
  },
  {
    ruleType: 'maryland_credits',
    ruleSet: 'maryland_credits',
    label: 'Maryland credits',
    authorityFamilies: ['Maryland Form 502 instructions'],
    applicabilityFields: ['taxYear', 'marylandResidentMonths', 'creditType'],
    description: 'Maryland EITC, CTC, and other state credit rules.',
  },
  {
    ruleType: 'filing_eligibility',
    ruleSet: 'filing_eligibility',
    label: 'Filing eligibility',
    authorityFamilies: ['IRS Publication 17', 'VITA scope guidance'],
    applicabilityFields: ['taxYear', 'filingStatus', 'incomeTypes'],
    description:
      'Rules that determine whether a return is within the VITA service scope.',
  },
  {
    ruleType: 'return_validation',
    ruleSet: 'return_validation',
    label: 'Return validation',
    authorityFamilies: ['IRS MeF business rules', 'VITA quality review'],
    applicabilityFields: ['taxYear', 'form', 'filingStatus'],
    description: 'Cross-field validation before review or transmission.',
  },
  {
    ruleType: 'mef_business_rules',
    ruleSet: 'mef_business_rules',
    label: 'MeF business rules',
    authorityFamilies: ['IRS MeF schemas and business rules'],
    applicabilityFields: ['taxYear', 'form', 'schemaVersion'],
    description:
      'Transmission-time constraints and e-file rejection prevention.',
  },
];

export function isVitaRuleType(value: string): boolean {
  return VITA_RULE_CATALOG.some((rule) => rule.ruleType === value);
}
