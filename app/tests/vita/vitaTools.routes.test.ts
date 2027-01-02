import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let currentRole: string | null = null;
vi.mock('../../server/identity/rbac', () => ({
  requireRole:
    (...roles: string[]) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!currentRole) return res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
      if (!roles.includes(currentRole)) return res.status(403).json({ error: { code: 'FORBIDDEN' } });
      next();
    },
}));

import { createVitaToolsRouter } from '../../server/vita/tools/vitaTools.routes';
import { recordHeartbeatResult, resetMefStatus } from '../../server/vita/mef/resiliency.state';

const app = express();
app.use(express.json());
app.use('/api/vita', createVitaToolsRouter());
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).json({ error: { code: 'INTERNAL', message: err.message } });
});

const estimateBody = {
  taxYear: 2025,
  filingStatus: 'single',
  marylandCounty: 'montgomery',
  wages: 30000,
  federalWithholding: 2000,
};

beforeEach(() => {
  currentRole = 'vita_preparer';
  resetMefStatus();
});

describe('POST /api/vita/estimate without a county', () => {
  it('returns the same federal figures as with a county', async () => {
    const { marylandCounty: _omitted, ...withoutCounty } = estimateBody;
    const bare = await request(app).post('/api/vita/estimate').send(withoutCounty);
    const withCounty = await request(app).post('/api/vita/estimate').send(estimateBody);
    expect(bare.status).toBe(200);
    expect(bare.body.federal).toEqual(withCounty.body.federal);
  });
});

