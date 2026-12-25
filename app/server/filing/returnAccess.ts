/**
 * Centralized return authorization (security-critical).
 *
 * `authorizeReturn` is the single choke point every return-scoped action must go
 * through BEFORE touching a return. It:
 *   1. Loads the return (returns 404 if it does not exist).
 *   2. Enforces tenant isolation — a return from another tenant is treated as
 *      NON-EXISTENT (404), never 403, so existence is not leaked across tenants.
 *   3. For taxpayer callers, enforces ownership (return.taxpayerUserId === userId);
 *      a mismatch is also a 404 (do not leak existence of other taxpayers' returns).
 *   4. Enforces role membership when `opts.roles` is supplied (403 on mismatch).
 *   5. Audits denied attempts.
 *
 * It returns the loaded, authorized return so callers/services never re-load by a
 * caller-controlled id.
 */

import type { Request } from 'express';
import { storage } from '../intake/storage';
import type { FederalTaxReturn } from '@shared/schema';
import { recordRequiredDenialAudit } from '../compliance/audit';
import type { VitaRole } from '../identity/rbac';
import { requireProductTenantId } from '../platform/tenantContext';

/**
 * A return in one of these e-file states has been handed to the IRS. Its
 * content, XML and signatures are fixed; a change needs a correction return.
 */
export const SENT_RETURN_STATUSES: readonly string[] = [
  'queued',
  'transmitted',
  'accepted',
];

export interface AuthContext {
  userId: string;
  role: string;
  tenantId: string;
  request?: Request;
}

export interface AuthorizeReturnOptions {
  /** When true, a taxpayer who OWNS the return is allowed. Default: true. */
  allowTaxpayerOwner?: boolean;
  /** When true, the taxpayer linked as the spouse on a joint return is allowed too. Default: false. */
  allowSpouse?: boolean;
  /** Roles (besides an allowed owning taxpayer) permitted to act. */
  roles?: VitaRole[];
  /** Action label for audit records. */
  action?: string;
}

export class AuthorizationError extends Error {
  status: number;
  code: string;
  expose = true;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AuthorizationError';
    this.status = status;
    this.code = code;
  }
}

function notFound(): AuthorizationError {
  return new AuthorizationError(404, 'NOT_FOUND', 'Return not found');
}

/**
 * Authorize a caller for a return-scoped action and return the loaded return.
 * Throws AuthorizationError (mapped to the standard error envelope) on denial.
 */
export async function authorizeReturn(
  ctx: AuthContext,
  returnId: string,
  opts: AuthorizeReturnOptions = {},
): Promise<FederalTaxReturn> {
  const allowTaxpayerOwner = opts.allowTaxpayerOwner !== false;
  const roles = opts.roles ?? [];

  if (!returnId) {
    throw new AuthorizationError(400, 'INVALID_INPUT', 'returnId is required');
  }

  const ret = await storage.getFederalTaxReturn(returnId);

  // Non-existent OR cross-tenant => 404 (never leak existence).
  if (!ret || !ret.tenantId || ret.tenantId !== ctx.tenantId) {
    await recordRequiredDenialAudit(ctx.request, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'VITA_RETURN_ACCESS_DENIED',
      resourceType: 'return',
      resourceId: returnId,
      outcome: 'denied',
      details: {
        reason: !ret ? 'not_found' : 'cross_tenant',
        action: opts.action,
      },
    });
    throw notFound();
  }

  const isTaxpayer = ctx.role === 'taxpayer';
  if (isTaxpayer) {
    // Taxpayers may only ever touch their OWN returns, and only when allowed.
    const isLinkedSpouse = opts.allowSpouse === true && !!ret.spouseUserId && ret.spouseUserId === ctx.userId;
    if (!isLinkedSpouse && (!allowTaxpayerOwner || ret.taxpayerUserId !== ctx.userId)) {
      await recordRequiredDenialAudit(ctx.request, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: 'VITA_RETURN_ACCESS_DENIED',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'denied',
        details: {
          reason: !allowTaxpayerOwner ? 'taxpayer_not_permitted' : 'not_owner',
          action: opts.action,
        },
      });
      // Ownership failures are 404 as well (don't reveal other taxpayers' returns).
      throw notFound();
    }
    return ret;
  }

  // Product-local VITA authority limits preparers to assigned returns. The
  // assignment is recorded on the tenant-owned intake session linked to the
  // return; an absent link or assignment is not broadened to tenant-wide
  // access. Keep the denial indistinguishable from a missing return.
  if (ctx.role === 'vita_preparer') {
    const intakeSession = ret.intakeSessionId
      ? await storage.getIntakeSessionForTenant(ret.intakeSessionId, ctx.tenantId)
      : undefined;
    if (intakeSession?.assignedVolunteerId !== ctx.userId) {
      await recordRequiredDenialAudit(ctx.request, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        action: 'VITA_RETURN_ACCESS_DENIED',
        resourceType: 'return',
        resourceId: returnId,
        outcome: 'denied',
        details: {
          reason: 'return_not_assigned_to_preparer',
          action: opts.action,
        },
      });
      throw notFound();
    }
  }

  // Non-taxpayer roles: enforce role membership when a set is specified.
  if (roles.length > 0 && !roles.includes(ctx.role as VitaRole)) {
    await recordRequiredDenialAudit(ctx.request, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: 'VITA_RETURN_ACCESS_DENIED',
      resourceType: 'return',
      resourceId: returnId,
      outcome: 'denied',
      details: {
        reason: 'insufficient_role',
        requiredRoles: roles,
        actualRole: ctx.role,
        action: opts.action,
      },
    });
    throw new AuthorizationError(
      403,
      'FORBIDDEN',
      'Insufficient role for this action',
    );
  }

  return ret;
}

/**
 * Build an AuthContext from a request's authenticated user + tenant. Assumes
 * `requireAuth` has already run (req.user is present).
 */
export function authContextFromRequest(req: Request): AuthContext {
  const user = req.user;
  if (!user) {
    throw new AuthorizationError(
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
