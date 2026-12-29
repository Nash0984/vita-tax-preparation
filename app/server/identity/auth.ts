/**
 * Session + authentication middleware.
 *
 * - express-session backed by PostgreSQL. Sessions are never stored in process
 *   memory because this service handles tax information and can run in a
 *   shared, multi-instance runtime.
 * - scrypt password hashing via node:crypto.
 * - Session secret from jawn_vita_efile_diy_session_secret || SESSION_SECRET. The server
 *   always refuses to boot without one.
 */

import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import session from 'express-session';
import { z } from 'zod';
import type { RequestHandler, Request, Response, NextFunction } from 'express';
import { storage } from '../intake/storage';
import {
  isDatabaseConfigured,
  db,
  pool,
  withAuthenticationBootstrap,
  withInitialAdminDatabaseContext,
  withTenantDatabaseContext,
} from '../platform/db';
import {
  users,
  vitaAuthorityAppointments,
  vitaAuthorityInvitations,
  vitaWebauthnCredentials,
  vitaWebauthnChallenges,
} from '@shared/schema';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { recordRequiredAudit } from '../compliance/audit';
import { createLogger } from '../platform/logger.service';
import {
  rejectWrongProductBinding,
  VITA_PRODUCT_ID,
} from '../platform/productRouteBinding';
import { requireProductTenantId } from '../platform/tenantContext';
import { PASSKEY_ROLES, roleRequiresPasskey } from './rbac';
import {PASSWORD_MAXIMUM_LENGTH} from './passwordPolicy.constants';
import {getPasswordMinimumLength} from './passwordPolicy.service';

const log = createLogger('auth');
const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
) => Promise<Buffer>;

const SCRYPT_KEYLEN = 64;
export const PENDING_MFA_TTL_MS = 10 * 60_000;
let activeSessionCookieSecure = true;

const BLOCKED_PASSWORDS = new Set([
  'password',
  'password123',
  '123456789',
  'qwerty123',
  'letmein',
  'administrator',
  'welcome123',
]);

let dummyHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword('dummy-timing-equalization-password');
  }
  return dummyHashPromise;
}

const loginBodySchema = z.object({
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(PASSWORD_MAXIMUM_LENGTH),
});

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(expectedHex, 'hex');
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

/**
 * Checks a new password. `minimumLength` is required, with no default, so a
 * caller cannot skip the owner's setting: read it with getPasswordMinimumLength().
 */
export function validateInitialAdminPassword(
  password: string,
  username: string,
  minimumLength: number,
): string | null {
  if (password.length < minimumLength)
    return `Password must be at least ${minimumLength} characters`;
  if (password.length > PASSWORD_MAXIMUM_LENGTH)
    return `Password must be no more than ${PASSWORD_MAXIMUM_LENGTH} characters`;
  const normalized = password.trim().toLowerCase();
  if (
    BLOCKED_PASSWORDS.has(normalized) ||
    normalized.includes(username.trim().toLowerCase())
  ) {
    return 'Choose a password that is not common or based on the username';
  }
  return null;
}

export function constantTimeSecretMatches(
  configuredToken: string | undefined,
  suppliedToken: string | undefined,
): boolean {
  const configured = configuredToken?.trim();
  const supplied = suppliedToken?.trim();
  if (!configured || !supplied) return false;
  const configuredBytes = Buffer.from(configured);
  const suppliedBytes = Buffer.from(supplied);
  return (
    configuredBytes.length === suppliedBytes.length &&
    crypto.timingSafeEqual(configuredBytes, suppliedBytes)
  );
}