describe('POST /api/vita/estimate', () => {
  it('returns a whole-dollar estimate for staff', async () => {
    const res = await request(app).post('/api/vita/estimate').send(estimateBody);
    expect(res.status).toBe(200);
    expect(res.body.estimateOnly).toBe(true);
    expect(res.body.federal.standardDeduction).toBe(15750);
    expect(res.body.federal.taxableIncome).toBe(30000 - 15750);
  });

  it('refuses a taxpayer', async () => {
    currentRole = 'taxpayer';
    expect((await request(app).post('/api/vita/estimate').send(estimateBody)).status).toBe(403);
  });

  it('refuses an unauthenticated caller', async () => {
    currentRole = null;
    expect((await request(app).post('/api/vita/estimate').send(estimateBody)).status).toBe(401);
  });

  it('returns field errors for bad input', async () => {
    const res = await request(app).post('/api/vita/estimate').send({ ...estimateBody, wages: -5, marylandCounty: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(['marylandCounty', 'wages']);
  });

  it('rejects a body with an SSN field instead of storing or echoing it', async () => {
    const res = await request(app).post('/api/vita/estimate').send({ ...estimateBody, ssn: '900-70-0001' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('900-70-0001');
  });

  it('refuses a year the app has no rules for', async () => {
    const res = await request(app).post('/api/vita/estimate').send({ ...estimateBody, taxYear: 2027 });
    expect(res.status).toBe(400);
  });

  it('estimates 2026 and says what Schedule 3-A changes', async () => {
    const body = {
      taxYear: 2026, filingStatus: 'head_of_household', taxpayerAge: 30, wages: 31000, federalWithholding: 500,
      dependents: [{ age: 6, relationship: 'child' }],
    };
    const paused = await request(app).post('/api/vita/estimate').send(body);
    expect(paused.status).toBe(200);
    expect(paused.body.refundedCredits).toMatchObject({ formStatus: 'draft', ruleInForce: false });
    expect(paused.body.refundedCredits.refundOrOwedIfNotPaidOut).toBe(5299);
    expect(paused.body.federal.refundOrOwed).toBe(paused.body.refundedCredits.refundOrOwedIfPaidOut);

    vi.stubEnv('VITA_REFUNDED_CREDIT_RULE', 'in_force');
    try {
      const active = await request(app).post('/api/vita/estimate').send(body);
      expect(active.status).toBe(200);
      expect(active.body.refundedCredits).toMatchObject({ formStatus: 'draft', ruleInForce: true });
      expect(active.body.refundedCredits.refundOrOwedIfNotPaidOut).toBe(500);
      expect(active.body.federal.refundOrOwed).toBe(active.body.refundedCredits.refundOrOwedIfPaidOut);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('GET /api/vita/eitc-atlas and POST /api/vita/eitc', () => {
  it('serves the published parameters to any signed-in user', async () => {
    currentRole = 'taxpayer';
    const res = await request(app).get('/api/vita/eitc-atlas?taxYear=2025');
    expect(res.status).toBe(200);
    expect(res.body.federal).toHaveLength(4);
    expect(res.body.federal[1].maxCredit).toBe(4328);
  });

  it('defaults to 2025 and rejects a bad year', async () => {
    expect((await request(app).get('/api/vita/eitc-atlas')).body.taxYear).toBe(2025);
    expect((await request(app).get('/api/vita/eitc-atlas?taxYear=abc')).status).toBe(400);
    expect((await request(app).get('/api/vita/eitc-atlas?taxYear=2019')).status).toBe(400);
  });

  it('computes one scenario', async () => {
    const res = await request(app)
      .post('/api/vita/eitc')
      .send({ qualifyingChildren: 1, marriedFilingJointly: false, earnedIncome: 10000, adjustedGrossIncome: 10000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ credit: 3409, reason: 'credit' });
    expect(res.body.notice).toMatch(/EIC Table/);
  });

  it('rejects negative income', async () => {
    const res = await request(app)
      .post('/api/vita/eitc')
      .send({ qualifyingChildren: 1, marriedFilingJointly: false, earnedIncome: -1, adjustedGrossIncome: 0 });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/vita/mef-status', () => {
  it('reports online with no failures', async () => {
    const res = await request(app).get('/api/vita/mef-status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'online', resiliencyActive: false, consecutiveFailures: 0 });
  });

  it('reports offline and resiliency after 3 failures', async () => {
    for (let i = 0; i < 3; i++) recordHeartbeatResult(false, 4);
    const res = await request(app).get('/api/vita/mef-status');
    expect(res.body).toMatchObject({ status: 'offline', resiliencyActive: true, queuedCount: 4 });
    expect(res.body.retryAfter).toEqual(expect.any(String));
  });

  it('reports whether an IRS endpoint is configured, never its address', async () => {
    const prior = process.env.jawn_vita_efile_diy_mef_endpoint;
    process.env.jawn_vita_efile_diy_mef_endpoint = 'https://example.invalid/mef';
    try {
      const res = await request(app).get('/api/vita/mef-status');
      expect(res.body.irsTransmissionConfigured).toBe(true);
      expect(JSON.stringify(res.body)).not.toContain('example.invalid');
    } finally {
      if (prior === undefined) delete process.env.jawn_vita_efile_diy_mef_endpoint;
      else process.env.jawn_vita_efile_diy_mef_endpoint = prior;
    }
  });

  it('is staff only', async () => {
    currentRole = 'taxpayer';
    expect((await request(app).get('/api/vita/mef-status')).status).toBe(403);
  });
});

describe('GET /api/vita/maryland-counties', () => {
  it('lists the supported counties sorted', async () => {
    const res = await request(app).get('/api/vita/maryland-counties');
    expect(res.body.counties).toContain('baltimore_city');
    expect(res.body.counties).toEqual([...res.body.counties].sort());
  });
});

const POLICY_URL = '/api/vita/policy-parameters';
const PA_FLAT_RATE = 0.0307;

describe('GET /api/vita/policy-parameters', () => {
  const rows: ReadonlyArray<{ name: string; query: Record<string, string>; status: number; reason?: string }> = [
    { name: 'first day of the 2025 Pennsylvania rate', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-01-01' }, status: 200 },
    { name: 'last day of the 2025 Pennsylvania rate', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-12-31' }, status: 200 },
    { name: 'day before the 2025 Pennsylvania rate', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2024-12-31' }, status: 422, reason: 'missing' },
    { name: 'day after the 2026 Pennsylvania rate', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2027-01-01' }, status: 422, reason: 'missing' },
    { name: 'a date that does not exist', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-02-30' }, status: 422, reason: 'invalid' },
    { name: 'a date in the wrong format', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-1-1' }, status: 400 },
    { name: 'no key', query: { jurisdiction: 'PA', asOf: '2025-06-01' }, status: 400 },
    { name: 'an extra field', query: { key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-06-01', ssn: '900-70-0001' }, status: 400 },
    { name: 'an unknown key', query: { key: 'no.such.key', jurisdiction: 'PA', asOf: '2025-06-01' }, status: 422, reason: 'missing' },
  ];

  rows.forEach(row => {
    it(`${row.name} returns ${row.status}`, async () => {
      const res = await request(app).get(POLICY_URL).query(row.query);
      expect(res.status).toBe(row.status);
      if (row.reason) expect(res.body.error.reason).toBe(row.reason);
      expect(JSON.stringify(res.body)).not.toContain('900-70-0001');
    });
  });

  it('returns the value with its citation, source URL, effective dates and publication date', async () => {
    const res = await request(app).get(POLICY_URL).query({ key: 'pa.income_tax.flat_rate', jurisdiction: 'PA', asOf: '2025-06-01' });
    expect(res.body.value).toBe(PA_FLAT_RATE);
    expect(res.body.source).toMatchObject({
      key: 'pa.income_tax.flat_rate',
      effectiveFrom: '2025-01-01',
      effectiveThrough: '2025-12-31',
      publishedOn: null,
      publishedOnStatus: 'unknown',
    });
    expect(res.body.source.citation).toEqual(expect.any(String));
    expect(res.body.source.sourceUrl).toMatch(/^https:\/\//);
  });
});

describe('POST /api/vita/pa-estimate', () => {
  const body = {
    taxYear: 2025,
    compensationIncome: 30000,
    paWithholding: 1000,
    paResidentCredit: 0,
    federalEarnedIncomeCredit: 0,
    taxForgiveness: { eligibilityIncomeDollars: 30000, filingCategory: 'unmarried_separated_deceased', dependentChildren: 0 },
  };
  const HTTP_OK = 200;
  const PA_TAX = 921;
  const PA_REFUND = 79;

  it('returns a whole-dollar Pennsylvania estimate for staff', async () => {
    const res = await request(app).post('/api/vita/pa-estimate').send(body);
    expect(res.status).toBe(HTTP_OK);
    expect(res.body.estimateOnly).toBe(true);
    expect(res.body.pennsylvania.paStateTax).toBe(PA_TAX);
    expect(res.body.pennsylvania.refund).toBe(PA_REFUND);
  });

  it('refuses a taxpayer and an unauthenticated caller', async () => {
    currentRole = 'taxpayer';
    expect((await request(app).post('/api/vita/pa-estimate').send(body)).status).toBe(403);
    currentRole = null;
    expect((await request(app).post('/api/vita/pa-estimate').send(body)).status).toBe(401);
  });

  it('returns field errors and does not echo an SSN', async () => {
    const res = await request(app).post('/api/vita/pa-estimate').send({ ...body, compensationIncome: -5, ssn: '900-70-0001' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('900-70-0001');
  });

  it('returns 422 manual review for a year without approved Pennsylvania parameters', async () => {
    const res = await request(app).post('/api/vita/pa-estimate').send({ ...body, taxYear: 2024 });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('MANUAL_REVIEW_REQUIRED');
  });

  it('requires the resident credit to be stated', async () => {
    const { paResidentCredit: _omitted, ...withoutCredit } = body;
    expect((await request(app).post('/api/vita/pa-estimate').send(withoutCredit)).status).toBe(400);
  });
});

describe('POST /api/vita/immigration-check', () => {
  const validBody = {
    ruleKey: 'ctcCreditBeforeTaxLimitWithSsn',
    facts: {
      filing_status: 'single',
      taxpayer_has_valid_ssn: true,
      spouse_has_valid_ssn: false,
      children_under_17_with_valid_ssn: 0,
      children_under_17_without_valid_ssn: 1,
      other_nonchild_dependents: 0,
      modified_adjusted_gross_income: 5000000,
    },
    on: '2026-12-31',
  };

  it('returns fail-closed unavailable summary when RULES_JAWN_API_URL is unset', async () => {
    const res = await request(app).post('/api/vita/immigration-check').send(validBody);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.z3Status).toBe('unavailable');
    expect(res.body.ruleId).toBe('federal.ctc.credit-before-tax-limit-with-ssn');
  });

  it('refuses a taxpayer and an unauthenticated caller', async () => {
    currentRole = 'taxpayer';
    expect((await request(app).post('/api/vita/immigration-check').send(validBody)).status).toBe(403);
    currentRole = null;
    expect((await request(app).post('/api/vita/immigration-check').send(validBody)).status).toBe(401);
  });

  it('rejects unknown ruleKey with 400', async () => {
    const res = await request(app)
      .post('/api/vita/immigration-check')
      .send({ ruleKey: 'not_a_rule', facts: {} });
    expect(res.status).toBe(400);
  });

  it('rejects arbitrary extra fact keys with 400 and real identifiers with 422', async () => {
    const extraKey = await request(app)
      .post('/api/vita/immigration-check')
      .send({
        ...validBody,
        facts: { ...validBody.facts, arbitrary_note: '123-45-6789' },
      });
    expect(extraKey.status).toBe(400);

    const realSsn = await request(app)
      .post('/api/vita/immigration-check')
      .send({
        ...validBody,
        facts: { ...validBody.facts, taxpayerSsn: '123-45-6789' },
      });
    expect(realSsn.status).toBe(422);
    expect(realSsn.body.error.code).toBe('LIVE_DATA_NOT_APPROVED');
  });
});

describe('POST /api/vita/federal-form-check', () => {
  const validBody = {
    ruleKey: 'cdccCreditAmount',
    facts: {
      qualifying_individuals: 1,
      employment_related_expenses: 250000,
      dependent_care_benefits_excluded: 0,
      earned_income_cap: 3500000,
      adjusted_gross_income: 3500000,
      filing_status: 'single',
    },
    on: '2026-12-31',
  };

  it('returns fail-closed unavailable summary when RULES_JAWN_API_URL is unset', async () => {
    const res = await request(app).post('/api/vita/federal-form-check').send(validBody);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.z3Status).toBe('unavailable');
    expect(res.body.ruleId).toBe('federal.cdcc.credit-amount');
  });

  it('refuses a taxpayer and an unauthenticated caller', async () => {
    currentRole = 'taxpayer';
    expect((await request(app).post('/api/vita/federal-form-check').send(validBody)).status).toBe(403);
    currentRole = null;
    expect((await request(app).post('/api/vita/federal-form-check').send(validBody)).status).toBe(401);
  });

  it('rejects unknown ruleKey with 400', async () => {
    const res = await request(app)
      .post('/api/vita/federal-form-check')
      .send({ ruleKey: 'not_a_rule', facts: {} });
    expect(res.status).toBe(400);
  });

  it('blocks real-identifier patterns with 422', async () => {
    const res = await request(app)
      .post('/api/vita/federal-form-check')
      .send({
        ...validBody,
        facts: {
          ...validBody.facts,
          ssn: '123-45-6789',
        },
      });
    expect(res.status).toBe(422);
  });
});


