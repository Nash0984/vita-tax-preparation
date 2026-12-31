import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildIrsSubmissionManifestXml,
  buildMefMultipartSubmissionEnvelope,
  createA2aMefTransport,
} from '../../server/filing/mefSubmissionPackage';
import {
  StateExportError,
  buildDirectFileStateExportFromData,
} from '../../server/filing/stateExport.service';
import type { FederalTaxReturn } from '@shared/schema';

const SAMPLE_SUBMISSION_ID = '1234562026001abcdef1';

function sampleFederalReturn(overrides: Partial<FederalTaxReturn> = {}): FederalTaxReturn {
  return {
    id: 'ret-export-1',
    tenantId: 'tenant-1',
    intakeSessionId: 'sess-1',
    taxpayerUserId: 'user-1',
    spouseUserId: null,
    assignedVolunteerId: null,
    taxYear: 2025,
    filingStatus: 'single',
    adjustedGrossIncome: 4_000_000,
    taxableIncome: 2_425_000,
    totalTax: 266_500,
    refundAmount: 133_500,
    efileStatus: 'ready',
    form1040Data: {
      taxpayerInfo: {
        firstName: 'Pat',
        lastName: 'Testfiler',
        ssn: '900-70-0001',
        age: 34,
      },
      address: {
        street: '100 Main St',
        city: 'Philadelphia',
        state: 'PA',
        zipCode: '19103',
        county: 'montgomery',
      },
      income: {
        w2Income: 4_000_000,
        federalWithholding: 400_000,
        interest: 0,
        otherIncome: 0,
      },
      sourceDocuments: {
        w2s: [{ stateCode: 'PA', stateWithholding: '1228' }],
      },
      calculations: {
        totalIncome: 4_000_000,
        adjustedGrossIncome: 4_000_000,
        taxableIncome: 2_425_000,
        incomeTax: 266_500,
        totalTax: 266_500,
        refund: 133_500,
      },
      credits: {
        eitc: 0,
        childTaxCredit: 0,
      },
      deductions: {
        standardDeductionAmount: 1_575_000,
      },
      dependents: [],
    },
    form1040Xml: null,
    validationErrors: null,
    qualityReview: null,
    rejectCode: null,
    rejectReason: null,
    efileRejectionReason: null,
    rejectedAt: null,
    rejectNoticeDueAt: null,
    rejectNoticeAdvisedAt: null,
    rejectNoticeAdvisedByUserId: null,
    retryCount: 0,
    nextRetryAt: null,
    submissionId: null,
    efileSubmittedAt: null,
    efileAcceptedAt: null,
    isAmended: false,
    originalReturnId: null,
    amendmentReason: null,
    retentionDeadline: null,
    legalHold: false,
    createdAt: new Date('2026-01-15T00:00:00Z'),
    updatedAt: new Date('2026-01-15T00:00:00Z'),
    ...overrides,
  } as FederalTaxReturn;
}

describe('MeF Pub 4164 submission packaging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds IRSSubmissionManifest XML and validates inputs', () => {
    const xml = buildIrsSubmissionManifestXml({
      submissionId: SAMPLE_SUBMISSION_ID,
      efin: '123456',
      taxYear: 2025,
      tin: '900-70-0001',
    });
    expect(xml).toContain('<IRSSubmissionManifest');
    expect(xml).toContain(`<SubmissionId>${SAMPLE_SUBMISSION_ID}</SubmissionId>`);
    expect(xml).toContain('<EFIN>123456</EFIN>');
    expect(xml).toContain('<TIN>900700001</TIN>');
    expect(() =>
      buildIrsSubmissionManifestXml({
        submissionId: 'bad',
        efin: '123456',
        taxYear: 2025,
        tin: '900-70-0001',
      }),
    ).toThrow(/SubmissionId/i);
  });

  it('builds SOAP 1.2 / MTOM multipart envelope and sends via createA2aMefTransport', async () => {
    const manifestXml = buildIrsSubmissionManifestXml({
      submissionId: SAMPLE_SUBMISSION_ID,
      efin: '123456',
      taxYear: 2025,
      tin: '900700001',
    });
    const env = buildMefMultipartSubmissionEnvelope({
      submissionId: SAMPLE_SUBMISSION_ID,
      efin: '123456',
      softwareId: '12345678',
      etin: '12345',
      manifestXml,
      returnXml: '<Return returnVersion="2025v5.3"/>',
      boundary: 'test-boundary',
    });
    expect(env.contentType).toContain('multipart/related');
    expect(env.body).toContain('<efile:Action>SendSubmissions</efile:Action>');
    expect(env.body).toContain('<xop:Include href="cid:submission-');
    expect(env.body).toContain('<Return returnVersion="2025v5.3"/>');

    const fetchMock = vi.fn(async () => new Response('<Acknowledgement/>', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const transport = createA2aMefTransport({
      endpoint: 'https://mef.mock.local/send',
      env: {
        jawn_vita_efile_diy_mef_efin: '123456',
        jawn_vita_efile_diy_mef_software_id: '12345678',
        jawn_vita_efile_diy_mef_etin: '12345',
      },
    });
    const result = await transport.send({
      submissionId: SAMPLE_SUBMISSION_ID,
      xml: '<Return/>',
    });
    expect(result.httpStatus).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['Content-Type']).toContain('multipart/related');
  });

  it('refuses HTTP endpoint or missing MeF identity', () => {
    expect(() =>
      createA2aMefTransport({
        endpoint: 'http://insecure.example.com/mef',
        env: { jawn_vita_efile_diy_mef_efin: '123456', jawn_vita_efile_diy_mef_software_id: '12345678' },
      }),
    ).toThrow(/HTTPS/i);
    expect(() =>
      createA2aMefTransport({
        endpoint: 'https://mef.mock.local/send',
        env: {},
      }),
    ).toThrow(/identity/i);
  });
});

describe('Direct File state export API service', () => {
  it('builds PA-40 draft export payload for TY2025', async () => {
    const out = await buildDirectFileStateExportFromData(sampleFederalReturn(), 'PA');
    expect(out.formatVersion).toBe('direct-file-state-export-v1');
    expect(out.state).toBe('PA');
    expect(out.stateXml).toContain('<FormPA40>');
    expect(out.federalSummary.adjustedGrossIncomeCents).toBe(4_000_000);
  });

  it('builds MD Form 502 draft export payload for TY2025', async () => {
    const mdReturn = sampleFederalReturn({
      form1040Data: {
        ...(sampleFederalReturn().form1040Data as Record<string, unknown>),
        address: {
          street: '100 Main St',
          city: 'Rockville',
          state: 'MD',
          zipCode: '20850',
          county: 'montgomery',
        },
      },
    });
    const out = await buildDirectFileStateExportFromData(mdReturn, 'MD');
    expect(out.state).toBe('MD');
    expect(out.stateXml).toContain('Form502');
  });

  it('refuses Maryland TY2026 with 422 MANUAL_REVIEW_REQUIRED', async () => {
    const md2026 = sampleFederalReturn({ taxYear: 2026 });
    await expect(buildDirectFileStateExportFromData(md2026, 'MD')).rejects.toMatchObject<
      Partial<StateExportError>
    >({
      status: 422,
      code: 'MANUAL_REVIEW_REQUIRED',
    });
  });
});
