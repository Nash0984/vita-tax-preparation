import { describe, expect, it, vi } from 'vitest';
import { PREPARED_TAX_YEARS } from '../../shared/taxYears';

import {
  PRACTICE_HOUSEHOLDS,
  practiceIntakeRows,
  seedPracticeHouseholds,
} from '../../server/vita/demo/practiceHouseholds';

const TAXPAYER = 'taxpayer-demo';
const PREPARER = 'preparer-demo';
const TENANT = 'demo-practice-site';
const FILING_STATUSES = ['single', 'married_joint', 'married_separate', 'head_of_household'];
const MIN_HOUSEHOLDS = 5;
const MIN_JURISDICTIONS = 4;
// Phone numbers and emails have no place in practice data. Social Security numbers appear only in the
// made-up 900-70 range, checked separately below.
const PERSONAL_DATA = /@|\d{3}[-.)\s]\d{3}[-.\s]\d{4}/;
const MADE_UP_SSN = /^900-70-\d{4}$/;
const ANY_SSN = /\d{3}-?\d{2}-?\d{4}/g;
const PRACTICE_STREET = /^\d+ Practice /;

describe('practice households', () => {
  it('has at least five households with unique ids and names', () => {
    expect(PRACTICE_HOUSEHOLDS.length).toBeGreaterThanOrEqual(MIN_HOUSEHOLDS);
    expect(new Set(PRACTICE_HOUSEHOLDS.map(h => h.id)).size).toBe(PRACTICE_HOUSEHOLDS.length);
    expect(new Set(PRACTICE_HOUSEHOLDS.map(h => `${h.firstName} ${h.lastName}`)).size).toBe(PRACTICE_HOUSEHOLDS.length);
  });

  it('marks every name as practice data and carries no real-looking identifiers', () => {
    PRACTICE_HOUSEHOLDS.forEach(h => {
      expect(h.lastName).toMatch(/^Practice/);
      expect(JSON.stringify(h)).not.toMatch(PERSONAL_DATA);
      // Every number that looks like an SSN is in the made-up range.
      (JSON.stringify(h).match(ANY_SSN) ?? []).forEach(found => expect(found).toMatch(MADE_UP_SSN));
      expect(h.address.street).toMatch(PRACTICE_STREET);
    });
  });

  it('gives every household the details a preparer needs, with unique SSNs and a spouse on the joint return', () => {
    const everySsn = PRACTICE_HOUSEHOLDS.flatMap(h => [h.taxpayer.ssn, h.spouse?.ssn, ...h.dependentList.map(d => d.ssn)].filter(Boolean));
    expect(new Set(everySsn).size).toBe(everySsn.length);
    PRACTICE_HOUSEHOLDS.forEach(h => {
      expect(h.taxpayer.ssn).toMatch(MADE_UP_SSN);
      expect(Number.isInteger(h.taxpayer.age)).toBe(true);
      expect(h.dependentList).toHaveLength(h.dependents);
      expect(Boolean(h.spouse)).toBe(h.filingStatus === 'married_joint');
      expect(h.address.state).toBe(h.state);
      expect(h.address.zipCode).toMatch(/^\d{5}$/);
    });
  });

  it('spreads households over at least four jurisdictions and makes Maryland no more than one of them', () => {
    const states = PRACTICE_HOUSEHOLDS.map(h => h.state);
    expect(new Set(states).size).toBeGreaterThanOrEqual(MIN_JURISDICTIONS);
    expect(states.filter(state => state === 'MD').length).toBeLessThanOrEqual(1);
    expect(states).toContain('PA');
  });

  it('uses valid filing statuses, whole non-negative dollars and a tax year the app prepares', () => {
    PRACTICE_HOUSEHOLDS.forEach(h => {
      expect(FILING_STATUSES).toContain(h.filingStatus);
      [h.wages, h.interest, h.otherIncome, h.dependents].forEach(value => {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      });
      expect(PREPARED_TAX_YEARS).toContain(h.taxYear);
      expect(h.scenario.length).toBeGreaterThan(0);
    });
  });

  it('builds intake rows owned by the demo taxpayer and assigned to the demo preparer', () => {
    const rows = practiceIntakeRows(TENANT, TAXPAYER, PREPARER);
    expect(rows).toHaveLength(PRACTICE_HOUSEHOLDS.length);
    rows.forEach((row, index) => {
      const household = PRACTICE_HOUSEHOLDS[index]!;
      expect(row).toMatchObject({
        id: household.id,
        tenantId: TENANT,
        taxpayerUserId: TAXPAYER,
        assignedVolunteerId: PREPARER,
        taxYear: household.taxYear,
        primaryFirstName: household.firstName,
        primaryLastName: household.lastName,
        maritalStatusDec31: household.filingStatus,
      });
      expect(row.metadata).toMatchObject({
        practice: true,
        scenario: household.scenario,
        state: household.state,
        dependents: household.dependents,
        income: { wages: household.wages, interest: household.interest, otherIncome: household.otherIncome },
        prefill: { taxpayer: household.taxpayer, address: household.address },
      });
    });
  });

  it('inserts every row once and skips rows that already exist', async () => {
    const onConflictDoNothing = vi.fn(async () => undefined);
    const values = vi.fn(() => ({ onConflictDoNothing }));
    const database = { insert: vi.fn(() => ({ values })) };
    await seedPracticeHouseholds(database as never, TENANT, TAXPAYER, PREPARER);
    expect(values).toHaveBeenCalledTimes(1);
    expect((values.mock.calls[0] as unknown as unknown[][])[0]).toHaveLength(PRACTICE_HOUSEHOLDS.length);
    expect(onConflictDoNothing).toHaveBeenCalledTimes(1);
  });
});
