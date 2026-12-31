import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { demoNoIndex, findRealIdentifier, refuseRealIdentifiers } from '../../server/identity/demoGuards';

const ON = { VITA_DEMO_MODE: 'on' } as NodeJS.ProcessEnv;

function build(env: NodeJS.ProcessEnv) {
  const app = express();
  app.use(express.json());
  app.use(demoNoIndex(() => env));
  app.use(refuseRealIdentifiers(() => env));
  app.get('/api/ping', (_req, res) => void res.json({ ok: true }));
  app.post('/api/echo', (req, res) => void res.json({ got: req.body }));
  return app;
}

describe('findRealIdentifier', () => {
  it('accepts the made-up range 900-70-xxxx in any spelling', () => {
    for (const ssn of ['900-70-0101', '900700101', '900 70 0101']) {
      expect(findRealIdentifier({ taxpayer: { ssn } })).toBeNull();
    }
  });

  it('finds an SSN-shaped value outside that range, at any depth, by field name', () => {
    expect(findRealIdentifier({ taxpayer: { ssn: '123-45-6789' } })).toBe('taxpayer.ssn');
    expect(findRealIdentifier({ dependents: [{ ssn: '900-70-0203' }, { socialSecurityNumber: '987654321' }] })).toBe('dependents[1].socialSecurityNumber');
    expect(findRealIdentifier({ spouse: { SSN: '078-05-1120' } })).toBe('spouse.SSN');
    expect(findRealIdentifier({ itin: '912-78-1234' })).toBe('itin');
    expect(findRealIdentifier({ taxpayerSSN: '123-45-6789' })).toBe('taxpayerSSN');
    expect(findRealIdentifier({ spouseSsn: '123456789' })).toBe('spouseSsn');
    expect(findRealIdentifier({ primaryItin: '912-78-1234' })).toBe('primaryItin');
  });

  it('leaves other nine-digit values alone, and blank or masked SSNs', () => {
    expect(findRealIdentifier({ zipCode: '432151234', ein: '123456789', phone: '4105551234' })).toBeNull();
    expect(findRealIdentifier({ ssn: '' })).toBeNull();
    expect(findRealIdentifier({ ssn: '***-**-0101' })).toBeNull();
    expect(findRealIdentifier({ ssnLast4: '6789' })).toBeNull();
    expect(findRealIdentifier({ ssnHash: '123456789' })).toBeNull();
  });
});

describe('demo guards', () => {
  it('sets noindex on every answer in demo mode', async () => {
    const res = await request(build(ON)).get('/api/ping');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('serves robots.txt that disallows everything in demo mode only', async () => {
    const on = await request(build(ON)).get('/robots.txt');
    expect(on.status).toBe(200);
    expect(on.text).toContain('Disallow: /');
    const off = await request(build({})).get('/robots.txt');
    expect(off.status).toBe(404);
  });

  it('refuses a real-looking SSN in demo mode with 422, before any route runs', async () => {
    const res = await request(build(ON)).post('/api/echo').send({ taxpayer: { ssn: '123-45-6789' } });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DEMO_REAL_INFORMATION');
    expect(res.body.error.message).toContain('practice site');
    expect(JSON.stringify(res.body)).not.toContain('123-45-6789');
    expect((await request(build(ON)).post('/api/echo').send({ taxpayer: { ssn: '900-70-0101' } })).status).toBe(200);
  });

  it('does nothing in tests and development when demo mode is off', async () => {
    const app = build({ NODE_ENV: 'development' });
    const res = await request(app).post('/api/echo').send({ taxpayer: { ssn: '123-45-6789' } });
    expect(res.status).toBe(200);
    expect(res.headers['x-robots-tag']).toBeUndefined();
  });

  it('does not check reads', async () => {
    expect((await request(build(ON)).get('/api/ping?ssn=123-45-6789')).status).toBe(200);
  });
});

describe('live-data gate', () => {
  const PRODUCTION = { NODE_ENV: 'production' } as NodeJS.ProcessEnv;
  const post = (env: NodeJS.ProcessEnv, ssn: string) => request(build(env)).post('/api/echo').send({ taxpayer: { ssn } });

  it('refuses a real-looking SSN in production until live data is approved', async () => {
    for (const env of [PRODUCTION, { ...PRODUCTION, VITA_LIVE_DATA: 'yes' }]) {
      const res = await post(env, '123-45-6789');
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('LIVE_DATA_NOT_APPROVED');
      expect(JSON.stringify(res.body)).not.toContain('123-45-6789');
    }
  });

  it('stays closed when NODE_ENV is not set at all', async () => {
    expect((await post({}, '123-45-6789')).status).toBe(422);
  });

  it('lets practice numbers through, and everything once approved', async () => {
    expect((await post(PRODUCTION, '900-70-0601')).status).toBe(200);
    expect((await post({ ...PRODUCTION, VITA_LIVE_DATA: 'approved' }, '123-45-6789')).status).toBe(200);
  });

  it('keeps the demo refusal even when live data is approved', async () => {
    const res = await post({ ...PRODUCTION, ...ON, VITA_LIVE_DATA: 'approved' }, '123-45-6789');
    expect(res.body.error.code).toBe('DEMO_REAL_INFORMATION');
  });
});
