/**
 * Source-conflict register for statutory citations.
 *
 * Where two places in this repository cite different provisions for the same
 * rule, or one place cannot be confirmed, the conflict is written down here with
 * the reading the app takes today and the tests that pin it. Nothing here has
 * been checked against the official code. Every entry is unapproved. A person
 * with the official text decides, then changes the registry and this file
 * together. The tests fail if they drift apart.
 *
 * Human-readable copy: docs/2026-12-25-source-conflicts.md.
 */
import type { CitationJurisdiction } from './citations';

export const SOURCE_CONFLICT_STATUS = 'unapproved_open' as const;

export interface ConflictSource {
  /** Where the citation appears in this repository. */
  where: string;
  citation: string;
}

export interface SourceConflict {
  id: string;
  topic: string;
  jurisdictionCode: Exclude<CitationJurisdiction, 'US'>;
  status: typeof SOURCE_CONFLICT_STATUS;
  /** Rule id and jurisdiction the registry answers this question for. */
  rule: 'income_tax' | 'eitc' | 'ctc' | 'state_tax_forgiveness';
  sources: readonly ConflictSource[];
  /** The citation the app shows today. */
  appTakes: string;
  /** Tests that pin the reading. File path, then test name. */
  pinnedBy: readonly string[];
  /** What a person has to do. */
  toResolve: string;
}

export const SOURCE_CONFLICTS: readonly SourceConflict[] = [
  {
    id: 'pa-flat-rate',
    topic: 'Pennsylvania personal income tax rate',
    jurisdictionCode: 'PA',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'income_tax',
    sources: [
      { where: 'app/server/vita/pa40/formPA40Generator.ts, header comment', citation: '72 P.S. § 7307' },
      { where: 'app/server/vita/rules/citations.ts (IEE citation corpus)', citation: '72 P.S. § 7302' },
    ],
    appTakes: '72 P.S. § 7302',
    pinnedBy: [
      'app/tests/vita/citations.test.ts: adds Pennsylvania authority for income tax',
      'app/tests/vita/sourceConflicts.test.ts: the registry shows the reading the register names',
    ],
    toResolve: 'Read the Pennsylvania Tax Reform Code at the official site and name the section that imposes the rate. Update the registry and the PA-40 header together.',
  },
  {
    id: 'pa-tax-forgiveness',
    topic: 'Pennsylvania Tax Forgiveness credit (Schedule SP)',
    jurisdictionCode: 'PA',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'state_tax_forgiveness',
    sources: [
      { where: 'app/server/vita/pa40/formPA40Generator.ts, header and getTaxForgivenessPct comment', citation: '72 P.S. § 7307.7' },
      { where: 'app/server/vita/rules/citations.ts (IEE citation corpus)', citation: '72 P.S. § 7314' },
    ],
    appTakes: '72 P.S. § 7314',
    pinnedBy: [
      'app/tests/vita/citations.test.ts: cites Pennsylvania tax forgiveness only with Pennsylvania authority',
      'app/tests/vita/sourceConflicts.test.ts: the registry shows the reading the register names',
    ],
    toResolve: 'Read the official code for the forgiveness credit and the PA-40 instructions for Schedule SP. Update the registry and the PA-40 comments together.',
  },
  {
    id: 'md-eitc',
    topic: 'Maryland earned income credit',
    jurisdictionCode: 'MD',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'eitc',
    sources: [
      { where: 'app/server/vita/rules/citations.ts (IEE citation corpus)', citation: 'MD Tax-General § 10-701' },
    ],
    appTakes: 'MD Tax-General § 10-701',
    pinnedBy: [
      'app/tests/vita/citations.test.ts: puts federal authority before state authority',
      'app/tests/vita/sourceConflicts.test.ts: the registry shows the reading the register names',
    ],
    toResolve: 'No second source exists in this repository. Check the section number against the Maryland Tax-General Article at the official site.',
  },
  {
    id: 'md-ctc',
    topic: 'Maryland child tax credit',
    jurisdictionCode: 'MD',
    status: SOURCE_CONFLICT_STATUS,
    rule: 'ctc',
    sources: [
      { where: 'app/server/vita/rules/citations.ts (IEE citation corpus)', citation: 'MD Tax-General § 10-751' },
    ],
    appTakes: 'MD Tax-General § 10-751',
    pinnedBy: [
      'app/tests/vita/sourceConflicts.test.ts: the registry shows the reading the register names',
    ],
    toResolve: 'No second source exists in this repository. Check the section number against the Maryland Tax-General Article at the official site.',
  },
];
