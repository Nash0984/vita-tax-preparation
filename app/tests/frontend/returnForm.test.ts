import { describe, expect, it } from 'vitest';
import {
  centsToDollars,
  dollarsToCents,
  emptyDependent,
  formFromSources,
  toForm1040Data,
  validateForm,
  type IntakeRow,
} from '../../source/lib/returnForm';
import { READINESS_LABELS, readinessLabel } from '../../source/lib/readinessLabels';

const row = (over: Partial<IntakeRow> = {}): IntakeRow => ({
  primaryFirstName: 'Pat',
  primaryLastName: 'Practice-Single',
  filingStatus: 'single',
  state: 'PA',
  income: { wages: 38000, interest: 0, otherIncome: 0 },
  prefill: {
    taxpayer: { ssn: '900-70-0101', age: 40 },
    address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
    dependents: [],
  },
  ...over,
});

describe('money conversion', () => {
  it.each([['38000', 3800000], ['38000.50', 3800050], ['0.1', 10], ['', 0], ['  12 ', 1200]])('turns "%s" dollars into %i cents', (text, cents) => {
    expect(dollarsToCents(text)).toBe(cents);
  });
  it.each([[3800000, '38000'], [3800050, '38000.5'], [0, ''], [undefined, ''], ['x', '']])('turns %s cents into "%s"', (cents, text) => {
    expect(centsToDollars(cents)).toBe(text);
  });
});

describe('form from the intake and the saved return', () => {
  it('starts from the intake and its practice details', () => {
    const form = formFromSources(row());
    expect(form.taxpayer).toEqual({ firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: '40', isBlind: false });
    expect(form.address).toMatchObject({ city: 'Harrisburg', state: 'PA', zipCode: '17101' });
    expect(form.wages).toBe('38000');
  });

  it('starts empty where the intake has nothing, never inventing a number', () => {
    const form = formFromSources(row({ prefill: null, state: null, income: { wages: 0, interest: 0, otherIncome: 0 } }));
    expect(form.taxpayer.ssn).toBe('');
    expect(form.taxpayer.age).toBe('');
    expect(form.address.state).toBe('');
    expect(form.wages).toBe('');
  });

  it('prefers what was saved on the return, converting cents back to dollars', () => {
    const saved = {
      taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0999', age: 41 },
      address: { street: '9 Practice Way', city: 'Erie', state: 'PA', zipCode: '16501' },
      income: { w2Income: 4100000, federalWithholding: 250000, interest: 0, otherIncome: 0 },
    };
    const form = formFromSources(row(), saved);
    expect(form.taxpayer.ssn).toBe('900-70-0999');
    expect(form.wages).toBe('41000');
    expect(form.federalWithholding).toBe('2500');
    expect(form.address.city).toBe('Erie');
  });
});

describe('validation', () => {
  const valid = () => formFromSources(row());

  it('accepts a complete single return', () => {
    expect(validateForm(valid(), 'single')).toEqual({});
  });

  const bad: ReadonlyArray<{ name: string; change: (f: ReturnType<typeof valid>) => void; key: string }> = [
    { name: 'a missing first name', change: f => { f.taxpayer.firstName = ' '; }, key: 'taxpayer.firstName' },
    { name: 'an SSN without dashes', change: f => { f.taxpayer.ssn = '900700101'; }, key: 'taxpayer.ssn' },
    { name: 'a negative age', change: f => { f.taxpayer.age = '-1'; }, key: 'taxpayer.age' },
    { name: 'a fractional age', change: f => { f.taxpayer.age = '40.5'; }, key: 'taxpayer.age' },
    { name: 'an age over 120', change: f => { f.taxpayer.age = '121'; }, key: 'taxpayer.age' },
    { name: 'a missing street', change: f => { f.address.street = ''; }, key: 'address.street' },
    { name: 'a state in lower case letters of the wrong length', change: f => { f.address.state = 'Penn'; }, key: 'address.state' },
    { name: 'a short ZIP', change: f => { f.address.zipCode = '1710'; }, key: 'address.zipCode' },
    { name: 'two letters that are not a state', change: f => { f.address.state = 'ZZ'; }, key: 'address.state' },
    { name: 'a Maryland address with no county', change: f => { f.address.state = 'MD'; f.address.county = ''; }, key: 'address.county' },
    { name: 'wages with letters', change: f => { f.wages = '38k'; }, key: 'wages' },
    { name: 'wages with three decimals', change: f => { f.wages = '10.123'; }, key: 'wages' },
    { name: 'negative withholding', change: f => { f.federalWithholding = '-5'; }, key: 'federalWithholding' },
  ];
  bad.forEach(({ name, change, key }) => {
    it(`refuses ${name}`, () => {
      const form = valid();
      change(form);
      expect(Object.keys(validateForm(form, 'single'))).toContain(key);
    });
  });

  it('needs the spouse on a joint return and ignores the spouse on a single one', () => {
    const form = valid();
    expect(Object.keys(validateForm(form, 'married_joint'))).toEqual(expect.arrayContaining(['spouse.firstName', 'spouse.ssn', 'spouse.age']));
    expect(Object.keys(validateForm(form, 'single'))).toEqual([]);
  });

  it('checks every dependent', () => {
    const form = valid();
    form.dependents = [emptyDependent()];
    expect(Object.keys(validateForm(form, 'single'))).toEqual(expect.arrayContaining(['dependents.0.firstName', 'dependents.0.ssn']));
  });
});

