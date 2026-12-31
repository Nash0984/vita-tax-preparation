import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { findRealIdentifier, refuseRealIdentifiers } from '../../server/identity/identifierGuard';

function build(env: NodeJS.ProcessEnv) {
  const app = express();
  app.use(express.json());
  app.use(refuseRealIdentifiers(() => env));
  app.get('/api/ping', (_req, res) => void res.json({ ok: true }));
  app.post('/api/echo', (req, res) => void res.json({ got: req.body }));
  return app;
}
const post = (env: NodeJS.ProcessEnv, ssn: string) => request(build(env)).post('/api/echo').send({ taxpayer: { ssn } });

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

describe('live-data gate', () => {
  it('refuses a real-looking SSN until live data is approved, even with no NODE_ENV', async () => {
    for (const env of [{}, { NODE_ENV: 'production' }, { NODE_ENV: 'production', VITA_LIVE_DATA: 'yes' }] as NodeJS.ProcessEnv[]) {
      const res = await post(env, '123-45-6789');
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('LIVE_DATA_NOT_APPROVED');
      expect(JSON.stringify(res.body)).not.toContain('123-45-6789');
    }
  });

  it('lets test numbers through, and everything once approved or in development', async () => {
    expect((await post({ NODE_ENV: 'production' }, '900-70-0601')).status).toBe(200);
    expect((await post({ NODE_ENV: 'production', VITA_LIVE_DATA: 'approved' }, '123-45-6789')).status).toBe(200);
    expect((await post({ NODE_ENV: 'development' }, '123-45-6789')).status).toBe(200);
  });

  it('does not check reads', async () => {
    expect((await request(build({})).get('/api/ping?ssn=123-45-6789')).status).toBe(200);
  });
});
