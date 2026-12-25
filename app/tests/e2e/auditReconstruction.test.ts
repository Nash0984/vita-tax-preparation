/**
 * Tamper-evident audit reconstruction end-to-end.
 *
 * Drives a return through prepare -> consent -> sign -> attest -> review ->
 * transmit-fail -> retry -> reject -> correct, then reconstructs the audit
 * history and asserts:
 *   (a) all events present, in order
 *   (b) the hash chain verifies
 *   (c) tampering with one entry breaks verification
 *   (d) no FTI (an SSN placed into inputs) appears in audit rows or logger output
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

// Capture logger output so we can assert no FTI leaks into logs.
const logCalls: any[] = [];
vi.mock('../../server/platform/logger.service', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('../../server/platform/logger.service')
    >();
  const record =
    (level: string) =>
    (...args: any[]) =>
      logCalls.push({ level, args });
  const stub = {
    info: record('info'),
    warn: record('warn'),
    error: record('error'),
    debug: record('debug'),
  };
  return { logger: stub, createLogger: () => stub, redact: actual.redact };
});
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => {
  let tenantId = 'default';
  return {
    db: fakeDb,
    pool: {},
    isDatabaseConfigured: () => true,
    getPool: () => ({}),
    getCurrentTenantId: () => tenantId,
    withTenantDatabaseContext: async (
      id: string,
      run: () => Promise<unknown>,
    ) => {
      const previousTenantId = tenantId;
      tenantId = id;
      try {
        return await run();
      } finally {
        tenantId = previousTenantId;
      }
    },
    closeDatabase: async () => {},
  };
});

import {
  recordAudit,
  auditReconstruction,
} from '../../server/compliance/audit';
import { mefTransmissionService } from '../../server/filing/mefTransmission.service';
import { db } from '../../server/platform/db';
import { and, eq } from 'drizzle-orm';
import {
  captureConsent,
  recordSignature,
  recordPreparerAttestation,
  recordQualityReview,
} from '../../server/filing/consentSignature.service';
import {
  federalTaxReturns,
  auditLogs,
  users,
  volunteerCertifications,
} from '@shared/schema';
import { passingChecklist } from '../fixtures/qualityChecklist';

const MEF = 'https://la.www4.irs.gov/mef/test';
const EFIN = '123456';
const SUBMISSION_ID_HEADER = 'X-MeF-Submission-ID';
const FAKE_SSN = '123-45-6789';

function stubFetch(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => handler(String(url), init)) as any,
  );
}

/** The signed return the queue sends: its header must carry the site's EFIN. */
const SIGNED_XML = `<Return><ReturnHeader><OriginatorGrp><EFIN>${EFIN}</EFIN></OriginatorGrp></ReturnHeader></Return>`;

/** An acknowledgement that echoes the Submission ID the bridge was given. */
function acknowledgement(submissionId: string, status: 'Accepted' | 'Rejected'): string {
  const errors =
    status === 'Rejected'
      ? '<ValidationErrorList><ValidationErrorGrp><RuleNum>R0000-902</RuleNum><ErrorMessageTxt>Dup</ErrorMessageTxt></ValidationErrorGrp></ValidationErrorList>'
      : '';
  return (
    `<Acknowledgement xmlns="http://www.irs.gov/efile">` +
    `<SubmissionId>${submissionId}</SubmissionId><EFIN>${submissionId.slice(0, 6)}</EFIN>` +
    `<ExtndGovernmentCd>IRS</ExtndGovernmentCd><SubmissionTyp>1040</SubmissionTyp>` +
    `<AcceptanceStatusTxt>${status}</AcceptanceStatusTxt>${errors}</Acknowledgement>`
  );
}

/**
 * One send as the e-file queue performs it: claim the return ('queued'),
 * reserve a submission, then transmit against that reservation. A retry is
 * claimed the same way once the transient failure has scheduled it.
 */
async function sendThroughQueue(returnId: string) {
  const [row] = await db
    .update(federalTaxReturns)
    .set({ efileStatus: 'queued', updatedAt: new Date() })
    .where(and(eq(federalTaxReturns.id, returnId), eq(federalTaxReturns.tenantId, 'default')))
    .returning();
  const reservation = await mefTransmissionService.reserve(row, SIGNED_XML);
  return mefTransmissionService.transmit(reservation, SIGNED_XML);
}

