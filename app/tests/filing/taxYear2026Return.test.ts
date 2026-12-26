import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { form1040ReturnFacts, ReturnFactsMissingError } from '../../server/filing/form1040ReturnFacts';
import { figuresToStoreFor2026, reviewDocumentFor2026 } from '../../server/filing/taxYear2026Return';
import { buildReturnDocumentData } from '../../server/filing/returnDocumentData';
import { calculateForm1040For2026 } from '../../server/tax/authority/programs/federal/income-tax/form-1040-line-by-line';
import { Form1040Generator } from '../../server/tax/form1040Generator';
import { storedForm1040For2026 } from '../../shared/form1040For2026';

const formData = {
  taxpayerInfo: { firstName: 'Morgan', lastName: 'Practice-Newyear', ssn: '900-70-0601', age: 36 },
  spouseInfo: { firstName: 'Taylor', lastName: 'Practice-Newyear', ssn: '900-70-0602', age: 35 },
  address: { street: '6 Practice Circle', city: 'Raleigh', state: 'NC', zipCode: '27601' },
  income: { w2Income: 4100000, federalWithholding: 50000, interest: 8000, otherIncome: 0 },
  dependents: [
    { firstName: 'Avery', lastName: 'Practice-Newyear', ssn: '900-70-0603', age: 10, relationship: 'child' },
    { firstName: 'Rowan', lastName: 'Practice-Newyear', ssn: '900-70-0604', age: 4, relationship: 'child' },
  ],
};
const ret = (form1040Data: unknown = formData, filingStatus = 'married_joint') =>
  ({ id: 'ret-2026', filingStatus, form1040Data }) as never;

const result = (refundedCreditRuleInForce = true) =>
  calculateForm1040For2026({
    filingStatus: 'married_joint',
    taxpayer: { age: 36 },
    spouse: { age: 35 },
    dependents: [
      { age: 10, relationship: 'child' },
      { age: 4, relationship: 'child' },
    ],
    wages: 4100000,
    investmentIncome: 8000,
    federalWithholding: 50000,
    refundedCreditRuleInForce,
  });

const calculated = (inForce = true) => {
  const { stored, columns } = figuresToStoreFor2026(result(inForce));
  return { taxYear: 2026, id: 'ret-2026', filingStatus: 'married_joint', ...columns, form1040Data: { ...formData, form1040For2026: stored } };
};

const SEALS = [
  { role: 'taxpayer' as const, answeredAt: '2027-02-01T15:00:00.000Z', seal: 'a'.repeat(64) },
  { role: 'spouse' as const, answeredAt: '2027-02-01T16:00:00.000Z', seal: 'b'.repeat(64) },
];

describe('facts a 2026 return needs', () => {
  it('reads every age and the withholding from the stored form', () => {
    expect(form1040ReturnFacts(ret(), 2026)).toEqual({
      taxpayerAge: 36,
      taxpayerIsBlind: false,
      spouseAge: 35,
      spouseIsBlind: false,
      dependents: 2,
      dependentDetails: [
        { age: 10, relationship: 'child', fullTimeStudent: false, permanentlyDisabled: false },
        { age: 4, relationship: 'child', fullTimeStudent: false, permanentlyDisabled: false },
      ],
      federalWithholding: 50000,
      filingStatus: 'married_joint',
      taxYear: 2026,
      wages: 4100000,
      investmentIncome: 8000,
      otherIncome: 8000,
      numberOfQualifyingChildren: 2,
    });
  });

  it.each([
    ['the taxpayer', { ...formData, taxpayerInfo: { ...formData.taxpayerInfo, age: undefined } }],
    ['the spouse', { ...formData, spouseInfo: { ...formData.spouseInfo, age: '' } }],
    ['dependent 2', { ...formData, dependents: [formData.dependents[0], { ...formData.dependents[1], age: null }] }],
  ])('refuses without the age of %s and says whose it is', (whose, data) => {
    expect(() => form1040ReturnFacts(ret(data), 2026)).toThrow(ReturnFactsMissingError);
    expect(() => form1040ReturnFacts(ret(data), 2026)).toThrow(new RegExp(`age of ${whose} `));
  });

  it('refuses a filing status the 2026 calculation does not cover', () => {
    expect(() => form1040ReturnFacts(ret(formData, 'widow'), 2026)).toThrow(/not supported for 2026/);
  });
});

