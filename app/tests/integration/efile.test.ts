import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});

// Interpretable drizzle operators + in-memory db so services don't need a real DB.
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => ({
  db: fakeDb,
  pool: {},
  isDatabaseConfigured: () => true,
  getPool: () => ({}),
  // This suite's in-memory fixtures use the default tenant, matching request
  // context normally established by tenantContext middleware.
  getCurrentTenantId: () => 'default',
  closeDatabase: async () => {},
}));

beforeEach(() => {
  fakeDb.reset();
});

describe('Form XML Generators Integration Tests - Real Production Code', () => {
  describe('Form1040XmlGenerator (server/tax/form1040XmlGenerator.ts)', () => {
    it('does not write placeholder bank numbers for a refund', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');
      const generator = new Form1040XmlGenerator();

      const xml = await generator.generateForm1040XML(
        {
          taxpayerFirstName: 'Test',
          taxpayerLastName: 'Filer',
          taxpayerSSN: '123-45-6789',
          streetAddress: '1 Main St',
          city: 'Baltimore',
          state: 'MD',
          zipCode: '21201',
          virtualCurrency: false,
        },
        { filingStatus: 'single' } as never,
        {
          adjustedGrossIncome: 2000000,
          totalIncome: 2000000,
          deductionBreakdown: {
            usedStandardDeduction: true,
            standardDeduction: 1575000,
            itemizedDeduction: 0,
          },
          deduction: 1575000,
          taxableIncome: 425000,
          incomeTax: 42500,
          childTaxCredit: 0,
          educationCredits: 0,
          childDependentCareCredit: 0,
          eitc: 0,
          additionalChildTaxCredit: 0,
          premiumTaxCredit: 0,
          totalCredits: 0,
          totalTax: 42500,
          federalWithholding: 100000,
          estimatedTaxPayments: 0,
          creditBreakdown: { refundableCredits: 0 },
          refund: 57500,
          marginalTaxRate: 0.1,
          effectiveTaxRate: 0.02,
        } as never,
        { taxYear: 2025 },
      );

      expect(xml).toContain('<RefundAmt>');
      expect(xml).not.toContain('RefundDirectDeposit');
      expect(xml).not.toContain('000000000');
      // IRS TY2025 Form 1040 series schema 2025v5.3, production 2026-06-21.
      expect(xml).toContain('returnVersion="2025v5.3"');
    });

    describe('refund direct deposit, Form 1040 lines 35b-35d', () => {
      const personalInfo = {
        taxpayerFirstName: 'Test',
        taxpayerLastName: 'Filer',
        taxpayerSSN: '123-45-6789',
        streetAddress: '1 Main St',
        city: 'Baltimore',
        state: 'MD',
        zipCode: '21201',
        virtualCurrency: false,
      };
      const taxResult = {
        adjustedGrossIncome: 2000000,
        totalIncome: 2000000,
        deductionBreakdown: {
          usedStandardDeduction: true,
          standardDeduction: 1575000,
          itemizedDeduction: 0,
        },
        deduction: 1575000,
        taxableIncome: 425000,
        incomeTax: 42500,
        childTaxCredit: 0,
        educationCredits: 0,
        childDependentCareCredit: 0,
        eitc: 0,
        additionalChildTaxCredit: 0,
        premiumTaxCredit: 0,
        totalCredits: 0,
        totalTax: 42500,
        federalWithholding: 100000,
        estimatedTaxPayments: 0,
        creditBreakdown: { refundableCredits: 0 },
        refund: 57500,
        marginalTaxRate: 0.1,
        effectiveTaxRate: 0.02,
      };
      const generate = async (
        bank: Record<string, string>,
        taxYear = 2025,
      ): Promise<string> => {
        const { Form1040XmlGenerator } =
          await import('../../server/tax/form1040XmlGenerator');
        return new Form1040XmlGenerator().generateForm1040XML(
          { ...personalInfo, ...bank },
          { filingStatus: 'single' } as never,
          taxResult as never,
          { taxYear },
        );
      };

      // 011000015 passes the ABA 3-7-1 check digit test (sum 30).
      it('writes the taxpayer account with MeF element names', async () => {
        const xml = await generate({
          refundRoutingNumber: '011000015',
          refundAccountType: 'savings',
          refundAccountNumber: '12345ABC',
        });
        expect(xml).toContain(
          '<RoutingTransitNum>011000015</RoutingTransitNum>',
        );
        expect(xml).toContain('<BankAccountTypeCd>2</BankAccountTypeCd>');
        expect(xml).toContain(
          '<DepositorAccountNum>12345ABC</DepositorAccountNum>',
        );
      });

      it.each([
        {
          bank: { refundRoutingNumber: '011000015' },
          message: /together/,
        },
        {
          bank: {
            refundRoutingNumber: '011000016',
            refundAccountType: 'checking',
            refundAccountNumber: '123',
          },
          message: /routing number/,
        },
        {
          bank: {
            refundRoutingNumber: '131000015',
            refundAccountType: 'checking',
            refundAccountNumber: '123',
          },
          message: /routing number/,
        },
        {
          bank: {
            refundRoutingNumber: '011000015',
            refundAccountType: 'checking',
            refundAccountNumber: '1234-5678',
          },
          message: /account number/,
        },
      ])(
        'refuses incomplete or malformed bank details: $bank',
        async ({ bank, message }) => {
          await expect(generate(bank)).rejects.toThrow(message);
        },
      );

      it('refuses a tax year with no recorded MeF schema version', async () => {
        await expect(generate({}, 2023)).rejects.toThrow(/schema version/);
      });
    });

    it('should throw validation error for missing required fields', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');

      const generator = new Form1040XmlGenerator();

      const invalidPersonalInfo = {
        taxpayerFirstName: '',
        taxpayerLastName: '',
      };
      const invalidTaxInput = { filingStatus: 'single' };
      const invalidTaxResult = {};
      const options = { taxYear: 2024 };

      await expect(
        generator.generateForm1040XML(
          invalidPersonalInfo as any,
          invalidTaxInput as any,
          invalidTaxResult as any,
          options,
        ),
      ).rejects.toThrow('Validation failed');
    });

    it('should validate taxpayer SSN is required', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');

      const generator = new Form1040XmlGenerator();

      const personalInfo = {
        taxpayerFirstName: 'John',
        taxpayerLastName: 'Doe',
        streetAddress: '123 Main St',
        city: 'Baltimore',
        state: 'MD',
        zipCode: '21201',
      };

      await expect(
        generator.generateForm1040XML(
          personalInfo as any,
          { filingStatus: 'single' } as any,
          {} as any,
          { taxYear: 2024 },
        ),
      ).rejects.toThrow(/taxpayerSSN/);
    });
  });

  describe('Form502XmlGenerator (server/tax/form502XmlGenerator.ts)', () => {
    it('should throw validation error for missing personal info', async () => {
      const { Form502XmlGenerator } =
        await import('../../server/tax/form502XmlGenerator');

      const generator = new Form502XmlGenerator();

      await expect(
        generator.generateForm502XML(
          {} as any,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
          { taxYear: 2024 },
        ),
      ).rejects.toThrow('Validation failed');
    });

    it('writes dollars from the cents the app stores, so $1,200.50 is 1200.50', async () => {
      const { Form502XmlGenerator } = await import('../../server/tax/form502XmlGenerator');
      const format = (new Form502XmlGenerator() as unknown as { formatAmount(cents: number): string }).formatAmount.bind(
        new Form502XmlGenerator(),
      );
      expect(format(120050)).toBe('1200.50');
      expect(format(0)).toBe('0.00');
    });
  });
});

