/**
 * Returning-client carryforward routes. Staff only.
 *
 * PUT  /sessions/:id/ssn-index   store the blind index for an intake session
 * POST /lookup                   match or no match for the previous tax year
 * GET  /prior/:sessionId         closed prior-year summary, only after a match
 *
 * The SSN arrives in a request body, is hashed and dropped. It is never echoed,
 * logged or stored. Responses never carry an index value.
 */
import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../platform/db';
import { vitaIntakeSessions } from '@shared/schema';
import { requireAuth } from '../../identity/auth';
import { requireRole } from '../../identity/rbac';
import { recordRequiredAudit } from '../../compliance/audit';
import { requireProductTenantId } from '../../platform/tenantContext';
import {
  CARRYFORWARD_ROLES,
  CarryforwardDeniedError,
  createCarryforwardService,
  type CarryforwardActor,
  type CarryforwardService,
} from './carryforward.service';
import { blindIndexKeyringFromEnvironment, BlindIndexKeyError } from './blindIndexKeys';
import { createPgCarryforwardStore } from './pgStore';
import { resolveTenantSeasonEnd } from '../../compliance/seasonalRetention';

const ssnBody = z.object({ ssn: z.string().min(1).max(32) }).strict();
const lookupBody = z.object({ ssn: z.string().min(1).max(32), taxYear: z.number().int().min(2000).max(2100) }).strict();

export interface PriorYearSummary {
  sessionId: string;
  taxYear: number;
  firstName: string | null;
  lastName: string | null;
  filingStatus: string | null;
  dependents: number | null;
  income: { wages: number; interest: number; otherIncome: number } | null;
}

export interface CarryforwardRouterDeps {
  /** Returns the service for this request, or null when keys are not configured. */
  getService: () => CarryforwardService | null;
  loadPriorSummary: (tenantId: string, sessionId: string) => Promise<PriorYearSummary | null>;
  /** True when the intake session exists in this tenant. */
  sessionExists: (tenantId: string, sessionId: string) => Promise<{ taxYear: number } | null>;
}

const unavailable = {
  error: { code: 'CARRYFORWARD_UNAVAILABLE', message: 'Returning-client lookup is not set up on this server.' },
};

function actorOf(req: Request): CarryforwardActor {
  return {
    userId: req.user?.id ?? '',
    tenantId: requireProductTenantId(req.tenant?.tenantId),
    role: req.user?.role,
  };
}

