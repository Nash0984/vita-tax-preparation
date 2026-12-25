import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../platform/db';
import { vitaIntakeSessions } from '@shared/schema';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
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
          taxYear: taxYear ?? new Date().getUTCFullYear() - 1,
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
      })
      .from(vitaIntakeSessions)
      .where(
        and(
          eq(vitaIntakeSessions.tenantId, ctx.tenantId),
          eq(vitaIntakeSessions.taxpayerUserId, ctx.userId),
        ),
      )
      .orderBy(desc(vitaIntakeSessions.createdAt));
    res.json({ sessions });
  } catch (err) {
    next(err);
  }
});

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