describe('E-Filing Integration Tests - Real Production Code', () => {
  describe('E-File Error Handling', () => {
    it('should handle missing tax return gracefully', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();

      const result = await service.submitForEFile('non-existent-id');
      expect(result.success).toBe(false);
    });

    it('should throw error for checkStatus on non-existent return', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();

      await expect(service.checkStatus('non-existent-id')).rejects.toThrow(
        'Federal tax return not found',
      );
    });

    it('sanitizes unexpected errors in submitForEFile without exposing raw query details', async () => {
      const { storage } = await import('../../server/intake/storage');
      const getSpy = vi.spyOn(storage, 'getFederalTaxReturn').mockResolvedValueOnce({
        id: 'ret-err',
        tenantId: 'default',
        taxpayerUserId: 'u1',
        taxYear: 2025,
        filingStatus: 'single',
        efileStatus: 'draft',
        adjustedGrossIncome: 2000000,
        taxableIncome: 500000,
        totalTax: 50000,
        refundAmount: 10000,
        form1040Data: {
          taxpayerInfo: { firstName: 'Pat', lastName: 'Test', ssn: '900-70-0101', age: 30 },
          address: { street: '1 Main St', city: 'Baltimore', state: 'MD', zipCode: '21201' },
        },
      } as never);
      const updateSpy = vi.spyOn(storage, 'updateFederalTaxReturn').mockResolvedValueOnce({} as never);
      const { EFileQueueService } = await import('../../server/filing/eFileQueueService');
      const service = new EFileQueueService();
      vi.spyOn(service as unknown as { validateTaxReturn: () => Promise<never> }, 'validateTaxReturn')
        .mockRejectedValueOnce(new Error('SELECT * FROM secret_table password=leak'));

      const result = await service.submitForEFile('ret-err');
      expect(result.success).toBe(false);
      expect(result.errors).toEqual(['E-file submission failed due to an internal error.']);
      expect(JSON.stringify(result)).not.toContain('secret_table');
      expect(updateSpy).toHaveBeenCalledWith('ret-err', {
        efileStatus: 'draft',
        efileRejectionReason: 'E-file submission failed due to an internal error.',
      });
      getSpy.mockRestore();
      updateSpy.mockRestore();
    });

    it('preserves usedStandardDeduction: false when generating Maryland Form 502 XML', async () => {
      const { storage } = await import('../../server/intake/storage');
      const { Form502XmlGenerator } = await import('../../server/tax/form502XmlGenerator');
      const getFedSpy = vi.spyOn(storage, 'getFederalTaxReturn').mockResolvedValueOnce({
        id: 'ret-itemized',
        tenantId: 'default',
        taxpayerUserId: 'u1',
        taxYear: 2025,
        filingStatus: 'single',
        efileStatus: 'draft',
        adjustedGrossIncome: 5000000,
        taxableIncome: 3000000,
        totalTax: 300000,
        refundAmount: 0,
        form1040Data: {
          taxpayerInfo: { firstName: 'Pat', lastName: 'Test', ssn: '900-70-0101', age: 30 },
          address: { street: '1 Main St', city: 'Baltimore', state: 'MD', zipCode: '21201' },
          deductions: { usedStandardDeduction: false, itemizedDeductions: { total: 2000000 } },
        },
      } as never);
      const getMdSpy = vi.spyOn(storage, 'getMarylandTaxReturnByFederalId').mockResolvedValueOnce({
        id: 'md-1',
        federalReturnId: 'ret-itemized',
        countyCode: 'BALC',
        marylandAGI: 5000000,
        marylandTax: 150000,
        countyTax: 90000,
        stateRefund: 0,
        form502Data: { countyName: 'Baltimore City', marylandResident: true },
      } as never);
      const updateFedSpy = vi.spyOn(storage, 'updateFederalTaxReturn').mockResolvedValue({} as never);
      const updateMdSpy = vi.spyOn(storage, 'updateMarylandTaxReturn').mockResolvedValue({} as never);
      const mdGenSpy = vi.spyOn(Form502XmlGenerator.prototype, 'generateForm502XML').mockResolvedValueOnce('<Form502/>');
      const { EFileQueueService } = await import('../../server/filing/eFileQueueService');
      const service = new EFileQueueService();
      vi.spyOn(service as unknown as { validateTaxReturn: () => Promise<{ isValid: boolean; errors: [] }> }, 'validateTaxReturn')
        .mockResolvedValueOnce({ isValid: true, errors: [] });

      const result = await service.submitForEFile('ret-itemized');
      expect(result.success).toBe(true);
      expect(mdGenSpy).toHaveBeenCalledTimes(1);
      const fedArg = mdGenSpy.mock.calls[0]?.[2] as { deductionBreakdown?: { usedStandardDeduction?: boolean } };
      expect(fedArg.deductionBreakdown?.usedStandardDeduction).toBe(false);

      getFedSpy.mockRestore();
      getMdSpy.mockRestore();
      updateFedSpy.mockRestore();
      updateMdSpy.mockRestore();
      mdGenSpy.mockRestore();
    });
  });
});
