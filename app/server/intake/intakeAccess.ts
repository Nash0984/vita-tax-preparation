/**
 * Centralized authorization for intake sessions.
 *
 * Intake sessions contain tax-adjacent identity and workflow information. As
 * with returns, a missing, cross-tenant, or non-owned record is intentionally
 * indistinguishable from a missing record.
 */
import type { Request } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../platform/db';
import { vitaIntakeSessions, type VitaIntakeSession } from '@shared/schema';
import { recordRequiredDenialAudit } from '../compliance/audit';
import type { VitaRole } from '../identity/rbac';
import { requireProductTenantId } from '../platform/tenantContext';

export interface IntakeAuthContext {
  userId: string;
  role: string;
  tenantId: string;
  request?: Request;
}

export class IntakeAuthorizationError extends Error {
  status: number;
  code: string;
  expose = true;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'IntakeAuthorizationError';
    this.status = status;
    this.code = code;
  }
}

function notFound(): IntakeAuthorizationError {
  return new IntakeAuthorizationError(
    404,
    'NOT_FOUND',
    'Intake session not found',
  );
}

export function intakeAuthContextFromRequest(req: Request): IntakeAuthContext {
  const user = req.user;
  if (!user) {
    throw new IntakeAuthorizationError(
      401,
      'UNAUTHENTICATED',
      'Authentication required',
    );
  }
  return {
    userId: user.id,
    role: user.role,
    tenantId: requireProductTenantId(req.tenant?.tenantId),
    request: req,
  };
}

export async function authorizeIntakeSession(
  ctx: IntakeAuthContext,
  sessionId: string,
  options: { staffRoles?: VitaRole[]; action?: string } = {},
): Promise<VitaIntakeSession> {
  const rows = await db
    .select()
    .from(vitaIntakeSessions)
    .where(
      and(
        eq(vitaIntakeSessions.id, sessionId),
        eq(vitaIntakeSessions.tenantId, ctx.tenantId),
      ),
    )
    .limit(1);
  const session = rows[0];

  if (!session) {
    await recordRequiredDenialAudit(ctx.request, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'VITA_INTAKE_ACCESS_DENIED',
      resourceType: 'intake_session',
      resourceId: sessionId,
      outcome: 'denied',
      details: { reason: 'not_found_or_cross_tenant', action: options.action },
    });
    throw notFound();
  }

  if (ctx.role === 'taxpayer') {
    if (session.taxpayerUserId !== ctx.userId) {
      await recordRequiredDenialAudit(ctx.request, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: 'VITA_INTAKE_ACCESS_DENIED',
        resourceType: 'intake_session',
        resourceId: sessionId,
        outcome: 'denied',
        details: { reason: 'not_owner', action: options.action },
      });
      throw notFound();
    }
    return session;
  }

  const staffRoles = options.staffRoles ?? [
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ];
  if (!staffRoles.includes(ctx.role as VitaRole)) {
    await recordRequiredDenialAudit(ctx.request, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'VITA_INTAKE_ACCESS_DENIED',
      resourceType: 'intake_session',
      resourceId: sessionId,
      outcome: 'denied',
      details: { reason: 'insufficient_role', action: options.action },
    });
    throw new IntakeAuthorizationError(
      403,
      'FORBIDDEN',
      'Insufficient role for intake session',
    );
  }

  return session;
}
