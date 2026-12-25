/**
 * Role-based access control.
 */

import type { Request, Response, NextFunction } from 'express';
import {
  recordAudit,
  recordRequiredAudit,
  recordRequiredDenialAudit,
} from '../compliance/audit';
import { rejectWrongProductBinding } from '../platform/productRouteBinding';

/**
 * Runtime role declarations mirror the roles already used by VITA routes.
 * Catalog permission aliases for these product-local role identifiers have
 * not been approved, so the declarations deliberately leave them unresolved.
 * Every staff role (preparer, quality reviewer, site coordinator and
 * administrator) can read agency taxpayer data, so each needs a verified
 * WebAuthn passkey in its session (IRS Publication 1075 multifactor
 * requirement; NIST SP 800-63B). Taxpayers sign in with a password.
 */
export const VITA_ROLE_AUTHORIZATION = {
  taxpayer: {
    productId: 'jawn_vita_efile_diy',
    principalType: 'human',
    catalogRoleId: null,
    catalogPermissions: null,
    minimumAal: null,
    assuranceStatus: 'not_verified_by_role_guard',
  },
  vita_preparer: {
    productId: 'jawn_vita_efile_diy',
    principalType: 'human',
    catalogRoleId: null,
    catalogPermissions: null,
    minimumAal: null,
    assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
    requiresWebAuthnMfa: true,
  },
  vita_quality_reviewer: {
    productId: 'jawn_vita_efile_diy',
    principalType: 'human',
    catalogRoleId: null,
    catalogPermissions: null,
    minimumAal: null,
    assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
    requiresWebAuthnMfa: true,
  },
  vita_site_coordinator: {
    productId: 'jawn_vita_efile_diy',
    principalType: 'human',
    catalogRoleId: null,
    catalogPermissions: null,
    minimumAal: null,
    assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
    requiresWebAuthnMfa: true,
  },
  admin: {
    productId: 'jawn_vita_efile_diy',
    principalType: 'human',
    catalogRoleId: null,
    catalogPermissions: null,
    minimumAal: null,
    assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
    requiresWebAuthnMfa: true,
  },
} as const;

export type VitaRole = keyof typeof VITA_ROLE_AUTHORIZATION;

/** Roles whose sessions count only after a verified WebAuthn passkey. */
export const PASSKEY_ROLES = (
  Object.keys(VITA_ROLE_AUTHORIZATION) as VitaRole[]
).filter(
  (role) =>
    (VITA_ROLE_AUTHORIZATION[role] as { requiresWebAuthnMfa?: boolean })
      .requiresWebAuthnMfa === true,
);

export function roleRequiresPasskey(role: string | null | undefined): boolean {
  return PASSKEY_ROLES.includes(role as VitaRole);
}

export function requireRole(...roles: VitaRole[]) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    if (!req.user) {
      res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication required',
        },
      });
      return;
    }
    if (rejectWrongProductBinding(req, res)) return;

    if (
      roles.length === 0 ||
      roles.some((role) => !Object.hasOwn(VITA_ROLE_AUTHORIZATION, role))
    ) {
      try {
        await recordRequiredDenialAudit(req, {
          tenantId: req.user.tenantId,
          userId: req.user.id,
          action: 'VITA_AUTHORIZATION_BINDING_UNAVAILABLE',
          resourceType: 'route',
          resourceId: req.path,
          outcome: 'failure',
          details: {
            method: req.method,
            requiredRoles: roles,
            reason: 'empty_or_unrecognized_route_role_binding',
          },
        });
      } catch (error) {
        next(error);
        return;
      }
      res.status(503).json({
        error: {
          code: 'AUTHORIZATION_BINDING_UNAVAILABLE',
          message: 'The route has no recognized VITA role binding.',
        },
      });
      return;
    }

    // Every staff route, not only routes that list admin, needs the passkey.
    if (
      roleRequiresPasskey(req.user.role) &&
      req.session?.mfaVerified !== true
    ) {
      try {
        await recordRequiredAudit({
          tenantId: req.user.tenantId,
          userId: req.user.id,
          action: 'VITA_AUTHORIZATION_DENIED',
          resourceType: 'route',
          resourceId: req.path,
          outcome: 'denied',
          details: {
            method: req.method,
            requiredRoles: roles,
            actualRole: req.user.role,
            reason: 'staff_webauthn_mfa_required',
          },
        });
      } catch (error) {
        next(error);
        return;
      }
      res.status(403).json({
        error: {
          code: 'MFA_REQUIRED',
          message: 'Sign in with your passkey to use staff tools.',
        },
      });
      return;
    }
    if (!roles.includes(req.user.role as VitaRole)) {
      const auditEntry = await recordAudit({
        tenantId: req.user.tenantId,
        userId: req.user.id,
        action: 'VITA_RBAC_DENIED',
        resourceType: 'route',
        resourceId: req.path,
        outcome: 'denied',
        details: { requiredRoles: roles, actualRole: req.user.role },
      });
      if (!auditEntry) {
        next(
          new Error(
            'Authorization was denied but the required audit record could not be persisted',
          ),
        );
        return;
      }
      res
        .status(403)
        .json({ error: { code: 'FORBIDDEN', message: 'Insufficient role' } });
      return;
    }
    next();
  };
}
