import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CITATION_APPROVAL_STATUS, citationsFor } from '../../server/vita/rules/citations';
import { SOURCE_CONFLICTS, SOURCE_CONFLICT_STATUS } from '../../server/vita/rules/sourceConflicts';

const repoRoot = path.resolve(__dirname, '../../..');
const read = (relative: string) => readFileSync(path.join(repoRoot, relative), 'utf8');

describe('source-conflict register', () => {
  it('has unique ids and all four known conflicts', () => {
    expect(new Set(SOURCE_CONFLICTS.map((c) => c.id)).size).toBe(SOURCE_CONFLICTS.length);
    expect(SOURCE_CONFLICTS.map((c) => c.id).sort()).toEqual(['md-ctc', 'md-eitc', 'pa-flat-rate', 'pa-tax-forgiveness']);
  });

  it.each(SOURCE_CONFLICTS.map((c) => [c.id, c] as const))('%s is unapproved and fully described', (_id, conflict) => {
    expect(conflict.status).toBe(SOURCE_CONFLICT_STATUS);
    expect(conflict.sources.length).toBeGreaterThan(0);
    expect(conflict.sources.map((s) => s.citation)).toContain(conflict.appTakes);
    expect(conflict.pinnedBy.length).toBeGreaterThan(0);
    expect(conflict.toResolve.length).toBeGreaterThan(20);
  });

  it.each(SOURCE_CONFLICTS.map((c) => [c.id, c] as const))('%s: the registry shows the reading the register names', (_id, conflict) => {
    const shown = citationsFor(conflict.rule, conflict.jurisdictionCode).map((c) => c.citation);
    expect(shown).toContain(conflict.appTakes);
    for (const other of conflict.sources.map((s) => s.citation).filter((c) => c !== conflict.appTakes)) {
      expect(shown).not.toContain(other);
    }
  });

  it('every citation the register shows is labelled unapproved', () => {
    for (const conflict of SOURCE_CONFLICTS) {
      const cited = citationsFor(conflict.rule, conflict.jurisdictionCode);
      expect(cited.every((c) => c.approvalStatus === CITATION_APPROVAL_STATUS)).toBe(true);
    }
  });

  it('pins the Pennsylvania PA-40 header, which still cites the other reading', () => {
    const header = read('app/server/vita/pa40/formPA40Generator.ts').slice(0, 3000);
    for (const id of ['pa-flat-rate', 'pa-tax-forgiveness']) {
      const conflict = SOURCE_CONFLICTS.find((c) => c.id === id)!;
      const other = conflict.sources.find((s) => s.where.includes('formPA40Generator'))!;
      expect(header).toContain(other.citation);
    }
  });

  it('the dated note lists every conflict and says that nothing is approved', () => {
    const note = read('docs/2026-12-25-source-conflicts.md');
    for (const conflict of SOURCE_CONFLICTS) {
      expect(note).toContain(conflict.id);
      for (const source of conflict.sources) expect(note).toContain(source.citation);
    }
    expect(note).toMatch(/unapproved/i);
  });

  it('every named test file exists and contains the named test', () => {
    for (const conflict of SOURCE_CONFLICTS) {
      for (const pin of conflict.pinnedBy) {
        const [file, name] = pin.split(': ');
        expect(read(file!)).toContain(name!);
      }
    }
  });
});
