import { describe, expect, it } from 'vitest';
import type { FederalTaxReturn } from '@shared/schema';
import { toReturnSummary, uiStatusFor } from '../../server/vita/tools/returnSummary';

const row = (patch: Partial<FederalTaxReturn> = {}): FederalTaxReturn =>
  ({
    id: 'ret-1',
    tenantId: 't1',
    intakeSessionId: 'intake-1',
    taxpayerUserId: 'taxpayer-1',
    taxYear: 2025,
    filingStatus: 'single',
    adjustedGrossIncome: 30000,
    taxableIncome: 14250,
    totalTax: 1450,
    refundAmount: 550,
    form1040Data: { taxpayerInfo: { ssn: '900-70-0001', firstName: 'Practice' } },
    form1040Xml: '<Return><SSN>900700001</SSN></Return>',
    efileStatus: 'draft',
    efileTransmissionId: 'att-1',
    submissionId: null,
    efileSubmittedAt: null,
    efileAcceptedAt: null,
    efileRejectionReason: null,
    rejectCode: null,
    rejectReason: null,
    retryCount: 0,
    nextRetryAt: null,
    isAmended: false,
    originalReturnId: null,
    amendmentReason: null,
    validationErrors: [{ field: 'x' }],
    qualityReview: { preparerUserId: 'u1' },
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-02'),
    ...patch,
  }) as unknown as FederalTaxReturn;

describe('toReturnSummary', () => {
  it('drops the 1040 data, the XML and every other private field', () => {
    const summary = toReturnSummary(row());
    const text = JSON.stringify(summary);
    for (const secret of ['900-70-0001', '900700001', 'Practice', 'form1040', 'taxpayerUserId', 'qualityReview', 'validationErrors', 'amendmentReason', 'tenantId']) {
      expect(text).not.toContain(secret);
    }
  });

  it('keeps a closed list of fields', () => {
    expect(Object.keys(toReturnSummary(row())).sort()).toEqual(
      [
        'id', 'intakeSessionId', 'taxYear', 'filingStatus', 'status', 'efileStatus', 'totalTax',
        'refundAmount', 'rejectCode', 'rejectReason', 'retryCount', 'nextRetryAt', 'submissionId',
        'efileSubmittedAt', 'efileAcceptedAt', 'isAmended', 'originalReturnId', 'createdAt', 'updatedAt',
      ].sort(),
    );
  });

  it('maps the lifecycle to the plain step the screens use', () => {
    expect(uiStatusFor('draft')).toBe('prepared');
    expect(uiStatusFor('ready')).toBe('reviewed');
    for (const same of ['queued', 'transmitted', 'accepted', 'rejected']) expect(uiStatusFor(same)).toBe(same);
    expect(toReturnSummary(row({ efileStatus: 'ready' })).efileStatus).toBe('ready');
  });

  it('prefers the reject reason and falls back to the stored rejection reason', () => {
    expect(toReturnSummary(row({ rejectReason: 'A' as never, efileRejectionReason: 'B' as never })).rejectReason).toBe('A');
    expect(toReturnSummary(row({ rejectReason: null as never, efileRejectionReason: 'B' as never })).rejectReason).toBe('B');
  });

  it('turns missing optional values into null', () => {
    const s = toReturnSummary(row({ totalTax: undefined as never, refundAmount: undefined as never, filingStatus: undefined as never }));
    expect(s).toMatchObject({ totalTax: null, refundAmount: null, filingStatus: null });
  });
});
