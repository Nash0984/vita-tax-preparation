import {
  createAuthorityLimiter,
  createLoginLimiter,
  createMfaLimiter,
} from './authRateLimit';
import { Router, type Request, type Response } from 'express';
import {
  constantTimeSecretMatches,
  appointTenantAuthority,
  activateAuthorityInvitation,
  beginWebAuthnRegistration,
  completeWebAuthnRegistration,
  beginWebAuthnAuthentication,
  completeWebAuthnAuthentication,
  changeTenantUserAuthority,
  loginHandler,
  regenerateSession,
  logoutHandler,
  meHandler,
  PENDING_MFA_TTL_MS,
  requireAuth,
} from '../identity/auth';
import { requireRole, roleRequiresPasskey } from './rbac';
import { storage } from '../intake/storage';
import { z } from 'zod';
import { db, withTenantDatabaseContext } from '../platform/db';
import { users, vitaAuthorityAppointments } from '@shared/schema';
import { eq } from 'drizzle-orm';
import { VITA_PRODUCT_ID } from '../platform/productRouteBinding';
import {PASSWORD_MAXIMUM_LENGTH} from './passwordPolicy.constants';
import {
  getPasswordPolicy,
  isPlatformOwner,
  setPasswordMinimumLength,
} from './passwordPolicy.service';
import {createPasswordPolicyHandlers} from './passwordPolicy.handlers';
import { activateAccountInvitation, createAccountInvitation } from './accountInvitations';

const router = Router();
const authorityAppointmentLimiter = createAuthorityLimiter();
const authorityActivationLimiter = createAuthorityLimiter();
const accountActivationLimiter = createAuthorityLimiter();
const mfaLimiter = createMfaLimiter();
// The former public first-user endpoint is intentionally retired. Authority
// begins with an operator ceremony, not possession of a setup token.
router.all('/initial-admin', (_req, res) => {
  res.status(410).json({
    error: {
      code: 'GOVERNED_ONBOARDING_REQUIRED',
      message: 'Use the organizational authority appointment process',
    },
  });
});
router.get('/initial-admin/status', (_req, res) => {
  res.status(410).json({
    error: {
      code: 'GOVERNED_ONBOARDING_REQUIRED',
      message: 'Public first-administrator bootstrap is not available',
    },
  });
});

// Public, read-only, fail-closed bootstrap status check (zero PII).
router.get('/bootstrap/status', async (_req, res) => {
  try {
    const [existingAdmin] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, 'admin'))
      .limit(1);
    const [existingAppointment] = await db
      .select({ id: vitaAuthorityAppointments.id })
      .from(vitaAuthorityAppointments)
      .limit(1);
    res.json({ available: !existingAdmin && !existingAppointment });
  } catch {
    res.json({ available: false });
  }
});

const appointmentSchema = z.object({
  tenantId: z.string().trim().min(3).max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/),
  approvalReference: z.string().trim().min(8).max(255),
  approvalDigest: z.string().trim().length(64).regex(/^[a-f0-9]+$/),
  appointedBy: z.string().trim().min(3).max(255),
});

router.post('/authority/appointments', authorityAppointmentLimiter, async (req, res, next) => {
  try {
    if (
      !constantTimeSecretMatches(
        process.env.jawn_vita_efile_diy_authority_registrar_key,
        req.get('X-VITA-Authority-Registrar-Key'),
      )
    ) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Authority registrar is unavailable',
        },
      });
      return;
    }
    const parsed = appointmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'INVALID_INPUT',
          message: parsed.error.issues.map((issue) => issue.message).join('; '),
        },
      });
      return;
    }
    const appointment = await appointTenantAuthority(parsed.data);
    // The invitation is returned exactly once to the registrar. It is not
    // persisted in plaintext, logged, or exposed through a status endpoint.
    res.status(201).json({ appointment });
  } catch (error) {
    next(error);
  }
});

