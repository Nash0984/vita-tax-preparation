import { describe, expect, it } from 'vitest';
import { compareIntake } from '../../source/lib/intakeCompare';

const intake = {
  primaryFirstName: 'Jordan',
  primaryLastName: 'Practice-Family',
  maritalStatusDec31: 'married_joint',
  metadata: { dependents: 2, income: { wages: 52000, interest: 120, otherIncome: 0 } },
};
const returned = {
  filingStatus: 'married_joint',
  form1040Data: {
    taxpayerInfo: { firstName: 'Jordan', lastName: 'Practice-Family' },
    dependents: [{}, {}],
    income: { w2Income: 5200000, interest: 12000, otherIncome: 0 },
  },
};

describe('compareIntake', () => {
  it('lines up the intake with the return, converting the return from cents to dollars', () => {
    const rows = compareIntake(intake, returned);
    expect(rows.map(r => [r.label, r.atIntake, r.onReturn, r.same])).toEqual([
      ['Taxpayer name', 'Jordan Practice-Family', 'Jordan Practice-Family', true],
      ['Filing status', 'Married filing jointly', 'Married filing jointly', true],
      ['Dependents', '2', '2', true],
      ['Wages from W-2', '$52,000.00', '$52,000.00', true],
      ['Interest', '$120.00', '$120.00', true],
      ['Other taxable income', '$0.00', '$0.00', true],
    ]);
  });

  it('marks every difference', () => {
    const rows = compareIntake(intake, {
      filingStatus: 'single',
      form1040Data: {
        taxpayerInfo: { firstName: 'Jordan', lastName: 'Practise-Family' },
        dependents: [{}],
        income: { w2Income: 5300000, interest: 12000, otherIncome: 100 },
      },
    });
    expect(rows.filter(r => r.same === false).map(r => r.label)).toEqual(['Taxpayer name', 'Filing status', 'Dependents', 'Wages from W-2', 'Other taxable income']);
  });

  it('says "Not given" for a value the intake lacks, and does not call it a difference', () => {
    const rows = compareIntake({ primaryFirstName: null, primaryLastName: null, maritalStatusDec31: null, metadata: {} }, returned);
    expect(rows.every(r => r.atIntake === 'Not given' && r.same === null)).toBe(true);
  });

  it('says "Not entered" for a value the return lacks', () => {
    const rows = compareIntake(intake, { filingStatus: null, form1040Data: {} });
    expect(rows.find(r => r.label === 'Wages from W-2')).toMatchObject({ onReturn: 'Not entered', same: false });
    expect(rows.find(r => r.label === 'Dependents')).toMatchObject({ onReturn: '0', same: false });
  });

  it('tolerates a half-cent of rounding in dollars', () => {
    const rows = compareIntake({ ...intake, metadata: { dependents: 0, income: { wages: 100.5, interest: 0, otherIncome: 0 } } }, { filingStatus: 'married_joint', form1040Data: { income: { w2Income: 10050 } } });
    expect(rows.find(r => r.label === 'Wages from W-2')?.same).toBe(true);
  });
});
