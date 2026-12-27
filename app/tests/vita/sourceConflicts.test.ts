import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { citationsFor } from '../../server/vita/rules/citations';
import {
  RESOLVED_CONFLICT_STATUS,
  RESOLVED_SOURCE_CONFLICTS,
  SOURCE_CONFLICTS,
} from '../../server/vita/rules/sourceConflicts';

const APP_ROOT = resolve(__dirname, '../..');
const REGISTER = readFileSync(resolve(APP_ROOT, '../docs/2026-12-25-source-conflict-register.md'), 'utf8');
const readSource = (file: string): string => readFileSync(resolve(APP_ROOT, file), 'utf8');

// The registry file writes the section sign as a JSON-style escape, so a listed source may say \u00a7.
const unescape = (text: string): string => text.replace(/\\u00a7/g, '§');

const EXPECTED_IDS = ['C1', 'C2', 'C3', 'C4'];

describe('source conflicts, machine-readable register', () => {
  it('has no open source conflicts remaining', () => {
    expect(SOURCE_CONFLICTS).toEqual([]);
  });

  it('records all four resolved conflicts C1–C4 in order', () => {
    expect(RESOLVED_SOURCE_CONFLICTS.map(c => c.id)).toEqual(EXPECTED_IDS);
    RESOLVED_SOURCE_CONFLICTS.forEach(c => {
      expect(c.status).toBe(RESOLVED_CONFLICT_STATUS);
      expect(c.officialSourceUrl).toMatch(/^https:\/\//);
    });
  });

  RESOLVED_SOURCE_CONFLICTS.forEach(conflict => {
    describe(`${conflict.id} ${conflict.topic}`, () => {
      it('shows the resolved citation in the citation registry', () => {
        const shown = citationsFor(conflict.rule, conflict.jurisdictionCode).map(c => c.citation);
        expect(shown).toContain(conflict.resolvedCitation);
      });

      conflict.filesAligned.forEach(source => {
        it(`keeps "${unescape(source.citation)}" in ${source.file} without rejected citations`, () => {
          const content = readSource(source.file);
          expect(content).toContain(source.citation);
          for (const rejected of conflict.rejectedCitations) {
            expect(content).not.toContain(rejected);
            expect(content).not.toContain(rejected.replace(/§/g, '\\u00a7'));
          }
        });
      });

      it('documents the resolved citation and status in the register markdown', () => {
        const section = REGISTER.split(`## ${conflict.id}.`)[1]?.split('\n## ')[0] ?? '';
        expect(section).toContain(conflict.resolvedCitation);
        expect(section).toMatch(/Resolved against official code/);
      });
    });
  });
});
