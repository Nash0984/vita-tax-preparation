import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../platform/db';
import { federalTaxReturns, users, vitaIntakeSessions } from '@shared/schema';
import { getVolunteerCertifications, getCertificationsForVolunteers, volunteerQualifiesForDuty } from '../tax/certificationAuthority.service';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { defaultTaxYear } from '@shared/taxYears';
import { audit } from '../compliance/audit';
import { computeRetentionDeadline } from '../compliance/retention.service';
import {
  authorizeIntakeSession,
  intakeAuthContextFromRequest,
} from './intakeAccess';

const router = Router();

router.use(requireAuth);

const intakeCreateSchema = z
  .object({
    taxYear: z.number().int().min(2020).max(2100).optional(),
    household: z
      .object({
        firstName: z.string().trim().min(1).max(100),
        lastName: z.string().trim().min(1).max(100),
        filingStatus: z.string().trim().min(1).max(32),
        dependents: z.number().int().min(0).max(50),
      })
      .strict(),
    income: z
      .object({
        wages: z.number().finite().min(0),
        interest: z.number().finite().min(0),
        otherIncome: z.number().finite().min(0),
      })
      .strict(),
  })
  .strict();

// PATCH is deliberately narrower than the table. Retention, verification,
// ownership, SLA, and workflow lifecycle fields have dedicated domain owners
// and cannot be mass-assigned by a preparer.
const intakeUpdateSchema = z
  .object({
    primaryFirstName: z.string().trim().min(1).max(100).optional(),
    primaryLastName: z.string().trim().min(1).max(100).optional(),
    maritalStatusDec31: z.string().trim().min(1).max(32).optional(),
    metadata: z
      .object({
        dependents: z.number().int().min(0).max(50),
        income: z
          .object({
            wages: z.number().finite().min(0),
            interest: z.number().finite().min(0),
            otherIncome: z.number().finite().min(0),
          })
          .strict(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one permitted intake field is required',
  });

// Create an intake session (taxpayer or preparer on behalf of taxpayer).
router.post(
  '/',
  audit('VITA_INTAKE_CREATE', 'intake_session'),
  async (req, res, next) => {
    try {
      const parsed = intakeCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INTAKE',
            message:
              'Enter the household and income information in the expected format',
          },
        });
        return;
      }
      const { taxYear, household, income } = parsed.data;
      const rows = await db
        .insert(vitaIntakeSessions)
        .values({
          tenantId: req.tenant!.tenantId,
          taxpayerUserId: req.user?.id ?? null,
          taxYear: taxYear ?? defaultTaxYear(new Date()),
          retentionCategory: 'tax_7yr',
          retentionDeadline: computeRetentionDeadline('tax_7yr'),
          primaryFirstName: household.firstName,
          primaryLastName: household.lastName,
          maritalStatusDec31: household.filingStatus,
          metadata: {
            dependents: household.dependents,
            income: {
              wages: income.wages,
              interest: income.interest,
              otherIncome: income.otherIncome,
            },
          },
        })
        .returning();
      res.status(201).json({ session: rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

// GET /api/intake -> { sessions: [...] }
// Lists only the signed-in user's own intake sessions in this agency, newest
// first, so a taxpayer can see an intake that is waiting for a volunteer.
// It returns workflow facts only; household and income details stay behind
// the per-session read below.
router.get('/', async (req, res, next) => {
  try {
    const ctx = intakeAuthContextFromRequest(req);
    const sessions = await db
      .select({
        id: vitaIntakeSessions.id,
        taxYear: vitaIntakeSessions.taxYear,
        workflowState: vitaIntakeSessions.workflowState,
        createdAt: vitaIntakeSessions.createdAt,
        updatedAt: vitaIntakeSessions.updatedAt,
        primaryFirstName: vitaIntakeSessions.primaryFirstName,
        primaryLastName: vitaIntakeSessions.primaryLastName,
        metadata: vitaIntakeSessions.metadata,
      })
      .from(vitaIntakeSessions)
      .where(
        and(
          eq(vitaIntakeSessions.tenantId, ctx.tenantId),
          eq(vitaIntakeSessions.taxpayerUserId, ctx.userId),
        ),
      )
      .orderBy(desc(vitaIntakeSessions.createdAt));
    // Household details stay behind the per-session read. The one exception is the made-up
    // name of a practice household, so the five demo households can be told apart.
    res.json({
      sessions: sessions.map(({ primaryFirstName, primaryLastName, metadata, ...workflow }) => ({
        ...workflow,
        label:
          (metadata as { practice?: unknown } | null)?.practice === true
            ? `${primaryFirstName ?? ''} ${primaryLastName ?? ''}`.trim() || null
            : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/intake/queue -> { sessions: [...] }
// The intakes staff work from. A preparer sees the ones assigned to them. A quality reviewer,
// site coordinator or admin sees the site. Each row carries the household facts staff start a
// return from and the return, if one exists. No identity numbers: those live on the return.
const QUEUE_ROLES = ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator', 'admin'] as const;

router.get('/queue', requireRole(...QUEUE_ROLES), async (req, res, next) => {
  try {
    const ctx = intakeAuthContextFromRequest(req);
    const filters = [eq(vitaIntakeSessions.tenantId, ctx.tenantId)];
    if (ctx.role === 'vita_preparer') {
      filters.push(eq(vitaIntakeSessions.assignedVolunteerId, ctx.userId));
    }
    const sessions = await db
      .select()
      .from(vitaIntakeSessions)
      .where(and(...filters))
      .orderBy(desc(vitaIntakeSessions.createdAt));
    const returns = sessions.length
      ? await db
          .select({
            id: federalTaxReturns.id,
            intakeSessionId: federalTaxReturns.intakeSessionId,
            efileStatus: federalTaxReturns.efileStatus,
          })
          .from(federalTaxReturns)
          .where(
            and(
              eq(federalTaxReturns.tenantId, ctx.tenantId),
              inArray(
                federalTaxReturns.intakeSessionId,
                sessions.map((s) => s.id),
              ),
            ),
          )
      : [];
    const returnFor = new Map(returns.map((r) => [r.intakeSessionId, r]));
    res.json({
      sessions: sessions.map((s) => {
        const meta = (s.metadata ?? {}) as {
          practice?: boolean;
          scenario?: string;
          state?: string;
          dependents?: number;
          income?: { wages?: number; interest?: number; otherIncome?: number };
          prefill?: unknown;
        };
        const ret = returnFor.get(s.id);
        return {
          id: s.id,
          taxYear: s.taxYear,
          workflowState: s.workflowState,
          primaryFirstName: s.primaryFirstName ?? null,
          primaryLastName: s.primaryLastName ?? null,
          assignedVolunteerId: s.assignedVolunteerId ?? null,
          filingStatus: s.maritalStatusDec31 ?? null,
          practice: meta.practice === true,
          scenario: meta.scenario ?? null,
          state: meta.state ?? null,
          dependents: meta.dependents ?? 0,
          income: {
            wages: meta.income?.wages ?? 0,
            interest: meta.income?.interest ?? 0,
            otherIncome: meta.income?.otherIncome ?? 0,
          },
          // Made-up details only. A real household's identity numbers are typed on the return, not listed here.
          prefill: meta.practice === true ? (meta.prefill ?? null) : null,
          returnId: ret?.id ?? null,
          returnStatus: ret?.efileStatus ?? null,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/intake/volunteers -> { volunteers: [{ id, username, qualified }] }
// For the assignment screen. Active preparers of this site and whether each holds an active
// certification (Pub 5838 5-3: only certified volunteers prepare). Coordinators and admins only.
const ASSIGN_ROLES = ['vita_site_coordinator', 'admin'] as const;

router.get('/volunteers', requireRole(...ASSIGN_ROLES), async (req, res, next) => {
  try {
    const ctx = intakeAuthContextFromRequest(req);
    const preparers = await db
      .select({ id: users.id, username: users.username, role: users.role, active: users.active })
      .from(users)
      .where(and(eq(users.tenantId, ctx.tenantId), eq(users.role, 'vita_preparer'), eq(users.active, true)))
      .orderBy(users.username);
    const certificationsByVolunteer = await getCertificationsForVolunteers(
      preparers.map((preparer) => preparer.id),
      ctx.tenantId,
    );
    const volunteers = preparers.map((preparer) => ({
      id: preparer.id,
      username: preparer.username,
      qualified: volunteerQualifiesForDuty(
        preparer,
        'vita_preparer',
        certificationsByVolunteer.get(preparer.id) ?? [],
      ),
    }));
    res.json({ volunteers });
  } catch (err) {
    next(err);
  }
});

// POST /api/intake/:id/assign { volunteerUserId: string | null } -> { intake: { id, assignedVolunteerId } }
// Gives an intake to a qualified preparer, or takes it back (null). A preparer sees only the
// intakes assigned to them. Once a return exists for the intake, the preparer who started it keeps it.
const assignBody = z.object({ volunteerUserId: z.string().trim().min(1).max(128).nullable() }).strict();

router.post(
  '/:id/assign',
  requireRole(...ASSIGN_ROLES),
  audit('VITA_INTAKE_ASSIGN', 'intake_session'),
  async (req, res, next) => {
    try {
      const ctx = intakeAuthContextFromRequest(req);
      const parsed = assignBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'Send volunteerUserId: a preparer id, or null to take the intake back.', requestId: req.requestId } });
        return;
      }
      const intakeId = req.params.id as string;
      const found = await db
        .select({ id: vitaIntakeSessions.id })
        .from(vitaIntakeSessions)
        .where(and(eq(vitaIntakeSessions.tenantId, ctx.tenantId), eq(vitaIntakeSessions.id, intakeId)))
        .limit(1);
      if (!found[0]) {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such intake.', requestId: req.requestId } });
        return;
      }
      const started = await db
        .select({ id: federalTaxReturns.id })
        .from(federalTaxReturns)
        .where(and(eq(federalTaxReturns.tenantId, ctx.tenantId), eq(federalTaxReturns.intakeSessionId, intakeId)))
        .limit(1);
      if (started[0]) {
        res.status(409).json({ error: { code: 'RETURN_STARTED', message: 'A return was already started for this intake. The preparer who started it keeps it.', requestId: req.requestId } });
        return;
      }
      const volunteerUserId = parsed.data.volunteerUserId;
      if (volunteerUserId !== null) {
        const volunteer = await db
          .select({ id: users.id, role: users.role, active: users.active })
          .from(users)
          .where(and(eq(users.tenantId, ctx.tenantId), eq(users.id, volunteerUserId)))
          .limit(1);
        const certifications = volunteer[0] ? await getVolunteerCertifications(volunteerUserId, ctx.tenantId) : [];
        if (!volunteer[0] || !volunteerQualifiesForDuty(volunteer[0], 'vita_preparer', certifications)) {
          res.status(422).json({ error: { code: 'VOLUNTEER_NOT_ELIGIBLE', message: 'Choose an active preparer with a current certification at this site.', requestId: req.requestId } });
          return;
        }
      }
      await db
        .update(vitaIntakeSessions)
        .set({ assignedVolunteerId: volunteerUserId, updatedAt: new Date() })
        .where(and(eq(vitaIntakeSessions.tenantId, ctx.tenantId), eq(vitaIntakeSessions.id, intakeId)));
      res.json({ intake: { id: intakeId, assignedVolunteerId: volunteerUserId } });
    } catch (err) {
      next(err);
    }
  },
);

router.get('/:id', async (req, res, next) => {
  try {
    const session = await authorizeIntakeSession(
      intakeAuthContextFromRequest(req),
      req.params.id as string,
      { action: 'read' },
    );
    res.json({ session });
  } catch (err) {
    next(err);
  }
});

router.patch(
  '/:id',
  requireRole(
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ),
  audit('VITA_INTAKE_UPDATE', 'intake_session'),
  async (req, res, next) => {
    try {
      const ctx = intakeAuthContextFromRequest(req);
      await authorizeIntakeSession(ctx, req.params.id as string, {
        action: 'update',
      });
      const parsed = intakeUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'INVALID_INTAKE_UPDATE',
            message:
              'Only permitted household and income fields can be updated',
          },
        });
        return;
      }
      const rows = await db
        .update(vitaIntakeSessions)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(
          and(
            eq(vitaIntakeSessions.id, req.params.id as string),
            eq(vitaIntakeSessions.tenantId, ctx.tenantId),
          ),
        )
        .returning();
      if (!rows[0]) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Intake session not found' },
        });
        return;
      }
      res.json({ session: rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