function seedReturn(id: string): void {
  fakeDb.rows(federalTaxReturns).push({
    id,
    tenant_id: 'default',
    taxpayer_user_id: 'taxpayer-1',
    tax_year: 2024,
    efile_status: 'ready',
    retry_count: 0,
    form1040_xml: '<Return/>',
  });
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
  logCalls.length = 0;
  process.env.AUDIT_HMAC_KEY = 'test-hmac-key';
  process.env.jawn_vita_efile_diy_signature_key = 'test-sig-key';
  process.env.jawn_vita_efile_diy_mef_endpoint = MEF;
  process.env.jawn_vita_efile_diy_mef_efin = EFIN;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function driveLifecycle(returnId: string): Promise<void> {
  seedReturn(returnId);

  // prepare (return-scoped audit event)
  await recordAudit({
    tenantId: 'default',
    action: 'VITA_RETURN_PREPARED',
    resourceType: 'return',
    resourceId: returnId,
    outcome: 'success',
    // details carries only keys/metadata — deliberately try to smuggle an SSN to
    // prove redaction. `ssn` is a denylisted key.
    details: { ssn: FAKE_SSN, note: 'prepared' },
  });

  // consent + sign (documentContent may contain FTI but is never persisted raw)
  await captureConsent({
    tenantId: 'default',
    returnId,
    userId: 'taxpayer-1',
    consentType: 'irs_efile',
    formVersion: '2024',
  });
  await recordSignature({
    tenantId: 'default',
    returnId,
    signerUserId: 'taxpayer-1',
    signerRole: 'taxpayer',
    documentContent: `<Return><SSN>${FAKE_SSN}</SSN></Return>`,
    signatureMethod: 'typed_name',
  });

  // attest + independent review
  await recordPreparerAttestation(
    returnId,
    'preparer-1',
    'I attest',
    'default',
  );
  await recordQualityReview(returnId, 'reviewer-2', 'default', passingChecklist());

  // transmit-fail (transient) -> retry -> reject. The bridge answers the first
  // send with a 500, then rejects the retry in an acknowledgement that echoes
  // the Submission ID it received.
  let call = 0;
  stubFetch((_url, init) => {
    call += 1;
    if (call === 1) return { status: 500, text: async () => 'melt' };
    const submissionId = init.headers[SUBMISSION_ID_HEADER];
    return { status: 200, text: async () => acknowledgement(submissionId, 'Rejected') };
  });
  const first = await sendThroughQueue(returnId);
  expect(first.classification).toBe('transient_error');
  const second = await sendThroughQueue(returnId);
  expect(second.classification).toBe('rejected');
  expect(second.rejectCode).toBe('R0000-902');
  expect(second.attempt).toBe(2);

  // correct -> amended return
  await mefTransmissionService.createCorrection(returnId, 'Fix dependent SSN', 'default');
}

describe('audit reconstruction', () => {
  it('(a) contains all lifecycle events in chronological order', async () => {
    const returnId = 'ret-A';
    await driveLifecycle(returnId);

    const result = await auditReconstruction(returnId, 'default');
    const actions = result.events.map((e) => e.action);

    // Expected return-scoped events (resourceId === returnId).
    expect(actions).toContain('VITA_RETURN_PREPARED');
    expect(actions).toContain('VITA_CONSENT_CAPTURED');
    expect(actions).toContain('VITA_SIGNATURE_RECORDED');
    expect(actions).toContain('VITA_PREPARER_ATTESTATION');
    expect(actions).toContain('VITA_QUALITY_REVIEW');
    expect(actions).toContain('VITA_MEF_TRANSMISSION');

    // Chronological (non-decreasing timestamps).
    const times = result.events.map((e) => new Date(e.timestamp).getTime());
    for (let i = 1; i < times.length; i++) {
      expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    }
    // prepare precedes review precedes transmission.
    expect(actions.indexOf('VITA_RETURN_PREPARED')).toBeLessThan(
      actions.indexOf('VITA_QUALITY_REVIEW'),
    );
    expect(actions.indexOf('VITA_QUALITY_REVIEW')).toBeLessThan(
      actions.indexOf('VITA_MEF_TRANSMISSION'),
    );
  });

  it('(b) the hash chain verifies', async () => {
    await driveLifecycle('ret-B');
    const result = await auditReconstruction('ret-B', 'default');
    expect(result.chainVerified).toBe(true);
    expect(result.firstBrokenAt).toBeNull();
    expect(result.events.every((e) => e.chainValid)).toBe(true);
  });

  it('(c) tampering with one entry breaks verification', async () => {
    await driveLifecycle('ret-C');

    // Tamper: mutate the outcome of a persisted audit row without recomputing hashes.
    const rows = fakeDb.rows(auditLogs);
    const target = rows.find((r) => r.action === 'VITA_QUALITY_REVIEW');
    expect(target).toBeTruthy();
    target!.outcome = 'denied'; // silent tamper

    const result = await auditReconstruction('ret-C', 'default');
    expect(result.chainVerified).toBe(false);
    expect(result.firstBrokenAt).not.toBeNull();
  });

  it('(d) no FTI (SSN) appears in audit rows or logger output', async () => {
    await driveLifecycle('ret-D');

    // Audit rows: neither detailsJson nor any column may contain the SSN.
    const auditBlob = JSON.stringify(fakeDb.rows(auditLogs));
    expect(auditBlob).not.toContain(FAKE_SSN);
    // The denylisted `ssn` key must have been redacted.
    expect(auditBlob).toMatch(/REDACTED|redacted|\*\*\*/);

    // Logger output must not contain the SSN either.
    const logBlob = JSON.stringify(logCalls);
    expect(logBlob).not.toContain(FAKE_SSN);
  });
});
