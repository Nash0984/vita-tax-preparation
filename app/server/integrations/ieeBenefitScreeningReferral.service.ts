import { and, desc, eq } from 'drizzle-orm';
import {
  consentRecords,
  federalTaxReturns,
  vitaIntakeSessions,
} from '@shared/schema';
import { db } from '../platform/db';
import { recordRequiredAudit } from '../compliance/audit';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import {
  BENEFITS_CROSS_ENROLLMENT_CONSENT_ARTIFACT,
  BENEFITS_CROSS_ENROLLMENT_FORM_VERSION,
} from '../filing/consentSignature.service';

export const BENEFIT_SCREENING_CONTRACT_VERSION = '1.0.0' as const;
export const BENEFIT_SCREENING_PURPOSE =
  'VITA_FTI_TO_BENEFITS_CROSS_ENROLLMENT' as const;
const SOURCE_PRODUCT = 'jawn_vita_efile_diy' as const;
const TARGET_PRODUCT = 'jawn_iee' as const;
const CONSENT_TYPE = 'benefits_cross_enrollment' as const;
const MAX_REFERRAL_LIFETIME_MS =
  BENEFITS_CROSS_ENROLLMENT_CONSENT_ARTIFACT.validityHours * 60 * 60 * 1000;

export interface BenefitReferralDeliveryResult {
  statusCode: number;
  body: unknown;
}

/**
 * Deliver an already-issued referral over the product boundary. Browser
 * credentials are deliberately not forwarded. Missing endpoint/secret is an
 * explicit operational failure rather than an unauthenticated fallback.
 */
