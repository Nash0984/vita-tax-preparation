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

const MEF = 'https://la.www4.irs.gov/mef/test';
const FAKE_SSN = '123-45-6789';

function stubFetch(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => handler(String(url), init)) as any,
  );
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
  await recordQualityReview(returnId, 'reviewer-2', 'default');

  // transmit-fail (transient) -> retry -> reject
  let call = 0;
  stubFetch(() => {
    call += 1;
    if (call === 1) return { status: 500, text: async () => 'melt' };
    return {
      status: 200,
      text: async () =>
        '<Acknowledgement><SubmissionId>1234562024045abc1234</SubmissionId><AcceptanceStatusTxt>Rejected</AcceptanceStatusTxt><ValidationErrorList><ValidationErrorGrp><RuleNum>R0000-902</RuleNum><ErrorMessageTxt>Dup</ErrorMessageTxt></ValidationErrorGrp></ValidationErrorList></Acknowledgement>',
    };
  });
  await mefTransmissionService.transmit(returnId, '<xml/>', 'default'); // transient
  await mefTransmissionService.transmit(returnId, '<xml/>', 'default'); // rejected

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
