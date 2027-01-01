/**
 * Tax year 2025, checked against what the IRS printed: Publication 596 (2025), the 2025 Form 1040
 * instructions (Standard Deduction Chart, Tax Table, EIC Table) and the lines of Schedules 1-A, 8812 and SE.
 */
import { describe, expect, it } from 'vitest';
import {
  calculateForm1040For2025,
  type Form1040Input,
} from '../../server/tax/authority/programs/federal/income-tax/form-1040-line-by-line';

const cents = (dollars: number) => dollars * 100;
const run = (overrides: Partial<Form1040Input>) =>
  calculateForm1040For2025({ filingStatus: 'single', taxpayer: { age: 40 }, dependents: [], wages: 0, ...overrides });
const child = (age: number, facts = {}) => ({ age, relationship: 'child' as const, ...facts });

describe('IRS worked examples, Publication 596 (2025)', () => {
  it('Example 2: the Greys get an earned income credit of $6,498', () => {
    const { lines } = run({
      filingStatus: 'married_joint', spouse: { age: 40 }, dependents: [child(10), child(8)],
      wages: cents(15_000 + 18_030), investmentIncome: cents(525),
    });
    expect(lines).toMatchObject({ line11a: 33_555, line27a: 6_498 });
    // 33,555 - 31,500 = 2,055. Tax Table, $2,050 to $2,075: 206.
    // Schedule 8812: 2 x 2,200 = 4,400. Line 14: 206. Line 17: 2 x 1,700 = 3,400, under 15% of 30,530.
    expect(lines).toMatchObject({ line16: 206, line19: 206, line24: 0, line28: 3_400, line34: 9_898 });
  });

  it('Example 1: Jamie Smith, 63, is over the income limit and gets no credit', () => {
    const { lines } = run({ taxpayer: { age: 63 }, wages: cents(17_000), otherIncome: cents(7_400) });
    expect(lines).toMatchObject({ line11a: 24_400, line27a: 0 });
  });
});

describe('Standard Deduction Chart for people born before January 2, 1961, or blind', () => {
  const senior = { age: 65 };
  const seniorBlind = { age: 65, isBlind: true };
  const rows: Array<[string, Partial<Form1040Input>, number]> = [
    ['single, no box', {}, 15_750],
    ['single, 1 box', { taxpayer: senior }, 17_750],
    ['single, 2 boxes', { taxpayer: seniorBlind }, 19_750],
    ['single and blind at 40', { taxpayer: { age: 40, isBlind: true } }, 17_750],
    ['joint, 1 box', { filingStatus: 'married_joint', taxpayer: senior, spouse: { age: 60 } }, 33_100],
    ['joint, 2 boxes', { filingStatus: 'married_joint', taxpayer: senior, spouse: senior }, 34_700],
    ['joint, 3 boxes', { filingStatus: 'married_joint', taxpayer: seniorBlind, spouse: senior }, 36_300],
    ['joint, 4 boxes', { filingStatus: 'married_joint', taxpayer: seniorBlind, spouse: seniorBlind }, 37_900],
    ['head of household, 1 box', { filingStatus: 'head_of_household', taxpayer: senior }, 25_625],
    ['head of household, 2 boxes', { filingStatus: 'head_of_household', taxpayer: seniorBlind }, 27_625],
  ];
  it.each(rows)('%s', (_name, facts, amount) => {
    expect(run(facts).lines.line12e).toBe(amount);
  });
});

describe('Schedule 1-A (2025), Part V: the deduction for seniors', () => {
  const at = (income: number, facts: Partial<Form1040Input> = {}) =>
    run({ taxpayer: { age: 68 }, otherIncome: cents(income), ...facts }).lines.line13b;

  it('gives $6,000 up to $75,000, less 6% of income above it', () => {
    expect([at(75_000), at(85_000), at(175_000)]).toEqual([6_000, 5_400, 0]);
    expect(at(60_000, { taxpayer: { age: 64 } })).toBe(0);
  });

  it('gives each spouse who is 65 or older the amount on a joint return', () => {
    const joint = { filingStatus: 'married_joint' as const };
    expect(at(150_000, { ...joint, spouse: { age: 66 } })).toBe(12_000);
    expect(at(160_000, { ...joint, spouse: { age: 66 } })).toBe(10_800);
    expect(at(150_000, { ...joint, spouse: { age: 60 } })).toBe(6_000);
  });

  it('leaves a retiree of 68 with $21,900 no tax', () => {
    const { lines } = run({ taxpayer: { age: 68 }, otherIncome: cents(21_000), investmentIncome: cents(900) });
    expect(lines).toMatchObject({ line12e: 17_750, line13b: 6_000, line14: 23_750, line15: 0, line24: 0 });
  });
});

