/**
 * Accounts for volunteers and taxpayers. An administrator issues a one-time
 * invitation, hands it to the person, and the person chooses their own password.
 * Staff roles then add a passkey at first sign-in. Administrators are never
 * invited this way: they are appointed by the registrar ceremony in auth.ts.
 */
import crypto from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { users, vitaAccountInvitations } from '@shared/schema';
import { recordRequiredAudit } from '../compliance/audit';
import {
  db,
  withAuthenticationBootstrap,
  withInitialAdminDatabaseContext,
  withTenantDatabaseContext,
} from '../platform/db';
import { hashPassword, validateInitialAdminPassword, type ManagedVitaRole } from './auth';
import { getPasswordMinimumLength } from './passwordPolicy.service';
import { roleRequiresPasskey } from './rbac';

const LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;

const digest = (token: string) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');
const problem = (statusCode: number, code: string, message: string) =>
  Object.assign(new Error(message), { statusCode, code });
const unavailable = () => problem(404, 'INVITATION_UNAVAILABLE', 'Invitation is invalid or expired');
const taken = () => problem(409, 'USERNAME_TAKEN', 'That username is already in use');

/** Usernames are unique across organizations, so the check reads through the bootstrap policy. */
async function usernameExists(username: string): Promise<boolean> {
  const found = await withAuthenticationBootstrap(database =>
    database.select({ id: users.id }).from(users).where(eq(users.username, username)).limit(1),
  );
  return found.length > 0;
}

export async function createAccountInvitation(input: {
  tenantId: string;
  actorId: string;
  username: string;
  role: ManagedVitaRole;
}): Promise<{ invitation: string; expiresAt: string }> {
  if (await usernameExists(input.username)) throw taken();
  const invitation = `vita_acct_${crypto.randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + LIFETIME_MS);
  await withTenantDatabaseContext(input.tenantId, async () => {
    // A newer invitation replaces an unused one, so a lost token can be reissued.
    await db.update(vitaAccountInvitations).set({ consumedAt: new Date() }).where(and(
      eq(vitaAccountInvitations.tenantId, input.tenantId),
      eq(vitaAccountInvitations.username, input.username),
      isNull(vitaAccountInvitations.consumedAt),
    ));
    const id = nanoid();
    await db.insert(vitaAccountInvitations).values({
      id,
      tenantId: input.tenantId,
      username: input.username,
      role: input.role,
      tokenDigest: digest(invitation),
      expiresAt,
      invitedBy: input.actorId,
    });
    await recordRequiredAudit({
      tenantId: input.tenantId,
      userId: input.actorId,
      action: 'VITA_ACCOUNT_INVITED',
      resourceType: 'account_invitation',
      resourceId: id,
      details: { username: input.username, role: input.role, controls: ['NIST-AC-2'] },
      useExistingTransaction: true,
    });
  });
  return { invitation, expiresAt: expiresAt.toISOString() };
}

export async function activateAccountInvitation(input: {
  invitation: string;
  password: string;
}): Promise<{ user: { id: string; username: string; role: string; tenantId: string }; passkeyRequired: boolean }> {
  // Read the owner's minimum first, so no password is checked against a lower fallback.
  const minimumLength = await getPasswordMinimumLength();
  const located = await withAuthenticationBootstrap(database =>
    database
      .select({ id: vitaAccountInvitations.id, tenantId: vitaAccountInvitations.tenantId })
      .from(vitaAccountInvitations)
      .where(eq(vitaAccountInvitations.tokenDigest, digest(input.invitation)))
      .limit(1),
  );
  if (located.length === 0) throw unavailable();
  const { id: invitationId, tenantId } = located[0];

  const result = await withInitialAdminDatabaseContext(tenantId, async tenantDb => {
    const [row] = await tenantDb.select().from(vitaAccountInvitations).where(and(
      eq(vitaAccountInvitations.id, invitationId),
      isNull(vitaAccountInvitations.consumedAt),
    )).limit(1);
    if (!row || row.expiresAt <= new Date() || row.attempts >= MAX_ATTEMPTS) throw unavailable();
    const passwordError = validateInitialAdminPassword(input.password, row.username, minimumLength);
    if (passwordError) {
      // Returned, not thrown, so the attempt count commits.
      await tenantDb.update(vitaAccountInvitations)
        .set({ attempts: sql`${vitaAccountInvitations.attempts} + 1` })
        .where(eq(vitaAccountInvitations.id, row.id));
      return { passwordError };
    }
    const [existing] = await tenantDb.select({ id: users.id }).from(users)
      .where(eq(users.username, row.username)).limit(1);
    if (existing) throw taken();
    const user = { id: nanoid(), username: row.username, role: row.role, tenantId };
    await tenantDb.insert(users).values({
      ...user,
      passwordHash: await hashPassword(input.password),
      active: true,
      mfaEnrolledAt: null,
    });
    await tenantDb.update(vitaAccountInvitations)
      .set({ consumedAt: new Date() })
      .where(eq(vitaAccountInvitations.id, row.id));
    await recordRequiredAudit({
      tenantId,
      userId: user.id,
      action: 'VITA_ACCOUNT_ACTIVATED',
      resourceType: 'user',
      resourceId: user.id,
      details: { role: user.role, invitedBy: row.invitedBy, controls: ['NIST-IA-2'] },
      useExistingTransaction: true,
    });
    return { user };
  });
  if ('passwordError' in result) throw problem(400, 'WEAK_PASSWORD', result.passwordError!);
  return { user: result.user, passkeyRequired: roleRequiresPasskey(result.user.role) };
}
