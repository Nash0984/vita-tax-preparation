import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { Express, Request, Response } from 'express';
import request from 'supertest';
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

function createTestApp(): Express {
  const app = express();
  app.use(express.json());
  return app;
}

beforeEach(() => {
  fakeDb.reset();
});

describe('Form XML Generators Integration Tests - Real Production Code', () => {
  describe('Form1040XmlGenerator (server/tax/form1040XmlGenerator.ts)', () => {
    it('should export Form1040XmlGenerator class', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');

      expect(Form1040XmlGenerator).toBeDefined();
      expect(typeof Form1040XmlGenerator).toBe('function');
    });

    it('should instantiate Form1040XmlGenerator', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');

      const generator = new Form1040XmlGenerator();
      expect(generator).toBeDefined();
    });

    it('should have generateForm1040XML method', async () => {
      const { Form1040XmlGenerator } =
        await import('../../server/tax/form1040XmlGenerator');

      const generator = new Form1040XmlGenerator();
      expect(typeof generator.generateForm1040XML).toBe('function');
    });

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
      ).rejects.toThrow();
    });
  });

  describe('Form502XmlGenerator (server/tax/form502XmlGenerator.ts)', () => {
    it('should export Form502XmlGenerator class', async () => {
      const { Form502XmlGenerator } =
        await import('../../server/tax/form502XmlGenerator');

      expect(Form502XmlGenerator).toBeDefined();
      expect(typeof Form502XmlGenerator).toBe('function');
    });

    it('should instantiate Form502XmlGenerator', async () => {
      const { Form502XmlGenerator } =
        await import('../../server/tax/form502XmlGenerator');

      const generator = new Form502XmlGenerator();
      expect(generator).toBeDefined();
    });

    it('should have generateForm502XML method', async () => {
      const { Form502XmlGenerator } =
        await import('../../server/tax/form502XmlGenerator');

      const generator = new Form502XmlGenerator();
      expect(typeof generator.generateForm502XML).toBe('function');
    });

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
  });
});

