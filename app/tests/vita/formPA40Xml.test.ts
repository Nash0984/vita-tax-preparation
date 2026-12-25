import { parseStringPromise } from 'xml2js';
import { describe, expect, it } from 'vitest';
import {
  FormPA40XmlGenerator,
  PA_EFILE_XSD_PATH,
} from '../../server/vita/pa40/formPA40XmlGenerator';
import { FormPA40Generator } from '../../server/vita/pa40/formPA40Generator';
import {
  PRACTICE_SPOUSE_SSN,
  federalResult,
  householdInput,
  paInputHighIncome,
  personalInfo,
  phillyPersonalInfo,
} from './paFixtures';

const calc = new FormPA40Generator();
const xmlGen = new FormPA40XmlGenerator();

async function build(
  overrides: {
    info?: typeof personalInfo;
    household?: typeof householdInput;
    pa?: typeof paInputHighIncome;
    fed?: ReturnType<typeof federalResult>;
  } = {},
) {
  const info = overrides.info ?? personalInfo;
  const household = overrides.household ?? householdInput;
  const pa = overrides.pa ?? paInputHighIncome;
  const fed = overrides.fed ?? federalResult();
  const result = calc.calculatePATax(fed, pa, 2025);
  if (info.philadelphiaResident) {
    result.phillyWageTax = calc.calculatePhillyWageTax(pa, info, 2025);
  }
  const xml = await xmlGen.generateFormPA40XML(info, household, fed, result, pa, { taxYear: 2025 });
  return { xml, result };
}

