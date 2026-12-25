/** Structural types for generated state tax-credit authority indexes. */
export const FY2026 = new Date('2025-10-01');
export interface StateAxiom {
  id: string;
  jurisdictionCode: string;
  programCode: string;
  ruleName: string;
  description: string;
  eligibilityDomain: string;
  ruleType: string;
  z3Logic: string;
  statutoryCitation: string;
  effectiveDate?: Date;
  taxYear?: number;
  tenantId?: string;
}
export interface StateAxiomSeed extends StateAxiom {}
export interface LiheapCcdfAxiom extends StateAxiom {
  effectiveDate: Date;
  tenantId: string;
}
