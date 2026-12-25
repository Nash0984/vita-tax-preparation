import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Builder, parseStringPromise } from 'xml2js';
import { Form1040XmlGenerator } from '../../server/tax/form1040XmlGenerator';
import { form1040WholeDollars } from '../../server/tax/form1040WholeDollars';
import { buildReturnDocumentData } from '../../server/filing/returnDocumentData';
import { createMefSubmissionId, isMefSubmissionId } from '../../server/filing/mefSubmissionId';
import { vitaTaxRulesEngine } from '../../server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine';
import { getFederalTaxTableCents } from '../../server/tax/authority/programs/federal/income-tax/federalTaxTable';
import { mefAcknowledgement } from '../fixtures/mefAcknowledgement';

describe('TY2025 Form 1040 line 16', () => {
  it.each([
    [4_500_000, 2_925_000, 327_500],
    [4_600_000, 3_025_000, 339_500],
    [11_575_000, 10_000_000, 1_691_400],
  ])('computes wages of %i cents using the applicable IRS method', async (wages, taxable, tax) => {
    const result = await vitaTaxRulesEngine.calculateTax({
      filingStatus: 'single', taxYear: 2025, wages, otherIncome: 0,
      numberOfQualifyingChildren: 0, dependents: 0,
      marylandCounty: 'baltimore_city', marylandResidentMonths: 12,
    });
    expect(result.federalTax).toMatchObject({
      taxableIncome: taxable, incomeTaxBeforeCredits: tax,
    });
  });

  it('uses the filing status column and exclusive upper bound', () => {
    expect(getFederalTaxTableCents(2025, 29_249, 'single')).toBe(326_900);
    expect(getFederalTaxTableCents(2025, 29_250, 'married_joint')).toBe(303_600);
    expect(getFederalTaxTableCents(2025, 29_250, 'married_separate')).toBe(327_500);
    expect(getFederalTaxTableCents(2025, 29_250, 'head_of_household')).toBe(317_300);
    expect(getFederalTaxTableCents(2025, 99_999, 'single')).toBe(1_690_900);
    expect(getFederalTaxTableCents(2025, 100_000, 'single')).toBeUndefined();
    expect(getFederalTaxTableCents(2025, 0, 'single')).toBe(0);
  });
});

it('uses the processing date, not the tax year, in outgoing MeF IDs', () => {
  const leap = createMefSubmissionId('012345', new Date('2028-12-31T23:59:59Z'));
  expect(leap).toMatch(/^0123452028366[a-z0-9]{7}$/);
  expect(isMefSubmissionId(leap)).toBe(true);
  expect(isMefSubmissionId('0123452027366abc1234')).toBe(false);
  expect(isMefSubmissionId('0123452027000abc1234')).toBe(false);
  expect(isMefSubmissionId('0123452027001ABC1234')).toBe(false);
  expect(createMefSubmissionId('012345', new Date('2029-01-01T00:00:00Z')))
    .toMatch(/^0123452029001[a-z0-9]{7}$/);
});

it('rounds cents once on the completed line, including negative adjustments', () => {
  expect([49, 50, 149, 150, -49, -50, -150].map(form1040WholeDollars))
    .toEqual([0, 1, 1, 2, 0, -1, -2]);
  expect(() => form1040WholeDollars(NaN)).toThrow('integer cents');
});

const schemaFile = fileURLToPath(new URL('../fixtures/form1040-amount-subset.xsd', import.meta.url));

interface XmlValidation {
  status: number | null;
  diagnostics: string;
}

function validateXml(schema: string, xml: string): XmlValidation {
  const result = spawnSync(process.env.XMLLINT ?? 'xmllint', [
    '--nonet', '--noout', '--schema', schema, '-',
  ], { input: xml, encoding: 'utf8' });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        'XML schema validation requires xmllint (provided by libxml2); install it or set XMLLINT to its executable path.',
        { cause: result.error },
      );
    }
    throw result.error;
  }
  return { status: result.status, diagnostics: result.stderr };
}