describe('FormPA40XmlGenerator', () => {
  it('writes the PA e-file envelope with version and namespace', async () => {
    const { xml } = await build();
    const doc = await parseStringPromise(xml, { explicitArray: false });
    expect(doc.PennsylvaniaReturn.$.returnVersion).toBe('2025v1.0');
    expect(doc.PennsylvaniaReturn.$.xmlns).toBe('http://www.revenue.pa.gov/efile');
    expect(Object.keys(doc.PennsylvaniaReturn).filter((k) => k !== '$')).toEqual(['Header', 'FormPA40']);
  });

  it('writes the SSN as 9 bare digits in the header', async () => {
    const { xml } = await build();
    expect(xml).toContain('<SSN>900700001</SSN>');
    expect(xml).not.toContain('900-70-0001');
  });

  it('generates a unique PA40 submission id: PA40-YYYYMMDDHHMMSS-XXXXXXXXXX', async () => {
    const before = new Date();
    const a = (await build()).xml.match(/<SubmissionId>([^<]+)</)![1]!;
    const b = (await build()).xml.match(/<SubmissionId>([^<]+)</)![1]!;
    expect(a).toMatch(/^PA40-\d{14}-[A-Za-z0-9_-]{10}$/);
    expect(a).not.toBe(b);
    const stamp = a.slice(5, 19);
    const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:${stamp.slice(10, 12)}:${stamp.slice(12, 14)}Z`;
    expect(Math.abs(new Date(iso).getTime() - before.getTime())).toBeLessThan(5000);
  });

  it('maps each filing status to its XML value', async () => {
    const cases: Array<[typeof householdInput.filingStatus, string]> = [
      ['single', 'Single'],
      ['married_separate', 'MarriedFilingSeparately'],
      ['head_of_household', 'HeadOfHousehold'],
      ['qualifying_widow', 'QualifyingWidow'],
    ];
    for (const [status, expected] of cases) {
      const { xml } = await build({ household: { ...householdInput, filingStatus: status } });
      expect(xml).toContain(`<FilingStatus>${expected}</FilingStatus>`);
    }
  });

  it('includes spouse for married filing jointly', async () => {
    const info = { ...personalInfo, spouseFirstName: 'Spouse', spouseLastName: 'Practice', spouseSSN: PRACTICE_SPOUSE_SSN };
    const { xml } = await build({ info, household: { ...householdInput, filingStatus: 'married_joint' } });
    expect(xml).toContain('<FilingStatus>MarriedFilingJointly</FilingStatus>');
    expect(xml).toContain('<SSN>900700002</SSN>');
  });

  it('formats money to two decimals and the flat rate as a percent', async () => {
    const { xml } = await build();
    const doc = await parseStringPromise(xml, { explicitArray: false });
    const f = doc.PennsylvaniaReturn.FormPA40;
    expect(f.Income.TotalPAIncome).toBe('30000.00');
    expect(f.Tax.PAFlatRate).toBe('3.07');
    expect(f.Tax.StateTax).toBe('921.00');
    expect(f.Credits.ForgivenessPct).toBe('0');
    expect(f.TaxAfterCredits).toBe('921.00');
  });

  it('labels a refund and an amount owed', async () => {
    const refund = await parseStringPromise(
      (await build({ pa: { ...paInputHighIncome, paWithholding: 1500 } })).xml,
      { explicitArray: false },
    );
    expect(refund.PennsylvaniaReturn.FormPA40.RefundOrOwed).toEqual({ Amount: '579.00', Type: 'Refund' });
    const owed = await parseStringPromise(
      (await build({ pa: { ...paInputHighIncome, paWithholding: 0 } })).xml,
      { explicitArray: false },
    );
    expect(owed.PennsylvaniaReturn.FormPA40.RefundOrOwed).toEqual({ Amount: '921.00', Type: 'Owed' });
  });

  it('writes WPTC fields only when federal EITC is positive', async () => {
    const none = await parseStringPromise((await build()).xml, { explicitArray: false });
    expect(none.PennsylvaniaReturn.FormPA40.Credits.FederalEitc).toBeUndefined();
    const some = await parseStringPromise(
      (await build({ fed: federalResult({ eitc: 1000 }) })).xml,
      { explicitArray: false },
    );
    expect(some.PennsylvaniaReturn.FormPA40.Credits.FederalEitc).toBe('1000.00');
    expect(some.PennsylvaniaReturn.FormPA40.Credits.WorkingPennsylvaniansTaxCredit).toBe('100.00');
  });

  it('writes the Philadelphia section only for Philadelphia filers', async () => {
    const plain = await parseStringPromise((await build()).xml, { explicitArray: false });
    expect(plain.PennsylvaniaReturn.FormPA40.PhillyWageTax).toBeUndefined();
    const philly = await parseStringPromise(
      (
        await build({
          info: phillyPersonalInfo,
          pa: { ...paInputHighIncome, phillyTaxableWagesBeforeJuly1: 10000, phillyTaxableWagesOnOrAfterJuly1: 10000 },
        })
      ).xml,
      { explicitArray: false },
    );
    expect(philly.PennsylvaniaReturn.FormPA40.PhillyWageTax.IsResident).toBe('true');
    expect(philly.PennsylvaniaReturn.FormPA40.PhillyWageTax.TaxableWages).toBe('20000.00');
  });

  describe('required-field validation', () => {
    const run = (info: Partial<typeof personalInfo>, household = householdInput) => {
      const pa = paInputHighIncome;
      const fed = federalResult();
      const result = calc.calculatePATax(fed, pa, 2025);
      return xmlGen.generateFormPA40XML({ ...personalInfo, ...info }, household, fed, result, pa, { taxYear: 2025 });
    };

    it.each([
      ['taxpayerFirstName', { taxpayerFirstName: '  ' }],
      ['taxpayerLastName', { taxpayerLastName: '' }],
      ['taxpayerSSN', { taxpayerSSN: '900700001' }],
      ['taxpayerSSN', { taxpayerSSN: '' }],
      ['streetAddress', { streetAddress: '' }],
      ['city', { city: '' }],
      ['state', { state: '' }],
      ['zipCode', { zipCode: '1710' }],
      ['zipCode', { zipCode: '17101-12' }],
    ])('rejects a bad %s', async (field, patch) => {
      await expect(run(patch)).rejects.toThrow(new RegExp(`Validation failed:.*${field}`));
    });

    it('accepts a ZIP+4', async () => {
      await expect(run({ zipCode: '17101-1234' })).resolves.toContain('<PennsylvaniaReturn');
    });

    it('requires spouse name and SSN for married filing jointly', async () => {
      await expect(run({}, { ...householdInput, filingStatus: 'married_joint' })).rejects.toThrow(
        /spouseFirstName.*spouseLastName.*spouseSSN/,
      );
    });

    it('validates each dependent', async () => {
      await expect(
        run({ dependents: [{ firstName: '', lastName: 'X', ssn: 'bad', relationship: 'child' }] }),
      ).rejects.toThrow(/dependents\[0\]\.firstName.*dependents\[0\]\.ssn/);
    });

    it('lists every error in one message', async () => {
      await expect(run({ taxpayerFirstName: '', city: '' })).rejects.toThrow(/taxpayerFirstName.*city/);
    });
  });

  describe('XSD validation (xmllint-wasm)', () => {
    it('points at the PA e-file XSD under integrations/state/schema/xsd', () => {
      expect(PA_EFILE_XSD_PATH).toBe('integrations/state/schema/xsd/pa-efile-pa40.xsd');
    });

    it('reports a missing XSD with the VITA_SCHEMA_ROOT hint', async () => {
      const prior = process.env.VITA_SCHEMA_ROOT;
      process.env.VITA_SCHEMA_ROOT = '/nonexistent-schema-root';
      try {
        await expect(xmlGen.validateXML('<a/>')).rejects.toThrow(/VITA_SCHEMA_ROOT/);
      } finally {
        if (prior === undefined) delete process.env.VITA_SCHEMA_ROOT;
        else process.env.VITA_SCHEMA_ROOT = prior;
      }
    });

    it('accepts generated XML', async () => {
      const { xml } = await build();
      const v = await xmlGen.validateXML(xml);
      expect(v.errors).toEqual([]);
      expect(v.valid).toBe(true);
    });

    it('accepts generated XML with a spouse and dependents', async () => {
      const info = {
        ...personalInfo,
        spouseFirstName: 'Spouse',
        spouseLastName: 'Practice',
        spouseSSN: PRACTICE_SPOUSE_SSN,
        dependents: [{ firstName: 'Kid', lastName: 'Practice', ssn: '900-70-0003', relationship: 'child' }],
      };
      const { xml } = await build({ info, household: { ...householdInput, filingStatus: 'married_joint' } });
      expect((await xmlGen.validateXML(xml)).valid).toBe(true);
    });

    it('rejects an SSN with dashes', async () => {
      const { xml } = await build();
      const bad = xml.replace('<SSN>900700001</SSN>', '<SSN>900-70-0001</SSN>');
      const v = await xmlGen.validateXML(bad);
      expect(v.valid).toBe(false);
      expect(v.errors.length).toBeGreaterThan(0);
    });

    it('rejects a missing returnVersion attribute', async () => {
      const { xml } = await build();
      const v = await xmlGen.validateXML(xml.replace(/ returnVersion="[^"]*"/, ''));
      expect(v.valid).toBe(false);
    });

    it('rejects an unknown filing status', async () => {
      const { xml } = await build();
      const v = await xmlGen.validateXML(xml.replace('<FilingStatus>Single</FilingStatus>', '<FilingStatus>Bogus</FilingStatus>'));
      expect(v.valid).toBe(false);
    });
  });
});