describe('Schedule 8812 (2025)', () => {
  const parent = { filingStatus: 'head_of_household' as const, wages: cents(60_000) };

  it('counts a child of 17 and another relative at $500 each, against tax only', () => {
    // 60,000 - 23,625 = 36,375. Tax Table, head of household: 4,025.
    expect(run({ ...parent, dependents: [child(16)] }).lines).toMatchObject({ line16: 4_025, line19: 2_200 });
    expect(run({ ...parent, dependents: [child(17)] }).lines).toMatchObject({ line19: 500, line28: 0 });
    expect(run({ ...parent, dependents: [child(16), { age: 70, relationship: 'other_dependent' }] }).lines.line19).toBe(2_700);
    expect(run({ ...parent, wages: cents(20_000), dependents: [child(17)] }).lines).toMatchObject({ line19: 0, line28: 0 });
  });

  it('refunds the smaller of $1,700 a child and 15% of earned income over $2,500', () => {
    const at = (wages: number, kids: number) =>
      run({ ...parent, wages: cents(wages), dependents: Array.from({ length: kids }, () => child(5)) }).lines.line28;
    expect([at(2_500, 1), at(10_000, 1), at(10_000, 2), at(20_000, 1)]).toEqual([0, 1_125, 1_125, 1_700]);
  });

  it('uses the payroll tax test with 3 children, and says so when the W-2 amounts are missing', () => {
    const facts = { ...parent, wages: cents(10_000), dependents: [child(2), child(4), child(6)] };
    // 15% of 7,500 is 1,125. Boxes 4 and 6 total 765, less the earned income credit, is under zero.
    expect(run({ ...facts, socialSecurityAndMedicareWithheld: cents(765) }).lines.line28).toBe(1_125);
    const missing = run(facts);
    expect(missing.lines.line28).toBe(1_125);
    expect(missing.checks.join(' ')).toMatch(/With 3 or more children/);
  });

  it('never sets the credit against self-employment tax', () => {
    const { lines } = run({
      filingStatus: 'head_of_household', dependents: [child(5)], selfEmploymentIncome: cents(20_000),
    });
    // Schedule SE: 20,000 x 0.9235 = 18,470. 12.4% is 2,290 and 2.9% is 536.
    expect(lines).toMatchObject({ line23: 2_826, line10: 1_413, line16: 0, line19: 0, line24: 2_826, line28: 1_700 });
  });
});

describe('earned income credit ages, Publication 596 (2025), Rules 8 and 11', () => {
  it.each([[24, 0], [25, 649], [64, 649], [65, 0]])('with no child, at age %i the credit on $9,000 is $%i', (age, credit) => {
    expect(run({ taxpayer: { age }, wages: cents(9_000) }).lines.line27a).toBe(credit);
  });

  it('counts one spouse in the age range as enough', () => {
    expect(run({ filingStatus: 'married_joint', taxpayer: { age: 23 }, spouse: { age: 27 }, wages: cents(9_000) }).lines.line27a).toBe(649);
  });

  it('keeps the amount without the minimum age for Maryland, and still stops at 65', () => {
    expect(run({ taxpayer: { age: 22 }, wages: cents(9_000) }).earnedIncomeCreditAtAnyYoungerAge).toBe(649);
    expect(run({ taxpayer: { age: 66 }, wages: cents(9_000) }).earnedIncomeCreditAtAnyYoungerAge).toBe(0);
  });

  it.each([
    ['18', child(18), true],
    ['19', child(19), false],
    ['19, full-time student', child(19, { fullTimeStudent: true }), true],
    ['24, full-time student', child(24, { fullTimeStudent: true }), false],
    ['30, permanently and totally disabled', child(30, { permanentlyDisabled: true }), true],
  ])('a child of %s', (_name, dependent, counts) => {
    const result = run({ filingStatus: 'head_of_household', dependents: [dependent], wages: cents(15_000) });
    expect(result.children.earnedIncomeCredit).toBe(counts ? 1 : 0);
    expect(result.lines.line27a > 1_000).toBe(counts);
    expect(/child aged 19 or older is not counted/.test(result.checks.join(' '))).toBe(!counts);
  });
});

describe('refund or amount owed', () => {
  it('counts tax withheld, and shows one of the two lines', () => {
    // 38,000 - 15,750 = 22,250. Tax Table, single: 2,435.
    expect(run({ wages: cents(38_000), federalWithholding: cents(3_000) }).lines).toMatchObject({
      line24: 2_435, line25d: 3_000, line33: 3_000, line34: 565, line37: 0,
    });
    expect(run({ wages: cents(38_000) })).toMatchObject({ lines: { line34: 0, line37: 2_435 }, refundOrOwed: -2_435 });
  });
});

describe('what is not in a 2025 result', () => {
  it('has no Schedule 3-A and no 2026 Social Security number rule for education credits', () => {
    const result = run({ wages: cents(40_000), qualifiedEducationExpenses: cents(4_000), numberOfStudents: 1 });
    expect(result).not.toHaveProperty('schedule3A');
    expect(result.education.total).toBe(2_500);
    expect(result.checks.join(' ')).not.toMatch(/Education credit: for 2026/);
  });
});

describe('Form 2441 qualifying persons when the count is not given', () => {
  const care = (dependents: ReturnType<typeof child>[]) =>
    run({ filingStatus: 'head_of_household', dependents, wages: cents(30_000), childCareExpenses: cents(3_000) }).childCareCredit;

  it('counts dependent children under 13 and dependents unable to care for themselves', () => {
    expect(care([child(5)])?.nonrefundableCreditBeforeLimitDollars).toBeGreaterThan(0);
    expect(care([child(14, { permanentlyDisabled: true })])?.nonrefundableCreditBeforeLimitDollars).toBeGreaterThan(0);
  });

  it('gives no credit for a child aged 13 or older who is not disabled', () => {
    expect(care([child(14)])?.nonrefundableCreditBeforeLimitDollars ?? 0).toBe(0);
  });
});
