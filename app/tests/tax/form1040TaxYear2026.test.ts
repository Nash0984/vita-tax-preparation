import { describe, expect, it } from 'vitest';
import {
  calculateForm1040For2026,
  type Form1040Input2026,
} from '../../server/tax/authority/programs/federal/income-tax/form-1040-tax-year-2026';

const cents = (dollars: number) => dollars * 100;
const run = (overrides: Partial<Form1040Input2026>) =>
  calculateForm1040For2026({
    filingStatus: 'single',
    taxpayer: { age: 40 },
    dependents: [],
    wages: 0,
    refundedCreditRuleInForce: true,
    ...overrides,
  });
const child = (age: number) => ({ age, relationship: 'child' as const });

describe('IRS worked examples', () => {
  it('Publication 596 (2026), Example 2: the Greys get an earned income credit of $6,807', () => {
    const result = run({
      filingStatus: 'married_joint',
      taxpayer: { age: 38 },
      spouse: { age: 37 },
      dependents: [child(10), child(8)],
      wages: cents(15_000 + 18_030),
      investmentIncome: cents(525),
    });
    expect(result.lines.line11a).toBe(33_555);
    expect(result.lines.line27a).toBe(6_807);
  });

  it('Publication 596 (2026), Example 1: Jamie Smith is over the limit and gets none', () => {
    const { lines } = run({ taxpayer: { age: 63 }, wages: cents(17_000), otherIncome: cents(7_400) });
    expect(lines.line11a).toBe(24_400);
    expect(lines.line27a).toBe(0);
  });
});

describe('a wage earner with no children', () => {
  it('follows the final Form 1040 line by line', () => {
    const { lines } = run({ wages: cents(38_000), federalWithholding: cents(3_000) });
    // 38,000 - 16,100 = 21,900. Tax Table row 21,900 to 21,950, single: 2,383.
    expect(lines).toMatchObject({
      line9: 38_000, line11a: 38_000, line12e: 16_100, line14: 16_100, line15: 21_900,
      line16: 2_383, line24a: 2_383, line32a: 0, line32b: 0, line34: 617, line37: 0,
    });
  });

  it('shows the amount owed on line 37', () => {
    const { lines } = run({ wages: cents(38_000), federalWithholding: cents(2_000) });
    expect(lines).toMatchObject({ line34: 0, line37: 383 });
  });

  it.each([[24, 0], [25, 664], [64, 664], [65, 0]])('age %i: earned income credit %i', (age, credit) => {
    expect(run({ taxpayer: { age }, wages: cents(9_000) }).lines.line27a).toBe(credit);
  });

  it('on a joint return, one spouse aged 25 to 64 is enough', () => {
    const facts = { filingStatus: 'married_joint' as const, taxpayer: { age: 70 }, wages: cents(9_000) };
    expect(run({ ...facts, spouse: { age: 60 } }).lines.line27a).toBe(664);
    expect(run({ ...facts, spouse: { age: 66 } }).lines.line27a).toBe(0);
  });
});

describe('investment income limit', () => {
  it.each([[12_200, true], [12_201, false]])('$%i keeps the credit: %s', (interest, keeps) => {
    const { lines } = run({
      filingStatus: 'head_of_household', dependents: [child(6)], wages: cents(12_000), investmentIncome: cents(interest),
    });
    expect(lines.line27a > 0).toBe(keeps);
  });
});

describe('age 65 or older and blindness', () => {
  it('adds $2,050 and the $6,000 senior deduction for a single filer aged 65', () => {
    const { lines } = run({ taxpayer: { age: 65 }, investmentIncome: cents(900), otherIncome: cents(21_000) });
    expect(lines).toMatchObject({ line12e: 18_150, line13a: 6_000, line14: 24_150, line15: 0, line16: 0 });
  });

  it('adds nothing at 64', () => {
    expect(run({ taxpayer: { age: 64 } }).lines).toMatchObject({ line12e: 16_100, line13a: 0 });
  });

  it('adds $1,650 for each box on a joint return', () => {
    const { lines } = run({
      filingStatus: 'married_joint', taxpayer: { age: 70, isBlind: true }, spouse: { age: 66 },
    });
    expect(lines).toMatchObject({ line12e: 32_200 + 3 * 1_650, line13a: 12_000 });
  });

  it.each([[75_000, 6_000], [85_000, 5_400], [175_000, 0]])('senior deduction at AGI $%i is $%i', (income, deduction) => {
    expect(run({ taxpayer: { age: 70 }, otherIncome: cents(income) }).lines.line13a).toBe(deduction);
  });

  it('gives no senior deduction to a married person filing separately', () => {
    expect(run({ filingStatus: 'married_separate', taxpayer: { age: 70 } }).lines).toMatchObject({
      line12e: 16_100 + 1_650, line13a: 0,
    });
  });
});

