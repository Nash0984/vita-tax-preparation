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
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { users, volunteerCertifications } from '@shared/schema';
import { recordRequiredAudit } from '../compliance/audit';
import { db, withInitialAdminDatabaseContext, withTenantDatabaseContext } from '../platform/db';
import { VITA_PRODUCT_ID } from '../platform/productRouteBinding';
import { seedPracticeHouseholds } from '../vita/demo/practiceHouseholds';
import { hashPassword, regenerateSession } from './auth';

export const DEMO_FLAG = 'VITA_DEMO_MODE';
export const DEMO_TENANT_ID = 'demo-practice-site';
const FILING_SETTINGS = [
  'jawn_vita_efile_diy_mef_endpoint',
  'jawn_vita_efile_diy_mef_efin',
  'jawn_vita_efile_diy_mef_software_id',
  'jawn_vita_efile_diy_mef_etin',
] as const;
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
  /** Removes what visitors typed and restores the starting state. Runs before the practice data is seeded. */
  resetData: () => Promise<void>;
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
      passwordHash: await hashPassword(randomBytes(DEMO_PASSWORD_BYTES).toString('hex')),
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

/**
 * Tables visitors can write to in the demo tenant, in an order that respects
 * foreign keys (children first). Users, practice certifications, sites,
 * appointments and passkeys stay, and so does every audit table: the runtime
 * login cannot delete from those.
 */
export const DEMO_RESET_TABLES = [
  'return_client_answers',
  'form8879_ceremonies',
  'form8879_signature_requests',
  'taxpayer_document_requests',
  'taxpayer_tax_documents',
  'consent_records',
  'signature_records',
  'ero_attestations',
  'efile_transmissions',
  'maryland_tax_returns',
  'pa_tax_returns',
  'document_chunks',
  'documents',
  'vita_carryforward_lookups',
  'vita_ssn_blind_index',
  'vita_intake_sessions',
] as const;

/**
 * Restores the demo tenant. It refuses unless demo mode is on, and every
 * statement is limited to the demo tenant id.
 */
export async function resetDemoData(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!demoModeStatus(env).enabled) throw new Error('Demo mode is not on: refusing to reset any data.');
  await withInitialAdminDatabaseContext(DEMO_TENANT_ID, async tenantDb => {
    const db = tenantDb as unknown as { execute: (query: SQL) => Promise<unknown> };
    // Visitors' returns go, except one that a post-filing case still points at (that table is append-only).
    await db.execute(sql.raw(`DELETE FROM federal_tax_returns r WHERE r.tenant_id = '${DEMO_TENANT_ID}' AND NOT EXISTS (SELECT 1 FROM post_filing_cases c WHERE c.federal_return_id = r.id)`));
    for (const table of DEMO_RESET_TABLES) {
      if (table === 'document_chunks') {
        await db.execute(
          sql.raw(
            `DELETE FROM document_chunks WHERE document_id IN (SELECT id FROM documents WHERE tenant_id = '${DEMO_TENANT_ID}')`,
          ),
        );
      } else {
        await db.execute(sql.raw(`DELETE FROM ${table} WHERE tenant_id = '${DEMO_TENANT_ID}'`));
      }
    }
  });
}

const PRACTICE_ATTESTATION_TEXT =
  'I prepared this return from the information the taxpayer gave me, and I attest that it is accurate to the best of my knowledge.';

const SEEDED_WORKFLOW_RETURNS = [
  { intakeId: 'practice-retiree-pension', withheldDollars: 1200, stage: 'prepared' as const, linkSpouse: false },
  { intakeId: 'practice-border-commuter', withheldDollars: 5200, stage: 'reviewed' as const, linkSpouse: false },
  { intakeId: 'practice-joint-ready-to-sign', withheldDollars: 4800, stage: 'reviewed' as const, linkSpouse: true },
] as const;

