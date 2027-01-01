import { describe, expect, it } from 'vitest';
import {
  EMPTY_ANSWERS,
  amountFieldsFor,
  documentChecklist,
  firstInvalidStep,
  toIntakePayload,
  validateStep,
  visibleSteps,
  type InterviewAnswers,
} from '../../shared/intakeInterview';

const answers = (patch: Partial<InterviewAnswers> = {}): InterviewAnswers => ({
  ...EMPTY_ANSWERS,
  firstName: 'Pat',
  lastName: 'Example',
  filingStatus: 'head_of_household',
  dependents: '1',
  incomeTypes: ['job'],
  wages: '10000',
  ...patch,
});
const ids = (a: InterviewAnswers) => documentChecklist(a).map((i) => i.id);

describe('validateStep', () => {
  it('asks for both names and reports each one', () => {
    expect(Object.keys(validateStep('name', EMPTY_ANSWERS)).sort()).toEqual(['firstName', 'lastName']);
    expect(validateStep('name', answers({ firstName: '   ' })).firstName).toMatch(/first name/);
    expect(validateStep('name', answers())).toEqual({});
  });

  it('refuses a name over 100 characters', () => {
    expect(validateStep('name', answers({ lastName: 'x'.repeat(101) })).lastName).toMatch(/100/);
  });

  it('requires a listed filing status', () => {
    expect(validateStep('status', answers({ filingStatus: '' })).filingStatus).toBeDefined();
    expect(validateStep('status', answers({ filingStatus: 'made_up' })).filingStatus).toBeDefined();
    expect(validateStep('status', answers())).toEqual({});
  });

  it.each(['', '2.5', '-1', 'two', '51', ' '])('refuses dependents %j', (value) => {
    expect(validateStep('dependents', answers({ dependents: value })).dependents).toBeDefined();
  });

  it.each(['0', '3', '50'])('accepts dependents %j', (value) => {
    expect(validateStep('dependents', answers({ dependents: value }))).toEqual({});
  });

  it('requires at least one income choice', () => {
    expect(validateStep('incomeTypes', answers({ incomeTypes: [] })).incomeTypes).toBeDefined();
    expect(validateStep('incomeTypes', answers({ incomeTypes: ['none'] }))).toEqual({});
  });

  it.each(['$5', '-3', '1e3', '12,000', 'abc', '10000001'])('refuses amount %j', (value) => {
    expect(validateStep('amounts', answers({ wages: value })).wages).toMatch(/like 24000/);
  });

  it.each(['', '0', '24000', '120.50'])('accepts amount %j', (value) => {
    expect(validateStep('amounts', answers({ wages: value }))).toEqual({});
  });

  it('checks only the amounts it asked for', () => {
    expect(validateStep('amounts', answers({ interest: 'junk' }))).toEqual({});
    expect(
      validateStep('amounts', answers({ incomeTypes: ['job', 'interest'], interest: 'junk' })).interest,
    ).toBeDefined();
  });
});

describe('steps and amounts', () => {
  it('asks the amount for each chosen income type', () => {
    expect(amountFieldsFor([])).toEqual([]);
    expect(amountFieldsFor(['none'])).toEqual([]);
    expect(amountFieldsFor(['job'])).toEqual(['wages']);
    expect(amountFieldsFor(['job', 'interest', 'retirement'])).toEqual(['wages', 'interest', 'otherIncome']);
    expect(amountFieldsFor(['selfEmployment', 'unemployment'])).toEqual(['otherIncome']);
  });

  it('skips the amounts step when no income was chosen', () => {
    expect(visibleSteps(answers({ incomeTypes: ['none'] }))).not.toContain('amounts');
    expect(visibleSteps(answers())).toContain('amounts');
    expect(visibleSteps(answers({ incomeTypes: [] }))).toContain('amounts');
    expect(visibleSteps(answers()).at(-1)).toBe('review');
  });

  it('names the first step that fails', () => {
    expect(firstInvalidStep(answers())).toBeNull();
    expect(firstInvalidStep(answers({ filingStatus: '', wages: 'x' }))).toBe('status');
    expect(firstInvalidStep(answers({ wages: 'x' }))).toBe('amounts');
  });
});

describe('toIntakePayload', () => {
  it('matches the shape POST /api/intake accepts', () => {
    expect(toIntakePayload(answers({ firstName: ' Pat ' }))).toEqual({
      household: { firstName: 'Pat', lastName: 'Example', filingStatus: 'head_of_household', dependents: 1 },
      income: { wages: 10000, interest: 0, otherIncome: 0 },
    });
  });

  it('sends 0 for blank amounts and for types that were not chosen', () => {
    const payload = toIntakePayload(answers({ wages: '', interest: '500', otherIncome: '900' }));
    expect(payload.income).toEqual({ wages: 0, interest: 0, otherIncome: 0 });
  });

  it('keeps cents', () => {
    expect(toIntakePayload(answers({ wages: '120.50' })).income.wages).toBe(120.5);
  });

  it('carries nothing beyond the fields the server accepts', () => {
    const payload = toIntakePayload(answers({ situations: ['tuition'] }));
    expect(Object.keys(payload).sort()).toEqual(['household', 'income']);
    expect(Object.keys(payload.household).sort()).toEqual(['dependents', 'filingStatus', 'firstName', 'lastName']);
  });
});

describe('documentChecklist', () => {
  it('always asks for ID, number cards, ITIN expiry check, last return and bank details', () => {
    const items = documentChecklist(answers({ incomeTypes: ['none'], dependents: '0', filingStatus: 'single' }));
    expect(items.map((i) => i.id)).toEqual([
      'photo-id',
      'ssn-cards',
      'itin-expiry',
      'last-return',
      'bank',
    ]);
    const itin = items.find((i) => i.id === 'itin-expiry');
    expect(itin?.why).toMatch(/3 tax years/);
    expect(itin?.why).toMatch(/Form W-7/);
  });

  it('adds forms for each income type', () => {
    const all = ids(answers({ incomeTypes: ['job', 'selfEmployment', 'unemployment', 'interest', 'retirement'] }));
    expect(all).toEqual(expect.arrayContaining(['w2', 'self-employment', '1099g', '1099int', '1099r']));
  });

  it('adds situation documents', () => {
    const all = ids(answers({ situations: ['childcare', 'tuition', 'studentLoan', 'marketplace'] }));
    expect(all).toEqual(expect.arrayContaining(['childcare', '1098t', '1098e', '1095a']));
  });

  it('adds spouse items only for married filing jointly', () => {
    expect(ids(answers({ filingStatus: 'married_joint' }))).toContain('spouse');
    expect(ids(answers({ filingStatus: 'married_separate' }))).not.toContain('spouse');
  });

  it('adds dependent items only with dependents', () => {
    expect(ids(answers({ dependents: '2' }))).toContain('dependents');
    expect(ids(answers({ dependents: '0' }))).not.toContain('dependents');
  });

  it('gives every item a reason and a unique id', () => {
    const items = documentChecklist(
      answers({
        filingStatus: 'married_joint',
        incomeTypes: ['job', 'selfEmployment', 'unemployment', 'interest', 'retirement'],
        situations: ['childcare', 'tuition', 'studentLoan', 'marketplace'],
      }),
    );
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.every((i) => i.label.length > 0 && i.why.length > 0)).toBe(true);
  });
});
