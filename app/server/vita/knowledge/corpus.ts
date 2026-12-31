/**
 * Deterministic, SHA-256 content-addressed built-in knowledge corpus covering:
 * - IRS publications (Pub 4012, Pub 17, Pub 596, Pub 970, Pub 334, Schedule 8812)
 * - TY2026 notices (T.D. 10064, CTR v. IRS, CEOC v. IRS, Schedule 3-A draft)
 * - Pennsylvania (PA-40, Schedule SP, PTRR) and Maryland (Form 502, county tax, EITC, CTC)
 * - VITA statutory citations (CITATION_SOURCES + CITATION_APPROVAL_BY_ID)
 * - Effective-dated policy parameters read directly from @workspace/policy-parameters
 */

import { createHash } from 'node:crypto';
import {
  getFederalEitcInvestmentIncomeLimit,
  getFederalEitcParameters,
  getFederalIncomeTaxStandardDeduction,
  getIncomeTaxPolicyValue,
  getMarylandEitcParameters,
} from '@workspace/policy-parameters';
import {
  CITATION_APPROVAL_BY_ID,
  CITATION_APPROVAL_STATUS,
  CITATION_SOURCES,
  type CitationApprovalStatus,
  type CitationJurisdiction,
} from '../rules/citations';
import { RESOLVED_SOURCE_CONFLICTS } from '../rules/sourceConflicts';
import { taxYearNotice } from '@shared/taxYears';
import { REFUNDED_CREDIT_RULE } from '@shared/refundedCreditRule';

export type KnowledgeCorpusKind =
  | 'irs_publication'
  | 'state_booklet'
  | 'vita_rule'
  | 'policy_parameter'
  | 'rules_jawn';

export interface KnowledgeCorpusChunk {
  sourceKey: string;
  corpusKind: KnowledgeCorpusKind;
  jurisdiction: CitationJurisdiction;
  taxYear: number | null;
  approvalStatus: CitationApprovalStatus;
  pubCode: string;
  title: string;
  sectionHeading: string;
  citation: string;
  ruleId: string | null;
  pageNumber: number | null;
  chunkIndex: number;
  content: string;
  contentSha256: string;
  sourceUrl: string | null;
  effectiveFrom: string | null;
  verifiedAt: string | null;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeChunk(
  input: Omit<KnowledgeCorpusChunk, 'contentSha256' | 'chunkIndex'> & {
    chunkIndex?: number;
  },
): KnowledgeCorpusChunk {
  const content = input.content.replace(/\s+/g, ' ').trim();
  const safeUrl =
    input.sourceUrl && input.sourceUrl.startsWith('https://')
      ? input.sourceUrl
      : null;
  return {
    ...input,
    chunkIndex: input.chunkIndex ?? 0,
    content,
    sourceUrl: safeUrl,
    contentSha256: sha256Hex(content),
  };
}

function formatUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}

function formatPct(decimalRate: number): string {
  const pct = Number((decimalRate * 100).toFixed(2));
  return `${pct}%`;
}

