/**
 * End-to-end e-file FAILURE scenarios exercised through the real service layer
 * with an in-memory DB and a stubbed MeF endpoint (global.fetch).
 *
 * Covers: not-configured guard, transient retry + backoff, retry-cap exhaustion,
 * permanent rejection, correction/amended-return gating, queue gating, and SoD.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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

import { mefTransmissionService } from '../../server/filing/mefTransmission.service';
import { eFileQueueService } from '../../server/filing/eFileQueueService';
import {
  captureConsent,
  recordSignature,
  recordPreparerAttestation,
  recordQualityReview,
  recordTaxpayerAdvice,
  assertReadyForQueue,
  setForm8879Gate,
} from '../../server/filing/consentSignature.service';
import {
  federalTaxReturns,
  marylandTaxReturns,
  efileTransmissions,
  auditLogs,
  users,
  volunteerCertifications,
  consentRecords,
  type FederalTaxReturn,
} from '@shared/schema';
import { MEF_SUBMISSION_ID_HEADER } from '../../server/filing/mefSubmissionId';
import { passingChecklist } from '../fixtures/qualityChecklist';

const MEF = 'https://127.0.0.1:9443/mef';
const SID = `123456${new Date().getUTCFullYear()}001abc1234`;
const SIGNED_XML = '<Return><ReturnHeader><OriginatorGrp><EFIN>123456</EFIN></OriginatorGrp></ReturnHeader></Return>';
const ACCEPTED_ACK = mefAcknowledgement(SID)
  .replace('xmlns=', 'xmlns:efile=').replace(/<(\/?)(\w)/g, '<$1efile:$2');
const REJECTED_ACK = mefAcknowledgement(SID, 'Rejected');

function seedReturn(overrides: Record<string, any> = {}): string {
  const rows = fakeDb.rows(federalTaxReturns);
  const id = overrides.id || `ret-${rows.length + 1}`;
  rows.push({
    id,
    tenant_id: 'default',
    taxpayer_user_id: 'taxpayer-1',
    tax_year: 2024,
    efile_status: 'ready',
    retry_count: 0,
    submission_id: null,
    reject_code: null,
    reject_reason: null,
    is_amended: false,
    quality_review: null,
    ...overrides,
  });
  return id;
}

function stubFetch(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => handler(String(url), init)) as any,
  );
}

async function transmitFixture(id: string) {
  const xml = SIGNED_XML;
  const row = fakeDb.rows(federalTaxReturns).find(r => r.id === id)!;
  const reservation = await mefTransmissionService.reserve({
    id, tenantId: row.tenant_id, retryCount: row.retry_count,
    submissionId: row.submission_id ?? SID,
  } as FederalTaxReturn, xml);
  row.efile_status = 'queued';
  return mefTransmissionService.transmit(reservation, xml);
}

beforeEach(() => {
  fakeDb.reset();
  fakeDb.rows(users).push({
    id: 'reviewer-2',
    username: 'reviewer-2',
    password_hash: 'test',
    role: 'vita_quality_reviewer',
    tenant_id: 'default',
    active: true,
  });
  fakeDb.rows(volunteerCertifications).push({
    id: 'cert-reviewer-2',
    tenant_id: 'default',
    volunteer_user_id: 'reviewer-2',
    level: 'basic',
    certification_number: 'CERT-REVIEWER-2',
    issued_at: new Date(Date.now() - 86400000),
    expires_at: new Date(Date.now() + 86400000),
    verification_status: 'verified',
    verified_by_user_id: 'admin-1',
    verified_at: new Date(),
  });
  process.env.AUDIT_HMAC_KEY = 'test-hmac-key';
  process.env.jawn_vita_efile_diy_signature_key = 'test-sig-key';
  delete process.env.jawn_vita_efile_diy_mef_endpoint;
  vi.stubEnv('jawn_vita_efile_diy_mef_efin', '123456');
  // This file covers queueing and sending. The Form 8879 gate has its own tests.
  setForm8879Gate(async () => true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('MeF transmission — not configured', () => {
  it("throws an explicit 'not configured' error and does NOT record a silent success", async () => {
    const id = seedReturn();
    let fetchCalled = false;
    stubFetch(() => {
      fetchCalled = true;
      return { status: 200, text: async () => '<Accepted/>' };
    });

    await expect(transmitFixture(id)).rejects.toThrow(
      /not configured/i,
    );
    expect(fetchCalled).toBe(false);
    // No transmission rows, and the return stays in its pre-transmit state.
    expect(fakeDb.rows(efileTransmissions)).toHaveLength(0);
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('ready');
  });
});

describe('MeF transmission — transient failure', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('500 -> schedules retry with backoff, increments retryCount, records an attempt row', async () => {
    const id = seedReturn();
    stubFetch(() => ({ status: 500, text: async () => 'server melt' }));

    const result = await transmitFixture(id);
    expect(result.classification).toBe('transient_error');
    expect(result.retryScheduledAt).toBeTruthy();
    expect(result.attempt).toBe(1);

    const ret = fakeDb.rows(federalTaxReturns)[0];
    expect(ret.retry_count).toBe(1);
    expect(ret.next_retry_at).toBeInstanceOf(Date);
    expect(fakeDb.rows(efileTransmissions)).toHaveLength(1);
    expect(fakeDb.rows(efileTransmissions)[0].classification).toBe(
      'transient_error',
    );
  });

  it('network error is also transient and backoff grows across attempts', async () => {
    const id = seedReturn();
    stubFetch(() => {
      throw new Error('ECONNREFUSED');
    });

    const first = await transmitFixture(id);
    const firstDelay = new Date(first.retryScheduledAt!).getTime() - Date.now();
    const second = await transmitFixture(id);
    const secondDelay =
      new Date(second.retryScheduledAt!).getTime() - Date.now();

    expect(second.attempt).toBe(2);
    expect(secondDelay).toBeGreaterThan(firstDelay);
    expect(fakeDb.rows(efileTransmissions)).toHaveLength(2);
  });
});

describe('MeF transmission — retry cap exhaustion', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('after MAX_RETRIES transient failures the return reaches a terminal rejected state (audited)', async () => {
    const id = seedReturn();
    stubFetch(() => ({ status: 503, text: async () => 'unavailable' }));

    let last: any;
    for (let i = 0; i < 5; i++) {
      last = await transmitFixture(id);
    }

    expect(last.classification).toBe('permanent_error');
    const ret = fakeDb.rows(federalTaxReturns)[0];
    expect(ret.efile_status).toBe('rejected');
    expect(ret.reject_code).toBe('MAX_RETRIES_EXCEEDED');

    const audits = fakeDb
      .rows(auditLogs)
      .filter((a) => a.action === 'VITA_MEF_TRANSMISSION');
    expect(audits.length).toBe(5);
  });
});

describe('MeF transmission — permanent rejection + correction gating', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('stores rejectCode/rejectReason, does not schedule a retry', async () => {
    const id = seedReturn();
    stubFetch(() => ({
      status: 200,
      text: async () =>
        REJECTED_ACK,
    }));

    const result = await transmitFixture(id);
    expect(result.classification).toBe('rejected');
    expect(result.rejectCode).toBe('R0000-902');

    const ret = fakeDb.rows(federalTaxReturns)[0];
    expect(ret.efile_status).toBe('rejected');
    expect(ret.reject_code).toBe('R0000-902');
    expect(ret.reject_reason).toMatch(/Duplicate SSN/);
    expect(ret.next_retry_at ?? null).toBeNull();
  });

  it('createCorrection clones a rejected return as amended requiring NEW consent/signature before queue', async () => {
    const id = seedReturn({
      efile_status: 'rejected',
      reject_code: 'R0000-902',
      spouse_user_id: 'spouse-1',
    });
    const amended = await mefTransmissionService.createCorrection(
      id,
      'Fix dependent SSN',
      'default',
    );

    expect(amended.isAmended).toBe(true);
    expect(amended.originalReturnId).toBe(id);
    expect(amended.spouseUserId).toBe('spouse-1');
    expect(amended.efileStatus).toBe('draft');

    // The amended return has no consent/signature/attestation/review yet.
    const readiness = await assertReadyForQueue(amended.id, 'default');
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain('consent_record');
    expect(readiness.missing).toContain('taxpayer_signature');

    // Queueing must be refused.
    const q = await eFileQueueService.queueForTransmission(amended.id, 'default');
    expect(q.success).toBe(false);
    expect(q.errors?.join(' ')).toMatch(/draft and cannot be sent/);
  });

  it('refuses createCorrection on a draft (non-rejected/non-accepted) return with 409', async () => {
    const id = seedReturn({ efile_status: 'draft' });
    await expect(
      mefTransmissionService.createCorrection(id, 'nope', 'default'),
    ).rejects.toMatchObject({ statusCode: 409, code: 'RETURN_NOT_CORRECTABLE' });
  });

  it('returns 404 for createCorrection on an unknown return', async () => {
    await expect(
      mefTransmissionService.createCorrection('missing-return', 'nope', 'default'),
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });
});

describe('Federal MeF acknowledgement processing', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('records rejection details and treats duplicate acknowledgement delivery as a no-op', async () => {
    const id = seedReturn();
    stubFetch(() => ({
      status: 503,
      text: async () => 'pending at MeF',
    }));
    const transmitted = await transmitFixture(id);
    expect(transmitted.classification).toBe('transient_error');
    expect(transmitted.submissionId).toBe(SID);
    const first = await mefTransmissionService.recordAcknowledgement(
      id,
      'default',
      REJECTED_ACK,
    );
    const second = await mefTransmissionService.recordAcknowledgement(
      id,
      'default',
      REJECTED_ACK,
    );

    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(fakeDb.rows(efileTransmissions)[0].acknowledgement_id).toBe(SID);
    expect(fakeDb.rows(efileTransmissions)[0].rejection_details).toEqual({
      ruleNum: 'R0000-902',
      message: 'Duplicate SSN',
    });
    expect(fakeDb.rows(federalTaxReturns)[0].submission_id).toBe(SID);
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('rejected');
  });

  it('does not mutate an associated Maryland return', async () => {
    const id = seedReturn();
    const submittedAt = new Date('2024-01-02T00:00:00.000Z');
    const acceptedAt = new Date('2024-01-03T00:00:00.000Z');
    fakeDb.rows(marylandTaxReturns).push({
      id: 'md-for-federal-ack',
      tenant_id: 'default',
      federal_return_id: id,
      efile_status: 'ready',
      efile_submitted_at: submittedAt,
      efile_accepted_at: acceptedAt,
    });
    stubFetch(() => ({ status: 503, text: async () => 'pending at MeF' }));

    await transmitFixture(id);
    await mefTransmissionService.recordAcknowledgement(
      id,
      'default',
      REJECTED_ACK,
    );

    const maryland = fakeDb.rows(marylandTaxReturns)[0];
    expect(maryland.efile_status).toBe('ready');
    expect(maryland.efile_submitted_at).toBe(submittedAt);
    expect(maryland.efile_accepted_at).toBe(acceptedAt);
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('rejected');
  });
});

describe('Queue gating — consent/signature/attestation/independent review required', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('refuses to create consent without an explicit tenant context', async () => {
    await expect(
      captureConsent({
        returnId: 'ret-without-tenant',
        userId: 'taxpayer-1',
        consentType: 'irs_efile',
        formVersion: '2024',
      } as any),
    ).rejects.toMatchObject({ code: 'TENANT_CONTEXT_REQUIRED' });
    expect(fakeDb.rows(consentRecords)).toHaveLength(0);
  });

  it('refuses a return missing all gates, then allows once every gate is satisfied', async () => {
    const id = seedReturn({
      form1040_xml: SIGNED_XML,
    });

    // Nothing recorded yet.
    let readiness = await assertReadyForQueue(id, 'default');
    expect(readiness.ready).toBe(false);

    // Consent + taxpayer signature.
    await captureConsent({
      tenantId: 'default',
      returnId: id,
      userId: 'taxpayer-1',
      consentType: 'irs_efile',
      formVersion: '2024',
    });

    // Preparer attestation + independent quality review.
    await recordPreparerAttestation(id, 'preparer-1', 'I attest', 'default');
    await recordQualityReview(id, 'reviewer-2', 'default', passingChecklist());
    // Pub 5838 5-2 and 5-3: the reviewer advises the taxpayer after the review, and the taxpayer signs after that.
    await recordTaxpayerAdvice(id, 'reviewer-2', 'default', { idRechecked: true, contactMethod: 'in_person' });
    await recordSignature({
      tenantId: 'default',
      returnId: id,
      signerUserId: 'taxpayer-1',
      signerRole: 'taxpayer',
      documentContent: SIGNED_XML,
      signatureMethod: 'typed_name',
    });

    readiness = await assertReadyForQueue(id, 'default');
    expect(readiness.missing).toEqual([]);

    // Now transmission goes through (accepted).
    stubFetch((_url, init) => ({
      status: 200,
      text: async () =>
        ACCEPTED_ACK.replace(SID, init.headers[MEF_SUBMISSION_ID_HEADER]),
    }));
    const q = await eFileQueueService.queueForTransmission(id, 'default');
    expect(q.success).toBe(true);
    expect(q.classification).toBe('accepted');
  });

  it('SoD: reviewer === preparer is rejected (422-style error) and audited', async () => {
    const id = seedReturn();
    await recordPreparerAttestation(id, 'same-person', 'I attest', 'default');

    await expect(recordQualityReview(id, 'same-person', 'default', passingChecklist())).rejects.toMatchObject({ code: 'SOD_VIOLATION' });

    const violation = fakeDb
      .rows(auditLogs)
      .find((a) => a.action === 'VITA_SOD_VIOLATION');
    expect(violation).toBeTruthy();
    expect(violation!.outcome).toBe('denied');
  });

  it('quality review with no preparer attestation fails closed', async () => {
    const id = seedReturn();
    await expect(recordQualityReview(id, 'reviewer-2', 'default', passingChecklist())).rejects.toMatchObject({
      code: 'NO_PREPARER',
    });
  });

  it('production queue path fails closed when MeF is unavailable', async () => {
    const id = seedReturn({
      form1040_xml: SIGNED_XML,
    });
    await captureConsent({
      tenantId: 'default',
      returnId: id,
      userId: 'taxpayer-1',
      consentType: 'irs_efile',
      formVersion: '2024',
    });
    await recordPreparerAttestation(id, 'preparer-1', 'I attest', 'default');
    await recordQualityReview(id, 'reviewer-2', 'default', passingChecklist());
    // Pub 5838 5-2 and 5-3: the reviewer advises the taxpayer after the review, and the taxpayer signs after that.
    await recordTaxpayerAdvice(id, 'reviewer-2', 'default', { idRechecked: true, contactMethod: 'in_person' });
    await recordSignature({
      tenantId: 'default',
      returnId: id,
      signerUserId: 'taxpayer-1',
      signerRole: 'taxpayer',
      documentContent: SIGNED_XML,
      signatureMethod: 'typed_name',
    });
    delete process.env.jawn_vita_efile_diy_mef_endpoint;
    const result = await eFileQueueService.queueForTransmission(id, 'default');
    expect(result.success).toBe(false);
    expect(result.errors?.join(' ')).toMatch(/not configured/i);
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('ready');
    expect(fakeDb.rows(efileTransmissions)).toHaveLength(0);
  });
});

describe('MeF acknowledgement — only a parsed acknowledgement counts as accepted', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it.each([
    ['an empty 200 body', ''],
    ['a 200 without an Acknowledgement root', '<Accepted/>'],
    [
      'a Submission ID in the wrong format',
      mefAcknowledgement('SUB-1'),
    ],
    [
      'a Rejected status without a rule number',
      mefAcknowledgement(SID, 'Accepted').replace('>Accepted<', '>Rejected<'),
    ],
    ['malformed XML', `<Acknowledgement><SubmissionId>${SID}`],
    ['an acknowledgement with a contradictory EFIN', mefAcknowledgement(SID).replace('<EFIN>123456', '<EFIN>654321')],
    ['a submission-level exception', mefAcknowledgement(SID, 'Exception')],
    ['a matching ID in a state acknowledgement', mefAcknowledgement(SID).replace('>IRS<', '>MDST<')],
    ['an acknowledgement in an unrelated namespace', mefAcknowledgement(SID).replace('http://www.irs.gov/efile', 'urn:unrelated')],
  ])('%s leaves the return transmitted with unknown status and no retry', async (_label, body) => {
    const id = seedReturn();
    stubFetch(() => ({ status: 200, text: async () => body }));

    const result = await transmitFixture(id);

    expect(result.classification).not.toBe('accepted');
    const ret = fakeDb.rows(federalTaxReturns)[0];
    expect(ret.efile_status).toBe('transmitted');
    expect(ret.next_retry_at ?? null).toBeNull();
    expect(ret.efile_accepted_at ?? null).toBeNull();
    expect(mefTransmissionService.isRetryable({
      efileStatus: ret.efile_status,
      nextRetryAt: ret.next_retry_at ?? null,
      retryCount: ret.retry_count,
    })).toBe(false);
    expect(fakeDb.rows(efileTransmissions)[0].error_message).toMatch(/unknown/i);
  });

  it('a non-https endpoint is treated as not configured', async () => {
    process.env.jawn_vita_efile_diy_mef_endpoint = 'http://127.0.0.1:9443/mef';
    const id = seedReturn();
    await expect(
      transmitFixture(id),
    ).rejects.toThrow(/https/i);
  });

  it('an acknowledgement for a different Submission ID is refused', async () => {
    const id = seedReturn({ efile_status: 'transmitted', submission_id: '6543212024045zzz9999' });
    await expect(
      mefTransmissionService.recordAcknowledgement(id, 'default', ACCEPTED_ACK),
    ).rejects.toMatchObject({ code: 'ACKNOWLEDGEMENT_MISMATCH' });
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('transmitted');
  });

  it('a hand-written acknowledgement that does not parse is refused', async () => {
    const id = seedReturn({ efile_status: 'transmitted' });
    await expect(
      mefTransmissionService.recordAcknowledgement(id, 'default', '{"status":"accepted"}'),
    ).rejects.toMatchObject({ code: 'INVALID_MEF_ACKNOWLEDGEMENT' });
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('transmitted');
  });

  it('an unknown-status return is settled by the retrieved acknowledgement', async () => {
    const id = seedReturn();
    stubFetch(() => ({ status: 200, text: async () => '' }));
    await transmitFixture(id);
    const settled = await mefTransmissionService.recordAcknowledgement(
      id,
      'default',
      ACCEPTED_ACK,
    );
    expect(settled).toEqual({ status: 'accepted', idempotent: false });
    const ret = fakeDb.rows(federalTaxReturns)[0];
    expect(ret.efile_status).toBe('accepted');
    expect(ret.submission_id).toBe(SID);
  });
});

describe('Resend protection', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  async function readyToSend(overrides: Record<string, any> = {}) {
    const id = seedReturn({ form1040_xml: SIGNED_XML, ...overrides });
    await captureConsent({
      tenantId: 'default',
      returnId: id,
      userId: 'taxpayer-1',
      consentType: 'irs_efile',
      formVersion: '2024',
    });
    await recordPreparerAttestation(id, 'preparer-1', 'I attest', 'default');
    await recordQualityReview(id, 'reviewer-2', 'default', passingChecklist());
    // Pub 5838 5-2 and 5-3: the reviewer advises the taxpayer after the review, and the taxpayer signs after that.
    await recordTaxpayerAdvice(id, 'reviewer-2', 'default', { idRechecked: true, contactMethod: 'in_person' });
    await recordSignature({
      tenantId: 'default',
      returnId: id,
      signerUserId: 'taxpayer-1',
      signerRole: 'taxpayer',
      documentContent: SIGNED_XML,
      signatureMethod: 'typed_name',
    });
    return id;
  }

  it('isRetryable is false for accepted, rejected and unknown-status returns', () => {
    for (const efileStatus of ['accepted', 'rejected', 'queued', 'transmitted']) {
      expect(
        mefTransmissionService.isRetryable({ efileStatus, nextRetryAt: null, retryCount: 0 }),
      ).toBe(false);
    }
    expect(
      mefTransmissionService.isRetryable({
        efileStatus: 'transmitted',
        nextRetryAt: new Date(),
        retryCount: 1,
      }),
    ).toBe(true);
  });

  it.each(['accepted', 'queued', 'rejected'])(
    'refuses to queue a %s return and never calls MeF',
    async (efileStatus) => {
      const id = await readyToSend({ efile_status: efileStatus });
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const result = await eFileQueueService.queueForTransmission(id, 'default');
      expect(result.success).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe(efileStatus);
    },
  );

  it('two concurrent queue requests send the return once', async () => {
    const id = await readyToSend();
    let calls = 0;
    stubFetch((_url, init) => {
      calls += 1;
      return { status: 200, text: async () => ACCEPTED_ACK.replace(SID, init.headers[MEF_SUBMISSION_ID_HEADER]) };
    });
    const results = await Promise.all([
      eFileQueueService.queueForTransmission(id, 'default'),
      eFileQueueService.queueForTransmission(id, 'default'),
    ]);
    expect(calls).toBe(1);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('accepted');
  });

  it('does not send a return signed under a different EFIN', async () => {
    const id = await readyToSend();
    vi.stubEnv('jawn_vita_efile_diy_mef_efin', '654321');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await eFileQueueService.queueForTransmission(id, 'default');
    expect(result.success).toBe(false);
    expect(result.errors?.[0]).toContain('different or missing EFIN');
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('ready');
    expect(fakeDb.rows(efileTransmissions)).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a signature over different XML does not pass the send check', async () => {
    const id = await readyToSend();
    fakeDb.rows(federalTaxReturns)[0].form1040_xml = '<Return><Changed/></Return>';
    const readiness = await assertReadyForQueue(id, 'default');
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain('taxpayer_signature_matches_return');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await eFileQueueService.queueForTransmission(id, 'default');
    expect(result.success).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('ready');
  });
});

describe('Send failures after the request may have left', () => {
  beforeEach(() => {
    process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  });

  it('keeps the return queued (never resent) when bookkeeping fails after the send', async () => {
    const id = seedReturn({ form1040_xml: SIGNED_XML });
    await captureConsent({
      tenantId: 'default',
      returnId: id,
      userId: 'taxpayer-1',
      consentType: 'irs_efile',
      formVersion: '2024',
    });
    await recordPreparerAttestation(id, 'preparer-1', 'I attest', 'default');
    await recordQualityReview(id, 'reviewer-2', 'default', passingChecklist());
    // Pub 5838 5-2 and 5-3: the reviewer advises the taxpayer after the review, and the taxpayer signs after that.
    await recordTaxpayerAdvice(id, 'reviewer-2', 'default', { idRechecked: true, contactMethod: 'in_person' });
    await recordSignature({
      tenantId: 'default',
      returnId: id,
      signerUserId: 'taxpayer-1',
      signerRole: 'taxpayer',
      documentContent: SIGNED_XML,
      signatureMethod: 'typed_name',
    });
    stubFetch(() => ({ status: 200, text: async () => ACCEPTED_ACK }));
    const transmit = vi
      .spyOn(mefTransmissionService, 'transmit')
      .mockRejectedValueOnce(new Error('database connection lost'));

    const result = await eFileQueueService.queueForTransmission(id, 'default');

    expect(transmit).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    expect(result.classification).toBe('unknown_status');
    expect(fakeDb.rows(federalTaxReturns)[0].efile_status).toBe('queued');
    const again = await eFileQueueService.queueForTransmission(id, 'default');
    expect(again.success).toBe(false);
    expect(transmit).toHaveBeenCalledTimes(1);

    // The IRS acknowledgement still settles it.
    const outboundId = fakeDb.rows(federalTaxReturns)[0].submission_id;
    const settled = await mefTransmissionService.recordAcknowledgement(
      id, 'default', ACCEPTED_ACK.replace(SID, outboundId),
    );
    expect(settled.status).toBe('accepted');
    transmit.mockRestore();
  });
});