export function createCarryforwardRouter(deps: CarryforwardRouterDeps): Router {
  const router = Router();
  router.use(requireAuth);
  router.use(requireRole(...CARRYFORWARD_ROLES));

  router.put('/sessions/:id/ssn-index', async (req, res, next) => {
    try {
      const service = deps.getService();
      if (!service) return void res.status(503).json(unavailable);
      const parsed = ssnBody.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Send a Social Security number.' } });
      }
      const actor = actorOf(req);
      const session = await deps.sessionExists(actor.tenantId, String(req.params.id));
      if (!session) return void res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Intake session not found.' } });
      const result = await service.recordIndex(actor, {
        sessionId: String(req.params.id),
        taxYear: session.taxYear,
        ssn: parsed.data.ssn,
      });
      if (!result.ok) {
        return void res.status(422).json({ error: { code: 'INVALID_SSN', message: 'Enter the 9 digits of the Social Security number.' } });
      }
      await recordRequiredAudit({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'VITA_CARRYFORWARD_INDEX',
        resourceType: 'intake_session',
        resourceId: String(req.params.id),
        details: { keyId: result.keyId },
      });
      res.status(204).end();
    } catch (err) {
      next(mapError(err));
    }
  });

  router.post('/lookup', async (req, res, next) => {
    try {
      const service = deps.getService();
      if (!service) return void res.status(503).json(unavailable);
      const parsed = lookupBody.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Send a Social Security number and a tax year.' } });
      }
      const actor = actorOf(req);
      const result = await service.lookup(actor, parsed.data);
      await recordRequiredAudit({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'VITA_CARRYFORWARD_LOOKUP',
        resourceType: 'carryforward',
        resourceId: String(parsed.data.taxYear),
        details: { outcome: result.status },
      });
      if (result.status === 'rate_limited') {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return void res.status(429).json({ error: { code: 'LOOKUP_LIMIT', message: 'Too many lookups. Try again later.' } });
      }
      if (result.status === 'invalid_ssn') {
        return void res.status(422).json({ error: { code: 'INVALID_SSN', message: 'Enter the 9 digits of the Social Security number.' } });
      }
      res.json(result.status === 'match' ? { match: true, priorSessionId: result.priorSessionId } : { match: false });
    } catch (err) {
      next(mapError(err));
    }
  });

  router.get('/prior/:sessionId', async (req, res, next) => {
    try {
      const service = deps.getService();
      if (!service) return void res.status(503).json(unavailable);
      const actor = actorOf(req);
      const sessionId = String(req.params.sessionId);
      if (!(await service.mayReadPriorYear(actor, sessionId))) {
        return void res.status(403).json({ error: { code: 'LOOKUP_REQUIRED', message: 'Look the client up first.' } });
      }
      const summary = await deps.loadPriorSummary(actor.tenantId, sessionId);
      if (!summary) return void res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Prior-year record not found.' } });
      await recordRequiredAudit({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'VITA_CARRYFORWARD_READ',
        resourceType: 'intake_session',
        resourceId: sessionId,
      });
      res.json({ prior: summary });
    } catch (err) {
      next(mapError(err));
    }
  });

  return router;
}

function mapError(err: unknown): unknown {
  if (err instanceof CarryforwardDeniedError) {
    return Object.assign(err, { statusCode: 403, expose: true });
  }
  if (err instanceof BlindIndexKeyError) {
    return Object.assign(err, { statusCode: 503, expose: false });
  }
  return err;
}

const toNumber = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

async function loadPriorSummary(tenantId: string, sessionId: string): Promise<PriorYearSummary | null> {
  const found = await db
    .select()
    .from(vitaIntakeSessions)
    .where(and(eq(vitaIntakeSessions.id, sessionId), eq(vitaIntakeSessions.tenantId, tenantId)));
  const row = found[0];
  if (!row) return null;
  const meta = (row.metadata ?? {}) as { dependents?: unknown; income?: Record<string, unknown> };
  return {
    sessionId: row.id,
    taxYear: row.taxYear,
    firstName: row.primaryFirstName ?? null,
    lastName: row.primaryLastName ?? null,
    filingStatus: row.maritalStatusDec31 ?? null,
    dependents: typeof meta.dependents === 'number' ? meta.dependents : null,
    income: meta.income
      ? { wages: toNumber(meta.income.wages), interest: toNumber(meta.income.interest), otherIncome: toNumber(meta.income.otherIncome) }
      : null,
  };
}

async function sessionExists(tenantId: string, sessionId: string): Promise<{ taxYear: number } | null> {
  const found = await db
    .select({ taxYear: vitaIntakeSessions.taxYear })
    .from(vitaIntakeSessions)
    .where(and(eq(vitaIntakeSessions.id, sessionId), eq(vitaIntakeSessions.tenantId, tenantId)));
  return found[0] ?? null;
}

let cached: CarryforwardService | null | undefined;
function serviceFromEnvironment(): CarryforwardService | null {
  if (cached !== undefined) return cached;
  try {
    cached = createCarryforwardService({
      store: createPgCarryforwardStore(),
      keys: blindIndexKeyringFromEnvironment(),
      now: () => new Date(),
      newId: () => randomUUID(),
      retainUntil: resolveTenantSeasonEnd,
    });
  } catch (err) {
    if (!(err instanceof BlindIndexKeyError)) throw err;
    cached = null;
  }
  return cached;
}

export default createCarryforwardRouter({
  getService: serviceFromEnvironment,
  loadPriorSummary,
  sessionExists,
});
