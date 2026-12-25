import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deliverBenefitScreeningReferral,
  issueBenefitScreeningReferral,
  type ReferralRepository,
} from '../../server/integrations/ieeBenefitScreeningReferral.service';
import {
  BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
} from '../../server/filing/consentSignature.service';
import { createHash, createHmac } from 'node:crypto';

const NOW = new Date('2026-09-20T12:00:00.000Z');

function repository(
  overrides: Partial<ReferralRepository> = {},
): ReferralRepository {
  return {
    getSession: async () => ({
      id: 'session-a',
      tenantId: 'tenant-a',
      taxpayerUserId: 'taxpayer-a',
      taxYear: 2025,
    }),
    getReturn: async () => ({
      adjustedGrossIncome: 18_000,
      taxYear: 2025,
    }),
    getConsent: async () => ({
      id: 'consent-a',
      grantedAt: new Date('2026-09-20T11:00:00.000Z'),
      revokedAt: null,
      userId: 'taxpayer-a',
      formVersion: BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
    }),
    ...overrides,
  };
}

const baseInput = {
  actor: {
    userId: 'taxpayer-a',
    role: 'taxpayer',
    tenantId: 'tenant-a',
  },
  intakeSessionId: 'session-a',
  jurisdictionCode: 'PA',
  householdSize: 2,
  children: 1,
  now: NOW,
};

test('issues the exact minimum-necessary VITA → IEE referral', async () => {
  let audited = false;
  const referral = await issueBenefitScreeningReferral(baseInput, {
    repository: repository(),
    now: NOW,
    audit: async (event) => {
      audited = true;
      assert.equal(event.action, 'VITA_BENEFIT_SCREENING_REFERRAL_ISSUED');
      assert.equal(event.tenantId, 'tenant-a');
      assert.equal(event.details?.consentId, 'consent-a');
      assert.equal('annualIncome' in (event.details ?? {}), false);
      return {} as never;
    },
  });

  assert.equal(audited, true);
  assert.deepEqual(referral, {
    contractVersion: '1.0.0',
    referralId: 'vita_ref_abbb49aae54724c847022806497abaef270ff0cff57a019a',
    consentId: 'consent-a',
    consentCapturedAt: '2026-09-20T11:00:00.000Z',
    expiresAt: '2026-09-21T11:00:00.000Z',
    purpose: 'VITA_FTI_TO_BENEFITS_CROSS_ENROLLMENT',
    sourceProduct: 'jawn_vita_efile_diy',
    targetProduct: 'jawn_iee',
    taxpayerSubjectReference: 'vita_session:session-a',
    tenantId: 'tenant-a',
    jurisdictionCode: 'PA',
    taxYear: 2025,
    annualIncome: 18_000,
    householdSize: 2,
    children: 1,
    adults: undefined,
    hasElderlyMember: undefined,
  });
  assert.equal('filingStatus' in referral, false);
  assert.equal('taxDocument' in referral, false);
  assert.equal('federalEitcAmount' in referral, false);
});

test('denies missing or revoked taxpayer consent', async () => {
  await assert.rejects(
    issueBenefitScreeningReferral(baseInput, {
      repository: repository({
        getConsent: async () => null,
      }),
      now: NOW,
    }),
    (error: unknown) =>
      (error as { code?: string; statusCode?: number }).code ===
        'CONSENT_REQUIRED' &&
      (error as { statusCode?: number }).statusCode === 403,
  );
});

test('rejects an expired consent before any audit or emission', async () => {
  let audited = false;
  await assert.rejects(
    issueBenefitScreeningReferral(
      baseInput,
      {
        repository: repository({
          getConsent: async () => ({
            id: 'consent-a',
            grantedAt: new Date('2026-09-19T11:00:00.000Z'),
            revokedAt: null,
            userId: 'taxpayer-a',
            formVersion: BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
          }),
        }),
        now: NOW,
        audit: async () => {
          audited = true;
          return {} as never;
        },
      },
    ),
    (error: unknown) =>
      (error as { code?: string }).code === 'CONSENT_EXPIRED',
  );
  assert.equal(audited, false);
});