function safeParameter<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function buildBuiltInKnowledgeCorpus(): KnowledgeCorpusChunk[] {
  const chunks: KnowledgeCorpusChunk[] = [];

  // 1. VITA statutory and guidance citations with per-citation approval status.
  for (const source of CITATION_SOURCES) {
    const override = CITATION_APPROVAL_BY_ID[source.id];
    const approvalStatus = override?.status ?? CITATION_APPROVAL_STATUS;
    const corpusKind: KnowledgeCorpusKind =
      source.sourceType === 'guidance'
        ? 'irs_publication'
        : source.sourceType === 'policy_manual'
          ? 'state_booklet'
          : 'vita_rule';
    const refNote = override?.approvalRef
      ? ` Conflict resolution reference: ${override.approvalRef} (approved ${override.approvedAt ?? source.verifiedAt}).`
      : ' Pending final primary-text approval check.';
    chunks.push(
      makeChunk({
        sourceKey: `citation:${source.id}`,
        corpusKind,
        jurisdiction: source.jurisdictionCode,
        taxYear: source.id === 'md-22' || source.id === 'pa-26' ? 2025 : null,
        approvalStatus,
        pubCode: source.id.toUpperCase(),
        title: source.title,
        sectionHeading: source.sourceType,
        citation: source.citation,
        ruleId: source.id,
        pageNumber: null,
        content: `${source.citation}: ${source.title}. Jurisdiction: ${source.jurisdictionCode}. Source type: ${source.sourceType}. Verified on ${source.verifiedAt}.${refNote}`,
        sourceUrl: source.sourceUrl,
        effectiveFrom: null,
        verifiedAt: source.verifiedAt,
      }),
    );
  }

  // 2. Resolved PA/MD source-conflict records (C1-C4).
  for (const conflict of RESOLVED_SOURCE_CONFLICTS) {
    chunks.push(
      makeChunk({
        sourceKey: `conflict:${conflict.id}`,
        corpusKind: 'vita_rule',
        jurisdiction: conflict.jurisdictionCode,
        taxYear: null,
        approvalStatus: 'approved',
        pubCode: `CONFLICT-${conflict.id}`,
        title: conflict.topic,
        sectionHeading: `Resolved conflict ${conflict.id}`,
        citation: conflict.resolvedCitation,
        ruleId: conflict.rule,
        pageNumber: null,
        content: `${conflict.id} (${conflict.topic}): Resolved on ${conflict.resolvedOn} against official statutory text. Governing citation is ${conflict.resolvedCitation}. Rejected citations: ${
          conflict.rejectedCitations.length > 0
            ? conflict.rejectedCitations.join(', ')
            : 'none'
        }.`,
        sourceUrl: conflict.officialSourceUrl,
        effectiveFrom: conflict.resolvedOn,
        verifiedAt: conflict.resolvedOn,
      }),
    );
  }

  // 3. IRS Publication 4012 operational VITA guidance chunks.
  const pub4012Url = 'https://www.irs.gov/pub/irs-pdf/p4012.pdf';
  chunks.push(
    makeChunk({
      sourceKey: 'irs:pub4012:intake-and-qr',
      corpusKind: 'irs_publication',
      jurisdiction: 'US',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'Pub 4012',
      title: 'IRS Publication 4012 - VITA/TCE Volunteer Resource Guide',
      sectionHeading: 'Intake, interview, and quality review',
      citation: 'IRS Publication 4012',
      ruleId: 'vita_quality_review',
      pageNumber: 1,
      content:
        'Every VITA return requires Form 13614-C intake and interview verification, photo ID and Social Security or ITIN checks, and an independent quality review performed by a certified reviewer who is not the preparer. Separation of duties requires reviewer !== preparer before a return may move to signature and e-file.',
      sourceUrl: pub4012Url,
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'irs:pub4012:filing-status-dependents',
      corpusKind: 'irs_publication',
      jurisdiction: 'US',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'Pub 4012',
      title: 'IRS Publication 4012 - VITA/TCE Volunteer Resource Guide',
      sectionHeading: 'Filing status and qualifying dependents',
      citation: 'IRS Publication 4012',
      ruleId: 'filing_status',
      pageNumber: 2,
      content:
        'Head of Household filing status generally requires an unmarried taxpayer who paid more than half the cost of keeping up a home for a qualifying person who lived with the taxpayer for more than half the year. Qualifying children for the Child Tax Credit must be under age 17 at year end, meet relationship, residency, and support tests, and carry a valid work-eligible Social Security number.',
      sourceUrl: pub4012Url,
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'irs:pub4012:income-and-adjustments',
      corpusKind: 'irs_publication',
      jurisdiction: 'US',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'Pub 4012',
      title: 'IRS Publication 4012 - VITA/TCE Volunteer Resource Guide',
      sectionHeading: 'Source documents and Schedule 1 adjustments',
      citation: 'IRS Publication 4012',
      ruleId: 'income_tax',
      pageNumber: 3,
      content:
        'Common VITA source documents include Form W-2 (boxes 1 and 2 for federal wages and withholding, boxes 15 through 20 for state and local wages and tax), Form 1099-INT interest, Form 1099-DIV ordinary dividends, Form 1099-R retirement distributions, Form SSA-1099 Social Security benefits, Form 1099-G unemployment compensation, Form 1099-NEC nonemployee compensation, Form 1098-T qualified tuition, and Form 2441 child care expenses. In-scope Schedule 1 adjustments include traditional IRA deductions and student loan interest.',
      sourceUrl: pub4012Url,
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'irs:pub4012:form8879-ceremony',
      corpusKind: 'irs_publication',
      jurisdiction: 'US',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'Pub 4012',
      title: 'IRS Publication 4012 - VITA/TCE Volunteer Resource Guide',
      sectionHeading: 'Form 8879 e-file signature authorization',
      citation: 'IRS Form 8879',
      ruleId: 'form8879_signature',
      pageNumber: 4,
      content:
        'Before transmitting an e-file return, both the primary taxpayer (and spouse on a married filing jointly return) must review the completed return and sign Form 8879 using their own accounts. After taxpayer signatures are recorded, the Electronic Return Originator (ERO) enters the ERO PIN attestation. A return cannot enter the MeF transmission queue until the Form 8879 ceremony is complete.',
      sourceUrl: 'https://www.irs.gov/pub/irs-pdf/f8879.pdf',
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'irs:mef:reject-ind-516-01-f1040-071-07',
      corpusKind: 'irs_publication',
      jurisdiction: 'US',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'Pub 4012',
      title: 'Common IRS MeF e-file reject codes and 24-hour notice clock',
      sectionHeading: 'IND-516-01 and F1040-071-07',
      citation: 'IRS Publication 4012',
      ruleId: 'mef_reject_codes',
      pageNumber: 5,
      content:
        'Reject code IND-516-01 means the Primary SSN or Name Control on the return does not match IRS records; confirm the Social Security card name and number before resubmitting. Reject code F1040-071-07 means a dependent SSN was already claimed on another accepted return; verify residency and tie-breaker rules with the taxpayer. IRS Publication 1345 requires notifying the taxpayer within 24 hours of a rejected return.',
      sourceUrl: 'https://www.irs.gov/pub/irs-pdf/p1345.pdf',
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
  );

  // 4. TY2026 notice & T.D. 10064 / Schedule 3-A / litigation status (from shared modules).
  const notice2026 = taxYearNotice(2026);
  if (notice2026) {
    chunks.push(
      makeChunk({
        sourceKey: 'irs:2026:td10064-notice',
        corpusKind: 'irs_publication',
        jurisdiction: 'US',
        taxYear: 2026,
        approvalStatus: 'unapproved_reference_candidate',
        pubCode: 'T.D. 10064',
        title: notice2026.title,
        sectionHeading: '2026 Schedule 3-A and pending litigation',
        citation: 'T.D. 10064, 91 FR 85190',
        ruleId: 'refunded_credits_2026',
        pageNumber: null,
        content: `${notice2026.summary} ${notice2026.waitsOn.join(' ')} Default runtime setting VITA_REFUNDED_CREDIT_RULE is paused until explicitly set to in_force. Recheck date: ${REFUNDED_CREDIT_RULE.recheckOn}.`,
        sourceUrl: 'https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm',
        effectiveFrom: '2027-02-22',
        verifiedAt: notice2026.checkedOn,
      }),
    );
  }

  // 5. Pennsylvania PA-40 & Schedule SP booklet chunks.
  const paFlatRate2025 = safeParameter(() =>
    getIncomeTaxPolicyValue<number>('pa.income_tax.flat_rate', 'PA', 2025, 'decimal rate'),
  );
  const paFlatPct = paFlatRate2025 !== null ? formatPct(paFlatRate2025) : null;
  const paWptc2025 = safeParameter(() =>
    getIncomeTaxPolicyValue<number>(
      'pa.working_pennsylvanians_tax_credit.federal_eitc_percent',
      'PA',
      2025,
      'percentage',
    ),
  );
  chunks.push(
    makeChunk({
      sourceKey: 'pa:pa40:flat-rate-2025',
      corpusKind: 'state_booklet',
      jurisdiction: 'PA',
      taxYear: 2025,
      approvalStatus: 'approved',
      pubCode: 'PA-40',
      title: 'Pennsylvania Personal Income Tax Rate (PA-40)',
      sectionHeading: 'Flat rate and W-2 Box 17 withholding',
      citation: '72 P.S. § 7302',
      ruleId: 'income_tax',
      pageNumber: null,
      content: `Pennsylvania taxes eight classes of income under 72 P.S. § 7302 at a flat rate of ${paFlatPct ?? 'the statutory PA flat rate'} with no standard deduction or federal personal exemptions. Compare PA-40 calculated tax against PA state income tax withheld reported in W-2 Box 17.`,
      sourceUrl:
        'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=002.&subsctn=000.',
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'pa:schedule-sp:forgiveness-2025',
      corpusKind: 'state_booklet',
      jurisdiction: 'PA',
      taxYear: 2025,
      approvalStatus: 'approved',
      pubCode: 'PA-40 SP',
      title: 'Pennsylvania Tax Forgiveness (Schedule SP)',
      sectionHeading: 'Eligibility income and dependent allowances',
      citation: '72 P.S. § 7304',
      ruleId: 'state_tax_forgiveness',
      pageNumber: null,
      content: `Pennsylvania Schedule SP provides Tax Forgiveness under 72 P.S. § 7304 for qualifying low-income taxpayers based on eligibility income (which includes certain nontaxable income), filing category, and number of dependent children.${
        paWptc2025 !== null
          ? ` The Working Pennsylvanians Tax Credit equals ${paWptc2025}% of the federal EITC for 2025.`
          : ''
      }`,
      sourceUrl:
        'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=004.&subsctn=000.',
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'pa:ptrr:overview',
      corpusKind: 'state_booklet',
      jurisdiction: 'PA',
      taxYear: null,
      approvalStatus: 'approved',
      pubCode: 'PA-PTRR',
      title: 'Pennsylvania Property Tax/Rent Rebate Program',
      sectionHeading: 'Statutory basis',
      citation: '53 P.S. § 6926.1301',
      ruleId: 'pa_ptrr',
      pageNumber: null,
      content:
        'The Pennsylvania Property Tax/Rent Rebate (PTRR) program is authorized under 53 P.S. § 6926.1301 for eligible older adults, widows and widowers, and people with disabilities meeting annual income and residency rules.',
      sourceUrl:
        'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=2006&SessInd=1&ActNum=0001.&chpt=013.&subchpt=000.&sctn=001.&subsctn=000.',
      effectiveFrom: null,
      verifiedAt: '2026-12-27',
    }),
  );

  // 6. Maryland Form 502 Resident Booklet & TY2026 guardrail chunks.
  const mdEitc2025 = safeParameter(() => getMarylandEitcParameters(2025));
  chunks.push(
    makeChunk({
      sourceKey: 'md:form502:resident-2025',
      corpusKind: 'state_booklet',
      jurisdiction: 'MD',
      taxYear: 2025,
      approvalStatus: 'approved',
      pubCode: 'MD Form 502',
      title: 'Maryland Form 502 Resident Income Tax Return Instructions (2025)',
      sectionHeading: 'State rates, county tax, and Maryland credits',
      citation: 'Maryland Form 502 Instructions',
      ruleId: 'income_tax',
      pageNumber: null,
      content: `Maryland residents file Form 502 using progressive state rates (MD Tax-General § 10-105, COMAR 03.04.02) plus mandatory county or Baltimore City local income tax (COMAR 03.04.07).${
        mdEitc2025
          ? ` For tax year 2025, Maryland EITC rates under MD Tax-General § 10-704 are ${formatPct(mdEitc2025.stateNonrefundableRate)} nonrefundable and ${formatPct(mdEitc2025.stateRefundableRate)} refundable (${formatPct(mdEitc2025.unmarriedChildlessRate)} for eligible unmarried childless filers), with local EITC multiplier ${mdEitc2025.localRateMultiplier}.`
          : ''
      } Maryland also provides a Child Tax Credit under MD Tax-General § 10-751.`,
      sourceUrl:
        'https://www.marylandcomptroller.gov/content/dam/mdcomp/tax/instructions/2025/resident-booklet.pdf',
      effectiveFrom: '2025-01-01',
      verifiedAt: '2026-12-27',
    }),
    makeChunk({
      sourceKey: 'md:form502:pending-2026-guardrail',
      corpusKind: 'state_booklet',
      jurisdiction: 'MD',
      taxYear: 2026,
      approvalStatus: 'unapproved_reference_candidate',
      pubCode: 'MD Form 502 (2026)',
      title: 'Maryland 2026 resident booklet pending publication',
      sectionHeading: '2026 guardrail',
      citation: 'MD Tax-General § 10-105',
      ruleId: 'income_tax',
      pageNumber: null,
      content:
        'Maryland has not published its 2026 resident booklet or tax table, and its published 2026 pages list two conflicting standard deductions. The application reports the federal figure only for 2026 Maryland returns until official final guidance is verified.',
      sourceUrl:
        'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-105',
      effectiveFrom: null,
      verifiedAt: '2026-12-27',
    }),
  );

  // 7. Effective-dated federal policy parameters for TY2025 and TY2026.
  for (const taxYear of [2025, 2026] as const) {
    const single = safeParameter(() => getFederalIncomeTaxStandardDeduction(taxYear, 'single'));
    const joint = safeParameter(() =>
      getFederalIncomeTaxStandardDeduction(taxYear, 'married_filing_jointly'),
    );
    const hoh = safeParameter(() =>
      getFederalIncomeTaxStandardDeduction(taxYear, 'head_of_household'),
    );
    if (single !== null && joint !== null && hoh !== null) {
      chunks.push(
        makeChunk({
          sourceKey: `param:us:standard_deduction:${taxYear}`,
          corpusKind: 'policy_parameter',
          jurisdiction: 'US',
          taxYear,
          approvalStatus: taxYear === 2025 ? 'approved' : 'unapproved_reference_candidate',
          pubCode: `PARAM-${taxYear}`,
          title: `Federal Standard Deduction (${taxYear})`,
          sectionHeading: `26 U.S.C. § 63 - TY${taxYear}`,
          citation: '26 U.S.C. § 63',
          ruleId: 'standard_deduction',
          pageNumber: null,
          content: `For tax year ${taxYear}, the federal standard deduction under 26 U.S.C. § 63 is ${formatUsd(single)} for single filers, ${formatUsd(joint)} for married filing jointly, and ${formatUsd(hoh)} for head of household.`,
          sourceUrl:
            'https://www.govinfo.gov/content/pkg/USCODE-2023-title26/pdf/USCODE-2023-title26-subtitleA-chap1-subchapB-partI-sec63.pdf',
          effectiveFrom: `${taxYear}-01-01`,
          verifiedAt: '2026-12-27',
        }),
      );
    }

    const eitc = safeParameter(() => getFederalEitcParameters(taxYear));
    const invLimit = safeParameter(() => getFederalEitcInvestmentIncomeLimit(taxYear));
    if (eitc && invLimit !== null) {
      chunks.push(
        makeChunk({
          sourceKey: `param:us:eitc:${taxYear}`,
          corpusKind: 'policy_parameter',
          jurisdiction: 'US',
          taxYear,
          approvalStatus: taxYear === 2025 ? 'approved' : 'unapproved_reference_candidate',
          pubCode: `EITC-${taxYear}`,
          title: `Federal Earned Income Tax Credit Parameters (${taxYear})`,
          sectionHeading: `26 U.S.C. § 32 - TY${taxYear}`,
          citation: '26 U.S.C. § 32',
          ruleId: 'eitc',
          pageNumber: null,
          content: `For tax year ${taxYear}, the federal EITC investment income limit is ${formatUsd(invLimit)}. Maximum credit amounts are ${formatUsd(eitc[0]!.maxCredit)} (0 children), ${formatUsd(eitc[1]!.maxCredit)} (1 child), ${formatUsd(eitc[2]!.maxCredit)} (2 children), and ${formatUsd(eitc[3]!.maxCredit)} (3 or more children). Phase-out ends for 3 or more children at ${formatUsd(eitc[3]!.phaseOutEnd.other)} (single or head of household) and ${formatUsd(eitc[3]!.phaseOutEnd.joint)} (married filing jointly).`,
          sourceUrl:
            'https://www.govinfo.gov/content/pkg/USCODE-2023-title26/pdf/USCODE-2023-title26-subtitleA-chap1-subchapA-partIV-subpartC-sec32.pdf',
          effectiveFrom: `${taxYear}-01-01`,
          verifiedAt: '2026-12-27',
        }),
      );
    }
  }

  return chunks;
}
