import { describe, expect, it } from 'vitest';
import type { FederalTaxReturn } from '@shared/schema';
import { toReturnDetail, toReturnSummary, uiStatusFor } from '../../server/vita/tools/returnSummary';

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
        'efileSubmittedAt', 'efileAcceptedAt', 'isAmended', 'originalReturnId', 'createdAt', 'updatedAt', 'signerRole',
      ].sort(),
    );
  });

  it('tells each caller their part on the return: filer, linked spouse, or neither', () => {
    const joint = { ...row(), taxpayerUserId: 'u-filer', spouseUserId: 'u-spouse' } as Parameters<typeof toReturnSummary>[0];
    expect(toReturnSummary(joint, 'u-filer').signerRole).toBe('taxpayer');
    expect(toReturnSummary(joint, 'u-spouse').signerRole).toBe('spouse');
    expect(toReturnSummary(joint, 'u-staff').signerRole).toBeNull();
    expect(toReturnSummary(joint).signerRole).toBeNull();
  });

  it('maps the lifecycle to the plain step the screens use', () => {
    expect(uiStatusFor('draft')).toBe('prepared');
    // Built but not yet passed by a quality reviewer: still "prepared".
    expect(uiStatusFor('ready')).toBe('prepared');
    expect(uiStatusFor('ready', true)).toBe('reviewed');
    for (const same of ['queued', 'transmitted', 'accepted', 'rejected']) expect(uiStatusFor(same)).toBe(same);
    expect(toReturnSummary(row({ efileStatus: 'ready' })).efileStatus).toBe('ready');
  });

  it('says "reviewed" only after a quality review passed, read from the shape the review is stored in', () => {
    const ready = { efileStatus: 'ready' } as const;
    expect(toReturnSummary(row(ready)).status).toBe('prepared');
    expect(toReturnSummary(row({ ...ready, qualityReview: { checklist: { outcome: 'failed' } } as never })).status).toBe('prepared');
    expect(toReturnSummary(row({ ...ready, qualityReview: { checklist: { outcome: 'passed' } } as never })).status).toBe('reviewed');
    // The advice record sits beside the checklist and does not change the answer.
    expect(toReturnSummary(row({ ...ready, qualityReview: { checklist: { outcome: 'passed' }, advice: { advisedAt: 'x' } } as never })).status).toBe('reviewed');
    // A top-level outcome is not where the review is stored.
    expect(toReturnSummary(row({ ...ready, qualityReview: { outcome: 'passed' } as never })).status).toBe('prepared');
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

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { toReturnDetail } from '../../server/vita/tools/returnSummary';

describe('toReturnDetail', () => {
  const full = row({ efileStatus: 'ready' });
  const BASE_KEYS = [
    'id', 'intakeSessionId', 'taxYear', 'filingStatus', 'status', 'efileStatus', 'totalTax', 'refundAmount',
    'rejectCode', 'rejectReason', 'retryCount', 'nextRetryAt', 'submissionId', 'efileSubmittedAt', 'efileAcceptedAt',
    'isAmended', 'originalReturnId', 'createdAt', 'updatedAt', 'signerRole', 'taxpayerUserId', 'adjustedGrossIncome',
    'taxableIncome', 'form1040Data', 'validationErrors',
  ];

  it('keeps a closed list of fields for a taxpayer, with no XML', () => {
    expect(Object.keys(toReturnDetail(full, 'taxpayer')).sort()).toEqual([...BASE_KEYS].sort());
  });

  it.each(['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'])('adds the XML for %s only', (role) => {
    expect(Object.keys(toReturnDetail(full, role)).sort()).toEqual([...BASE_KEYS, 'form1040Xml'].sort());
  });

  it.each([undefined, '', 'unknown_role'])('gives an unknown role %j no XML', (role) => {
    expect(toReturnDetail(full, role)).not.toHaveProperty('form1040Xml');
  });

  it('never carries the tenant, the attempt id, the quality review or the amendment note', () => {
    for (const role of ['taxpayer', 'admin']) {
      const text = JSON.stringify(toReturnDetail(full, role));
      for (const hidden of ['tenantId', 'efileTransmissionId', 'qualityReview', 'amendmentReason', 'preparerUserId']) {
        expect(text).not.toContain(hidden);
      }
    }
  });
});

describe('every route that returns a return uses a closed-field projection', () => {
  const dir = join(import.meta.dirname, '../../server');
  const files = ['filing/returns.routes.ts', 'filing/efile.routes.ts', 'filing/consent.routes.ts', 'intake/intake.routes.ts'];

  it.each(files)('%s sends no raw return row', (file) => {
    const src = readFileSync(join(dir, file), 'utf8');
    // Every "return:" key in a response must be built by toReturnDetail (or be null).
    const lines = src.split('\n').filter((l) => /\.json\(/.test(l) && /\breturn:\s/.test(l));
    for (const line of lines) expect(line).toMatch(/return:\s*(\w+ \? )?toReturnDetail\(/);
    expect(src).not.toMatch(/\.json\(\s*(ret|updated|amended|existing|returnRow)\s*\)/);
  });

  it('has no other route file that sends a federal return row', () => {
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const full2 = join(d, e.name);
        if (e.isDirectory()) walk(full2);
        else if (e.name.endsWith('.routes.ts') && /getFederalTaxReturn\(/.test(readFileSync(full2, 'utf8'))) {
          const text = readFileSync(full2, 'utf8');
          if (/\.json\(\s*(ret|updated|amended|existing)\s*\)|return:\s*(ret|updated|amended|existing)\b(?!\s*\?)/.test(text)) offenders.push(full2.replace(dir + '/', ''));
        }
      }
    };
    walk(dir);
    expect(offenders).toEqual([]);
  });
});

describe('a return with every field filled', () => {
  // A row of nulls cannot show that a value is passed on, so every nullable field has one here.
  const filled = {
    intakeSessionId: 'intake-9', rejectCode: 'R0000-500-01', rejectReason: 'Mismatch', submissionId: 'sub-9',
    nextRetryAt: new Date('2026-02-01'), efileSubmittedAt: new Date('2026-02-02'), efileAcceptedAt: new Date('2026-02-03'),
    originalReturnId: 'ret-0', adjustedGrossIncome: 3000000, taxableIncome: 1425000, totalTax: 145000, refundAmount: 55000,
  };
  const full = row({ ...filled, isAmended: true, retryCount: 2 });

  it('passes each value on in the summary', () => {
    const { adjustedGrossIncome: _agi, taxableIncome: _taxable, ...inSummary } = filled;
    expect(toReturnSummary(full)).toMatchObject({ ...inSummary, isAmended: true, retryCount: 2, filingStatus: 'single' });
  });

  it('adds the amounts and form data in the detail, and the XML for staff only', () => {
    const detail = { ...filled, form1040Data: full.form1040Data, validationErrors: full.validationErrors, taxpayerUserId: 'taxpayer-1' };
    for (const role of ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin']) {
      expect(toReturnDetail(full, role), role).toMatchObject({ ...detail, form1040Xml: full.form1040Xml });
    }
    for (const role of ['taxpayer', undefined]) {
      expect(toReturnDetail(full, role)).toMatchObject(detail);
      expect(toReturnDetail(full, role)).not.toHaveProperty('form1040Xml');
    }
  });
});
