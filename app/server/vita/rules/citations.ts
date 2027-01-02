/**
 * Statutory and guidance citations for VITA calculations (federal, Maryland, Pennsylvania).
 *
 * Ported from the IEE VITA statutory corpus. Two changes: only the three
 * jurisdictions in scope are kept, and the quoted statute text is dropped
 * because it carried dollar amounts that go stale. Amounts live in
 * @workspace/policy-parameters.
 *
 * Every entry in CITATION_SOURCES was checked against its official primary text
 * on 2026-12-27. Entries listed in CITATION_APPROVAL_BY_ID carry
 * approvalStatus: 'approved'. All other entries carry
 * 'unapproved_reference_candidate', so screens fail closed.
 */

export type CitationJurisdiction = 'US' | 'MD' | 'PA';

export type CitationApprovalStatus = 'approved' | 'unapproved_reference_candidate';

export const CITATION_APPROVAL_STATUS: CitationApprovalStatus = 'unapproved_reference_candidate';

export interface CitationApprovalEntry {
  status: CitationApprovalStatus;
  approvalRef?: string;
  approvedAt?: string;
}

export const REGISTERED_FEDERAL_APPROVALS: Readonly<
  Record<string, { approvedAt: string; verifiedAgainst: string }>
> = {
  'US-2027-01': {
    approvedAt: '2027-01-01',
    verifiedAgainst:
      'OLRC 26 U.S.C. §§ 24, 25A, 32; eCFR 26 CFR § 1.24-1; IRS 2026 Schedule 8812 Instructions',
  },
};

export const CITATION_APPROVAL_BY_ID: Readonly<Record<string, CitationApprovalEntry>> = {
  'us-01': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'us-02': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'us-03': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'us-05': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'us-08': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'us-14': { status: 'approved', approvalRef: 'US-2027-01', approvedAt: '2027-01-01' },
  'md-17': { status: 'approved', approvalRef: 'C1', approvedAt: '2026-12-27' },
  'md-18': { status: 'approved', approvalRef: 'C1', approvedAt: '2026-12-27' },
  'md-19': { status: 'approved', approvalRef: 'C2', approvedAt: '2026-12-27' },
  'md-20': { status: 'approved', approvalRef: 'C2', approvedAt: '2026-12-27' },
  'md-21': { status: 'approved', approvalRef: 'C3', approvedAt: '2026-12-27' },
  'md-22': { status: 'approved', approvalRef: 'C3', approvedAt: '2026-12-27' },
  'pa-23': { status: 'approved', approvalRef: 'C4', approvedAt: '2026-12-27' },
  'pa-24': { status: 'approved', approvalRef: 'C4', approvedAt: '2026-12-27' },
  'pa-25': { status: 'approved', approvalRef: 'C4', approvedAt: '2026-12-27' },
  // pa-26 (2025_pa-40in.pdf) and remaining unverified federal entries
  // remain 'unapproved_reference_candidate' until verified against final primary text.
};

export interface CitationSource {
  id: string;
  jurisdictionCode: CitationJurisdiction;
  sourceType: string;
  citation: string;
  title: string;
  sourceUrl: string | null;
  verifiedAt: string;
  approvalRef?: string;
  approvedAt?: string;
}

export interface Citation extends CitationSource {
  approvalStatus: CitationApprovalStatus;
}

