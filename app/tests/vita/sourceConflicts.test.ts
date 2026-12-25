import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { citationsFor } from '../../server/vita/rules/citations';
import { SOURCE_CONFLICTS, SOURCE_CONFLICT_STATUS } from '../../server/vita/rules/sourceConflicts';

const APP_ROOT = resolve(__dirname, '../..');
const REGISTER = readFileSync(resolve(APP_ROOT, '../docs/2026-12-25-source-conflict-register.md'), 'utf8');
const readSource = (file: string): string => readFileSync(resolve(APP_ROOT, file), 'utf8');

// The registry file writes the section sign as a JSON-style escape, so a listed source may say \u00a7.
const unescape = (text: string): string => text.replace(/\\u00a7/g, '§');

/** The conflicts the register must hold. A fifth entry or a missing one fails here. */
const EXPECTED_IDS = ['C1', 'C2', 'C3', 'C4'];

describe('source conflicts, machine-readable register', () => {
  it('holds exactly the four conflicts in the register document, in order', () => {
    expect(SOURCE_CONFLICTS.map(c => c.id)).toEqual(EXPECTED_IDS);
  });

  it('leaves every entry unapproved', () => {
    SOURCE_CONFLICTS.forEach(c => expect(c.status).toBe(SOURCE_CONFLICT_STATUS));
    expect(REGISTER).toMatch(/Every entry is \*\*unapproved\*\*/);
  });

  SOURCE_CONFLICTS.forEach(conflict => {
    describe(`${conflict.id} ${conflict.topic}`, () => {
      it('shows in the citation registry the reading the app takes', () => {
        const shown = citationsFor(conflict.rule, conflict.jurisdictionCode).map(c => c.citation);
        expect(shown).toContain(conflict.appTakes);
      });

      it('names the reading the app takes as one of its listed sources', () => {
        expect(conflict.sources.map(s => unescape(s.citation))).toContain(conflict.appTakes);
      });

      conflict.sources.forEach(source => {
        it(`still finds "${unescape(source.citation)}" in ${source.file}`, () => {
          expect(readSource(source.file)).toContain(source.citation);
        });
      });

      it('has a section in the register document that lists every distinct citation', () => {
        const section = REGISTER.split(`## ${conflict.id}.`)[1]?.split('\n## ')[0] ?? '';
        const distinct = [...new Set(conflict.sources.map(s => unescape(s.citation)))];
        distinct.forEach(citation => expect(section).toContain(citation));
        expect(section).toMatch(/Unapproved/);
      });
    });
  });

  it('keeps the PA-40 generator header and the registry on different readings until a person decides', () => {
    // C1 and C2 are conflicts because these two readings differ. If they ever match, the entry is resolved
    // and must be removed from the register in the same PR.
    const [c1, c2] = SOURCE_CONFLICTS;
    [c1, c2].forEach(conflict => {
      const generatorReading = unescape(conflict.sources.find(s => s.file.includes('formPA40Generator'))!.citation);
      expect(generatorReading).not.toBe(conflict.appTakes);
    });
  });
});