async function seedPracticeWorkflows(accounts: Map<string, DemoUser>): Promise<void> {
  const taxpayer = accounts.get('taxpayer')!;
  const spouse = accounts.get('spouse')!;
  const preparer = accounts.get('preparer')!;
  const reviewer = accounts.get('reviewer')!;
  const coordinator = accounts.get('coordinator')!;

  const [
    { federalTaxReturns, paTaxReturns, vitaSiteHours, vitaSites, vitaSponsors, volunteerSiteAssignments },
    { QUALITY_REVIEW_CHECKLIST },
    { storage },
    { eFileQueueService },
    { recordPreparerAttestation, recordQualityReview },
    { form1040ReturnFacts },
    { figuresToStoreFor2025, TAX_YEAR_2025 },
    { vitaTaxRulesEngine },
    { PRACTICE_HOUSEHOLDS },
    { estimatePennsylvania },
    { retainUntilEndOfNextYear },
  ] = await Promise.all([
    import('@shared/schema'),
    import('@shared/qualityReviewChecklist'),
    import('../intake/storage'),
    import('../filing/eFileQueueService'),
    import('../filing/consentSignature.service'),
    import('../filing/form1040ReturnFacts'),
    import('../filing/taxYear2025Return'),
    import('../tax/authority/programs/maryland/income-tax/current/tax-rules-engine'),
    import('../vita/demo/practiceHouseholds'),
    import('../vita/tools/paEstimate'),
    import('../vita/ceremony/pgAdapters'),
  ]);

  await withTenantDatabaseContext(DEMO_TENANT_ID, async () => {
    const sponsorId = 'practice-sponsor-coalition';
    const siteId = 'practice-site-downtown';
    const startsAt = new Date(Date.now() - 30 * 86_400_000);

    await db
      .insert(vitaSponsors)
      .values({
        id: sponsorId,
        tenantId: DEMO_TENANT_ID,
        name: 'Practice Community Tax Coalition',
        contactName: 'Jordan Practice-Coordinator',
        active: true,
      })
      .onConflictDoNothing();

    await db
      .insert(vitaSites)
      .values({
        id: siteId,
        tenantId: DEMO_TENANT_ID,
        sponsorId,
        name: 'Practice Downtown VITA Site',
        addressLine1: '100 Practice Street',
        city: 'Harrisburg',
        state: 'PA',
        postalCode: '17101',
        contactName: 'Jordan Practice-Coordinator',
        active: true,
        appointmentCapacity: 24,
        concurrentCapacity: 6,
      })
      .onConflictDoNothing();

    await db
      .insert(volunteerSiteAssignments)
      .values([
        {
          id: 'practice-assign-coordinator',
          tenantId: DEMO_TENANT_ID,
          volunteerUserId: coordinator.id,
          siteId,
          role: 'vita_site_coordinator',
          status: 'active',
          startsAt,
          weeklyCapacityHours: 20,
        },
        {
          id: 'practice-assign-preparer',
          tenantId: DEMO_TENANT_ID,
          volunteerUserId: preparer.id,
          siteId,
          role: 'vita_preparer',
          status: 'active',
          startsAt,
          weeklyCapacityHours: 12,
        },
        {
          id: 'practice-assign-reviewer',
          tenantId: DEMO_TENANT_ID,
          volunteerUserId: reviewer.id,
          siteId,
          role: 'vita_quality_reviewer',
          status: 'active',
          startsAt,
          weeklyCapacityHours: 12,
        },
      ])
      .onConflictDoNothing();

    await db
      .insert(vitaSiteHours)
      .values(
        [0, 1, 2, 3, 4, 5, 6].map(weekday => ({
          id: `practice-hours-${weekday}`,
          tenantId: DEMO_TENANT_ID,
          siteId,
          weekday,
          openTime: weekday === 0 ? null : '09:00',
          closeTime: weekday === 0 ? null : weekday === 6 ? '13:00' : '17:00',
          closed: weekday === 0,
        })),
      )
      .onConflictDoNothing();

    const passingChecklist = QUALITY_REVIEW_CHECKLIST.map(item => ({
      itemId: item.id,
      answer: 'pass' as const,
    }));

    for (const spec of SEEDED_WORKFLOW_RETURNS) {
      const existing = await db
        .select({ id: federalTaxReturns.id })
        .from(federalTaxReturns)
        .where(
          and(
            eq(federalTaxReturns.tenantId, DEMO_TENANT_ID),
            eq(federalTaxReturns.intakeSessionId, spec.intakeId),
          ),
        )
        .limit(1);
      if (existing.length > 0) continue;

      const h = PRACTICE_HOUSEHOLDS.find(item => item.id === spec.intakeId);
      if (!h) continue;

      const form1040Data = {
        taxpayerInfo: { firstName: h.firstName, lastName: h.lastName, ...h.taxpayer },
        ...(h.spouse ? { spouseInfo: h.spouse } : {}),
        address: h.address,
        income: {
          w2Income: h.wages * 100,
          interest: h.interest * 100,
          otherIncome: h.otherIncome * 100,
          federalWithholding: spec.withheldDollars * 100,
        },
        dependents: h.dependentList,
      };

      const created = await storage.createFederalTaxReturn({
        tenantId: DEMO_TENANT_ID,
        intakeSessionId: h.id,
        taxpayerUserId: taxpayer.id,
        spouseUserId: spec.linkSpouse ? spouse.id : null,
        taxYear: h.taxYear,
        filingStatus: h.filingStatus,
        form1040Data,
      });

      const { form1040 } = await vitaTaxRulesEngine.calculateFederalOnly(
        form1040ReturnFacts(created, TAX_YEAR_2025),
      );
      if (form1040?.taxYear === TAX_YEAR_2025) {
        const { stored, columns } = figuresToStoreFor2025(form1040);
        await storage.updateFederalTaxReturn(created.id, {
          ...columns,
          form1040Data: { ...form1040Data, form1040For2025: stored },
        });
      }

      const built = await eFileQueueService.submitForEFile(created.id);
      if (!built.success) continue;

      await recordPreparerAttestation(
        created.id,
        preparer.id,
        PRACTICE_ATTESTATION_TEXT,
        DEMO_TENANT_ID,
      );

      if (spec.stage === 'reviewed') {
        await recordQualityReview(
          created.id,
          reviewer.id,
          DEMO_TENANT_ID,
          passingChecklist,
        );
      }
    }
    const jointHousehold = PRACTICE_HOUSEHOLDS.find(item => item.id === 'practice-joint-ready-to-sign');
    if (jointHousehold) {
      const [jointReturn] = await db
        .select({ id: federalTaxReturns.id, taxYear: federalTaxReturns.taxYear })
        .from(federalTaxReturns)
        .where(
          and(
            eq(federalTaxReturns.tenantId, DEMO_TENANT_ID),
            eq(federalTaxReturns.intakeSessionId, jointHousehold.id),
          ),
        )
        .limit(1);
      if (jointReturn) {
        const existingPa = await db
          .select({ id: paTaxReturns.id })
          .from(paTaxReturns)
          .where(
            and(
              eq(paTaxReturns.tenantId, DEMO_TENANT_ID),
              eq(paTaxReturns.federalReturnId, jointReturn.id),
              eq(paTaxReturns.taxYear, jointReturn.taxYear),
            ),
          )
          .limit(1);
        if (existingPa.length === 0) {
          const paInput = {
            taxYear: jointReturn.taxYear,
            compensationIncome: jointHousehold.wages,
            interestIncome: jointHousehold.interest,
            dividendIncome: 0,
            netBusinessProfit: 0,
            netGainFromProperty: 0,
            rentalRoyaltyIncome: 0,
            estateTrustIncome: 0,
            gamblingWinnings: 0,
            paWithholding: Math.round(jointHousehold.wages * 0.0307),
            estimatedPayments: 0,
            paResidentCredit: 0,
            federalEarnedIncomeCredit: 0,
            taxForgiveness: {
              eligibilityIncomeDollars: jointHousehold.wages + jointHousehold.interest,
              filingCategory: 'married' as const,
              dependentChildren: jointHousehold.dependentList.length,
            },
          };
          const paResult = estimatePennsylvania(paInput);
          await db.insert(paTaxReturns).values({
            id: 'practice-pa40-joint-ready-to-sign',
            tenantId: DEMO_TENANT_ID,
            federalReturnId: jointReturn.id,
            taxYear: jointReturn.taxYear,
            status: 'draft',
            paInput,
            paResult,
            createdBy: preparer.id,
            retainUntil: retainUntilEndOfNextYear(new Date()),
          }).onConflictDoNothing();
        }
      }
    }
  });
}