router.post('/authority/invitations/activate', authorityActivationLimiter, async (req, res, next) => {
  try {
    const parsed = z
      .object({
        invitation: z.string().min(20).max(256),
        // The owner-set minimum is checked in activateAuthorityInvitation.
        password: z.string().min(1).max(PASSWORD_MAXIMUM_LENGTH),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: { code: 'INVALID_INPUT', message: 'invitation and password required' },
      });
      return;
    }
    const user = await activateAuthorityInvitation(parsed.data);
    // The new administrator is not signed in until the passkey is bound.
    await regenerateSession(req);
    req.session.pendingMfaUserId = user.id;
    req.session.pendingMfaExpiresAt = Date.now() + PENDING_MFA_TTL_MS;
    req.session.productId = VITA_PRODUCT_ID;
    req.session.mfaVerified = false;
    const registrationOptions = await beginWebAuthnRegistration(user.id, user.tenantId);
    res.status(201).json({
      user,
      mfaRequired: true,
      registrationOptions,
      message: 'Account activated. Register a WebAuthn passkey before administrative access.',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * The user who may bind a passkey now: a signed-in staff user with a verified
 * passkey (adding another), or a pending staff sign-in whose account has no
 * passkey yet (first passkey). A pending user who already has a passkey must
 * use it; a password alone never adds a second one.
 */
interface PasskeyRegistrant {
  readonly id: string;
  readonly tenantId: string;
  readonly pending: boolean;
  readonly user?: { readonly id: string; readonly sessionVersion: number };
}

function isPendingMfaActive(req: Request): boolean {
  const expiresAt = req.session?.pendingMfaExpiresAt;
  if (typeof expiresAt === 'number' && expiresAt <= Date.now()) {
    req.session.pendingMfaUserId = undefined;
    req.session.pendingMfaExpiresAt = undefined;
    return false;
  }
  return true;
}

async function passkeyRegistrant(req: Request): Promise<PasskeyRegistrant | null> {
  if (req.user && req.session?.mfaVerified === true && roleRequiresPasskey(req.user.role)) {
    return { id: req.user.id, tenantId: req.user.tenantId, pending: false };
  }
  const pendingId = req.session?.pendingMfaUserId;
  if (!pendingId || !isPendingMfaActive(req)) return null;
  const user = await storage.getAuthenticationUserById(pendingId);
  if (!user || !user.active || !roleRequiresPasskey(user.role) || user.mfaEnrolledAt) return null;
  return { id: user.id, tenantId: user.tenantId, pending: true, user };
}

async function pendingPasskeyUser(req: Request) {
  const userId = req.session?.pendingMfaUserId;
  if (!userId || !isPendingMfaActive(req)) return { error: 'MFA_LOGIN_REQUIRED' as const };
  const user = await storage.getAuthenticationUserById(userId);
  if (!user || !user.active || !roleRequiresPasskey(user.role)) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }
  return { user };
}

function denyPasskeyStep(res: Response, code: 'MFA_LOGIN_REQUIRED' | 'INVALID_CREDENTIALS'): void {
  res.status(401).json({
    error: code === 'MFA_LOGIN_REQUIRED'
      ? { code, message: 'Sign in with your password first.' }
      : { code, message: 'Authentication required' },
  });
}

async function signInWithPasskey(
  req: Request,
  user: { readonly id: string; readonly sessionVersion: number },
): Promise<void> {
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.userSessionVersion = user.sessionVersion;
  req.session.productId = VITA_PRODUCT_ID;
  req.session.pendingMfaUserId = undefined;
  req.session.pendingMfaExpiresAt = undefined;
  req.session.mfaVerified = true;
}

router.get('/mfa/registration/options', mfaLimiter, async (req, res, next) => {
  try {
    const registrant = await passkeyRegistrant(req);
    if (!registrant) {
      denyPasskeyStep(res, 'MFA_LOGIN_REQUIRED');
      return;
    }
    res.json(await beginWebAuthnRegistration(registrant.id, registrant.tenantId));
  } catch (error) {
    next(error);
  }
});
router.post('/mfa/registration/verify', mfaLimiter, async (req, res, next) => {
  try {
    const registrant = await passkeyRegistrant(req);
    if (!registrant) {
      denyPasskeyStep(res, 'MFA_LOGIN_REQUIRED');
      return;
    }
    await completeWebAuthnRegistration(registrant.id, registrant.tenantId, req.body);
    if (registrant.pending && registrant.user) await signInWithPasskey(req, registrant.user);
    res.json({ ok: true, mfaEnrolled: true, authenticator: 'webauthn-passkey' });
  } catch (error) {
    next(error);
  }
});
router.get('/mfa/authentication/options', mfaLimiter, async (req, res, next) => {
  try {
    const pending = await pendingPasskeyUser(req);
    if (!pending.user) {
      denyPasskeyStep(res, pending.error);
      return;
    }
    res.json(await beginWebAuthnAuthentication(pending.user.id, pending.user.tenantId));
  } catch (error) {
    next(error);
  }
});
router.post('/mfa/authentication/verify', mfaLimiter, async (req, res, next) => {
  try {
    const pending = await pendingPasskeyUser(req);
    if (!pending.user) {
      denyPasskeyStep(res, pending.error);
      return;
    }
    const user = pending.user;
    await completeWebAuthnAuthentication(user.id, user.tenantId, req.body);
    await signInWithPasskey(req, user);
    res.json({ user: { id: user.id, username: user.username, role: user.role, tenantId: user.tenantId }, mfaVerified: true });
  } catch (error) {
    next(error);
  }
});

router.post('/authority/account-invitations', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const parsed = z
      .object({
        username: z.string().trim().min(3).max(64).regex(/^[a-zA-Z0-9._-]+$/),
        role: z.enum(['taxpayer', 'vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'A username and a volunteer or taxpayer role are required' } });
      return;
    }
    const invitation = await createAccountInvitation({ tenantId: req.user!.tenantId, actorId: req.user!.id, ...parsed.data });
    // Shown once to the administrator. Only its digest is stored.
    res.status(201).json({ invitation });
  } catch (error) { next(error); }
});

router.post('/account-invitations/activate', accountActivationLimiter, async (req, res, next) => {
  try {
    const parsed = z
      .object({ invitation: z.string().min(20).max(256), password: z.string().min(1).max(PASSWORD_MAXIMUM_LENGTH) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'INVALID_INPUT', message: 'invitation and password required' } });
      return;
    }
    res.status(201).json(await activateAccountInvitation(parsed.data));
  } catch (error) { next(error); }
});

router.get('/authority/users', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const tenantUsers = await withTenantDatabaseContext(req.user!.tenantId, () =>
      db.select({ id: users.id, username: users.username, role: users.role, active: users.active })
        .from(users).where(eq(users.tenantId, req.user!.tenantId)),
    );
    res.json({ users: tenantUsers });
  } catch (error) {
    next(error);
  }
});

