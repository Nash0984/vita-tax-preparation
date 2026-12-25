/**
 * Source-conflict register, machine-readable copy of
 * docs/2026-12-25-source-conflict-register.md.
 *
 * Where two places in this repository cite different provisions for the same
 * rule, or one place cannot be confirmed, the conflict is listed here with the
 * reading the app shows. Nothing here was compared with the official code. Every
 * entry is unapproved. A person with the official text decides, then changes the
 * citation registry, the source files named below and this list in one PR. The
 * tests in tests/vita/sourceConflicts.test.ts fail when they drift apart.
 */
import type { CitationJurisdiction, RuleId } from './citations';

export const SOURCE_CONFLICT_STATUS = 'unapproved_open' as const;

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

export const SOURCE_CONFLICTS: readonly SourceConflict[] = [
  {
    id: 'C1',
    topic: 'Pennsylvania personal income tax rate',
    jurisdictionCode: 'PA',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'income_tax',
    sources: [
      { file: 'server/vita/pa40/formPA40Generator.ts', citation: '72 P.S. § 7307' },
      { file: 'server/vita/rules/citations.ts', citation: '72 P.S. \\u00a7 7302' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: '72 P.S. § 7302' },
    ],
    appTakes: '72 P.S. § 7302',
  },
  {
    id: 'C2',
    topic: 'Pennsylvania Tax Forgiveness (Schedule SP)',
    jurisdictionCode: 'PA',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'state_tax_forgiveness',
    sources: [
      { file: 'server/vita/pa40/formPA40Generator.ts', citation: '72 P.S. § 7307.7' },
      { file: 'server/vita/pa40/formPA40XmlGenerator.ts', citation: '72 P.S. § 7307.7' },
      { file: 'server/vita/rules/citations.ts', citation: '72 P.S. \\u00a7 7314' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: '72 P.S. § 7314' },
    ],
    appTakes: '72 P.S. § 7314',
  },
  {
    id: 'C3',
    topic: 'Maryland earned income credit',
    jurisdictionCode: 'MD',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'eitc',
    sources: [
      { file: 'server/vita/rules/citations.ts', citation: 'MD Tax-General \\u00a7 10-701' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: 'MD Tax-General § 10-701' },
    ],
    appTakes: 'MD Tax-General § 10-701',
  },
  {
    id: 'C4',
    topic: 'Maryland child tax credit',
    jurisdictionCode: 'MD',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'ctc',
    sources: [
      { file: 'server/vita/rules/citations.ts', citation: 'MD Tax-General \\u00a7 10-751' },
      { file: 'server/tax/authority/citations/vita-statutory-sources.ts', citation: 'MD Tax-General § 10-751' },
    ],
    appTakes: 'MD Tax-General § 10-751',
  },
];