export async function deliverBenefitScreeningReferral(
  referral: BenefitScreeningReferral,
  fetchImpl: typeof fetch = fetch,
): Promise<BenefitReferralDeliveryResult> {
  const endpoint = process.env.JAWN_IEE_BENEFIT_REFERRAL_URL?.trim();
  const secret = process.env.JAWN_VITA_BENEFITS_REFERRAL_SECRET?.trim();
  if (!endpoint || !secret) {
    throw Object.assign(
      new Error(
        'VITA-to-IEE referral endpoint and boundary secret are required',
      ),
      { code: 'INTEGRATION_NOT_CONFIGURED', statusCode: 503 },
    );
  }
  let parsedEndpoint: URL;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw Object.assign(new Error('VITA-to-IEE referral endpoint URL is invalid'), {
      code: 'INTEGRATION_INVALID_URL',
      statusCode: 503,
    });
  }
  const isLocalhost = ['localhost', '127.0.0.1', '::1'].includes(parsedEndpoint.hostname.toLowerCase());
  if (parsedEndpoint.protocol !== 'https:' && !(parsedEndpoint.protocol === 'http:' && isLocalhost)) {
    throw Object.assign(new Error('VITA-to-IEE referral endpoint must use HTTPS outside localhost'), {
      code: 'INTEGRATION_INSECURE_URL',
      statusCode: 503,
    });
  }
  const body = JSON.stringify({ referral });
  const timestamp = String(Date.now());
  const nonce = randomUUID();
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${body}`)
    .digest('hex');
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-jawn-product': SOURCE_PRODUCT,
      'x-jawn-timestamp': timestamp,
      'x-jawn-nonce': nonce,
      'x-jawn-signature': signature,
    },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
    body,
  });
  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error('IEE rejected benefit-screening referral'), {
      code: 'REFERRAL_DELIVERY_REJECTED',
      statusCode: response.status,
      responseBody,
    });
  }
  return { statusCode: response.status, body: responseBody };
}

export interface BenefitScreeningReferral {
  contractVersion: typeof BENEFIT_SCREENING_CONTRACT_VERSION;
  referralId: string;
  consentId: string;
  consentCapturedAt: string;
  expiresAt: string;
  purpose: typeof BENEFIT_SCREENING_PURPOSE;
  sourceProduct: typeof SOURCE_PRODUCT;
  targetProduct: typeof TARGET_PRODUCT;
  taxpayerSubjectReference: string;
  tenantId: string;
  jurisdictionCode?: string;
  taxYear: number;
  annualIncome: number;
  householdSize: number;
  children?: number;
  adults?: Array<{ age: number }>;
  hasElderlyMember?: boolean;
}

export interface ReferralActor {
  userId: string;
  role: string;
  tenantId: string;
}

export interface BenefitScreeningReferralInput {
  actor: ReferralActor;
  intakeSessionId: string;
  jurisdictionCode?: string;
  householdSize: number;
  children?: number;
  adults?: Array<{ age: number }>;
  hasElderlyMember?: boolean;
  now?: Date;
}

export interface ReferralRepository {
  getSession(
    tenantId: string,
    intakeSessionId: string,
  ): Promise<{
    id: string;
    tenantId: string;
    taxpayerUserId: string | null;
    taxYear: number;
  } | null>;
  getReturn(
    tenantId: string,
    intakeSessionId: string,
  ): Promise<{ adjustedGrossIncome: number | null; taxYear: number } | null>;
  getConsent(
    tenantId: string,
    intakeSessionId: string,
    taxpayerUserId: string,
  ): Promise<{
    id: string;
    grantedAt: Date;
    revokedAt: Date | null;
    userId: string | null;
    formVersion: string;
  } | null>;
}

const databaseRepository: ReferralRepository = {
  async getSession(tenantId, intakeSessionId) {
    const rows = await db
      .select({
        id: vitaIntakeSessions.id,
        tenantId: vitaIntakeSessions.tenantId,
        taxpayerUserId: vitaIntakeSessions.taxpayerUserId,
        taxYear: vitaIntakeSessions.taxYear,
      })
      .from(vitaIntakeSessions)
      .where(
        and(
          eq(vitaIntakeSessions.id, intakeSessionId),
          eq(vitaIntakeSessions.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  },
  async getReturn(tenantId, intakeSessionId) {
    const rows = await db
      .select({
        adjustedGrossIncome: federalTaxReturns.adjustedGrossIncome,
        taxYear: federalTaxReturns.taxYear,
      })
      .from(federalTaxReturns)
      .where(
        and(
          eq(federalTaxReturns.intakeSessionId, intakeSessionId),
          eq(federalTaxReturns.tenantId, tenantId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  },
  async getConsent(tenantId, intakeSessionId, taxpayerUserId) {
    const rows = await db
      .select({
        id: consentRecords.id,
        grantedAt: consentRecords.grantedAt,
        revokedAt: consentRecords.revokedAt,
        userId: consentRecords.userId,
        formVersion: consentRecords.formVersion,
      })
      .from(consentRecords)
      .where(
        and(
          eq(consentRecords.tenantId, tenantId),
          eq(consentRecords.intakeSessionId, intakeSessionId),
          eq(consentRecords.userId, taxpayerUserId),
          eq(consentRecords.consentType, CONSENT_TYPE),
        ),
      )
      .orderBy(desc(consentRecords.grantedAt))
      .limit(1);
    return rows[0] ?? null;
  },
};

export interface ReferralDependencies {
  repository?: ReferralRepository;
  audit?: typeof recordRequiredAudit;
  now?: Date;
}

function invalid(code: string, message: string, statusCode = 422): Error {
  return Object.assign(new Error(message), { code, statusCode });
}

/**
 * Build a minimum-necessary, consent-bound referral.  The AGI is read from
 * VITA's own return record; callers cannot submit or replace it, and no return
 * or filing fields are placed in the emitted payload.
 */
export async function issueBenefitScreeningReferral(
  input: BenefitScreeningReferralInput,
  dependencies: ReferralDependencies = {},
): Promise<BenefitScreeningReferral> {
  const now = dependencies.now ?? new Date();
  const repository = dependencies.repository ?? databaseRepository;
  const audit = dependencies.audit ?? recordRequiredAudit;
  const tenantId = input.actor.tenantId;

  if (!input.actor.userId || !tenantId?.trim() || !input.intakeSessionId) {
    throw invalid(
      'INVALID_REFERRAL_INPUT',
      'Authenticated user, explicit VITA tenant, and intake session are required',
      403,
    );
  }
  if (!Number.isInteger(input.householdSize) || input.householdSize < 1) {
    throw invalid(
      'INVALID_REFERRAL_INPUT',
      'householdSize must be a positive integer',
    );
  }

  const session = await repository.getSession(tenantId, input.intakeSessionId);
  if (!session) {
    throw invalid('SESSION_NOT_FOUND', 'VITA intake session not found', 404);
  }
  if (session.tenantId !== tenantId) {
    throw invalid(
      'CROSS_TENANT_DENIED',
      'Cross-tenant referral is not permitted',
      403,
    );
  }
  if (!session.taxpayerUserId) {
    throw invalid(
      'TAXPAYER_NOT_BOUND',
      'VITA session has no taxpayer subject',
      422,
    );
  }

  // Staff may work only within their own tenant. A taxpayer may issue a
  // referral only for their own session; staff may issue one for an authorized
  // local session after the taxpayer's consent has been captured.
  const staffRoles = new Set([
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);
  if (
    !staffRoles.has(input.actor.role) &&
    input.actor.userId !== session.taxpayerUserId
  ) {
    throw invalid(
      'FORBIDDEN',
      'Only the owning taxpayer or authorized VITA staff may issue a referral',
      403,
    );
  }

  const consent = await repository.getConsent(
    tenantId,
    input.intakeSessionId,
    session.taxpayerUserId,
  );
  if (
    !consent ||
    consent.revokedAt ||
    consent.userId !== session.taxpayerUserId ||
    consent.formVersion !== BENEFITS_CROSS_ENROLLMENT_FORM_VERSION
  ) {
    throw invalid(
      'CONSENT_REQUIRED',
      'Active taxpayer benefit-screening consent is required',
      403,
    );
  }
  if (consent.grantedAt.getTime() > now.getTime()) {
    throw invalid('CONSENT_INVALID', 'Consent timestamp is invalid', 422);
  }

  const expiresAt = new Date(
    consent.grantedAt.getTime() + MAX_REFERRAL_LIFETIME_MS,
  );
  if (expiresAt.getTime() <= now.getTime()) {
    throw invalid('CONSENT_EXPIRED', 'Benefits consent validity has expired', 403);
  }

  const taxReturn = await repository.getReturn(tenantId, input.intakeSessionId);
  if (!taxReturn || taxReturn.adjustedGrossIncome == null) {
    throw invalid(
      'SCREENING_INPUT_UNAVAILABLE',
      'The VITA income screening input is unavailable; no referral was issued',
      422,
    );
  }

  const referral: BenefitScreeningReferral = {
    contractVersion: BENEFIT_SCREENING_CONTRACT_VERSION,
    referralId: `vita_ref_${createHash('sha256')
      .update(
        `${tenantId}\u0000${input.intakeSessionId}\u0000${consent.id}\u0000${BENEFIT_SCREENING_CONTRACT_VERSION}`,
      )
      .digest('hex')
      .slice(0, 48)}`,
    consentId: consent.id,
    consentCapturedAt: consent.grantedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    purpose: BENEFIT_SCREENING_PURPOSE,
    sourceProduct: SOURCE_PRODUCT,
    targetProduct: TARGET_PRODUCT,
    taxpayerSubjectReference: `vita_session:${session.id}`,
    tenantId,
    jurisdictionCode: input.jurisdictionCode?.toUpperCase(),
    taxYear: taxReturn.taxYear || session.taxYear,
    annualIncome: taxReturn.adjustedGrossIncome,
    householdSize: input.householdSize,
    children: input.children,
    adults: input.adults,
    hasElderlyMember: input.hasElderlyMember,
  };

  await audit({
    tenantId,
    userId: input.actor.userId,
    action: 'VITA_BENEFIT_SCREENING_REFERRAL_ISSUED',
    resourceType: 'benefit_screening_referral',
    resourceId: referral.referralId,
    outcome: 'success',
    details: {
      contractVersion: referral.contractVersion,
      consentId: referral.consentId,
      intakeSessionId: session.id,
      sourceProduct: SOURCE_PRODUCT,
      targetProduct: TARGET_PRODUCT,
      purpose: BENEFIT_SCREENING_PURPOSE,
      expiresAt: referral.expiresAt,
      fields: [
        'annualIncome',
        'householdSize',
        'children',
        'jurisdictionCode',
        'adults',
        'hasElderlyMember',
      ],
    },
  });

  return referral;
}