describe('credits for children', () => {
  it('counts a child under 17 for $2,200 and an older child for $500', () => {
    const { lines, children } = run({
      filingStatus: 'married_joint', spouse: { age: 40 }, wages: cents(120_000), dependents: [child(16), child(17)],
    });
    expect(children).toEqual({ childTaxCredit: 1, earnedIncomeCredit: 2, otherDependents: 1 });
    expect(lines.line19).toBe(2_700);
    expect(lines.line28).toBe(0);
  });

  it('limits the additional credit to 15% of earnings over $2,500', () => {
    const { lines } = run({ filingStatus: 'head_of_household', dependents: [child(4)], wages: cents(10_000) });
    expect(lines).toMatchObject({ line16: 0, line19: 0, line28: 1_125 });
  });

  it('limits the additional credit to $1,700 a child', () => {
    const { lines } = run({ filingStatus: 'head_of_household', dependents: [child(4)], wages: cents(20_000) });
    expect(lines).toMatchObject({ line19: 0, line28: 1_700 });
  });

  it.each([[200_000, 2_200], [200_001, 2_150], [244_000, 0]])('at AGI $%i the credit is $%i', (wages, credit) => {
    expect(run({ dependents: [child(4)], wages: cents(wages) }).lines.line19).toBe(credit);
  });

  it('with 3 children, uses the payroll tax test when it gives more', () => {
    const facts = {
      filingStatus: 'head_of_household' as const,
      dependents: [child(4), child(6), child(8)],
      wages: cents(24_000), otherIncome: cents(40_000),
    };
    const without = run(facts);
    // Line 20: 15% of 21,500 = 3,225. The app says the amount can be too low.
    expect(without.lines.line28).toBe(Math.min(5_100, 6_600 - without.lines.line19, 3_225));
    const withPayroll = run({ ...facts, wages: cents(24_000), socialSecurityAndMedicareWithheld: cents(1_836) });
    expect(withPayroll.lines.line28).toBeGreaterThanOrEqual(without.lines.line28);
    expect(withPayroll.checks.join(' ')).not.toMatch(/boxes 4 and 6/);
  });

  it('with 3 children and very low pay, warns that the W-2 payroll taxes are missing', () => {
    const facts = { filingStatus: 'head_of_household' as const, dependents: [child(4), child(6), child(8)], wages: cents(10_000) };
    expect(run(facts).lines.line28).toBe(1_125);
    expect(run(facts).checks.join(' ')).toMatch(/boxes 4 and 6/);
  });

  it('counts a full-time student under 24 for the earned income credit', () => {
    const student = { age: 23, relationship: 'child' as const, fullTimeStudent: true };
    expect(run({ dependents: [student] }).children).toEqual({ childTaxCredit: 0, earnedIncomeCredit: 1, otherDependents: 1 });
    expect(run({ dependents: [{ ...student, age: 24 }] }).children.earnedIncomeCredit).toBe(0);
  });
});

describe('self-employment', () => {
  const facts = {
    filingStatus: 'head_of_household' as const, dependents: [child(6)],
    selfEmploymentIncome: cents(22_000), businessExpenses: cents(2_000),
  };

  it('figures Schedule SE and deducts half', () => {
    const { lines, selfEmploymentTax } = run(facts);
    // 20,000 x 0.9235 = 18,470. 12.4% = 2,290. 2.9% = 536.
    expect(selfEmploymentTax).toEqual({ netEarnings: 18_470, tax: 2_826, deductiblePart: 1_413 });
    expect(lines).toMatchObject({ line8: 20_000, line10: 1_413, line11a: 18_587, line23: 2_826 });
  });

  it('does not set the child tax credit against self-employment tax', () => {
    const { lines } = run(facts);
    expect(lines).toMatchObject({ line16: 0, line19: 0, line28: 1_700, line24a: 2_826 });
  });

  it('owes nothing on net earnings under $400', () => {
    expect(run({ selfEmploymentIncome: cents(433) }).selfEmploymentTax.tax).toBe(0);
    expect(run({ selfEmploymentIncome: cents(434) }).selfEmploymentTax.tax).toBeGreaterThan(0);
  });
});

