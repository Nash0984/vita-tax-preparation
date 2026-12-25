import { describe, expect, it, vi } from 'vitest';

vi.mock('../../server/compliance/audit', () => ({
  recordAudit: vi.fn(async () => ({ id: 'audit-denial' })),
  recordRequiredAudit: vi.fn(async () => ({ id: 'audit-required-denial' })),
  recordRequiredDenialAudit: vi.fn(async () => undefined),
}));

import {
  requireRole,
  VITA_ROLE_AUTHORIZATION,
} from '../../server/identity/rbac';
import { requireAuth } from '../../server/identity/auth';
import { hasVitaProductBinding } from '../../server/platform/productRouteBinding';
import {
  recordRequiredAudit,
  recordRequiredDenialAudit,
} from '../../server/compliance/audit';

describe('VITA product-local role enforcement', () => {
  it('declares existing role gates without inventing canonical permission aliases', () => {
    expect(VITA_ROLE_AUTHORIZATION).toMatchObject({
      taxpayer: {
        productId: 'jawn_vita_efile_diy',
        principalType: 'human',
        catalogRoleId: null,
        catalogPermissions: null,
        minimumAal: null,
      },
      vita_preparer: {
        catalogRoleId: null,
        catalogPermissions: null,
        requiresWebAuthnMfa: true,
        assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
      },
      vita_quality_reviewer: {
        catalogRoleId: null,
        catalogPermissions: null,
        requiresWebAuthnMfa: true,
        assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
      },
      vita_site_coordinator: { requiresWebAuthnMfa: true },
      admin: {
        requiresWebAuthnMfa: true,
        assuranceStatus: 'webauthn_boolean_required_aal_not_asserted',
      },
    });
    expect(VITA_ROLE_AUTHORIZATION.taxpayer).not.toHaveProperty('requiresWebAuthnMfa');
  });

  it.each([
    ['vita_preparer', 'vita_preparer'],
    ['vita_quality_reviewer', 'vita_quality_reviewer'],
    ['vita_site_coordinator', 'vita_site_coordinator'],
  ] as const)(
    'denies a %s session without a verified passkey on a route that does not list admin',
    async (role, routeRole) => {
      const req = {
        user: { id: 'staff-1', tenantId: 'tenant-1', role, productId: 'jawn_vita_efile_diy' },
        session: { mfaVerified: false },
        path: '/api/returns',
        method: 'GET',
      };
      const body = vi.fn();
      const status = vi.fn(() => ({ json: body }));
      const next = vi.fn();
      await requireRole(routeRole)(req as never, { status } as never, next);
      expect(status).toHaveBeenCalledWith(403);
      expect(body).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.objectContaining({ code: 'MFA_REQUIRED' }) }),
      );
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('lets a taxpayer through without a passkey', async () => {
    const req = {
      user: { id: 'tax-1', tenantId: 'tenant-1', role: 'taxpayer', productId: 'jawn_vita_efile_diy' },
      session: {},
      path: '/api/returns',
      method: 'GET',
    };
    const next = vi.fn();
    await requireRole('taxpayer')(req as never, { status: vi.fn() } as never, next);
    expect(next).toHaveBeenCalled();
  });

  it('fails closed and audits an empty or unknown route binding', async () => {
    const req = {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        role: 'vita_site_coordinator',
        productId: 'jawn_vita_efile_diy',
      },
      path: '/api/example',
      method: 'GET',
    };
    const body = vi.fn();
    const status = vi.fn(() => ({ json: body }));
    const next = vi.fn();

    await requireRole('unknown_role' as never)(
      req as never,
      { status } as never,
      next,
    );

    expect(status).toHaveBeenCalledWith(503);
    expect(body).toHaveBeenCalledWith({
      error: {
        code: 'AUTHORIZATION_BINDING_UNAVAILABLE',
        message: 'The route has no recognized VITA role binding.',
      },
    });
    expect(recordRequiredDenialAudit).toHaveBeenCalledWith(
      req,
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
        action: 'VITA_AUTHORIZATION_BINDING_UNAVAILABLE',
        outcome: 'failure',
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('audits a denied admin request when required WebAuthn MFA is absent', async () => {
    const req = {
      user: {
        id: 'admin-1',
        tenantId: 'tenant-1',
        role: 'admin',
        productId: 'jawn_vita_efile_diy',
      },
      session: { mfaVerified: false },
      path: '/api/admin/operations',
      method: 'POST',
    };
    const body = vi.fn();
    const status = vi.fn(() => ({ json: body }));
    const next = vi.fn();

    await requireRole('admin')(req as never, { status } as never, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(recordRequiredAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'admin-1',
        action: 'VITA_AUTHORIZATION_DENIED',
        outcome: 'denied',
        details: expect.objectContaining({
          reason: 'staff_webauthn_mfa_required',
        }),
      }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it('does not grant access when required denial audit persistence fails', async () => {
    vi.mocked(recordRequiredAudit).mockRejectedValueOnce(
      new Error('audit storage unavailable'),
    );
    const req = {
      user: {
        id: 'admin-1',
        tenantId: 'tenant-1',
        role: 'admin',
        productId: 'jawn_vita_efile_diy',
      },
      session: { mfaVerified: false },
      path: '/api/admin/operations',
      method: 'POST',
    };
    const status = vi.fn();
    const next = vi.fn();

    await requireRole('admin')(req as never, { status } as never, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'audit storage unavailable' }),
    );
    expect(status).not.toHaveBeenCalled();
  });

  it('does not treat a global platform_admin claim as VITA authority', async () => {
    const req = {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        role: 'platform_admin',
        productId: 'jawn_vita_efile_diy',
      },
      session: { mfaVerified: true },
      path: '/api/admin/site',
    };
    const body = vi.fn();
    const status = vi.fn(() => ({ json: body }));
    const next = vi.fn();

    await requireRole('admin')(
      req as never,
      { status } as never,
      next,
    );

    expect(status).toHaveBeenCalledWith(403);
    expect(body).toHaveBeenCalledWith({
      error: { code: 'FORBIDDEN', message: 'Insufficient role' },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects an authenticated principal bound to a different product', async () => {
    const req = {
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        role: 'admin',
        productId: 'jawn_qc',
      },
      session: { mfaVerified: true },
      path: '/api/admin/site',
    };
    const body = vi.fn();
    const status = vi.fn(() => ({ json: body }));
    const next = vi.fn();

    expect(hasVitaProductBinding(req.user)).toBe(false);
    await requireRole('admin')(req as never, { status } as never, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(body).toHaveBeenCalledWith({
      error: {
        code: 'WRONG_PRODUCT_CONTEXT',
        message: 'This identity is not bound to jawn_vita_efile_diy.',
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('fails closed if an identity with the wrong audience reaches requireAuth', () => {
    const req = {
      user: { id: 'user-1', tenantId: 'tenant-1', role: 'taxpayer', productId: 'jawn_qc' },
    };
    const body = vi.fn();
    const status = vi.fn(() => ({ json: body }));
    const next = vi.fn();

    requireAuth(req as never, { status } as never, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(body).toHaveBeenCalledWith({
      error: {
        code: 'WRONG_PRODUCT_CONTEXT',
        message: 'This identity is not bound to jawn_vita_efile_diy.',
      },
    });
    expect(next).not.toHaveBeenCalled();
  });

  it('does not treat a request header as a product binding', () => {
    expect(hasVitaProductBinding({ productId: 'jawn_qc' })).toBe(false);
    expect(hasVitaProductBinding({ productId: 'jawn_vita_efile_diy' })).toBe(true);
  });
});