import { describe, expect, it } from 'vitest';
import {
  policyEngineTaxCalculationService,
  type TaxHouseholdInput,
} from '../../server/tax/policyEngineTaxCalculation';
import { vitaTaxRulesEngine } from '../../server/tax/authority/programs/maryland/income-tax/current/tax-rules-engine';

const cents = (dollars: number) => dollars * 100;

const household = (overrides: Partial<TaxHouseholdInput> = {}): TaxHouseholdInput => ({
  taxYear: 2025,
  filingStatus: 'single',
  jurisdictionCode: 'US',
  taxpayer: { age: 40 },
  dependents: [],
  w2Income: { taxpayerWages: cents(30000), federalWithholding: cents(2000), socialSecurityWithholding: 0, medicareWithholding: 0 },
  ...overrides,
});

const FEDERAL_FIELDS = [
  'totalIncome',
  'adjustedGrossIncome',
  'deduction',
  'taxableIncome',
  'incomeTax',
  'totalCredits',
  'eitc',
  'childTaxCredit',
  'educationCredits',
  'totalTax',
  'refund',
] as const;

const rows: ReadonlyArray<{ name: string; input: TaxHouseholdInput }> = [
  { name: 'single, 30,000 wages', input: household() },
  {
    name: 'head of household, 1 child, 10,000 wages',
    input: household({
      filingStatus: 'head_of_household',
      dependents: [{ age: 5, relationship: 'child' }],
      w2Income: { taxpayerWages: cents(10000), federalWithholding: 0, socialSecurityWithholding: 0, medicareWithholding: 0 },
    }),
  },
  {
    name: 'married filing jointly, 2 children, 60,000 wages',
    input: household({
      filingStatus: 'married_joint',
      spouse: { age: 38 },
      dependents: [{ age: 5, relationship: 'child' }, { age: 9, relationship: 'child' }],
      w2Income: { taxpayerWages: cents(40000), spouseWages: cents(20000), federalWithholding: cents(4000), socialSecurityWithholding: 0, medicareWithholding: 0 },
    }),
  },
  {
    name: 'single with self-employment',
    input: household({ selfEmploymentIncome: { gross: cents(20000), expenses: cents(5000) } }),
  },
];

describe('federal-only calculation', () => {
  rows.forEach(row => {
    it(`${row.name} matches the federal part of the Maryland calculation for any county`, async () => {
      const federalOnly = await policyEngineTaxCalculationService.calculateFederalTax(row.input);
      for (const county of ['baltimore_city', 'allegany']) {
        const withState = await policyEngineTaxCalculationService.calculateTax({
          ...row.input,
          jurisdictionCode: 'MD',
          marylandCounty: county,
        });
        FEDERAL_FIELDS.forEach(field => expect(federalOnly[field], `${field} for ${county}`).toBe(withState[field]));
      }
    });
  });

  it('needs no state, no county and no Maryland month count', async () => {
    const result = await policyEngineTaxCalculationService.calculateFederalTax(household());
    expect(result.totalTax).toBeGreaterThanOrEqual(0);
    expect(result.deduction).toBe(cents(15750));
  });

  const refusals: ReadonlyArray<{ name: string; input: TaxHouseholdInput; message: RegExp }> = [
    { name: 'a negative wage', input: household({ w2Income: { taxpayerWages: -1, federalWithholding: 0, socialSecurityWithholding: 0, medicareWithholding: 0 } }), message: /non-negative/ },
    { name: 'a tax year with no published rules', input: household({ taxYear: 2030 }), message: /./ },
    { name: 'qualifying widow(er) status', input: household({ filingStatus: 'qualifying_widow' }), message: /not supported/ },
  ];
  refusals.forEach(row => {
    it(`refuses ${row.name} instead of guessing`, async () => {
      await expect(policyEngineTaxCalculationService.calculateFederalTax(row.input)).rejects.toThrow(row.message);
    });
  });

  it('the rules engine federal-only method refuses more qualifying children than dependents', async () => {
    await expect(
      vitaTaxRulesEngine.calculateFederalOnly({
        filingStatus: 'single',
        taxYear: 2025,
        wages: cents(1000),
        otherIncome: 0,
        numberOfQualifyingChildren: 2,
        dependents: 1,
      }),
    ).rejects.toThrow(/include all qualifying children/);
  });
});