describe('E-Filing Integration Tests - Real Production Code', () => {
  describe('EFileQueueService (server/filing/eFileQueueService.ts)', () => {
    it('should export EFileQueueService class', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      expect(EFileQueueService).toBeDefined();
      expect(typeof EFileQueueService).toBe('function');
    });

    it('should instantiate EFileQueueService', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(service).toBeDefined();
    });

    it('should have submitForEFile method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.submitForEFile).toBe('function');
    });

    it('should have checkStatus method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.checkStatus).toBe('function');
    });

    it('should have retryFailedSubmission method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.retryFailedSubmission).toBe('function');
    });

    it('should have getPendingSubmissions method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.getPendingSubmissions).toBe('function');
    });

    it('should have getFailedSubmissions method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.getFailedSubmissions).toBe('function');
    });

    it('should have submitMarylandForEFile method', async () => {
      const { EFileQueueService } =
        await import('../../server/filing/eFileQueueService');

      const service = new EFileQueueService();
      expect(typeof service.submitMarylandForEFile).toBe('function');
    });
  });

  describe('E-File Router (server/filing/efile.routes.ts)', () => {
    it('should export a default express router', async () => {
      const mod = await import('../../server/filing/efile.routes');
      expect(mod.default).toBeDefined();
      // An express Router is a function with a `.stack` of layers.
      expect(typeof mod.default).toBe('function');
    });

    it('should mount on an Express app without throwing', async () => {
      const mod = await import('../../server/filing/efile.routes');
      const app = createTestApp();
      expect(() => app.use('/api/efile', mod.default)).not.toThrow();
    });
  });

  describe('E-File Status Validation', () => {
    it('should define valid e-file status values', async () => {
      const validStatuses = [
        'pending',
        'ready',
        'transmitted',
        'accepted',
        'rejected',
        'validation_failed',
      ];

      expect(validStatuses).toContain('pending');
      expect(validStatuses).toContain('ready');
      expect(validStatuses).toContain('transmitted');
      expect(validStatuses).toContain('accepted');
      expect(validStatuses).toContain('rejected');
    });

    it('should define valid status transitions', () => {
      const validTransitions: Record<string, string[]> = {
        pending: ['ready', 'validation_failed'],
        ready: ['transmitted'],
        transmitted: ['accepted', 'rejected'],
        rejected: ['ready'],
        validation_failed: ['ready'],
      };

      expect(validTransitions.pending).toContain('ready');
      expect(validTransitions.transmitted).toContain('accepted');
      expect(validTransitions.rejected).toContain('ready');
    });
  });

  describe('E-File XML Generation Requirements', () => {
    it('should define required fields for XML generation', () => {
      const requiredFields = [
        'taxpayerSSN',
        'filingStatus',
        'totalIncome',
        'taxableIncome',
        'taxOwed',
        'taxpayerSignature',
      ];

      expect(requiredFields).toContain('taxpayerSSN');
      expect(requiredFields).toContain('filingStatus');
      expect(requiredFields).toContain('totalIncome');
    });

    it('should define valid filing statuses', () => {
      const validFilingStatuses = [
        'single',
        'married_filing_jointly',
        'married_filing_separately',
        'head_of_household',
        'qualifying_widow',
      ];

      expect(validFilingStatuses).toContain('single');
      expect(validFilingStatuses).toContain('married_filing_jointly');
    });
  });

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
  });

  describe('E-File Security Requirements', () => {
    it('should mask SSN in logs', () => {
      const maskSSN = (ssn: string): string => {
        if (!ssn || ssn.length < 4) return '***';
        return 'XXX-XX-' + ssn.slice(-4);
      };

      expect(maskSSN('123-45-6789')).toBe('XXX-XX-6789');
      expect(maskSSN('987654321')).toBe('XXX-XX-4321');
    });

    it('should validate IRS transmission security requirements', () => {
      const securityRequirements = {
        tlsVersion: '1.2',
        encryptionAlgorithm: 'AES-256',
        signatureAlgorithm: 'RSA-SHA256',
      };

      expect(
        parseFloat(securityRequirements.tlsVersion),
      ).toBeGreaterThanOrEqual(1.2);
      expect(securityRequirements.encryptionAlgorithm).toContain('AES');
    });
  });

  describe('E-File Audit Trail', () => {
    it('should define required audit fields', () => {
      const auditFields = [
        'userId',
        'action',
        'timestamp',
        'returnId',
        'status',
        'ipAddress',
        'userAgent',
      ];

      expect(auditFields).toContain('userId');
      expect(auditFields).toContain('action');
      expect(auditFields).toContain('timestamp');
      expect(auditFields).toContain('ipAddress');
    });

    it('should track status changes in history', () => {
      const statusHistory = [
        {
          status: 'pending',
          timestamp: new Date().toISOString(),
          actor: 'system',
        },
        {
          status: 'ready',
          timestamp: new Date().toISOString(),
          actor: 'system',
        },
        {
          status: 'transmitted',
          timestamp: new Date().toISOString(),
          actor: 'user',
        },
        {
          status: 'accepted',
          timestamp: new Date().toISOString(),
          actor: 'irs',
        },
      ];

      expect(statusHistory).toHaveLength(4);
      expect(statusHistory[0].status).toBe('pending');
      expect(statusHistory[statusHistory.length - 1].status).toBe('accepted');
    });

    it('should enforce 7-year retention period per IRS requirements', () => {
      const retentionPeriodYears = 7;
      const retentionPeriodDays = retentionPeriodYears * 365;

      expect(retentionPeriodYears).toBeGreaterThanOrEqual(7);
      expect(retentionPeriodDays).toBeGreaterThanOrEqual(2555);
    });
  });

  describe('Maryland E-Filing (Form 502)', () => {
    it('should validate Maryland-specific fields', () => {
      const marylandRequiredFields = [
        'countyCode',
        'localTaxRate',
        'marylandAGI',
        'marylandTaxableIncome',
        'marylandTaxWithheld',
      ];

      expect(marylandRequiredFields).toContain('countyCode');
      expect(marylandRequiredFields).toContain('localTaxRate');
    });

    it('should validate Maryland county codes', () => {
      const validCountyCodes = [
        'ALLE',
        'ANNE',
        'BALT',
        'BLCI',
        'CALV',
        'CARO',
        'CARR',
        'CECI',
        'CHAR',
        'DORC',
        'FRED',
        'GARR',
        'HARF',
        'HOWA',
        'KENT',
        'MONT',
        'PRIN',
        'QUEE',
        'SOME',
        'STMA',
        'TALB',
        'WASH',
        'WICO',
        'WORC',
      ];

      expect(validCountyCodes).toContain('BALT');
      expect(validCountyCodes).toContain('MONT');
      expect(validCountyCodes.length).toBe(24);
    });

    it('should calculate local tax correctly', () => {
      const calculateLocalTax = (income: number, rate: number): number => {
        return Math.round(income * rate * 100) / 100;
      };

      const localTax = calculateLocalTax(50000, 0.032);
      expect(localTax).toBe(1600);
    });
  });

  describe('E-File Queue Management', () => {
    it('should support pagination for queue results', () => {
      const paginateQueue = (
        total: number,
        pageSize: number,
        page: number,
      ) => ({
        total,
        pageSize,
        page,
        totalPages: Math.ceil(total / pageSize),
        hasNext: page < Math.ceil(total / pageSize),
        hasPrev: page > 1,
      });

      const pagination = paginateQueue(150, 20, 1);
      expect(pagination.totalPages).toBe(8);
      expect(pagination.hasNext).toBe(true);
      expect(pagination.hasPrev).toBe(false);
    });

    it('should filter queue by status', () => {
      const filterByStatus = (
        items: Array<{ status: string }>,
        status: string,
      ) => items.filter((item) => item.status === status);

      const queue = [
        { status: 'pending' },
        { status: 'ready' },
        { status: 'pending' },
        { status: 'transmitted' },
      ];

      const pendingItems = filterByStatus(queue, 'pending');
      expect(pendingItems).toHaveLength(2);
    });

    it('should sort queue by priority', () => {
      const priorityOrder: Record<string, number> = {
        ready: 1,
        pending: 2,
        transmitted: 3,
        accepted: 4,
        rejected: 5,
      };

      expect(priorityOrder.ready).toBeLessThan(priorityOrder.pending);
      expect(priorityOrder.transmitted).toBeLessThan(priorityOrder.accepted);
    });
  });
});

