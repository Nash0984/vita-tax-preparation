import { describe, expect, it } from 'vitest';
import { emptyPaForm, paBodyFromForm, paFormFromInput } from '../../source/lib/paForm';

const filled = {
  ...emptyPaForm(),
  compensationIncome: '38000',
  interestIncome: '120',
  netBusinessProfit: '-500',
  paWithholding: '1100',
  paResidentCredit: '0',
  federalEarnedIncomeCredit: '0',
  eligibilityIncomeDollars: '38120',
  filingCategory: 'unmarried_separated_deceased',
  dependentChildren: '2',
};

describe('paBodyFromForm', () => {
  it('turns the typed text into whole numbers and the nested objects the server wants', () => {
    const body = paBodyFromForm(filled);
    expect(body).toMatchObject({
      taxYear: 2025,
      compensationIncome: 38000,
      interestIncome: 120,
      dividendIncome: 0,
      netBusinessProfit: -500,
      paWithholding: 1100,
      estimatedPayments: 0,
      paResidentCredit: 0,
      federalEarnedIncomeCredit: 0,
      taxForgiveness: { eligibilityIncomeDollars: 38120, filingCategory: 'unmarried_separated_deceased', dependentChildren: 2 },
    });
    expect('philadelphia' in body).toBe(false);
  });

  it('adds the Philadelphia block only when it is ticked', () => {
    const body = paBodyFromForm({ ...filled, includePhiladelphia: true, phillyStatus: 'nonresident', wagesBeforeJuly1: '10000', wagesOnOrAfterJuly1: '5000', wageTaxWithheld: '300' });
    expect(body.philadelphia).toEqual({ resident: false, wagesBeforeJuly1: 10000, wagesOnOrAfterJuly1: 5000, wageTaxWithheld: 300 });
  });
});

describe('paFormFromInput', () => {
  it('is the inverse of paBodyFromForm', () => {
    for (const form of [filled, { ...filled, includePhiladelphia: true, phillyStatus: 'resident', wagesBeforeJuly1: '10000', wagesOnOrAfterJuly1: '5000', wageTaxWithheld: '300' }]) {
      const body = paBodyFromForm(form);
      const back = paFormFromInput(body);
      expect(paBodyFromForm(back)).toEqual(body);
    }
  });

  it('shows stored zeros as 0, not as blank, and falls back to the empty form for missing parts', () => {
    const form = paFormFromInput({ taxYear: 2025, compensationIncome: 0, paResidentCredit: 0, federalEarnedIncomeCredit: 0, taxForgiveness: { eligibilityIncomeDollars: 0, filingCategory: 'married', dependentChildren: 0 } });
    expect(form.compensationIncome).toBe('0');
    expect(form.filingCategory).toBe('married');
    expect(form.interestIncome).toBe('');
    expect(form.includePhiladelphia).toBe(false);
  });

  it('copes with a record that is not an object', () => {
    expect(paFormFromInput(null)).toEqual(emptyPaForm());
    expect(paFormFromInput('x')).toEqual(emptyPaForm());
  });
});

describe('the spouse amounts', () => {
  it('sends the spouse amounts only when the box is ticked, and takes them back from a stored record', () => {
    const base = { ...emptyPaForm(), compensationIncome: '60000', netBusinessProfit: '10000', filingCategory: 'married', eligibilityIncomeDollars: '70000' };
    expect('spouse' in paBodyFromForm(base)).toBe(false);
    const ticked = { ...base, includeSpouse: true, spouseNetBusinessProfit: '-4000', spouseNetGainFromProperty: '', spouseRentalRoyaltyIncome: '1200' };
    const body = paBodyFromForm(ticked);
    expect(body.spouse).toEqual({ netBusinessProfit: -4000, netGainFromProperty: 0, rentalRoyaltyIncome: 1200 });
    const back = paFormFromInput(body);
    expect(back.includeSpouse).toBe(true);
    expect(back.spouseNetBusinessProfit).toBe('-4000');
    expect(paBodyFromForm(back)).toEqual(body);
  });
});