test('rejects generic and wrong-version consent artifacts', async () => {
  for (const formVersion of ['2024', 'benefits-cross-enrollment:wrong']) {
    await assert.rejects(
      issueBenefitScreeningReferral(baseInput, {
        repository: repository({
          getConsent: async () => ({
            id: 'consent-a',
            grantedAt: new Date('2026-09-20T11:00:00.000Z'),
            revokedAt: null,
            userId: 'taxpayer-a',
            formVersion,
          }),
        }),
        now: NOW,
      }),
      (error: unknown) =>
        (error as { code?: string }).code === 'CONSENT_REQUIRED',
    );
  }
});

test('issues byte-identical referrals from the same consent at different times', async () => {
  const first = await issueBenefitScreeningReferral(baseInput, {
    repository: repository(),
    now: NOW,
    audit: async () => ({} as never),
  });
  const second = await issueBenefitScreeningReferral(
    { ...baseInput, now: new Date('2026-09-20T11:59:59.000Z') },
    {
      repository: repository(),
      now: new Date('2026-09-20T11:59:59.000Z'),
      audit: async () => ({} as never),
    },
  );
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.referralId, second.referralId);
  assert.equal(first.expiresAt, second.expiresAt);
});

test('delivering repeated issues preserves the same IEE body digest and identity', async () => {
  const oldUrl = process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  const oldSecret = process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  process.env.JAWN_IEE_BENEFIT_REFERRAL_URL = 'https://iee.example.test/receive';
  process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET = 'x'.repeat(32);
  const bodies: string[] = [];
  const fakeFetch = async (_url: string | URL, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return new Response(JSON.stringify({ referralId: 'accepted' }), {
      status: 200,
    });
  };
  try {
    const first = await issueBenefitScreeningReferral(baseInput, {
      repository: repository(),
      now: NOW,
      audit: async () => ({} as never),
    });
    const second = await issueBenefitScreeningReferral(
      { ...baseInput, now: new Date('2026-09-20T11:59:59.000Z') },
      {
        repository: repository(),
        now: new Date('2026-09-20T11:59:59.000Z'),
        audit: async () => ({} as never),
      },
    );
    await deliverBenefitScreeningReferral(first, fakeFetch as typeof fetch);
    await deliverBenefitScreeningReferral(second, fakeFetch as typeof fetch);
    assert.equal(bodies[0], bodies[1]);
    assert.equal(
      createHash('sha256').update(bodies[0]).digest('hex'),
      createHash('sha256').update(bodies[1]).digest('hex'),
    );
    assert.equal(first.referralId, second.referralId);
  } finally {
    if (oldUrl === undefined) delete process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
    else process.env.JAWN_IEE_BENEFIT_REFERRAL_URL = oldUrl;
    if (oldSecret === undefined)
      delete process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
    else process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET = oldSecret;
  }
});

test('denies a cross-tenant session', async () => {
  await assert.rejects(
    issueBenefitScreeningReferral(baseInput, {
      repository: repository({
        getSession: async () => ({
          id: 'session-a',
          tenantId: 'tenant-b',
          taxpayerUserId: 'taxpayer-a',
          taxYear: 2025,
        }),
      }),
      now: NOW,
    }),
    (error: unknown) =>
      (error as { code?: string; statusCode?: number }).code ===
        'CROSS_TENANT_DENIED' &&
      (error as { statusCode?: number }).statusCode === 403,
  );
});

test('rejects a missing product tenant before reading tenant-scoped data', async () => {
  let queriedTenant: string | undefined;
  await assert.rejects(
    issueBenefitScreeningReferral(
      {
        ...baseInput,
        actor: { ...baseInput.actor, tenantId: '' },
      },
      {
        repository: repository({
          getSession: async (tenantId) => {
            queriedTenant = tenantId;
            return null;
          },
        }),
        now: NOW,
      },
    ),
    (error: unknown) =>
      (error as { code?: string; statusCode?: number }).code ===
        'INVALID_REFERRAL_INPUT' &&
      (error as { statusCode?: number }).statusCode === 403,
  );
  assert.equal(queriedTenant, undefined);
});