const productionDeps: DemoDeps = {
  resetData: () => resetDemoData(),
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
    await seedPracticeWorkflows(accounts);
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

/** After this long awake, the next demo sign-in restores the starting data. A sleeping free site restarts, so a wake always resets. */
export const DEMO_RESET_AFTER_MS = 6 * 3_600_000;

export function createDemoRouter(options: { env?: () => NodeJS.ProcessEnv; deps?: DemoDeps; now?: () => number } = {}): Router {
  const env = options.env ?? (() => process.env);
  const now = options.now ?? Date.now;
  let lastResetAt: number | null = null;
  let pendingReset: Promise<void> | null = null;
  const deps = options.deps ?? productionDeps;
  const router = Router();
  const notFound = { error: { code: 'NOT_FOUND', message: 'Not found' } };

  const ensureDemoReady = async () => {
    if (pendingReset) {
      await pendingReset;
      return;
    }
    const run = (async () => {
      if (lastResetAt === null || now() - lastResetAt >= DEMO_RESET_AFTER_MS) {
        await deps.resetData();
        lastResetAt = now();
      }
      await deps.seedPracticeData();
    })();
    pendingReset = run;
    try {
      await run;
    } finally {
      if (pendingReset === run) pendingReset = null;
    }
  };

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
      await ensureDemoReady();
      await deps.recordSignIn(user);
      await deps.startSession(req, user);
      res.json({ user: { id: user.id, username: user.username, role: user.role, tenantId: user.tenantId }, demo: true });
    })().catch(next);
  });

  return router;
}

export default createDemoRouter();