describe('what is stored after a 2026 calculation', () => {
  it('keeps the form lines and leaves the refund unknown until Schedule 3-A is answered', () => {
    const { stored, columns } = figuresToStoreFor2026(result());
    expect(stored.schedule3A).toMatchObject({ formStatus: 'draft', ruleInForce: true, answerNeeded: true });
    expect(stored.schedule3A.refundedPart).toBeGreaterThan(0);
    expect(stored.lines.line32b).toBeNull();
    expect(stored.lines.line34).toBeNull();
    expect(columns.refundAmount).toBeNull();
    expect(columns.adjustedGrossIncome).toBe(4108000);
    expect(columns.totalTax).toBe(stored.lines.line24a! * 100);
    expect(stored.refundOrOwed.creditsPaidOut - stored.refundOrOwed.creditsNotPaidOut).toBe(stored.schedule3A.refundedPart);
  });

  it('stores one refund when the rule is paused', () => {
    const { stored, columns } = figuresToStoreFor2026(result(false));
    expect(stored.schedule3A.answerNeeded).toBe(false);
    expect(columns.refundAmount).toBe(stored.refundOrOwed.creditsPaidOut * 100);
  });

  it('is not read as 2026 figures when a return has none', () => {
    expect(storedForm1040For2026(formData)).toBeNull();
    expect(storedForm1040For2026(null)).toBeNull();
  });
});

describe('the review copy', () => {
  it('says it is not an IRS file and carries the people and the lines', () => {
    const xml = reviewDocumentFor2026(calculated() as never, SEALS);
    expect(xml).toContain('<ReturnReviewDocument taxYear="2026" forFiling="false">');
    expect(xml).toContain('It is not an IRS file and it cannot be sent to the IRS.');
    expect(xml).not.toContain('irs.gov/efile');
    expect(xml).toContain('900-70-0604');
    expect(xml).toContain('Waits for Schedule 3-A');
    // It shows who answered and when, and never an answer.
    expect(xml).toContain(`<Answered by="spouse" at="2027-02-01T16:00:00.000Z" seal="${'b'.repeat(64)}"/>`);
    expect(xml).not.toMatch(/citizen|eligible|authorized/i);
  });

  it('is the same text for the same return, so a signature over it still matches', () => {
    expect(reviewDocumentFor2026(calculated() as never, SEALS)).toBe(reviewDocumentFor2026(calculated() as never, SEALS));
  });

  it('refuses a return that was not calculated', () => {
    expect(() => reviewDocumentFor2026(ret(), [])).toThrow(/Calculate the return first/);
  });
});

describe('the printed copy', () => {
  it('shows the credits from the stored lines', () => {
    const { taxResult } = buildReturnDocumentData(calculated(false));
    const { stored } = figuresToStoreFor2026(result(false));
    expect(taxResult.eitc).toBe(stored.lines.line27a! * 100);
    expect(taxResult.childTaxCredit).toBe(stored.lines.line19! * 100);
    expect(taxResult.additionalChildTaxCredit).toBe(stored.lines.line28! * 100);
    expect(taxResult.refund).toBe(stored.lines.line34! * 100);
  });

  it('prints as a draft with both results', async () => {
    const data = calculated();
    const { personalInfo, taxInput, taxResult } = buildReturnDocumentData(data);
    const pdf = await new Form1040Generator().generateForm1040(personalInfo, taxInput, taxResult, {
      taxYear: 2026,
      includeWatermark: true,
      form1040For2026: storedForm1040For2026(data.form1040Data)!,
    });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });
});