describe('the stored shape', () => {
  it('writes money in cents and leaves out the spouse and the county when they do not apply', () => {
    const form = formFromSources(row());
    form.federalWithholding = '2500';
    const data = toForm1040Data(form, 'single');
    expect(data).toEqual({
      taxpayerInfo: { firstName: 'Pat', lastName: 'Practice-Single', ssn: '900-70-0101', age: 40 },
      address: { street: '1 Practice Way', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
      income: { w2Income: 3800000, federalWithholding: 250000, interest: 0, otherIncome: 0 },
      dependents: [],
    });
  });

  it('adds the spouse on a joint return, the county for Maryland, and a child tax credit flag by age', () => {
    const form = formFromSources(row({
      prefill: {
        taxpayer: { ssn: '900-70-0201', age: 34 },
        spouse: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 },
        dependents: [
          { firstName: 'Robin', lastName: 'Practice-Family', ssn: '900-70-0203', age: 8, relationship: 'child' },
          { firstName: 'Kit', lastName: 'Practice-Family', ssn: '900-70-0205', age: 17, relationship: 'child' },
        ],
        address: { street: '2 Practice Lane', city: 'Baltimore', state: 'MD', zipCode: '21201', county: 'baltimore_city' },
      },
    }));
    const data = toForm1040Data(form, 'married_joint') as Record<string, any>;
    expect(data.spouseInfo).toEqual({ firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 33 });
    expect(data.address.county).toBe('baltimore_city');
    expect(data.dependents.map((d: { childTaxCredit: boolean }) => d.childTaxCredit)).toEqual([true, false]);
  });

  it.each([
    { taxpayerBlind: true, spouseBlind: false, student: false, disabled: false },
    { taxpayerBlind: false, spouseBlind: true, student: true, disabled: false },
    { taxpayerBlind: true, spouseBlind: true, student: true, disabled: true },
  ])('persists and restores blindness, full-time student, and disability flags ($taxpayerBlind/$spouseBlind/$student/$disabled)', ({ taxpayerBlind, spouseBlind, student, disabled }) => {
    const baseRow = row({
      filingStatus: 'married_joint',
      prefill: {
        taxpayer: { ssn: '900-70-0201', age: 66 },
        spouse: { firstName: 'Alex', lastName: 'Practice-Family', ssn: '900-70-0202', age: 65 },
        dependents: [{ firstName: 'Jordan', lastName: 'Practice-Family', ssn: '900-70-0203', age: 21, relationship: 'child' }],
        address: { street: '2 Practice Lane', city: 'Harrisburg', state: 'PA', zipCode: '17101' },
      },
    });
    const form = formFromSources(baseRow);
    form.taxpayer.isBlind = taxpayerBlind;
    form.spouse.isBlind = spouseBlind;
    form.dependents[0]!.fullTimeStudent = student;
    form.dependents[0]!.permanentlyDisabled = disabled;

    const saved = toForm1040Data(form, 'married_joint') as Record<string, any>;
    if (taxpayerBlind) expect(saved.taxpayerInfo.isBlind).toBe(true);
    else expect(saved.taxpayerInfo).not.toHaveProperty('isBlind');
    if (spouseBlind) expect(saved.spouseInfo.isBlind).toBe(true);
    else expect(saved.spouseInfo).not.toHaveProperty('isBlind');
    if (student) expect(saved.dependents[0].fullTimeStudent).toBe(true);
    else expect(saved.dependents[0]).not.toHaveProperty('fullTimeStudent');
    if (disabled) expect(saved.dependents[0].permanentlyDisabled).toBe(true);
    else expect(saved.dependents[0]).not.toHaveProperty('permanentlyDisabled');

    const restored = formFromSources(baseRow, saved);
    expect(restored.taxpayer.isBlind).toBe(taxpayerBlind);
    expect(restored.spouse.isBlind).toBe(spouseBlind);
    expect(restored.dependents[0]!.fullTimeStudent).toBe(student);
    expect(restored.dependents[0]!.permanentlyDisabled).toBe(disabled);
  });
});

describe('the state decides Maryland, not a county name', () => {
  it.each(['PA', 'OH', 'VA', 'DE'])('stores no county for a %s address, even one named Montgomery', (state) => {
    const form = formFromSources(row({ prefill: { taxpayer: { ssn: '900-70-0101', age: 40 }, address: { street: '1 Practice Way', city: 'Anytown', state, zipCode: '17101', county: 'montgomery' } } }));
    expect(form.address.county).toBe('montgomery');
    const data = toForm1040Data(form, 'single') as { address: Record<string, unknown> };
    expect(data.address).not.toHaveProperty('county');
    expect(validateForm(form, 'single')).toEqual({});
  });

  it('stores the county for a Maryland address and asks for it when it is missing', () => {
    const withCounty = formFromSources(row({ prefill: { taxpayer: { ssn: '900-70-0101', age: 40 }, address: { street: '1 Practice Way', city: 'Rockville', state: 'MD', zipCode: '20850', county: 'montgomery' } } }));
    expect((toForm1040Data(withCounty, 'single') as { address: Record<string, unknown> }).address.county).toBe('montgomery');
    const withoutCounty = { ...withCounty, address: { ...withCounty.address, county: '' } };
    expect(Object.keys(validateForm(withoutCounty, 'single'))).toContain('address.county');
  });
});

describe('readiness labels', () => {
  it('names every code in plain words, and says so for one it does not know', () => {
    Object.values(READINESS_LABELS).forEach(label => expect(label.length).toBeGreaterThan(10));
    expect(readinessLabel('taxpayer_advice')).toMatch(/advised/);
    expect(readinessLabel('something_new')).toBe('Not ready: something_new');
  });
});
