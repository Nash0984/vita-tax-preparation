import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createVitaToolsRouter } from '../../server/vita/tools/vitaTools.routes';

const app = express();
app.use(express.json());
app.use('/api/vita', createVitaToolsRouter());
const get = (path: string) => request(app).get(`/api/vita${path}`);

describe('GET /api/vita/parameters/:key', () => {
  it('returns the record in force with its citation, source and dates', async () => {
    const res = await get('/parameters/pa.income_tax.flat_rate?asOf=2025-06-01&jurisdiction=PA');
    expect(res.status).toBe(200);
    expect(res.body.asOf).toBe('2025-06-01');
    expect(res.body.parameter).toMatchObject({
      key: 'pa.income_tax.flat_rate',
      jurisdictionCode: 'PA',
      effectiveFrom: '2025-01-01',
      effectiveThrough: '2025-12-31',
      publishedOn: null,
      publishedOnStatus: 'unknown',
      approvalStatus: 'approved',
    });
    expect(res.body.parameter.citation).toMatch(/Pennsylvania/);
    expect(res.body.parameter.sourceUrl).toMatch(/^https:\/\//);
    expect(typeof res.body.parameter.value).toBe('number');
  });

  it('shows the review status of a record with evidence', async () => {
    const res = await get('/parameters/federal.income_tax.ctc.refundable_earned_income.2025?asOf=2025-06-01&jurisdiction=US');
    expect(res.status).toBe(200);
    expect(res.body.parameter.reviewStatus).toBe('unverified');
  });

  it('changes record on the day a period ends', async () => {
    const june = await get('/parameters/philadelphia.wage_tax.resident_rate?asOf=2025-06-30&jurisdiction=PHL');
    const july = await get('/parameters/philadelphia.wage_tax.resident_rate?asOf=2025-07-01&jurisdiction=PHL');
    expect(june.body.parameter.effectiveFrom).toBe('2024-07-01');
    expect(july.body.parameter.effectiveFrom).toBe('2025-07-01');
  });

  it('answers 404 when no record is in force on the date, and gives no value', async () => {
    const res = await get('/parameters/pa.income_tax.flat_rate?asOf=2026-01-01&jurisdiction=PA');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PARAMETER_NOT_IN_FORCE');
    expect(res.body.parameter).toBeUndefined();
  });

  it('answers 404 for a key the jurisdiction does not own', async () => {
    expect((await get('/parameters/pa.income_tax.flat_rate?asOf=2025-06-01&jurisdiction=MD')).status).toBe(404);
  });

  it.each([
    ['no date', '/parameters/pa.income_tax.flat_rate?jurisdiction=PA'],
    ['no jurisdiction', '/parameters/pa.income_tax.flat_rate?asOf=2025-06-01'],
    ['an impossible date', '/parameters/pa.income_tax.flat_rate?asOf=2025-02-30&jurisdiction=PA'],
    ['a date with a time', '/parameters/pa.income_tax.flat_rate?asOf=2025-06-01T00:00:00Z&jurisdiction=PA'],
    ['a long jurisdiction', '/parameters/pa.income_tax.flat_rate?asOf=2025-06-01&jurisdiction=PENNSYLVANIA'],
    ['an unknown query field', '/parameters/pa.income_tax.flat_rate?asOf=2025-06-01&jurisdiction=PA&x=1'],
  ])('refuses %s with a field error', async (_label, path) => {
    const res = await get(path);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });

  it('refuses a key with odd characters', async () => {
    expect((await get('/parameters/..%2Fetc?asOf=2025-06-01&jurisdiction=US')).status).toBe(400);
  });
});

describe('GET /api/vita/parameters', () => {
  it('lists the records in force for a jurisdiction', async () => {
    const res = await get('/parameters?asOf=2025-06-01&jurisdiction=PA');
    expect(res.status).toBe(200);
    expect(res.body.parameters.map((p: { key: string }) => p.key).sort()).toEqual([
      'pa.income_tax.flat_rate',
      'pa.tax_forgiveness.schedule_sp.2025',
      'pa.working_pennsylvanians_tax_credit.federal_eitc_percent',
    ]);
  });

  it('lists every jurisdiction when none is named, newest rules only', async () => {
    const res = await get('/parameters?asOf=2025-06-01');
    expect(res.status).toBe(200);
    const codes = new Set(res.body.parameters.map((p: { jurisdictionCode: string }) => p.jurisdictionCode));
    expect(codes).toEqual(new Set(['US', 'MD', 'PA', 'PHL', 'CA', 'DC']));
  });

  it('returns an empty list, not an error, when nothing is in force', async () => {
    const res = await get('/parameters?asOf=2031-01-01&jurisdiction=PA');
    expect(res.status).toBe(200);
    expect(res.body.parameters).toEqual([]);
  });

  it('refuses a missing or impossible date', async () => {
    expect((await get('/parameters')).status).toBe(400);
    expect((await get('/parameters?asOf=2025-13-01')).status).toBe(400);
  });
});
