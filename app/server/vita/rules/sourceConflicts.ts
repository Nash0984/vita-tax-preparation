/**
 * Source-conflict register, machine-readable copy of
 * docs/2026-12-25-source-conflict-register.md.
 *
 * Conflicts C1–C4 were resolved on 2026-12-27 against official Pennsylvania
 * (Act 2 of 1971 PDFs on palegis.us) and Maryland (Tax-General Article on
 * mgaleg.maryland.gov) statutory texts. `SOURCE_CONFLICTS` holds open conflicts
 * (now empty), and `RESOLVED_SOURCE_CONFLICTS` records the verified resolutions
 * so `tests/vita/sourceConflicts.test.ts` prevents rejected citations from
 * creeping back in.
 */
import type { CitationJurisdiction, RuleId } from './citations';

export const SOURCE_CONFLICT_STATUS = 'unapproved_open' as const;
export const RESOLVED_CONFLICT_STATUS = 'resolved_against_official_code' as const;

export interface ConflictSource {
  /** File in this repository where the citation appears, relative to app/. */
  file: string;
  /** The citation text as written in that file. */
  citation: string;
}

export interface SourceConflict {
  /** C1 to C4, matching the headings in the register document. */
  id: 'C1' | 'C2' | 'C3' | 'C4';
  topic: string;
  jurisdictionCode: Exclude<CitationJurisdiction, 'US'>;
  status: typeof SOURCE_CONFLICT_STATUS;
  /** Rule and jurisdiction the citation registry answers this question for. */
  rule: RuleId;
  sources: readonly ConflictSource[];
  /** The citation the app shows. It must be one of the sources. */
  appTakes: string;
}

export interface ResolvedSourceConflict {
  id: 'C1' | 'C2' | 'C3' | 'C4';
  topic: string;
  jurisdictionCode: Exclude<CitationJurisdiction, 'US'>;
  status: typeof RESOLVED_CONFLICT_STATUS;
  resolvedOn: string;
  rule: RuleId;
  resolvedCitation: string;
  officialSourceUrl: string;
  rejectedCitations: readonly string[];
  /** Files relative to app/ that must carry resolvedCitation and exclude rejectedCitations. */
  filesAligned: readonly ConflictSource[];
}

export const SOURCE_CONFLICTS: readonly SourceConflict[] = [];

export const RESOLVED_SOURCE_CONFLICTS: readonly ResolvedSourceConflict[] = [
  {
    id: 'C1',
    topic: 'Pennsylvania personal income tax rate',
    jurisdictionCode: 'PA',
    status: RESOLVED_CONFLICT_STATUS,
    resolvedOn: '2026-12-27',
    rule: 'income_tax',
    resolvedCitation: '72 P.S. § 7302',
    officialSourceUrl:
      'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=002.&subsctn=000.',
    rejectedCitations: ['72 P.S. § 7307'],
    filesAligned: [
      { file: 'server/vita/pa40/formPA40Generator.ts', citation: '72 P.S. § 7302' },
      { file: 'server/vita/rules/citations.ts', citation: '72 P.S. \\u00a7 7302' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: '72 P.S. § 7302' },
      { file: 'integrations/state/schema/xsd/pa-efile-pa40.xsd', citation: '72 P.S. § 7302' },
    ],
  },
  {
    id: 'C2',
    topic: 'Pennsylvania Tax Forgiveness (Schedule SP)',
    jurisdictionCode: 'PA',
    status: RESOLVED_CONFLICT_STATUS,
    resolvedOn: '2026-12-27',
    rule: 'state_tax_forgiveness',
    resolvedCitation: '72 P.S. § 7304',
    officialSourceUrl:
      'https://www.palegis.us/statutes/unconsolidated/law-information/view-statute?txtType=PDF&SessYr=1971&SessInd=0&ActNum=0002.&chpt=003.&subchpt=000.&sctn=004.&subsctn=000.',
    rejectedCitations: ['72 P.S. § 7307.7', '72 P.S. § 7314'],
    filesAligned: [
      { file: 'server/vita/pa40/formPA40Generator.ts', citation: '72 P.S. § 7304' },
      { file: 'server/vita/pa40/formPA40XmlGenerator.ts', citation: '72 P.S. § 7304' },
      { file: 'server/vita/rules/citations.ts', citation: '72 P.S. \\u00a7 7304' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: '72 P.S. § 7304' },
      { file: 'integrations/state/schema/xsd/pa-efile-pa40.xsd', citation: '72 P.S. § 7304' },
    ],
  },
  {
    id: 'C3',
    topic: 'Maryland earned income credit',
    jurisdictionCode: 'MD',
    status: RESOLVED_CONFLICT_STATUS,
    resolvedOn: '2026-12-27',
    rule: 'eitc',
    resolvedCitation: 'MD Tax-General § 10-704',
    officialSourceUrl:
      'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-704',
    rejectedCitations: ['MD Tax-General § 10-701'],
    filesAligned: [
      { file: 'server/vita/rules/citations.ts', citation: 'MD Tax-General \\u00a7 10-704' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: 'MD Tax-General § 10-704' },
    ],
  },
  {
    id: 'C4',
    topic: 'Maryland child tax credit',
    jurisdictionCode: 'MD',
    status: RESOLVED_CONFLICT_STATUS,
    resolvedOn: '2026-12-27',
    rule: 'ctc',
    resolvedCitation: 'MD Tax-General § 10-751',
    officialSourceUrl:
      'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gtg&section=10-751',
    rejectedCitations: [],
    filesAligned: [
      { file: 'server/vita/rules/citations.ts', citation: 'MD Tax-General \\u00a7 10-751' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: 'MD Tax-General § 10-751' },
    ],
  },
];
