/**
 * The ten e-file rejects a VITA site sees most, one test each, and the all-zero
 * return the app must stop before it is sent.
 *
 * Rule numbers and meanings: Publication 4012 (Rev. 10-2026), "Top Reject
 * Codes", and https://www.irs.gov/filing/free-file-fillable-forms/<rule>,
 * read 2026-12-26.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../utils/fakeDb';
import { mefAcknowledgement } from '../fixtures/mefAcknowledgement';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => {
  // Keep storage's fail-closed tenant lookup aligned with the mock context
  // manipulated by withTenantDatabaseContext below.
  let tenantId = 'default';
  return {
    db: fakeDb,
    pool: {},
    isDatabaseConfigured: () => true,
    getPool: () => ({}),
    closeDatabase: async () => {},
    getCurrentTenantId: () => tenantId,
    withAuthenticationBootstrap: async (
      run: (database: typeof fakeDb) => Promise<unknown>,
    ) => run(fakeDb),
    withTenantDatabaseContext: async (
      id: string,
      run: () => Promise<unknown>,
    ) => {
      const prior = tenantId;
      tenantId = id;
      try {
        return await run();
      } finally {
        tenantId = prior;
      }
    },
    beginTenantDatabaseContext: async (id: string) => {
      const prior = tenantId;
      return {
        run: (run: () => void) => {
          tenantId = id;
          run();
        },
        finalize: async () => {
          tenantId = prior;
        },
      };
    },
  };
});

import { eFileQueueService } from '../../server/filing/eFileQueueService';
import { MEF_SUBMISSION_ID_HEADER } from '../../server/filing/mefSubmissionId';
import { mefTransmissionService } from '../../server/filing/mefTransmission.service';
import { explainRejection, fixSteps } from '../../source/lib/returnStatus';
import { calculateReadability } from '../../source/lib/accessibility/readabilityScorer';
import { COMMON_REJECTS, commonRejectFor } from '../../shared/commonRejects';
import { federalTaxReturns, type FederalTaxReturn } from '@shared/schema';

const SID = `123456${new Date().getUTCFullYear()}001abc1234`;
const XML = '<Return><ReturnHeader><OriginatorGrp><EFIN>123456</EFIN></OriginatorGrp></ReturnHeader></Return>';

function seedReturn(overrides: Record<string, unknown> = {}) {
  const row = {
    id: 'ret-1',
    tenant_id: 'default',
    taxpayer_user_id: 'taxpayer-1',
    tax_year: 2025,
    efile_status: 'ready',
    retry_count: 0,
    submission_id: null,
    reject_code: null,
    reject_reason: null,
    is_amended: false,
    quality_review: null,
    ...overrides,
  };
  fakeDb.rows(federalTaxReturns).push(row);
  return row as Record<string, any>;
}

beforeEach(() => {
  fakeDb.reset();
  vi.stubEnv('AUDIT_HMAC_KEY', 'test-hmac-key');
  vi.stubEnv('jawn_vita_efile_diy_mef_endpoint', 'https://127.0.0.1:9443/mef');
  vi.stubEnv('jawn_vita_efile_diy_mef_efin', '123456');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Send the seeded return and have the IRS reject it with this rule. */
async function rejectWith(code: string, message: string) {
  const row = seedReturn();
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { headers: Record<string, string> }) => ({
    status: 200,
    text: async () => mefAcknowledgement(init.headers[MEF_SUBMISSION_ID_HEADER]!, 'Rejected', code, message),
  })));
  const reservation = await mefTransmissionService.reserve(
    { id: 'ret-1', tenantId: 'default', retryCount: 0, submissionId: SID } as FederalTaxReturn,
    XML,
  );
  row.efile_status = 'queued';
  await mefTransmissionService.transmit(reservation, XML);
  return fakeDb.rows(federalTaxReturns)[0]! as Record<string, any>;
}

