import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  createAuthorityLimiter,
  createDemoSignInLimiter,
  createLoginLimiter,
  createMfaLimiter,
} from '../../server/identity/authRateLimit';
import authRoutes from '../../server/identity/auth.routes';

/** Same proxy setting as the real app: one trusted hop, which is how Render fronts a web service. */
function build(limiter: express.RequestHandler) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as { requestId?: string }).requestId = 'req-test';
    next();
  });
  app.post('/login', limiter, (req, res) => {
    if (req.body?.ok) return void res.status(200).json({});
    if (req.body?.mfa) return void res.status(401).json({ error: { code: 'MFA_REQUIRED' } });
    res.status(401).json({ error: { code: 'INVALID_CREDENTIALS' } });
  });
  return app;
}
const attempt = (app: express.Express, forwardedFor: string, ok = false, mfa = false) =>
  request(app).post('/login').set('X-Forwarded-For', forwardedFor).send({ ok, mfa });

describe('login limiter behind one proxy hop', () => {
  it('allows 10 failed attempts per address, then answers 429 with a plain message', async () => {
    const app = build(createLoginLimiter());
    for (let i = 0; i < 10; i += 1) expect((await attempt(app, '203.0.113.7')).status).toBe(401);
    const blocked = await attempt(app, '203.0.113.7');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: 'req-test' });
    expect(blocked.body.error.message).toMatch(/wait/i);
  });

  it('counts the address the proxy appended, so a made-up leading X-Forwarded-For value changes nothing', async () => {
    const app = build(createLoginLimiter());
    for (let i = 0; i < 10; i += 1) expect((await attempt(app, `10.9.9.${i}, 203.0.113.8`)).status).toBe(401);
    expect((await attempt(app, '10.1.2.3, 203.0.113.8')).status).toBe(429);
  });

  it('keeps one address from blocking another', async () => {
    const app = build(createLoginLimiter());
    for (let i = 0; i < 11; i += 1) await attempt(app, '203.0.113.9');
    expect((await attempt(app, '203.0.113.10')).status).toBe(401);
  });

  it('does not count the first step of a staff sign-in (401 MFA_REQUIRED)', async () => {
    const app = build(createLoginLimiter());
    for (let i = 0; i < 15; i += 1) expect((await attempt(app, '203.0.113.13', false, true)).status).toBe(401);
    expect((await attempt(app, '203.0.113.13')).status).toBe(401);
  });

  it('does not count successful sign-ins', async () => {
    const app = build(createLoginLimiter());
    for (let i = 0; i < 15; i += 1) expect((await attempt(app, '203.0.113.11', true)).status).toBe(200);
  });
});

describe('demo sign-in limiter', () => {
  it('allows 60 a minute per address, then 429', async () => {
    const app = build(createDemoSignInLimiter());
    for (let i = 0; i < 60; i += 1) expect((await attempt(app, '203.0.113.12', true)).status).toBe(200);
    expect((await attempt(app, '203.0.113.12', true)).status).toBe(429);
  });
});

describe('authority and MFA limiters', () => {
  it('limits failed authority attempts to 10 while skipping successes', async () => {
    const app = build(createAuthorityLimiter());
    for (let i = 0; i < 12; i += 1) expect((await attempt(app, '203.0.113.20', true)).status).toBe(200);
    for (let i = 0; i < 10; i += 1) expect((await attempt(app, '203.0.113.20', false)).status).toBe(401);
    const blocked = await attempt(app, '203.0.113.20', false);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: 'req-test' });
  });

  it('limits failed MFA attempts to 20 while skipping successes', async () => {
    const app = build(createMfaLimiter());
    for (let i = 0; i < 22; i += 1) expect((await attempt(app, '203.0.113.21', true)).status).toBe(200);
    for (let i = 0; i < 20; i += 1) expect((await attempt(app, '203.0.113.21', false)).status).toBe(401);
    const blocked = await attempt(app, '203.0.113.21', false);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: 'req-test' });
  });
});

describe('the real auth router', () => {
  it('limits POST /login', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    let last = 0;
    for (let i = 0; i < 12; i += 1) {
      last = (await request(app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.50').send({})).status;
    }
    expect(last).toBe(429);
  });

  it('limits POST /demo/sign-in', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    let last = 0;
    for (let i = 0; i < 62; i += 1) {
      last = (await request(app).post('/api/auth/demo/sign-in').set('X-Forwarded-For', '203.0.113.51').send({})).status;
    }
    expect(last).toBe(429);
  });
});