function syntheticReturnData(taxYear = 2025) {
  return buildReturnDocumentData({
    taxYear, filingStatus: 'single',
    adjustedGrossIncome: 4_500_050, taxableIncome: 2_925_050,
    form1040Data: {
      taxpayerInfo: { firstName: 'Synthetic', lastName: 'Filer', age: 35, ssn: '900-00-5678' },
      address: { street: '1 Test Way', city: 'Baltimore', state: 'MD', zipCode: '21202' },
      income: { w2Income: 4_500_049, capitalGains: -150 },
      deductions: { standardDeductionAmount: 1_575_000 },
      calculations: {
        incomeTax: 327_500, totalTax: 327_500,
        marginalTaxRate: 0.12, effectiveTaxRate: 0.0728,
      },
    },
  });
}

async function generateSyntheticReturn(taxYear = 2025): Promise<string> {
  const { personalInfo, taxInput, taxResult } = syntheticReturnData(taxYear);
  return new Form1040XmlGenerator().generateForm1040XML(
    personalInfo,
    { ...taxInput, unemploymentCompensation: 25, selfEmploymentIncome: { gross: 55, expenses: 30 } },
    taxResult, { taxYear },
  );
}

it('formats TY2025 XML without losing rate data or changing TY2024 serialization', async () => {
  const { taxResult } = syntheticReturnData();
  const { Return: { ReturnHeader, ReturnData } } =
    await parseStringPromise(await generateSyntheticReturn(), { explicitArray: false });
  expect(ReturnHeader.$.binaryAttachmentCnt).toBe('0');
  expect(ReturnHeader.ReturnTs).toMatch(/T\d{2}:\d{2}:\d{2}Z$/);
  expect(ReturnData.$.documentCnt).toBe('1');
  expect(ReturnData.IRS1040).toMatchObject({
    $: { documentId: 'IRS1040' },
    IndividualReturnFilingStatusCd: '1',
    VirtualCurAcquiredDurTYInd: 'false',
  });
  expect(ReturnData.IRS1040).not.toHaveProperty('MarginalTaxRate');
  expect(ReturnData.IRS1040).not.toHaveProperty('EffectiveTaxRate');
  expect(taxResult).toMatchObject({ marginalTaxRate: 0.12, effectiveTaxRate: 0.0728 });
  const priorYear = await parseStringPromise(await generateSyntheticReturn(2024), { explicitArray: false });
  expect(priorYear.Return.ReturnData.IRS1040).toMatchObject({
    FilingStatus: '1', MarginalTaxRate: '0.1200', EffectiveTaxRate: '0.0728',
  });
});

async function generatedAmounts() {
  const xml = await generateSyntheticReturn();
  const { Return: { ReturnHeader, ReturnData: { IRS1040 } } } =
    await parseStringPromise(xml, { explicitArray: false });
  expect(ReturnHeader.SubmissionId).toBeUndefined();
  const amounts = {
    WagesSalariesAndTipsAmt: IRS1040.WagesSalariesAndTipsAmt,
    CapitalGainLossAmt: IRS1040.CapitalGainLossAmt,
    TotalAdditionalIncomeAmt: IRS1040.TotalAdditionalIncomeAmt,
    AdjustedGrossIncomeAmt: IRS1040.AdjustedGrossIncomeAmt,
    TaxableIncomeAmt: IRS1040.TaxableIncomeAmt,
    TaxAmt: IRS1040.TaxAmt,
  };
  return amounts;
}

it('validates the emitted amount subset offline and rejects decimal XML', async () => {
  const amounts = await generatedAmounts();
  expect(amounts).toEqual({
    WagesSalariesAndTipsAmt: '45000', CapitalGainLossAmt: '-2', TotalAdditionalIncomeAmt: '1',
    AdjustedGrossIncomeAmt: '45001', TaxableIncomeAmt: '29251', TaxAmt: '3275',
  });
  const projected = new Builder().buildObject({
    IRS1040: { $: { xmlns: 'http://www.irs.gov/efile' }, ...amounts },
  });
  expect(validateXml(schemaFile, projected).status).toBe(0);
  expect(validateXml(schemaFile, projected.replace('>3275<', '>3275.50<')).status).toBe(3);
});

// The IRS schema bundle is public but not vendored here. These two tests run only
// when an environment variable points at a local copy. See README, "IRS schema tests".
const SCHEMA_DIR_SKIP =
  'IRS TY2025 MeF schema bundle not found. Set VITA_TY2025_MEF_SCHEMA_DIR to the unzipped bundle folder.';