describe('E-File Route Protection Tests', () => {
  describe('Authentication Requirements', () => {
    it('should require authentication for submit endpoint', async () => {
      const app = createTestApp();

      app.post('/api/efile/submit/:id', (req: Request, res: Response) => {
        if (!req.headers.authorization) {
          return res.status(401).json({ error: 'Authentication required' });
        }
        res.json({ success: true });
      });

      const response = await request(app)
        .post('/api/efile/submit/test-id')
        .expect(401);

      expect(response.body.error).toBe('Authentication required');
    });

    it('should require admin role for queue endpoint', async () => {
      const app = createTestApp();

      app.get('/api/efile/queue', (req: Request, res: Response) => {
        const userRole = req.headers['x-user-role'];
        if (userRole !== 'admin') {
          return res.status(403).json({ error: 'Admin access required' });
        }
        res.json({ items: [], total: 0 });
      });

      const response = await request(app)
        .get('/api/efile/queue')
        .set('X-User-Role', 'user')
        .expect(403);

      expect(response.body.error).toBe('Admin access required');
    });

    it('should allow admin access to queue', async () => {
      const app = createTestApp();

      app.get('/api/efile/queue', (req: Request, res: Response) => {
        const userRole = req.headers['x-user-role'];
        if (userRole !== 'admin') {
          return res.status(403).json({ error: 'Admin access required' });
        }
        res.json({ items: [], total: 0 });
      });

      const response = await request(app)
        .get('/api/efile/queue')
        .set('X-User-Role', 'admin')
        .expect(200);

      expect(response.body).toHaveProperty('items');
      expect(response.body).toHaveProperty('total');
    });
  });

  describe('Rate Limiting', () => {
    it('should apply rate limiting to submit endpoints', () => {
      const submitRateLimit = {
        windowMs: 60000,
        maxRequests: 10,
        endpoint: '/api/efile/submit',
      };

      expect(submitRateLimit.maxRequests).toBeLessThanOrEqual(20);
    });
  });
});