describe('education credits', () => {
  it('takes the education credit before the child tax credit and refunds 40%', () => {
    const { lines, education } = run({
      filingStatus: 'head_of_household', dependents: [child(6)], wages: cents(40_000),
      qualifiedEducationExpenses: cents(4_000), numberOfStudents: 1,
    });
    expect(education).toEqual({ total: 2_500, nonrefundableBeforeLimit: 1_500, refundable: 1_000 });
    // 40,000 - 24,150 = 15,850. Tax Table, head of household: 1,588.
    expect(lines).toMatchObject({ line16: 1_588, line20: 1_500, line19: 88, line29: 1_000, line28: 1_700 });
  });

  it('phases out between $80,000 and $90,000 for a single filer', () => {
    const at = (wages: number) =>
      run({ wages: cents(wages), qualifiedEducationExpenses: cents(4_000), numberOfStudents: 1 }).education.total;
    expect([at(80_000), at(85_000), at(90_000)]).toEqual([2_500, 1_250, 0]);
  });

  // 26 U.S.C. 25A(g)(1), tax years after 2025: no Social Security number valid for work, no education credit.
  const numberCheck = /Education credit: .*both the American opportunity credit and the lifetime learning credit.*valid for work/;

  it('asks for the Social Security number check on every education credit, also one that is not refundable', () => {
    const base = { wages: cents(40_000), qualifiedEducationExpenses: cents(4_000) };
    const refundable = run({ ...base, numberOfStudents: 1 });
    const lifetimeOnly = run({ ...base, numberOfStudents: 0 });
    expect(refundable.education.refundable).toBeGreaterThan(0);
    expect(lifetimeOnly.education).toMatchObject({ refundable: 0 });
    expect(lifetimeOnly.education.total).toBeGreaterThan(0);
    for (const result of [refundable, lifetimeOnly]) expect(result.checks.join(' ')).toMatch(numberCheck);
    expect(lifetimeOnly.checks.join(' ')).not.toMatch(/under age 24/);
  });

  it('says who needs the number, and says nothing when there is no education credit', () => {
    const text = run({ wages: cents(40_000), qualifiedEducationExpenses: cents(4_000), numberOfStudents: 1 }).checks.join(' ');
    expect(text).toMatch(/The filer needs one\. On a joint return, .* one spouse is enough\. A student who is not the filer or spouse needs one too\./);
    expect(run({ wages: cents(40_000) }).checks.join(' ')).not.toMatch(/Education credit/);
  });
});

describe('Schedule 3-A in the return', () => {
  const facts = {
    filingStatus: 'head_of_household' as const, dependents: [child(6)], wages: cents(31_000), federalWithholding: cents(500),
  };

  it('leaves the refund open until the filer answers, and shows both results', () => {
    const { lines, schedule3A, refundOrOwed } = run(facts);
    expect(schedule3A.line6).toBe(lines.line32a - lines.line24a);
    expect(lines).toMatchObject({ line32b: null, line33: null, line34: null, line37: null });
    expect(refundOrOwed.creditsPaidOut - refundOrOwed.creditsNotPaidOut).toBe(schedule3A.line6);
    // Withholding still comes back in full.
    expect(refundOrOwed.creditsNotPaidOut).toBe(500);
  });

  it('fills lines 32b to 34 from the answer', () => {
    const yes = run({ ...facts, refundedCreditAnswer: { receive: true, eligible: true } });
    const no = run({ ...facts, refundedCreditAnswer: { receive: true, eligible: false } });
    expect(yes.lines.line34).toBe(yes.refundOrOwed.creditsPaidOut);
    expect(no.lines.line32b).toBe(no.schedule3A.line6);
    expect(no.lines.line34).toBe(500);
  });

  it('asks nothing while the rule is paused', () => {
    const paused = run({ ...facts, refundedCreditRuleInForce: false });
    expect(paused.lines.line32b).toBe(0);
    expect(paused.refundOrOwed.creditsNotPaidOut).toBe(paused.refundOrOwed.creditsPaidOut);
  });
});

describe('what the app does not know', () => {
  it('says so for a married person filing separately', () => {
    const result = run({ filingStatus: 'married_separate', dependents: [child(6)], wages: cents(20_000) });
    expect(result.lines.line27a).toBe(0);
    expect(result.checks.join(' ')).toMatch(/Rule 3/);
  });

  it('always names the deductions it does not ask about', () => {
    expect(run({}).checks.join(' ')).toMatch(/tips, overtime, car loan interest.*gifts to charity/);
  });

  it.each([
    ['a negative amount', { wages: -1 }],
    ['part of a cent', { wages: 10.5 }],
    ['an age over 120', { taxpayer: { age: 121 } }],
    ['a joint return with no spouse', { filingStatus: 'married_joint' as const }],
    ['half a student', { numberOfStudents: 0.5 }],
  ])('refuses %s', (_name, facts) => {
    expect(() => run(facts)).toThrow(RangeError);
  });
});
