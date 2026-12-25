/**
 * Demo-only sign-in for practice data.
 *
 * The switch is the exact value "on" in VITA_DEMO_MODE. It stays off when the
 * IRS endpoint or EFIN setting exists, because those settings mark a deployment
 * that can transmit. With the switch off, both routes answer 404 and create
 * nothing. Startup refuses to boot when the switch and a filing setting meet,
 * so one process never holds demo sign-in and a path to the IRS together.
 * Demo accounts are made-up personas in one demo tenant, never administrators.
 */
import { randomBytes } from 'node:crypto';
import { Router, type Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { users, volunteerCertifications } from '@shared/schema';
import { recordRequiredAudit } from '../compliance/audit';
import { withInitialAdminDatabaseContext, withTenantDatabaseContext } from '../platform/db';
import { VITA_PRODUCT_ID } from '../platform/productRouteBinding';
import { seedPracticeHouseholds } from '../vita/demo/practiceHouseholds';
import { hashPassword, regenerateSession } from './auth';

export const DEMO_FLAG = 'VITA_DEMO_MODE';
export const DEMO_TENANT_ID = 'demo-practice-site';
const FILING_SETTINGS = ['jawn_vita_efile_diy_mef_endpoint', 'jawn_vita_efile_diy_mef_efin'] as const;
const DEMO_PASSWORD_BYTES = 24;

export type DemoPersona = {
  key: string;
  username: string;
  role: string;
  label: string;
  /** Made-up practice certification for staff personas. The quality review needs an active one. */
  certification?: 'basic' | 'advanced';
};

export const DEMO_PERSONAS: readonly DemoPersona[] = [
  { key: 'taxpayer', username: 'demo.taxpayer', role: 'taxpayer', label: 'Demo taxpayer' },
  { key: 'spouse', username: 'demo.spouse', role: 'taxpayer', label: 'Demo spouse' },
  { key: 'preparer', username: 'demo.preparer', role: 'vita_preparer', label: 'Demo preparer', certification: 'basic' },
  { key: 'reviewer', username: 'demo.reviewer', role: 'vita_quality_reviewer', label: 'Demo quality reviewer', certification: 'advanced' },
  { key: 'coordinator', username: 'demo.coordinator', role: 'vita_site_coordinator', label: 'Demo site coordinator', certification: 'advanced' },
];

export type DemoModeStatus = { enabled: true } | { enabled: false; conflicts?: string[] };

export function demoModeStatus(env: NodeJS.ProcessEnv): DemoModeStatus {
  if (env[DEMO_FLAG] !== 'on') return { enabled: false };
  const conflicts = FILING_SETTINGS.filter(name => (env[name] ?? '').trim() !== '');
  return conflicts.length > 0 ? { enabled: false, conflicts: [...conflicts] } : { enabled: true };
}

/** Startup check: the demo switch and a filing setting may not both be present. */
export function assertDemoModeCompatible(env: NodeJS.ProcessEnv): void {
  const status = demoModeStatus(env);
  if (!status.enabled && status.conflicts) {
    throw new Error(
      `Demo mode (${DEMO_FLAG}=on) cannot run with ${status.conflicts.join(', ')} set. Remove the demo switch or the filing setting.`,
    );
  }
}

export type DemoUser = { id: string; username: string; role: string; tenantId: string; sessionVersion: number; active: boolean };

export type DemoDeps = {
  ensureUser: (persona: DemoPersona) => Promise<DemoUser>;
  /** Adds the practice households. Safe to run on every sign-in. */
  seedPracticeData: () => Promise<void>;
  recordSignIn: (user: DemoUser) => Promise<void>;
  startSession: (req: Request, user: DemoUser) => Promise<void>;
};

const PRACTICE_CERTIFICATION_DAYS = 365;
type DemoTenantDb = Pick<typeof import('../platform/db').db, 'select' | 'insert'>;

async function findOrCreateDemoUser(tenantDb: DemoTenantDb, persona: DemoPersona): Promise<DemoUser> {
  const found = await tenantDb
    .select()
    .from(users)
    .where(and(eq(users.tenantId, DEMO_TENANT_ID), eq(users.username, persona.username)))
    .limit(1);
  if (found[0]) return found[0] as DemoUser;
  const created = await tenantDb
    .insert(users)
    .values({
      username: persona.username,
      passwordHash: hashPassword(randomBytes(DEMO_PASSWORD_BYTES).toString('hex')),
      role: persona.role,
      tenantId: DEMO_TENANT_ID,
      active: true,
      mfaEnrolledAt: new Date(),
    })
    .returning();
  return created[0] as DemoUser;
}

/**
 * Adds a made-up practice certification when the persona has none active. The
 * demo site coordinator verifies it (the table requires a verifier), and
 * verifies their own. It is not an IRS certification.
 */
async function ensurePracticeCertification(
  tenantDb: DemoTenantDb,
  user: DemoUser,
  persona: DemoPersona,
): Promise<void> {
  if (!persona.certification) return;
  const now = new Date();
  const held = await tenantDb
    .select()
    .from(volunteerCertifications)
    .where(
      and(
        eq(volunteerCertifications.tenantId, DEMO_TENANT_ID),
        eq(volunteerCertifications.volunteerUserId, user.id),
      ),
    );
  const active = held.some(
    row => row.verificationStatus === 'verified' && row.issuedAt <= now && row.expiresAt > now,
  );
  if (active) return;
  const coordinator = DEMO_PERSONAS.find(candidate => candidate.key === 'coordinator')!;
  const verifier = persona.key === coordinator.key ? user : await findOrCreateDemoUser(tenantDb, coordinator);
  await tenantDb.insert(volunteerCertifications).values({
    tenantId: DEMO_TENANT_ID,
    volunteerUserId: user.id,
    level: persona.certification,
    certificationNumber: `PRACTICE-${persona.key}-${now.getTime()}`,
    issuedAt: new Date(now.getTime() - 60_000),
    expiresAt: new Date(now.getTime() + PRACTICE_CERTIFICATION_DAYS * 86_400_000),
    verificationStatus: 'verified',
    verifiedByUserId: verifier.id,
    verifiedAt: now,
  });
}

async function ensureDemoUser(persona: DemoPersona): Promise<DemoUser> {
  return withInitialAdminDatabaseContext(DEMO_TENANT_ID, async tenantDb => {
    const user = await findOrCreateDemoUser(tenantDb as never, persona);
    await ensurePracticeCertification(tenantDb as never, user, persona);
    return user;
  });
}

const productionDeps: DemoDeps = {
  ensureUser: ensureDemoUser,
  async seedPracticeData() {
    // Every persona exists after the first sign-in, so staff can link the demo spouse before that account signs in.
    const accounts = new Map<string, DemoUser>();
    for (const persona of DEMO_PERSONAS) accounts.set(persona.key, await ensureDemoUser(persona));
    const taxpayer = accounts.get('taxpayer')!;
    const preparer = accounts.get('preparer')!;
    await withInitialAdminDatabaseContext(DEMO_TENANT_ID, tenantDb =>
      seedPracticeHouseholds(tenantDb as never, DEMO_TENANT_ID, taxpayer.id, preparer.id),
    );
  },
  async recordSignIn(user) {
    await withTenantDatabaseContext(DEMO_TENANT_ID, () =>
      recordRequiredAudit({
        tenantId: DEMO_TENANT_ID,
        userId: user.id,
        action: 'VITA_DEMO_SIGN_IN',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'success',
        useExistingTransaction: true,
      }),
    );
  },
  async startSession(req, user) {
    await regenerateSession(req);
    req.session.userId = user.id;
    req.session.userSessionVersion = user.sessionVersion;
    req.session.productId = VITA_PRODUCT_ID;
    // Demo sign-in replaces the passkey step on purpose. It exists only while the switch is on.
    req.session.mfaVerified = true;
  },
};

export function createDemoRouter(options: { env?: () => NodeJS.ProcessEnv; deps?: DemoDeps } = {}): Router {
  const env = options.env ?? (() => process.env);
  const deps = options.deps ?? productionDeps;
  const router = Router();
  const notFound = { error: { code: 'NOT_FOUND', message: 'Not found' } };

  router.get('/status', (_req, res) => {
    if (!demoModeStatus(env()).enabled) return void res.status(404).json(notFound);
    res.json({ enabled: true, personas: DEMO_PERSONAS.map(({ key, label, role }) => ({ key, label, role })) });
  });

  router.post('/sign-in', (req, res, next) => {
    void (async () => {
      if (!demoModeStatus(env()).enabled) return void res.status(404).json(notFound);
      const key = (req.body as { persona?: unknown } | undefined)?.persona;
      const persona = DEMO_PERSONAS.find(p => p.key === key);
      if (!persona) {
        return void res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Choose one of the listed demo personas.' } });
      }
      const user = await deps.ensureUser(persona);
      if (!user.active) {
        return void res.status(403).json({ error: { code: 'DEMO_ACCOUNT_INACTIVE', message: 'This demo account is switched off.' } });
      }
      await deps.seedPracticeData();
      await deps.recordSignIn(user);
      await deps.startSession(req, user);
      res.json({ user: { id: user.id, username: user.username, role: user.role, tenantId: user.tenantId }, demo: true });
    })().catch(next);
  });

  return router;
}

export default createDemoRouter();