function digestSecret(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Operator-only appointment ceremony. The returned invitation secret is
 * displayed once to the approved appointee by the registrar; only its digest
 * is persisted. The approval digest binds the appointment to the external
 * organizational decision without storing that decision or any FTI.
 */
export async function appointTenantAuthority(input: {
  tenantId: string;
  username: string;
  approvalReference: string;
  approvalDigest: string;
  appointedBy: string;
}): Promise<{ appointmentId: string; invitation: string; expiresAt: string }> {
  const expectedApprovalDigest = digestSecret(
    `${input.tenantId}:${input.username}:${input.approvalReference}`,
  );
  if (
    Buffer.byteLength(expectedApprovalDigest) !== Buffer.byteLength(input.approvalDigest) ||
    !crypto.timingSafeEqual(
      Buffer.from(expectedApprovalDigest),
      Buffer.from(input.approvalDigest),
    )
  ) {
    throw Object.assign(new Error('Approval evidence digest mismatch'), {
      statusCode: 400,
      code: 'APPROVAL_DIGEST_MISMATCH',
    });
  }
  return withInitialAdminDatabaseContext(input.tenantId, async (tenantDb) => {
    const existing = await tenantDb
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, input.tenantId), eq(users.role, 'admin'), eq(users.active, true)))
      .limit(1);
    if (existing.length > 0) {
      throw Object.assign(new Error('Tenant already has an active authority'), {
        statusCode: 409,
        code: 'AUTHORITY_ALREADY_ASSIGNED',
      });
    }
    const pending = await tenantDb
      .select({ id: vitaAuthorityAppointments.id })
      .from(vitaAuthorityAppointments)
      .where(
        and(
          eq(vitaAuthorityAppointments.tenantId, input.tenantId),
          eq(vitaAuthorityAppointments.status, 'issued'),
        ),
      )
      .limit(1);
    if (pending.length > 0) {
      throw Object.assign(new Error('Tenant authority appointment already pending'), {
        statusCode: 409,
        code: 'AUTHORITY_APPOINTMENT_PENDING',
      });
    }
    const appointmentId = nanoid();
    const invitation = `vita_inv_${crypto.randomBytes(32).toString('base64url')}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await tenantDb.insert(vitaAuthorityAppointments).values({
      id: appointmentId,
      tenantId: input.tenantId,
      username: input.username,
      approvalReference: input.approvalReference,
      approvalDigest: input.approvalDigest,
      appointedBy: input.appointedBy,
      status: 'issued',
      expiresAt,
    });
    await tenantDb.insert(vitaAuthorityInvitations).values({
      id: nanoid(),
      appointmentId,
      tenantId: input.tenantId,
      tokenDigest: digestSecret(invitation),
      expiresAt,
    });
    const audit = await recordRequiredAudit({
      tenantId: input.tenantId,
      action: 'VITA_AUTHORITY_APPOINTED',
      resourceType: 'authority_appointment',
      resourceId: appointmentId,
      outcome: 'success',
      details: {
        username: input.username,
        approvalReference: input.approvalReference,
        approvalDigest: input.approvalDigest,
        appointedBy: input.appointedBy,
        controls: ['NIST-AC-2', 'NIST-AC-5', 'IRS-1075-5.1'],
      },
      useExistingTransaction: true,
    });
    if (!audit) throw new Error('Authority appointment audit persistence failed');
    return { appointmentId, invitation, expiresAt: expiresAt.toISOString() };
  });
}

export async function activateAuthorityInvitation(input: {
  invitation: string;
  password: string;
}): Promise<{ id: string; username: string; role: 'admin'; tenantId: string }> {
  // Read the owner's minimum before any other work. A read failure stops the
  // activation, so a password is never checked against a lower fallback.
  const minimumLength = await getPasswordMinimumLength();
  const tokenDigest = digestSecret(input.invitation);
  // The invitation does not reveal its tenant. The operator-issued tenant
  // context is recovered through the non-FTI invitation index using the
  // authentication bootstrap connection, then all writes are tenant-scoped.
  const located = await withAuthenticationBootstrap(async (bootstrapDb) =>
    bootstrapDb
      .select({
        tenantId: vitaAuthorityInvitations.tenantId,
        invitationId: vitaAuthorityInvitations.id,
      })
      .from(vitaAuthorityInvitations)
      .where(eq(vitaAuthorityInvitations.tokenDigest, tokenDigest))
      .limit(1),
  );
  if (located.length === 0) {
    throw Object.assign(new Error('Invitation is invalid or expired'), {
      statusCode: 404,
      code: 'INVITATION_UNAVAILABLE',
    });
  }
  const tenantId = located[0].tenantId;
  const result = await withInitialAdminDatabaseContext(tenantId, async (tenantDb) => {
    const rows = await tenantDb
      .select({
        invitation: vitaAuthorityInvitations,
        appointment: vitaAuthorityAppointments,
      })
      .from(vitaAuthorityInvitations)
      .innerJoin(
        vitaAuthorityAppointments,
        eq(vitaAuthorityInvitations.appointmentId, vitaAuthorityAppointments.id),
      )
      .where(
        and(
          eq(vitaAuthorityInvitations.id, located[0].invitationId),
          isNull(vitaAuthorityInvitations.consumedAt),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (
      !row ||
      row.invitation.expiresAt <= new Date() ||
      row.invitation.attempts >= 5 ||
      row.appointment.status !== 'issued' ||
      row.appointment.expiresAt <= new Date()
    ) {
      throw Object.assign(new Error('Invitation is invalid or expired'), {
        statusCode: 404,
        code: 'INVITATION_UNAVAILABLE',
      });
    }
    const passwordError = validateInitialAdminPassword(
      input.password,
      row.appointment.username,
      minimumLength,
    );
    if (passwordError) {
      await tenantDb
        .update(vitaAuthorityInvitations)
        .set({ attempts: sql`${vitaAuthorityInvitations.attempts} + 1` })
        .where(eq(vitaAuthorityInvitations.id, row.invitation.id));
      return { ok: false as const, passwordError };
    }
    const existing = await tenantDb
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin'), eq(users.active, true)))
      .limit(1);
    if (existing.length > 0) {
      throw Object.assign(new Error('Tenant authority has already been activated'), {
        statusCode: 409,
        code: 'AUTHORITY_ALREADY_ASSIGNED',
      });
    }
    const id = nanoid();
    const passwordHash = await hashPassword(input.password);
    const created = await tenantDb
      .insert(users)
      .values({
        id,
        username: row.appointment.username,
        passwordHash,
        tenantId,
        role: 'admin',
        active: true,
        // Privileged access stays blocked until an approved phishing-resistant
        // authenticator is enrolled by the identity ceremony.
        mfaEnrolledAt: null,
      })
      .returning({ id: users.id, username: users.username, tenantId: users.tenantId });
    await tenantDb
      .update(vitaAuthorityInvitations)
      .set({ consumedAt: new Date() })
      .where(eq(vitaAuthorityInvitations.id, row.invitation.id));
    await tenantDb
      .update(vitaAuthorityAppointments)
      .set({ status: 'activated', activatedAt: new Date(), activatedUserId: id })
      .where(eq(vitaAuthorityAppointments.id, row.appointment.id));
    await recordRequiredAudit({
      tenantId,
      userId: id,
      action: 'VITA_AUTHORITY_ACTIVATED',
      resourceType: 'user',
      resourceId: id,
      outcome: 'success',
      details: {
        appointmentId: row.appointment.id,
        mfaRequired: true,
        controls: ['NIST-IA-2(1)', 'NIST-IA-2(6)', 'IRS-1075-5.3'],
      },
      useExistingTransaction: true,
    });
    return { ok: true as const, user: { ...created[0], role: 'admin' as const } };
  });
  if (!result.ok) {
    throw Object.assign(new Error(result.passwordError), {
      statusCode: 400,
      code: 'WEAK_PASSWORD',
    });
  }
  return result.user;
}

/**
 * WebAuthn relying-party settings. Every staff role signs in with a password
 * and then a WebAuthn passkey with user verification (@simplewebauthn/server
 * 13). The passkey is phishing-resistant; a password or app code alone is
 * never accepted as staff multifactor proof.
 */
function webauthnConfig() {
  const rpID = process.env.jawn_vita_efile_diy_webauthn_rp_id;
  const origin = process.env.jawn_vita_efile_diy_webauthn_origin;
  if (!rpID || !origin) {
    throw Object.assign(new Error('WebAuthn RP ID and origin must be configured'), {
      statusCode: 503,
      code: 'WEBAUTHN_NOT_CONFIGURED',
    });
  }
  return { rpID, origin };
}

export async function beginWebAuthnRegistration(userId: string, tenantId: string) {
  const { rpID } = webauthnConfig();
  return withTenantDatabaseContext(tenantId, async () => {
    const userRows = await db.select({ username: users.username }).from(users)
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), inArray(users.role, PASSKEY_ROLES))).limit(1);
    if (!userRows[0]) throw Object.assign(new Error('Staff user not found'), { statusCode: 404 });
    const existing = await db.select({ credentialId: vitaWebauthnCredentials.credentialId })
      .from(vitaWebauthnCredentials).where(and(eq(vitaWebauthnCredentials.userId, userId), eq(vitaWebauthnCredentials.tenantId, tenantId)));
    const options = await generateRegistrationOptions({
      rpName: 'VITA E-File', rpID, userName: userRows[0].username, userID: new TextEncoder().encode(userId),
      userDisplayName: userRows[0].username, timeout: 60_000, attestationType: 'none',
      excludeCredentials: existing.map((credential) => ({ id: credential.credentialId })),
      supportedAlgorithmIDs: [-7, -257],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await db.delete(vitaWebauthnChallenges).where(and(eq(vitaWebauthnChallenges.userId, userId), eq(vitaWebauthnChallenges.purpose, 'registration')));
    await db.insert(vitaWebauthnChallenges).values({
      id: nanoid(), userId, tenantId, challenge: options.challenge, purpose: 'registration',
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    return options;
  });
}

export async function completeWebAuthnRegistration(userId: string, tenantId: string, response: unknown) {
  const { rpID, origin } = webauthnConfig();
  return withTenantDatabaseContext(tenantId, async () => {
    const challenge = await db.select().from(vitaWebauthnChallenges).where(and(
      eq(vitaWebauthnChallenges.userId, userId), eq(vitaWebauthnChallenges.tenantId, tenantId),
      eq(vitaWebauthnChallenges.purpose, 'registration'),
    )).orderBy(sql`${vitaWebauthnChallenges.createdAt} DESC`).limit(1).for('update');
    if (!challenge[0] || challenge[0].expiresAt <= new Date()) throw Object.assign(new Error('WebAuthn registration challenge expired'), { statusCode: 403, code: 'WEBAUTHN_CHALLENGE_EXPIRED' });
    // The library throws on a bad challenge, origin or signature; that is a
    // failed ceremony (403), not a server fault.
    const verification = await verifyRegistrationResponse({
      response: response as any, expectedChallenge: challenge[0].challenge,
      expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
    }).catch(() => ({ verified: false, registrationInfo: undefined }));
    if (!verification.verified || !verification.registrationInfo) throw Object.assign(new Error('WebAuthn registration was not verified'), { statusCode: 403, code: 'WEBAUTHN_REGISTRATION_FAILED' });
    const info = verification.registrationInfo;
    await db.insert(vitaWebauthnCredentials).values({
      id: nanoid(), userId, tenantId, credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter, transports: info.credential.transports ?? null,
    });
    await db.update(users).set({ mfaEnrolledAt: new Date(), updatedAt: new Date() })
      .where(and(eq(users.id, userId), eq(users.tenantId, tenantId), inArray(users.role, PASSKEY_ROLES)));
    await db.delete(vitaWebauthnChallenges).where(eq(vitaWebauthnChallenges.id, challenge[0].id));
    await recordRequiredAudit({
      tenantId, userId, action: 'VITA_ADMIN_PASSKEY_ENROLLED', resourceType: 'user', resourceId: userId,
      details: { authenticator: 'webauthn-passkey', userVerification: 'required', controls: ['NIST-IA-2(6)', 'NIST-63B-AAL3', 'IRS-1075-5.3'] },
      useExistingTransaction: true,
    });
    return { verified: true };
  });
}

export async function beginWebAuthnAuthentication(userId: string, tenantId: string) {
  const { rpID } = webauthnConfig();
  return withTenantDatabaseContext(tenantId, async () => {
    const credentials = await db.select().from(vitaWebauthnCredentials)
      .where(and(eq(vitaWebauthnCredentials.userId, userId), eq(vitaWebauthnCredentials.tenantId, tenantId)));
    if (!credentials.length) throw Object.assign(new Error('Staff passkey is not enrolled'), { statusCode: 403, code: 'WEBAUTHN_REQUIRED' });
    const options = await generateAuthenticationOptions({
      rpID, timeout: 60_000, userVerification: 'required',
      allowCredentials: credentials.map((credential) => ({ id: credential.credentialId, transports: credential.transports as any })),
    });
    await db.delete(vitaWebauthnChallenges).where(and(eq(vitaWebauthnChallenges.userId, userId), eq(vitaWebauthnChallenges.purpose, 'authentication')));
    await db.insert(vitaWebauthnChallenges).values({
      id: nanoid(), userId, tenantId, challenge: options.challenge, purpose: 'authentication',
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    return options;
  });
}

export async function completeWebAuthnAuthentication(userId: string, tenantId: string, response: unknown) {
  const { rpID, origin } = webauthnConfig();
  return withTenantDatabaseContext(tenantId, async () => {
    const challenge = await db.select().from(vitaWebauthnChallenges).where(and(
      eq(vitaWebauthnChallenges.userId, userId), eq(vitaWebauthnChallenges.tenantId, tenantId),
      eq(vitaWebauthnChallenges.purpose, 'authentication'),
    )).orderBy(sql`${vitaWebauthnChallenges.createdAt} DESC`).limit(1).for('update');
    const credentialId = (response as { id?: string })?.id;
    const credential = credentialId ? (await db.select().from(vitaWebauthnCredentials).where(and(
      eq(vitaWebauthnCredentials.userId, userId), eq(vitaWebauthnCredentials.tenantId, tenantId),
      eq(vitaWebauthnCredentials.credentialId, credentialId),
    )).limit(1))[0] : undefined;
    if (!challenge[0] || challenge[0].expiresAt <= new Date() || !credential) throw Object.assign(new Error('WebAuthn authentication failed'), { statusCode: 403, code: 'WEBAUTHN_AUTHENTICATION_FAILED' });
    const verification = await verifyAuthenticationResponse({
      response: response as any, expectedChallenge: challenge[0].challenge, expectedOrigin: origin,
      expectedRPID: rpID, requireUserVerification: true,
      credential: {
        id: credential.credentialId,
        publicKey: new Uint8Array(Buffer.from(credential.publicKey, 'base64url')),
        counter: credential.counter, transports: credential.transports as any,
      },
    }).catch(() => ({ verified: false as const, authenticationInfo: { newCounter: credential.counter } }));
    if (!verification.verified) throw Object.assign(new Error('WebAuthn authentication failed'), { statusCode: 403, code: 'WEBAUTHN_AUTHENTICATION_FAILED' });
    await db.update(vitaWebauthnCredentials).set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(vitaWebauthnCredentials.id, credential.id));
    await db.delete(vitaWebauthnChallenges).where(eq(vitaWebauthnChallenges.id, challenge[0].id));
    await recordRequiredAudit({ tenantId, userId, action: 'VITA_ADMIN_PASSKEY_VERIFIED', resourceType: 'user', resourceId: userId, details: { authenticator: 'webauthn-passkey', userVerification: 'required' }, useExistingTransaction: true });
    return { verified: true };
  });
}

const MANAGED_ROLES = ['taxpayer', 'vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'] as const;
export type ManagedVitaRole = (typeof MANAGED_ROLES)[number];

export async function changeTenantUserAuthority(input: {
  tenantId: string;
  actorId: string;
  targetId: string;
  operation: 'grant' | 'revoke' | 'suspend' | 'restore';
  role?: ManagedVitaRole;
}) {
  return withTenantDatabaseContext(input.tenantId, async () => {
    const target = (await db.select().from(users).where(and(
      eq(users.id, input.targetId), eq(users.tenantId, input.tenantId),
    )).limit(1))[0];
    if (!target) throw Object.assign(new Error('User not found'), { statusCode: 404, code: 'USER_NOT_FOUND' });
    if (target.id === input.actorId && input.operation !== 'restore') {
      throw Object.assign(new Error('An administrator cannot revoke or suspend their own authority'), { statusCode: 409, code: 'SELF_AUTHORITY_CHANGE' });
    }
    if (target.role === 'admin' && (input.operation === 'revoke' || input.operation === 'suspend')) {
      const admins = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, input.tenantId), eq(users.role, 'admin'), eq(users.active, true),
      ));
      if (admins.length <= 1) throw Object.assign(new Error('Tenant must retain an active authority'), { statusCode: 409, code: 'LAST_AUTHORITY' });
    }
    const nextRole = input.operation === 'grant' ? input.role : input.operation === 'revoke' ? 'taxpayer' : target.role;
    if (input.operation === 'grant' && !input.role) throw Object.assign(new Error('Role is required'), { statusCode: 400, code: 'ROLE_REQUIRED' });
    const updated = (await db.update(users).set({
      role: nextRole, active: input.operation === 'suspend' ? false : input.operation === 'restore' ? true : target.active,
      sessionVersion: sql`${users.sessionVersion} + 1`, updatedAt: new Date(),
    }).where(and(eq(users.id, target.id), eq(users.tenantId, input.tenantId))).returning({ id: users.id, role: users.role, active: users.active }))[0];
    await recordRequiredAudit({
      tenantId: input.tenantId, userId: input.actorId, action: `VITA_AUTHORITY_${input.operation.toUpperCase()}`,
      resourceType: 'user', resourceId: target.id, details: { previousRole: target.role, role: updated.role, active: updated.active,
        controls: ['NIST-AC-2', 'NIST-AC-5', 'NIST-AC-6', 'IRS-1075-5.1'] }, useExistingTransaction: true,
    });
    return updated;
  });
}

function resolveSessionSecret(): string {
  const secret =
    process.env.jawn_vita_efile_diy_session_secret ||
    process.env.SESSION_SECRET;
  if (secret) return secret;
  throw new Error(
    'jawn_vita_efile_diy_session_secret (or SESSION_SECRET) must be configured. Refusing to start with an ephemeral session secret.',
  );
}

export function buildSessionMiddleware(
  options: { secureCookie?: boolean } = {},
): RequestHandler {
  const secret = resolveSessionSecret();
  if (!isDatabaseConfigured()) {
    throw new Error(
      'VITA PostgreSQL host, port, runtime role, and password must be configured. Refusing to use an in-memory session store.',
    );
  }

  const require = createRequire(import.meta.url);
  const connectPgSimple = require('connect-pg-simple');
  const PgStore = connectPgSimple(session);
  const store = new PgStore({
    pool: pool as unknown as never,
    schemaName: 'jawn_vita_efile_diy',
    tableName: 'session',
    createTableIfMissing: false,
  });

  activeSessionCookieSecure = options.secureCookie ?? true;

  return session({
    name: 'vita.sid',
    secret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: activeSessionCookieSecure,
      maxAge: 8 * 60 * 60 * 1000,
    },
  });
}

/** Populate req.user from the session (if any). */
export const attachUser: RequestHandler = async (req, _res, next) => {
  try {
    if (
      req.session?.userId &&
      req.session.productId === VITA_PRODUCT_ID
    ) {
      const user = await storage.getAuthenticationUserById(req.session.userId);
      if (
        user &&
        user.active &&
        req.session.userSessionVersion === user.sessionVersion &&
        user.tenantId?.trim() &&
        // A staff session counts only after a verified passkey. Sessions made
        // before staff passkeys were required carry no mfaVerified flag.
        (!roleRequiresPasskey(user.role) || req.session.mfaVerified === true)
      ) {
        req.session.userSessionVersion = user.sessionVersion;
        req.user = {
          id: user.id,
          username: user.username,
          role: user.role,
          tenantId: user.tenantId,
          productId: VITA_PRODUCT_ID,
        };
      } else if (user && !user.tenantId?.trim()) {
        log.error('Refusing session for account without a VITA tenant', {
          userId: user.id,
        });
      }
    }
  } catch (err) {
    log.error('attachUser failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  next();
};

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (rejectWrongProductBinding(req, res)) return;
  if (!req.user) {
    res.status(401).json({
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    });
    return;
  }
  next();
}

/**
 * Issue a new session id before a privilege change (password step, passkey
 * step, invitation activation) so an id planted before sign-in is useless
 * (OWASP Session Management Cheat Sheet, "Renew the Session ID After Any
 * Privilege Level Change"; express-session req.session.regenerate).
 */
export function regenerateSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
}

/** POST /api/auth/login */
export async function loginHandler(req: Request, res: Response): Promise<void> {
  const parsed = loginBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: {
        code: 'INVALID_INPUT',
        message: 'username and password required',
      },
    });
    return;
  }
  const { username, password } = parsed.data;

  const user = await storage.getAuthenticationUserByUsername(username);
  const hashToCheck = user && user.active ? user.passwordHash : await getDummyPasswordHash();
  const passwordMatches = await verifyPassword(password, hashToCheck);
  const ok = Boolean(user && user.active && passwordMatches);
  if (!user || !ok) {
    if (user?.tenantId?.trim()) {
      const tenantId = requireProductTenantId(user.tenantId);
      await withTenantDatabaseContext(tenantId, () =>
        recordRequiredAudit({
          tenantId,
          action: 'VITA_LOGIN_FAILED',
          resourceType: 'user',
          outcome: 'denied',
          details: { usernameProvided: true },
          useExistingTransaction: true,
        }),
      );
    } else {
      // An unknown username has no trustworthy tenant to audit into. Do not
      // invent one; emit a tenantless operational security event instead.
      log.warn('VITA_LOGIN_FAILED_WITHOUT_TENANT', {
        usernameProvided: Boolean(username),
      });
    }
    res.status(401).json({
      error: {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid username or password',
      },
    });
    return;
  }

  const tenantId = requireProductTenantId(user.tenantId);
  if (user.role === 'admin' && !user.mfaEnrolledAt) {
    // An administrator's first passkey is bound only at invitation
    // activation, never after a password alone.
    res.status(403).json({
      error: {
        code: 'MFA_ENROLLMENT_REQUIRED',
        message: 'Phishing-resistant MFA enrollment is required before administrative access',
      },
    });
    return;
  }
  if (roleRequiresPasskey(user.role)) {
    // The password step never signs staff in. It opens a short pending step
    // that only the WebAuthn routes accept.
    await regenerateSession(req);
    req.session.productId = VITA_PRODUCT_ID;
    req.session.mfaVerified = false;
    req.session.pendingMfaUserId = user.id;
    req.session.pendingMfaExpiresAt = Date.now() + PENDING_MFA_TTL_MS;
    if (!user.mfaEnrolledAt) {
      res.status(401).json({
        error: {
          code: 'MFA_ENROLLMENT_REQUIRED',
          message: 'Set up a passkey to finish signing in.',
        },
        mfaEnrollmentRequired: true,
      });
      return;
    }
    res.status(401).json({
      error: {
        code: 'MFA_REQUIRED',
        message: 'Sign in with your passkey to finish signing in.',
      },
      mfaRequired: true,
    });
    return;
  }

  await withTenantDatabaseContext(tenantId, () =>
    recordRequiredAudit({
      tenantId,
      userId: user.id,
      action: 'VITA_LOGIN',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'success',
      useExistingTransaction: true,
    }),
  );
  await regenerateSession(req);
  req.session.userId = user.id;
  req.session.userSessionVersion = user.sessionVersion;
  req.session.productId = VITA_PRODUCT_ID;
  res.json({
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      tenantId: user.tenantId,
    },
  });
}

/** POST /api/auth/logout */
export async function logoutHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = req.user!.id;
  const tenantId = requireProductTenantId(req.tenant?.tenantId);
  await new Promise<void>((resolve, reject) => {
    req.session.destroy((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  await recordRequiredAudit({
    tenantId,
    userId,
    action: 'VITA_LOGOUT',
    resourceType: 'user',
    resourceId: userId,
    useExistingTransaction: true,
  });
  res.clearCookie('vita.sid', {
    httpOnly: true,
    sameSite: 'lax',
    secure: activeSessionCookieSecure,
  });
  res.json({ ok: true });
}

/** GET /api/auth/me */
export function meHandler(req: Request, res: Response): void {
  if (!req.user) {
    res
      .status(401)
      .json({ error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } });
    return;
  }
  res.json({ user: req.user });
}
