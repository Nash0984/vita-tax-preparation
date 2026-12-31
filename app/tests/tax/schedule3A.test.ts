/**
 * Schedule 3-A arithmetic, checked with the worked examples in the rule itself:
 * T.D. 10064, 91 FR 85190, https://www.govinfo.gov/content/pkg/FR-2026-12-23/html/2026-26208.htm
 */
import { describe, expect, it } from 'vitest';
import { calculateSchedule3A } from '../../server/tax/authority/programs/federal/income-tax/schedule-3-a';
import { refundedCreditRuleInForce } from '../../server/tax/authority/programs/federal/income-tax/refunded-credit-rule-setting';

const base = { line31: 0, schedule2Line20: 0, ruleInForce: true };

describe('Schedule 3-A line 6, the refunded part', () => {
  it.each([
    ['1.32-4(f)(6): earned income credit alone', 2_272, 1_451, 821],
    ['1.32-4(f)(7): earned income credit and child tax credit', 3_727, 706, 3_021],
    ['1.25A-7(f)(6): American opportunity credit alone', 1_000, 148, 852],
    ['1.25A-7(f)(7): American opportunity and earned income credits', 2_110, 812, 1_298],
  ])('%s', (_name, credits, tax, refundedPart) => {
    const result = calculateSchedule3A({ ...base, line32a: credits, line24a: tax });
    expect(result.line6).toBe(refundedPart);
    expect(result.formStatus).toBe('draft');
  });

  it('leaves out Form 1040 line 31 and Schedule 2 line 20, as lines 1b and 4 say', () => {
    const result = calculateSchedule3A({ ...base, line32a: 2_500, line31: 228, line24a: 1_500, schedule2Line20: 49 });
    expect(result).toMatchObject({ line2: 2_272, line5: 1_451, line6: 821 });
  });

  it('asks nothing when the credits only bring the tax down', () => {
    expect(calculateSchedule3A({ ...base, line32a: 700, line24a: 700 })).toMatchObject({
      line6: 0, answerNeeded: false, line32b: 0,
    });
  });
});

describe('Schedule 3-A line 32b, from the filer’s own answer', () => {
  const facts = { ...base, line32a: 2_272, line24a: 1_451 };

  it('stays open until the filer answers', () => {
    expect(calculateSchedule3A(facts)).toMatchObject({ answerNeeded: true, line32b: null });
  });

  it.each([
    ['yes to both', { receive: true, eligible: true } as const, 0],
    ['line 8 no', { receive: true, eligible: false } as const, 821],
    ['line 7 no', { receive: false } as const, 821],
  ])('%s', (_name, answer, line32b) => {
    expect(calculateSchedule3A({ ...facts, answer })).toMatchObject({ answerNeeded: false, line32b });
  });

  it('changes nothing while a court has paused the rule', () => {
    expect(
      calculateSchedule3A({ ...facts, ruleInForce: false, answer: { receive: true, eligible: false } }),
    ).toMatchObject({ line6: 821, answerNeeded: false, line32b: 0 });
  });

  it.each([-1, 10.5])('refuses the amount %s', (line32a) => {
    expect(() => calculateSchedule3A({ ...facts, line32a })).toThrow(RangeError);
  });
});

describe('the setting that pauses the rule', () => {
  it.each([[undefined, false], ['', false], ['in_force', true], ['paused', false]])('%s', (value, expected) => {
    expect(refundedCreditRuleInForce({ VITA_REFUNDED_CREDIT_RULE: value })).toBe(expected);
  });

  it('refuses a misspelled value instead of picking a side', () => {
    expect(() => refundedCreditRuleInForce({ VITA_REFUNDED_CREDIT_RULE: 'pause' })).toThrow(/in_force or paused/);
  });
});
