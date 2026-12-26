import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { railwayClientAddress } from '../../server/platform/clientAddress';

function build(environment: NodeJS.ProcessEnv) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(railwayClientAddress(environment));
  app.get('/', (req, res) => void res.json({ ip: req.ip, secure: req.secure }));
  return app;
}
const ask = async (environment: NodeJS.ProcessEnv, headers: Record<string, string>) =>
  (await request(build(environment)).get('/').set(headers)).body as { ip: string; secure: boolean };

const ON_RAILWAY = { RAILWAY_ENVIRONMENT_ID: 'env-test' };

describe('visitor address on Railway', () => {
  it('uses X-Real-IP however many hops X-Forwarded-For lists', async () => {
    const { ip } = await ask(ON_RAILWAY, { 'X-Real-IP': '203.0.113.7', 'X-Forwarded-For': '203.0.113.7, 198.51.100.4' });
    expect(ip).toBe('203.0.113.7');
  });

  it('takes an IPv6 address', async () => {
    expect((await ask(ON_RAILWAY, { 'X-Real-IP': '2001:db8::7' })).ip).toBe('2001:db8::7');
  });

  it('ignores X-Forwarded-For when X-Real-IP is missing or not one address', async () => {
    for (const headers of [{}, { 'X-Real-IP': '203.0.113.7, 203.0.113.8' }, { 'X-Real-IP': 'unknown' }]) {
      const { ip } = await ask(ON_RAILWAY, { ...headers, 'X-Forwarded-For': '192.0.2.1' });
      expect(ip).toMatch(/127\.0\.0\.1$/);
    }
  });

  it('still reads https from the proxy, which the secure session cookie needs', async () => {
    expect((await ask(ON_RAILWAY, { 'X-Real-IP': '203.0.113.7', 'X-Forwarded-Proto': 'https' })).secure).toBe(true);
  });
});

describe('visitor address elsewhere', () => {
  it('keeps the one trusted hop and never believes X-Real-IP', async () => {
    const { ip } = await ask({}, { 'X-Real-IP': '192.0.2.1', 'X-Forwarded-For': '10.0.0.1, 203.0.113.8' });
    expect(ip).toBe('203.0.113.8');
  });
});