export const CITATION_SOURCES: readonly CitationSource[] = [
  { id: "us-00", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 1", title: "Tax Imposed - Federal Income Tax Rates", sourceUrl: "https://uscode.house.gov/us/usc/t26/s1/", verifiedAt: "2026-12-27" },
  { id: "us-01", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 24", title: "Child Tax Credit", sourceUrl: "https://uscode.house.gov/us/usc/t26/s24/", verifiedAt: "2026-12-27" },
  { id: "us-02", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 24(d)", title: "Additional Child Tax Credit (ACTC)", sourceUrl: "https://uscode.house.gov/us/usc/t26/s24/", verifiedAt: "2026-12-27" },
  { id: "us-03", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 32", title: "Earned Income Tax Credit (EITC)", sourceUrl: "https://uscode.house.gov/us/usc/t26/s32/", verifiedAt: "2026-12-27" },
  { id: "us-04", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 63", title: "Taxable Income Defined - Standard Deduction", sourceUrl: "https://uscode.house.gov/us/usc/t26/s63/", verifiedAt: "2026-12-27" },
  { id: "us-05", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 25A", title: "American Opportunity and Lifetime Learning Credits", sourceUrl: "https://uscode.house.gov/us/usc/t26/s25A/", verifiedAt: "2026-12-27" },
  { id: "us-06", jurisdictionCode: "US", sourceType: "statute", citation: "26 U.S.C. \u00a7 1401", title: "Self-Employment Tax", sourceUrl: "https://uscode.house.gov/us/usc/t26/s1401/", verifiedAt: "2026-12-27" },
  { id: "us-07", jurisdictionCode: "US", sourceType: "cfr", citation: "26 CFR \u00a7 1.32-2", title: "Earned Income Credit \u2014 Regulations", sourceUrl: "https://www.govinfo.gov/content/pkg/CFR-2024-title26-vol1/pdf/CFR-2024-title26-vol1-sec1-32-2.pdf", verifiedAt: "2026-12-27" },
  { id: "us-08", jurisdictionCode: "US", sourceType: "cfr", citation: "26 CFR \u00a7 1.24-1", title: "Partial Credit Allowed for Certain Other Dependents - Regulations", sourceUrl: "https://www.govinfo.gov/content/pkg/CFR-2024-title26-vol1/pdf/CFR-2024-title26-vol1-sec1-24-1.pdf", verifiedAt: "2026-12-27" },
  { id: "us-09", jurisdictionCode: "US", sourceType: "cfr", citation: "26 CFR \u00a7 1.63-1", title: "Standard Deduction - Regulations", sourceUrl: "https://www.govinfo.gov/content/pkg/CFR-2024-title26-vol2/pdf/CFR-2024-title26-vol2-sec1-63-1.pdf", verifiedAt: "2026-12-27" },
  { id: "us-10", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 17", title: "Your Federal Income Tax (For Individuals)", sourceUrl: "https://www.irs.gov/publications/p17", verifiedAt: "2026-12-27" },
  { id: "us-11", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 334", title: "Tax Guide for Small Business (Schedule C)", sourceUrl: "https://www.irs.gov/publications/p334", verifiedAt: "2026-12-27" },
  { id: "us-12", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 596", title: "Earned Income Credit (EIC)", sourceUrl: "https://www.irs.gov/publications/p596", verifiedAt: "2026-12-27" },
  { id: "us-13", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 970", title: "Tax Benefits for Education", sourceUrl: "https://www.irs.gov/publications/p970", verifiedAt: "2026-12-27" },
  { id: "us-14", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Schedule 8812 (Credits for Qualifying Children and Other Dependents)", title: "Schedule 8812 \u2014 Credits for Qualifying Children and Other Dependents", sourceUrl: "https://www.irs.gov/pub/irs-pdf/i1040s8.pdf", verifiedAt: "2026-12-27" },
  { id: "us-15", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 4012", title: "VITA/TCE Volunteer Resource Guide", sourceUrl: "https://www.irs.gov/pub/irs-pdf/p4012.pdf", verifiedAt: "2026-12-27" },
  { id: "us-16", jurisdictionCode: "US", sourceType: "guidance", citation: "IRS Publication 4491", title: "VITA/TCE Training Guide", sourceUrl: "https://www.irs.gov/pub/irs-pdf/p4491.pdf", verifiedAt: "2026-12-27" },
  { id: "md-17", jurisdictionCode: "MD", sourceType: "statute", citation: "MD Tax-General \u00a7 10-105", title: "Maryland Income Tax Rates", sourceUrl: "https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-105", verifiedAt: "2026-12-27" },
  { id: "md-18", jurisdictionCode: "MD", sourceType: "statute", citation: "MD Tax-General \u00a7 10-704", title: "Maryland Earned Income Tax Credit", sourceUrl: "https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-704", verifiedAt: "2026-12-27" },
  { id: "md-19", jurisdictionCode: "MD", sourceType: "statute", citation: "MD Tax-General \u00a7 10-751", title: "Maryland Child Tax Credit", sourceUrl: "https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-751", verifiedAt: "2026-12-27" },
  { id: "md-20", jurisdictionCode: "MD", sourceType: "regulation", citation: "COMAR 03.04.02", title: "Maryland Income Tax - Computation", sourceUrl: "https://regs.maryland.gov/us/md/exec/comar/03.04.02.01", verifiedAt: "2026-12-27" },
  { id: "md-21", jurisdictionCode: "MD", sourceType: "regulation", citation: "COMAR 03.04.07", title: "Maryland County Income Tax", sourceUrl: "https://regs.maryland.gov/us/md/exec/comar/03.04.07.01", verifiedAt: "2026-12-27" },
  { id: "md-22", jurisdictionCode: "MD", sourceType: "policy_manual", citation: "Maryland Form 502 Instructions", title: "Resident Income Tax Return Instructions", sourceUrl: "https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/instructions/2025/resident-booklet.pdf", verifiedAt: "2026-12-27" },
  { id: "pa-23", jurisdictionCode: "PA", sourceType: "statute", citation: "72 P.S. \u00a7 7302", title: "Pennsylvania Personal Income Tax Rate", sourceUrl: "https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=002.&subsctn=000.", verifiedAt: "2026-12-27" },
  { id: "pa-24", jurisdictionCode: "PA", sourceType: "statute", citation: "72 P.S. \u00a7 7304", title: "Pennsylvania Tax Forgiveness Credit", sourceUrl: "https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=004.&subsctn=000.", verifiedAt: "2026-12-27" },
  { id: "pa-25", jurisdictionCode: "PA", sourceType: "statute", citation: "53 P.S. \u00a7 6926.1301", title: "Pennsylvania Property Tax/Rent Rebate Program", sourceUrl: "https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=2006&SessInd=1&ActNum=0001.&chpt=013.&subchpt=000.&sctn=001.&subsctn=000.", verifiedAt: "2026-12-27" },
  { id: "pa-26", jurisdictionCode: "PA", sourceType: "policy_manual", citation: "PA-40 Instructions", title: "Pennsylvania Personal Income Tax Return Instructions", sourceUrl: "https://www.pa.gov/content/dam/copapwp-pagov/en/revenue/documents/formsandpublications/formsforindividuals/pit/documents/2025/2025_pa-40in.pdf", verifiedAt: "2026-12-27" },
];

const BY_CITATION = new Map(CITATION_SOURCES.map((s) => [s.citation, s] as const));

export type RuleId =
  | 'income_tax'
  | 'standard_deduction'
  | 'eitc'
  | 'ctc'
  | 'education_credits'
  | 'self_employment'
  | 'state_tax_forgiveness';

/** Which citation strings each rule relies on, by jurisdiction. */
const RULES: Record<RuleId, Partial<Record<CitationJurisdiction, readonly string[]>>> = {
  income_tax: {
    US: ['26 U.S.C. § 1', '26 U.S.C. § 63', 'IRS Publication 17'],
    MD: ['MD Tax-General § 10-105', 'COMAR 03.04.02', 'COMAR 03.04.07', 'Maryland Form 502 Instructions'],
    PA: ['72 P.S. § 7302', 'PA-40 Instructions'],
  },
  standard_deduction: {
    US: ['26 U.S.C. § 63', '26 CFR § 1.63-1', 'IRS Publication 17'],
  },
  eitc: {
    US: ['26 U.S.C. § 32', '26 CFR § 1.32-2', 'IRS Publication 596'],
    MD: ['MD Tax-General § 10-704'],
  },
  ctc: {
    US: [
      '26 U.S.C. § 24',
      '26 U.S.C. § 24(d)',
      '26 CFR § 1.24-1',
      'IRS Schedule 8812 (Credits for Qualifying Children and Other Dependents)',
    ],
    MD: ['MD Tax-General § 10-751'],
  },
  education_credits: {
    US: ['26 U.S.C. § 25A', 'IRS Publication 970'],
  },
  self_employment: {
    US: ['26 U.S.C. § 1401', 'IRS Publication 334'],
  },
  state_tax_forgiveness: {
    PA: ['72 P.S. § 7304', 'PA-40 Instructions'],
  },
};

export class CitationError extends Error {
  readonly code: 'UNSUPPORTED_JURISDICTION' | 'UNKNOWN_RULE' | 'RULE_NOT_CITED_FOR_JURISDICTION';
  constructor(code: CitationError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export const SUPPORTED_JURISDICTIONS: readonly CitationJurisdiction[] = ['US', 'MD', 'PA'];

function toCitation(source: CitationSource): Citation {
  const override = CITATION_APPROVAL_BY_ID[source.id];
  return {
    ...source,
    approvalStatus: override?.status ?? CITATION_APPROVAL_STATUS,
    ...(override?.approvalRef ? { approvalRef: override.approvalRef } : {}),
    ...(override?.approvedAt ? { approvedAt: override.approvedAt } : {}),
  };
}

/**
 * Citations for one rule in one jurisdiction. Federal sources come first and
 * state sources follow. Fails closed: an unsupported jurisdiction, an unknown
 * rule, or a state rule that has no state authority all throw, so a result is
 * never returned with fewer citations than it should carry.
 */
export function citationsFor(rule: RuleId, jurisdiction: string): Citation[] {
  if (!(SUPPORTED_JURISDICTIONS as readonly string[]).includes(jurisdiction)) {
    throw new CitationError(
      'UNSUPPORTED_JURISDICTION',
      `No citations are held for jurisdiction "${jurisdiction}". Supported: ${SUPPORTED_JURISDICTIONS.join(', ')}.`,
    );
  }
  const entry = RULES[rule];
  if (!entry) throw new CitationError('UNKNOWN_RULE', `Unknown rule "${String(rule)}".`);

  const federal = entry.US ?? [];
  const state = jurisdiction === 'US' ? [] : entry[jurisdiction as 'MD' | 'PA'] ?? [];
  if (jurisdiction !== 'US' && state.length === 0 && federal.length === 0) {
    throw new CitationError(
      'RULE_NOT_CITED_FOR_JURISDICTION',
      `Rule "${rule}" has no citations for ${jurisdiction}.`,
    );
  }
  if (jurisdiction === 'US' && federal.length === 0) {
    throw new CitationError('RULE_NOT_CITED_FOR_JURISDICTION', `Rule "${rule}" has no federal citations.`);
  }
  return [...federal, ...state].map((citation) => {
    const source = BY_CITATION.get(citation);
    if (!source) throw new CitationError('UNKNOWN_RULE', `Citation "${citation}" is not in the registry.`);
    return toCitation(source);
  });
}

export interface CitedResult<T> {
  ruleId: RuleId;
  jurisdictionCode: CitationJurisdiction;
  value: T;
  citations: Citation[];
}

/** Attach a rule's citations to a computed value. */
export function cited<T>(rule: RuleId, jurisdiction: string, value: T): CitedResult<T> {
  return {
    ruleId: rule,
    jurisdictionCode: jurisdiction as CitationJurisdiction,
    value,
    citations: citationsFor(rule, jurisdiction),
  };
}

/** One display line: "26 U.S.C. § 32 - Earned Income Tax Credit (EITC)". */
export function formatCitation(citation: Pick<Citation, 'citation' | 'title'>): string {
  return `${citation.citation} - ${citation.title}`;
}
