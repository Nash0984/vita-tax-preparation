import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { citationsFor } from '../../server/vita/rules/citations';

const REGISTER = readFileSync(resolve(__dirname, '../../../docs/2026-12-25-source-conflict-register.md'), 'utf8');

/** What the registry shows today for each conflict, and the entry in the register that records it. */
const TAKEN_READINGS = [
  { id: 'C1', rule: 'income_tax', state: 'PA', citation: '72 P.S. § 7302', otherReading: '72 P.S. § 7307' },
  { id: 'C2', rule: 'state_tax_forgiveness', state: 'PA', citation: '72 P.S. § 7314', otherReading: '72 P.S. § 7307.7' },
  { id: 'C3', rule: 'eitc', state: 'MD', citation: 'MD Tax-General § 10-701', otherReading: '' },
  { id: 'C4', rule: 'ctc', state: 'MD', citation: 'MD Tax-General § 10-751', otherReading: '' },
] as const;

describe('source-conflict register', () => {
  TAKEN_READINGS.forEach(row => {
    it(`${row.id}: the registry still shows the reading the register says the app takes`, () => {
      const shown = citationsFor(row.rule, row.state).map(c => c.citation);
      expect(shown).toContain(row.citation);
      expect(shown).not.toContain(row.otherReading || '__none__');
    });

    it(`${row.id}: the register lists the reading and the other source, and stays unapproved`, () => {
      const section = REGISTER.split(`## ${row.id}.`)[1]?.split('\n## ')[0] ?? '';
      expect(section).toContain(row.citation);
      if (row.otherReading) expect(section).toContain(row.otherReading);
      expect(section).toMatch(/Unapproved/);
    });
  });

  it('labels every entry unapproved at the top', () => {
    expect(REGISTER).toMatch(/Every entry is \*\*unapproved\*\*/);
  });
});