router.post('/authority/users/:id/grant', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const role = z.enum(['taxpayer', 'vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator']).parse(req.body?.role);
    res.json({ user: await changeTenantUserAuthority({
      tenantId: req.user!.tenantId, actorId: req.user!.id, targetId: Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id, operation: 'grant', role,
    }) });
  } catch (error) { next(error); }
});

router.post('/authority/users/:id/revoke', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    res.json({ user: await changeTenantUserAuthority({
      tenantId: req.user!.tenantId, actorId: req.user!.id, targetId: Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id, operation: 'revoke',
    }) });
  } catch (error) { next(error); }
});
router.post('/authority/users/:id/suspend', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    res.json({ user: await changeTenantUserAuthority({
      tenantId: req.user!.tenantId, actorId: req.user!.id, targetId: Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id, operation: 'suspend',
    }) });
  } catch (error) { next(error); }
});
router.post('/authority/users/:id/restore', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    res.json({ user: await changeTenantUserAuthority({
      tenantId: req.user!.tenantId, actorId: req.user!.id, targetId: Array.isArray(req.params.id) ? (req.params.id[0] ?? '') : req.params.id, operation: 'restore',
    }) });
  } catch (error) { next(error); }
});
// Owner-editable password minimum. The public GET returns rule numbers only,
// so sign-up forms can show hints before anyone is signed in. The managed GET
// adds whether the signed-in admin is the platform owner. The PUT is owner
// only: requireRole('admin') enforces the passkey session, and the handler and
// service each check ownership again.
const passwordPolicyHandlers = createPasswordPolicyHandlers({
  getPasswordPolicy,
  isPlatformOwner,
  setPasswordMinimumLength,
});
router.get('/password-policy', async (req, res, next) => {
  try {
    await passwordPolicyHandlers.getPolicy(req, res);
  } catch (error) {
    next(error);
  }
});
router.get(
  '/password-policy/manage',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      await passwordPolicyHandlers.getManagedPolicy(req, res);
    } catch (error) {
      next(error);
    }
  },
);
router.put(
  '/password-policy',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      await passwordPolicyHandlers.putMinimumLength(req, res);
    } catch (error) {
      next(error);
    }
  },
);
router.post('/login', createLoginLimiter(), (req, res, next) => {
  void loginHandler(req, res).catch(next);
});
router.post('/logout', requireAuth, (req, res, next) => {
  void logoutHandler(req, res).catch(next);
});
router.get('/me', requireAuth, meHandler);

export default router;