test('fails closed when required audit evidence cannot be persisted', async () => {
  await assert.rejects(
    issueBenefitScreeningReferral(baseInput, {
      repository: repository(),
      now: NOW,
      audit: async () => {
        throw Object.assign(new Error('audit unavailable'), {
          code: 'AUDIT_PERSISTENCE_FAILED',
          statusCode: 503,
        });
      },
    }),
    (error: unknown) =>
      (error as { code?: string; statusCode?: number }).code ===
        'AUDIT_PERSISTENCE_FAILED' &&
      (error as { statusCode?: number }).statusCode === 503,
  );
});

const deliveryReferral = {
  contractVersion: '1.0.0' as const,
  referralId: 'vita_ref_delivery',
  consentId: 'consent-a',
  consentCapturedAt: '2026-09-20T11:00:00.000Z',
  expiresAt: '2026-09-21T12:00:00.000Z',
  purpose: 'VITA_FTI_TO_BENEFITS_CROSS_ENROLLMENT' as const,
  sourceProduct: 'jawn_vita_efile_diy' as const,
  targetProduct: 'jawn_iee' as const,
  taxpayerSubjectReference: 'vita_session:session-a',
  tenantId: 'tenant-a',
  taxYear: 2025,
  annualIncome: 18_000,
  householdSize: 2,
};

test('delivery fails explicitly when boundary configuration is absent', async () => {
  const oldUrl = process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  const oldSecret = process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  delete process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  delete process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  await assert.rejects(
    deliverBenefitScreeningReferral(deliveryReferral),
    (error: unknown) =>
      (error as { code?: string }).code === 'INTEGRATION_NOT_CONFIGURED',
  );
  if (oldUrl === undefined) delete process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  else process.env.JAWN_IEE_BENEFIT_REFERRAL_URL = oldUrl;
  if (oldSecret === undefined)
    delete process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  else process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET = oldSecret;
});

test('delivery signs exact raw wrapper bytes and rejects non-2xx', async () => {
  const oldUrl = process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  const oldSecret = process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  process.env.JAWN_IEE_BENEFIT_REFERRAL_URL =
    'https://iee.example.test/receive';
  process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET = 'x'.repeat(32);
  let captured: RequestInit | undefined;
  const fakeFetch = async (_url: string | URL, init?: RequestInit) => {
    captured = init;
    return new Response(JSON.stringify({ ok: true }), { status: 201 });
  };
  const delivered = await deliverBenefitScreeningReferral(
    deliveryReferral,
    fakeFetch as typeof fetch,
  );
  assert.equal(delivered.statusCode, 201);
  const body = String(captured?.body);
  const headers = captured?.headers as Record<string, string>;
  const expected = createHmac('sha256', 'x'.repeat(32))
    .update(`${headers['x-jawn-timestamp']}.${headers['x-jawn-nonce']}.`)
    .update(body)
    .digest('hex');
  assert.equal(headers['x-jawn-signature'], expected);
  const failingFetch = async () =>
    new Response(JSON.stringify({ code: 'rejected' }), { status: 409 });
  await assert.rejects(
    deliverBenefitScreeningReferral(
      deliveryReferral,
      failingFetch as typeof fetch,
    ),
    (error: unknown) =>
      (error as { code?: string }).code === 'REFERRAL_DELIVERY_REJECTED',
  );
  if (oldUrl === undefined) delete process.env.JAWN_IEE_BENEFIT_REFERRAL_URL;
  else process.env.JAWN_IEE_BENEFIT_REFERRAL_URL = oldUrl;
  if (oldSecret === undefined)
    delete process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET;
  else process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET = oldSecret;
});