const RETURN_XSD_SKIP =
  'IRS TY2025 Form 1040 return XSD not found. Set VITA_TY2025_OFFICIAL_RETURN_XSD to Return1040.xsd, or set VITA_TY2025_MEF_SCHEMA_DIR.';

const officialRoot = process.env.VITA_TY2025_MEF_SCHEMA_DIR;
it(
  'validates projected return amounts and synthetic acknowledgements against IRS TY2025 XSDs',
  async (ctx) => {
    if (!officialRoot) ctx.skip(SCHEMA_DIR_SKIP);
    const amounts = await generatedAmounts();
    const projected = new Builder().buildObject({
      IRS1040: {
        $: { xmlns: 'http://www.irs.gov/efile', documentId: 'IRS1040' },
        IndividualReturnFilingStatusCd: 1, VirtualCurAcquiredDurTYInd: false, ...amounts,
        RefundProductCd: 'NO FINANCIAL PRODUCT',
      },
    });
    const form = path.join(officialRoot!, 'IndividualIncomeTax/Ind1040/IRS1040/IRS1040.xsd');
    const ack = path.join(officialRoot!, 'Common/efileAttachments.xsd');
    const id = '1234562026091abc1234';
    for (const [schema, xml] of [
      [form, projected], [ack, mefAcknowledgement(id)], [ack, mefAcknowledgement(id, 'Rejected')],
    ]) {
      const validation = validateXml(schema, xml);
      expect(validation.status, validation.diagnostics).toBe(0);
    }
    const invalid = validateXml(form, projected.replace('>3275<', '>3275.50<'));
    expect(invalid.status, invalid.diagnostics).toBe(3);
    expect(invalid.diagnostics).toContain("not a valid value");
  },
  20_000,
);

const fullReturnSchema = process.env.VITA_TY2025_OFFICIAL_RETURN_XSD ??
  (officialRoot && path.join(officialRoot, 'IndividualIncomeTax/Ind1040/Return1040.xsd'));
it(
  'validates the complete generated wages-only return against the specified IRS release',
  async (ctx) => {
    if (!fullReturnSchema) ctx.skip(RETURN_XSD_SKIP);
    const source = readFileSync(fullReturnSchema!, 'utf8');
    const release = source.match(/name="returnVersion"[^>]*fixed="(2025v5\.[3467])"/)?.[1];
    if (release !== '2025v5.3' && release !== '2025v5.4' && release !== '2025v5.6' && release !== '2025v5.7') {
      throw new Error('The supplied XSD is not a supported IRS TY2025 Form 1040 release.');
    }
    const { personalInfo, taxInput, taxResult } = syntheticReturnData();
    const xml = await new Form1040XmlGenerator().generateForm1040XML(
      personalInfo, { ...taxInput, capitalGains: 0, w2Income: {
        ...taxInput.w2Income!, taxpayerWages: 4_500_000, federalWithholding: 300_000,
      } }, {
        ...taxResult, totalIncome: 4_500_000, adjustedGrossIncome: 4_500_000,
        taxableIncome: 2_925_000, federalWithholding: 300_000, refund: -27_500,
      }, {
        taxYear: 2025, originatorEfin: '123456', softwareId: '25000000',
        mef2025: { returnVersion: release, primaryNameControl: 'FILE', onlineSelfSelect: {
          primaryBirthDate: '1990-01-01', primarySignaturePin: '12345',
          primarySignatureDate: '2026-04-01', primaryPriorYearAgiCents: 4_250_000,
        } },
      },
    );
    const validation = validateXml(fullReturnSchema!, xml);
    expect(validation.status, validation.diagnostics).toBe(0);
    const { Return: { ReturnData: { IRS1040: form } } } =
      await parseStringPromise(xml, { explicitArray: false });
    expect(form).toMatchObject({ TaxableIncomeAmt: '29250', TaxAmt: '3275', OwedAmt: '275' });
    // TY2025v3.0 F1040-066-09: on a wages-only return with no other
    // payments/refundable credits, total payments equals withholding.
    expect(form.TotalPaymentsAmt).toBe(form.WithholdingTaxAmt);
  },
  20_000,
);
