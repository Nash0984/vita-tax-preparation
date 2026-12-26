/**
 * Form 8879 and the taxpayer consents are signed one by one.
 *
 * Publication 4299 (Rev. 10-2026): no return may be e-filed unless all taxpayers
 * sign Form 8879 ("Signing the Tax Return"), and the consent to use and the
 * consent to disclose "cannot be combined. They must be kept separate"
 * ("Consent Requirements"). https://www.irs.gov/pub/irs-pdf/p4299.pdf
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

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

import {
  assertReadyForQueue,
  captureConsent,
  recordSignature,
  setForm8879Gate,
} from '../../server/filing/consentSignature.service';
import { consentRecords, federalTaxReturns, signatureRecords } from '@shared/schema';

const XML = '<Return/>';
const details = {
  preparerName: 'Eastside VITA Site',
  purpose: 'Check for other benefits',
  informationCovered: 'Household size and total income',
  expiresAt: new Date(Date.now() + 86_400_000),
  signedName: 'Pat Practice',
  copyGivenAt: new Date(),
};
const consent = (consentType: 'use' | 'disclosure' | 'irs_efile', extra = {}) =>
  captureConsent({
    tenantId: 'default', returnId: 'ret-1', userId: 'taxpayer-1', formVersion: '2026', consentType,
    ...(consentType === 'irs_efile' ? {} : { details: { ...details, ...extra } }),
  });
const missing = async () => (await assertReadyForQueue('ret-1', 'default')).missing;

beforeEach(() => {
  fakeDb.reset();
  vi.stubEnv('AUDIT_HMAC_KEY', 'test-hmac-key');
  vi.stubEnv('jawn_vita_efile_diy_signature_key', 'test-sig-key');
  setForm8879Gate(async () => false);
  fakeDb.rows(federalTaxReturns).push({
    id: 'ret-1', tenant_id: 'default', taxpayer_user_id: 'taxpayer-1', tax_year: 2025,
    efile_status: 'ready', form1040_xml: XML, quality_review: null,
  });
});
afterEach(() => {
  setForm8879Gate();
  vi.unstubAllEnvs();
});

describe('Form 8879 and the consents are separate signatures', () => {
  it('signing every consent signs neither the return nor Form 8879', async () => {
    await consent('use');
    await consent('disclosure', { recipientName: 'County benefits office' });
    await consent('irs_efile');
    expect(fakeDb.rows(signatureRecords)).toHaveLength(0);
    expect(await missing()).toEqual(expect.arrayContaining(['taxpayer_signature', 'form_8879_ceremony']));
    expect(await missing()).not.toContain('consent_record');
  });

  it('signing the return gives no consent of any kind', async () => {
    await recordSignature({
      tenantId: 'default', returnId: 'ret-1', signerUserId: 'taxpayer-1', signerRole: 'taxpayer',
      documentContent: XML, signatureMethod: 'typed_name', typedName: 'Pat Practice',
    });
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
    expect(await missing()).toContain('consent_record');
  });

  it('keeps the consent to use and the consent to disclose in two records', async () => {
    await consent('use');
    expect(fakeDb.rows(consentRecords).map((r) => r.consent_type)).toEqual(['use']);
    // One form cannot do both jobs: a use consent that names a recipient is refused.
    await expect(consent('use', { recipientName: 'County benefits office' })).rejects.toMatchObject({ code: 'CONSENT_DETAILS_REQUIRED' });
    await consent('disclosure', { recipientName: 'County benefits office' });
    expect(fakeDb.rows(consentRecords).map((r) => r.consent_type)).toEqual(['use', 'disclosure']);
  });
});
