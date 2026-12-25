import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import {
  DEMO_PERSONAS,
  DEMO_TENANT_ID,
  assertDemoModeCompatible,
  createDemoRouter,
  demoModeStatus,
  type DemoDeps,
} from '../../server/identity/demoMode';

const ON = { VITA_DEMO_MODE: 'on' } as NodeJS.ProcessEnv;
const EFIN = 'jawn_vita_efile_diy_mef_efin';
const ENDPOINT = 'jawn_vita_efile_diy_mef_endpoint';

describe('demo mode switch', () => {
  it('is off when the flag is missing, empty or any other value', () => {
    [{}, { VITA_DEMO_MODE: '' }, { VITA_DEMO_MODE: '1' }, { VITA_DEMO_MODE: 'true' }, { VITA_DEMO_MODE: 'ON' }].forEach(env => {
      expect(demoModeStatus(env as NodeJS.ProcessEnv).enabled).toBe(false);
    });
  });

  it('is on only for the exact value "on" with no filing settings present', () => {
    expect(demoModeStatus(ON)).toEqual({ enabled: true });
  });

  it('refuses to turn on when an IRS endpoint or EFIN is configured', () => {
    [EFIN, ENDPOINT].forEach(name => {
      const status = demoModeStatus({ ...ON, [name]: 'x' } as NodeJS.ProcessEnv);
      expect(status.enabled).toBe(false);
      expect(status).toMatchObject({ conflicts: [name] });
    });
  });

  it('treats blank filing settings as absent', () => {
    expect(demoModeStatus({ ...ON, [EFIN]: '   ' } as NodeJS.ProcessEnv).enabled).toBe(true);
  });

  it('startup check throws for demo plus filing settings and passes otherwise', () => {
    expect(() => assertDemoModeCompatible({ ...ON, [EFIN]: '12345' } as NodeJS.ProcessEnv)).toThrow(/demo mode/i);
    expect(() => assertDemoModeCompatible(ON)).not.toThrow();
    expect(() => assertDemoModeCompatible({ [EFIN]: '12345' } as NodeJS.ProcessEnv)).not.toThrow();
  });
});

function build(env: NodeJS.ProcessEnv) {
  const session: Record<string, unknown> = {};
  const deps: DemoDeps = {
    ensureUser: vi.fn(async persona => ({ id: `id-${persona.key}`, username: persona.username, role: persona.role, tenantId: DEMO_TENANT_ID, sessionVersion: 0, active: true })),
    seedPracticeData: vi.fn(async () => undefined),
    recordSignIn: vi.fn(async () => undefined),
    startSession: vi.fn(async (_req, user) => {
      session.userId = user.id;
      session.mfaVerified = true;
    }),
  };
  const app = express();
  app.use(express.json());
  app.use('/api/auth/demo', createDemoRouter({ env: () => env, deps }));
  return { app, deps, session };
}

describe('demo sign-in routes', () => {
  it('answers 404 on both routes when the switch is off and touches nothing', async () => {
    const { app, deps } = build({});
    expect((await request(app).get('/api/auth/demo/status')).status).toBe(404);
    expect((await request(app).post('/api/auth/demo/sign-in').send({ persona: 'taxpayer' })).status).toBe(404);
    expect(deps.ensureUser).not.toHaveBeenCalled();
    expect(deps.seedPracticeData).not.toHaveBeenCalled();
  });

  it('answers 404 when filing settings conflict with the switch', async () => {
    const { app, deps } = build({ ...ON, [EFIN]: '12345' } as NodeJS.ProcessEnv);
    expect((await request(app).post('/api/auth/demo/sign-in').send({ persona: 'preparer' })).status).toBe(404);
    expect(deps.ensureUser).not.toHaveBeenCalled();
  });

  it('lists the personas when on', async () => {
    const { app } = build(ON);
    const res = await request(app).get('/api/auth/demo/status');
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(true);
    expect(res.body.personas.map((p: { key: string }) => p.key)).toEqual(DEMO_PERSONAS.map(p => p.key));
    expect(JSON.stringify(res.body)).not.toMatch(/password|secret/i);
  });

  it('signs in each persona as a made-up user in the demo tenant and audits it', async () => {
    const { app, deps, session } = build(ON);
    for (const persona of DEMO_PERSONAS) {
      const res = await request(app).post('/api/auth/demo/sign-in').send({ persona: persona.key });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.user).toMatchObject({ username: persona.username, role: persona.role, tenantId: DEMO_TENANT_ID });
      expect(res.body.demo).toBe(true);
      expect(session.mfaVerified).toBe(true);
    }
    expect(deps.recordSignIn).toHaveBeenCalledTimes(DEMO_PERSONAS.length);
    expect(deps.seedPracticeData).toHaveBeenCalledTimes(DEMO_PERSONAS.length);
  });

  it('rejects unknown personas, including an admin, and missing bodies with 400', async () => {
    const { app, deps } = build(ON);
    for (const body of [{ persona: 'admin' }, { persona: 'nobody' }, {}, { persona: 5 }]) {
      expect((await request(app).post('/api/auth/demo/sign-in').send(body)).status).toBe(400);
    }
    expect(deps.ensureUser).not.toHaveBeenCalled();
  });

  it('demo accounts never include an administrator or a real-looking name', () => {
    expect(DEMO_PERSONAS.map(p => p.role)).not.toContain('admin');
    DEMO_PERSONAS.forEach(p => expect(p.username).toMatch(/^demo\./));
    expect(DEMO_TENANT_ID).toMatch(/^demo-/);
  });
});
