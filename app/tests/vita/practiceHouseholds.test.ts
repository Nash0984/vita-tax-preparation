import { describe, expect, it, vi } from 'vitest';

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
// Social Security numbers, phone numbers, emails and street addresses have no place in practice data.
const PERSONAL_DATA = /\d{3}-?\d{2}-?\d{4}|@|\d{3}[-.)\s]\d{3}[-.\s]\d{4}|\bstreet\b|\bavenue\b|\broad\b/i;

describe('practice households', () => {
  it('has at least five households with unique ids and names', () => {
    expect(PRACTICE_HOUSEHOLDS.length).toBeGreaterThanOrEqual(MIN_HOUSEHOLDS);
    expect(new Set(PRACTICE_HOUSEHOLDS.map(h => h.id)).size).toBe(PRACTICE_HOUSEHOLDS.length);
    expect(new Set(PRACTICE_HOUSEHOLDS.map(h => `${h.firstName} ${h.lastName}`)).size).toBe(PRACTICE_HOUSEHOLDS.length);
  });

  it('marks every name as practice data and carries no personal identifiers', () => {
    PRACTICE_HOUSEHOLDS.forEach(h => {
      expect(h.lastName).toMatch(/^Practice/);
      expect(JSON.stringify(h)).not.toMatch(PERSONAL_DATA);
    });
  });

  it('spreads households over at least four jurisdictions and makes Maryland no more than one of them', () => {
    const states = PRACTICE_HOUSEHOLDS.map(h => h.state);
    expect(new Set(states).size).toBeGreaterThanOrEqual(MIN_JURISDICTIONS);
    expect(states.filter(state => state === 'MD').length).toBeLessThanOrEqual(1);
    expect(states).toContain('PA');
  });

  it('uses valid filing statuses, whole non-negative dollars and tax year 2025', () => {
    PRACTICE_HOUSEHOLDS.forEach(h => {
      expect(FILING_STATUSES).toContain(h.filingStatus);
      [h.wages, h.interest, h.otherIncome, h.dependents].forEach(value => {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      });
      expect(h.taxYear).toBe(2025);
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
        taxYear: 2025,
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
