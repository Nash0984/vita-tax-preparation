import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { isValidAbaRoutingNumber } from '../../source/lib/returnForm';
import { Form1040XmlGenerator } from '../../server/tax/form1040XmlGenerator';
import { Form1040Generator, type Form1040PersonalInfo } from '../../server/tax/form1040Generator';
import {
  sealDirectDepositInForm1040Data,
  unsealDirectDepositFromForm1040Data,
} from '../../server/filing/directDepositCrypto';
import type { TaxCalculationResult, TaxHouseholdInput } from '../../server/tax/policyEngineTaxCalculation';

const basePersonalInfo: Form1040PersonalInfo = {
  taxpayerFirstName: 'Pat',
  taxpayerLastName: 'Practice',
  taxpayerSSN: '900-70-0001',
  streetAddress: '100 Main St',
  city: 'Philadelphia',
  state: 'PA',
  zipCode: '19103',
};

const baseInput: TaxHouseholdInput = {
  taxYear: 2025,
  filingStatus: 'single',
  jurisdictionCode: 'PA',
  taxpayer: { age: 35, isBlind: false, isDisabled: false },
  dependents: [],
  w2Income: {
    taxpayerWages: 4_000_000,
    federalWithholding: 466_500,
    socialSecurityWithholding: 0,
    medicareWithholding: 0,
  },
};

const baseResult: TaxCalculationResult = {
  totalIncome: 4_000_000,
  adjustedGrossIncome: 4_000_000,
  deduction: 1_575_000,
  taxableIncome: 2_425_000,
  taxableSocialSecurity: 0,
  incomeTax: 266_500,
  totalCredits: 0,
  totalTax: 266_500,
  eitc: 0,
  childTaxCredit: 0,
  additionalChildTaxCredit: 0,
  premiumTaxCredit: 0,
  childDependentCareCredit: 0,
  educationCredits: 0,
  federalWithholding: 466_500,
  estimatedTaxPayments: 0,
  refund: 200_000,
  deductionBreakdown: { standardDeduction: 1_575_000, itemizedDeduction: 0, usedStandardDeduction: true },
  creditBreakdown: { nonRefundableCredits: 0, refundableCredits: 0 },
  marginalTaxRate: 0.12,
  effectiveTaxRate: 0.0666,
};

process.env.AUDIT_HMAC_KEY ??= 'test-audit-hmac-key-0123456789abcdef0123456789';

describe('Direct Deposit, Form 8888 split refund, and PDF packet', () => {
  it('validates ABA routing numbers using the check-digit rule', () => {
    expect(isValidAbaRoutingNumber('011000015')).toBe(true);
    expect(isValidAbaRoutingNumber('021000021')).toBe(true);
    expect(isValidAbaRoutingNumber('011000016')).toBe(false);
    expect(isValidAbaRoutingNumber('131000015')).toBe(false);
    expect(isValidAbaRoutingNumber('0110000')).toBe(false);
  });

  it('emits single direct deposit XML lines 35b-35d when no Form 8888 split is set', async () => {
    const xml = await new Form1040XmlGenerator().generateForm1040XML(
      {
        ...basePersonalInfo,
        refundRoutingNumber: '011000015',
        refundAccountType: 'checking',
        refundAccountNumber: '1234567890',
      },
      baseInput,
      baseResult,
      { taxYear: 2025, softwareId: '12345678' },
    );
    expect(xml).toContain('011000015');
    expect(xml).toContain('1234567890');
    expect(xml).not.toContain('<IRS8888>');
  });

  it('emits IRS8888 for 2-account split refund and suppresses lines 35b-35d', async () => {
    const xml = await new Form1040XmlGenerator().generateForm1040XML(
      {
        ...basePersonalInfo,
        form8888Allocations: [
          { routingNumber: '011000015', accountType: 'checking', accountNumber: '11111111', amountCents: 120_000 },
          { routingNumber: '021000021', accountType: 'savings', accountNumber: '22222222', amountCents: 80_000 },
        ],
      },
      baseInput,
      baseResult,
      { taxYear: 2025, softwareId: '12345678' },
    );
    expect(xml).toContain('<IRS8888');
    expect(xml).toContain('11111111');
    expect(xml).toContain('22222222');
    const irs1040Block = xml.slice(xml.indexOf('<IRS1040'), xml.indexOf('</IRS1040>'));
    expect(irs1040Block).not.toContain('RoutingTransitNum');
    expect(irs1040Block).not.toContain('DepositorAccountNum');
  });

  it('rejects Form 8888 allocations whose sum does not match the refund amount', async () => {
    await expect(
      new Form1040XmlGenerator().generateForm1040XML(
        {
          ...basePersonalInfo,
          form8888Allocations: [
            { routingNumber: '011000015', accountType: 'checking', accountNumber: '11111111', amountCents: 100_000 },
            { routingNumber: '021000021', accountType: 'savings', accountNumber: '22222222', amountCents: 50_000 },
          ],
        },
        baseInput,
        baseResult,
        { taxYear: 2025, softwareId: '12345678' },
      ),
    ).rejects.toThrow(/Validation failed/i);
  });

  it('generates a 2-page PDF packet with masked SSN/account numbers for Form 8888', async () => {
    const pdfBuffer = await new Form1040Generator().generateForm1040(
      {
        ...basePersonalInfo,
        form8888Allocations: [
          { routingNumber: '011000015', accountType: 'checking', accountNumber: '1234567890', amountCents: 120_000 },
          { routingNumber: '021000021', accountType: 'savings', accountNumber: '9876543210', amountCents: 80_000 },
        ],
      },
      baseInput,
      baseResult,
      { taxYear: 2025 },
    );
    const loaded = await PDFDocument.load(pdfBuffer);
    expect(loaded.getPageCount()).toBe(2);
    const rawText = pdfBuffer.toString('latin1');
    expect(rawText).not.toContain('900-70-0001');
    expect(rawText).not.toContain('1234567890');
  });

  it('encrypts direct deposit routing/account numbers at rest and unseals them for filing', () => {
    const original = {
      directDeposit: {
        mode: 'single',
        routingNumber: '011000015',
        accountType: 'checking',
        accountNumber: '1234567890',
      },
    };
    const sealed = sealDirectDepositInForm1040Data(original);
    expect(sealed?.directDepositEncrypted).toBeTruthy();
    expect(JSON.stringify(sealed?.directDeposit)).not.toContain('1234567890');
    expect(JSON.stringify(sealed?.directDeposit)).not.toContain('011000015');
    const unsealed = unsealDirectDepositFromForm1040Data(sealed);
    expect(unsealed).toEqual(original.directDeposit);
  });
});