// The messages say "SSN" in most cases, so the app has to go by the rule number.
const REJECTS = [
  { name: 'a missing Form 8962', code: 'F8962-070', message: 'Form 8962 or an ACA Explanation must be present in the return.', taxpayer: /Form 8962/, volunteer: /Marketplace health insurance/ },
  { name: 'a missing or wrong identity PIN', code: 'IND-181-01', message: 'The IP PIN for the primary SSN is not valid.', taxpayer: /IP PIN/, volunteer: /for this calendar year/ },
  { name: 'a taxpayer name and SSN mismatch', code: 'R0000-500-01', message: 'Primary SSN and name control must match the e-File database.', taxpayer: /^Your name or Social Security number/, volunteer: /taxpayer's name/ },
  { name: 'a return with all zeros', code: 'F1040-065-05', message: 'At least one must be nonzero: Total Income, AGI, Tax, Total Credits, Total Tax, Total Payments.', taxpayer: /Every total on the return is zero/, volunteer: /all income and all tax withheld/ },
  { name: 'a spouse name and SSN mismatch', code: 'R0000-503-02', message: 'Spouse SSN and name control must match the e-File database.', taxpayer: /spouse/, volunteer: /spouse's Social Security card/ },
  { name: 'a wrong W-2 employer number', code: 'FW2-502', message: 'Employer EIN in Form W-2 must match the e-File database.', taxpayer: /employer's number/, volunteer: /box b of each Form W-2/ },
  { name: 'a second return for the same SSN', code: 'R0000-902-01', message: 'Taxpayer TIN must not match another accepted return for this tax year. SSN already used.', taxpayer: /already accepted a return/, volunteer: /identity theft/ },
  { name: 'a dependent name and SSN mismatch', code: 'R0000-504-02', message: 'Each dependent SSN and name control must match the e-File database.', taxpayer: /dependent's name or Social Security number did not match/, volunteer: /each dependent's Social Security card/ },
  { name: 'a dependent someone else claimed', code: 'R0000-507-01', message: 'Dependent SSN on this return was already used on another return.', taxpayer: /already claimed a dependent/, volunteer: /who can claim them/ },
  { name: 'a Schedule EIC child mismatch', code: 'SEIC-F1040-501-02', message: 'Qualifying SSN and name control on Schedule EIC must match the e-File database.', taxpayer: /Schedule EIC/, volunteer: /year of birth/ },
];

describe('the ten common e-file rejects', () => {
  it.each(REJECTS)('$name ($code) is recorded, not resent, and explained by its rule', async ({ code, message, taxpayer, volunteer }) => {
    const row = await rejectWith(code, message);
    expect(row.efile_status).toBe('rejected');
    expect(row.reject_code).toBe(code);
    expect(row.reject_reason).toBe(message);
    expect(row.next_retry_at ?? null).toBeNull();
    expect(row.reject_notice_due_at).toBeInstanceOf(Date);

    const told = explainRejection(row.reject_reason, row.reject_code);
    expect(told.explanation).toMatch(taxpayer);
    const steps = fixSteps(row.reject_reason, row.reject_code);
    expect(steps.join(' ')).toMatch(volunteer);
    expect(steps.at(-1)).toMatch(/^Tell the taxpayer/);
  });

  it('covers ten different entries', () => {
    expect(new Set(REJECTS.map((r) => commonRejectFor(r.code))).size).toBe(10);
    expect(COMMON_REJECTS).toHaveLength(10);
  });

  it('finds a rule with or without its version, and nothing for a rule it does not know', () => {
    expect(commonRejectFor('R0000-500')).toBe(commonRejectFor('R0000-500-01'));
    expect(commonRejectFor(' ind-996-01 ')?.rules).toContain('IND-181');
    for (const code of ['R0000-5000', 'X-1', 'HTTP_500', '', null, undefined]) expect(commonRejectFor(code)).toBeUndefined();
  });

  it.each(COMMON_REJECTS.map((r) => [r.rules[0], r] as const))('%s tells the taxpayer in grade 8 words or below', (_rule, reject) => {
    expect(calculateReadability(`${reject.explanation} ${reject.next}`).fleschKincaidGrade).toBeLessThanOrEqual(8);
  });
});

describe('a return whose totals are all zero (rule F1040-065)', () => {
  const person = {
    taxpayerInfo: { firstName: 'Pat', lastName: 'Practice', ssn: '400-00-1001' },
    address: { street: '1 Main St', city: 'Scranton', state: 'PA', zipCode: '18503' },
  };
  const submit = async (form1040Data: Record<string, unknown>, totals: Record<string, number> = {}) => {
    seedReturn({
      efile_status: 'draft',
      filing_status: 'single',
      form1040_data: { ...person, ...form1040Data },
      adjusted_gross_income: 0,
      taxable_income: 0,
      total_tax: 0,
      refund_amount: 0,
      ...totals,
    });
    return eFileQueueService.submitForEFile('ret-1');
  };

  it('is stopped with a plain reason before any filing document is built', async () => {
    const result = await submit({ income: { wages: 0 } });
    expect(result.success).toBe(false);
    expect(result.errors?.join(' ')).toMatch(/Every total on this return is zero.*file on paper/);
    expect(fakeDb.rows(federalTaxReturns)[0]!.efile_status).toBe('draft');
  });

  it('is stopped when income was entered but the totals were never calculated', async () => {
    const result = await submit({ income: { wages: 1200000 } });
    expect(result.success).toBe(false);
    expect(result.errors?.join(' ')).toMatch(/calculate the return again/);
  });

  it.each([
    ['wages', { income: { wages: 1200000 } }, { adjusted_gross_income: 1200000 }],
    ['only tax withheld', { income: { wages: 0, federalWithholding: 5000 } }, {}],
    ['a loss', { income: { wages: 0 }, hasBusinessLoss: true }, { adjusted_gross_income: -500000 }],
  ])('does not stop a return with %s for that reason', async (_name, data, totals) => {
    const result = await submit(data, totals);
    expect((result.errors ?? []).join(' ')).not.toMatch(/Every total on this return is zero/);
  });
});
