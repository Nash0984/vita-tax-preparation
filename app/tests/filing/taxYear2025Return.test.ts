import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { parseStringPromise } from 'xml2js';
import { form1040ReturnFacts, ReturnFactsMissingError } from '../../server/filing/form1040ReturnFacts';
import { figuresToStoreFor2025 } from '../../server/filing/taxYear2025Return';
import { buildReturnDocumentData } from '../../server/filing/returnDocumentData';
import { vitaTaxRulesEngine } from '../../server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { Form1040Generator } from '../../server/tax/form1040Generator';
import { Form1040XmlGenerator } from '../../server/tax/form1040XmlGenerator';
import { PRACTICE_HOUSEHOLDS } from '../../server/vita/demo/practiceHouseholds';
import { storedForm1040For2025 } from '../../shared/form1040For2025';

/** A practice household as the preparer's page stores it. */
function practiceReturn(id: string, federalWithholding = 0) {
  const h = PRACTICE_HOUSEHOLDS.find((household) => household.id === id)!;
  return {
    id, taxYear: 2025, filingStatus: h.filingStatus,
    form1040Data: {
      taxpayerInfo: { firstName: h.firstName, lastName: h.lastName, ...h.taxpayer },
      ...(h.spouse ? { spouseInfo: h.spouse } : {}),
      address: h.address,
      income: { w2Income: h.wages * 100, interest: h.interest * 100, otherIncome: h.otherIncome * 100, federalWithholding: federalWithholding * 100 },
      dependents: h.dependentList,
    },
  };
}

async function calculated(id: string, federalWithholding = 0) {
  const ret = practiceReturn(id, federalWithholding);
  const { form1040 } = await vitaTaxRulesEngine.calculateFederalOnly(form1040ReturnFacts(ret as never, 2025));
  if (form1040?.taxYear !== 2025) throw new Error('expected 2025 lines');
  const { stored, columns } = figuresToStoreFor2025(form1040);
  return { ...ret, ...columns, form1040Data: { ...ret.form1040Data, form1040For2025: stored } };
}

describe('the 2025 practice households', () => {
  // Each amount follows from the 2025 forms, Tax Table and EIC Table.
  it.each([
    ['practice-single-wages', 3_000, { line15: 22_250, line24: 2_435, line34: 565 }],
    ['practice-family-two-children', 0, { line11a: 52_120, line16: 2_063, line19: 2_063, line24: 0, line28: 2_337 }],
    ['practice-parent-one-child', 0, { line15: 7_375, line16: 738, line19: 738, line28: 1_462 }],
    ['practice-retiree-pension', 1_200, { line12e: 17_750, line13b: 6_000, line24: 0, line27a: 0, line34: 1_200 }],
    ['practice-border-commuter', 0, { line11a: 44_040, line15: 28_290, line34: 0 }],
  ])('%s with $%i withheld', async (id, withheld, lines) => {
    const { form1040Data } = await calculated(id, withheld);
    expect(form1040Data.form1040For2025.lines).toMatchObject(lines);
  });
});

describe('the printed copy and the filing XML', () => {
  it('show the same credits, tax and refund as the stored lines', async () => {
    const ret = await calculated('practice-family-two-children', 1_000);
    const { lines } = ret.form1040Data.form1040For2025;
    const { personalInfo, taxInput, taxResult } = buildReturnDocumentData(ret);
    expect(taxResult).toMatchObject({
      eitc: lines.line27a * 100, childTaxCredit: lines.line19 * 100, additionalChildTaxCredit: lines.line28 * 100,
      refund: lines.line34 * 100, totalTax: 0,
    });
    const xml = await new Form1040XmlGenerator().generateForm1040XML(personalInfo, taxInput, taxResult, { taxYear: 2025 });
    const { Return: { ReturnData: { IRS1040: form } } } = await parseStringPromise(xml, { explicitArray: false });
    expect(form).toMatchObject({
      TaxAmt: String(lines.line16), ChildTaxCreditAmt: String(lines.line19), TotalCreditsAmt: String(lines.line19),
      TotalTaxAmt: '0', TotalPaymentsAmt: String(lines.line33), RefundAmt: String(lines.line34),
    });
  });

  it('print the senior deduction on its own row', async () => {
    const ret = await calculated('practice-retiree-pension', 1_200);
    const { personalInfo, taxInput, taxResult } = buildReturnDocumentData(ret);
    expect(taxResult).toMatchObject({ deduction: 2_375_000, deductionBreakdown: { standardDeduction: 1_775_000 } });
    const pdf = await new Form1040Generator().generateForm1040(personalInfo, taxInput, taxResult, {
      taxYear: 2025, form1040For2025: storedForm1040For2025(ret.form1040Data)!,
    });
    const text = [...pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
      .map(([, body]) => { try { return inflateSync(Buffer.from(body!, 'latin1')).toString('latin1'); } catch { return ''; } })
      .join('\n').replace(/<([0-9A-F]+)> Tj/g, (_all, hex: string) => Buffer.from(hex, 'hex').toString('latin1'));
    expect(text).toContain('Senior deduction (Schedule 1-A)');
    expect(text).toContain('$17,750.00');
    expect(text).toContain('$6,000.00');
    expect(text).toContain('$1,200.00');
  });
});

describe('facts a 2025 return needs', () => {
  it('refuses a missing age, and a count of dependents with no ages', () => {
    const ret = practiceReturn('practice-single-wages');
    const noAge = { ...ret, form1040Data: { ...ret.form1040Data, taxpayerInfo: { firstName: 'Pat' } } };
    expect(() => form1040ReturnFacts(noAge as never, 2025)).toThrow(/age of the taxpayer at the end of 2025/);
    const countOnly = { ...ret, form1040Data: { ...ret.form1040Data, dependents: 2 } };
    expect(() => form1040ReturnFacts(countOnly as never, 2025)).toThrow(ReturnFactsMissingError);
  });
});

describe('Maryland, from the 2025 Resident Booklet', () => {
  const maryland = async (facts: { age: number; wages: number; dependents?: { age: number; relationship: 'other_dependent' }[] }) =>
    vitaTaxRulesEngine.calculateTax({
      filingStatus: 'single', taxYear: 2025, wages: facts.wages * 100, otherIncome: 0, numberOfQualifyingChildren: 0,
      dependents: facts.dependents?.length ?? 0, dependentDetails: facts.dependents ?? [], taxpayerAge: facts.age,
      marylandCounty: 'baltimore_city', marylandResidentMonths: 12,
    });

  it('adds $1,000 to the exemptions at 65, and doubles the exemption of a dependent of 65', async () => {
    const at40 = (await maryland({ age: 40, wages: 30_000 })).marylandTax.marylandTaxableIncome;
    expect(at40).toBe((30_000 - 3_350 - 3_200) * 100);
    expect((await maryland({ age: 65, wages: 30_000 })).marylandTax.marylandTaxableIncome).toBe(at40 - 100_000);
    const parent = [{ age: 70, relationship: 'other_dependent' as const }];
    expect((await maryland({ age: 40, wages: 30_000, dependents: parent })).marylandTax.marylandTaxableIncome).toBe(at40 - 640_000);
  });

  it('keeps its own earned income credit for a filer of 22 who has no federal credit', async () => {
    const { federalTax, marylandTax } = await maryland({ age: 22, wages: 9_000 });
    expect(federalTax.eitc).toBe(0);
    expect(marylandTax.marylandEITC).toBeGreaterThan(0);
    expect((await maryland({ age: 66, wages: 9_000 })).marylandTax.marylandEITC).toBe(0);
  });
});
