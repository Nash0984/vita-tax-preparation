/**
 * Password policy service.
 *
 * Holds the one owner-editable password rule: the minimum length. The value
 * lives in product_settings (key "password_minimum_length"), one product-wide
 * row, because a password rule is not tenant data.
 *
 * - Every server-side password check reads the value through
 *   getPasswordMinimumLength(). No row means the default of 8. A read failure
 *   throws, so a check never falls back to a lower value.
 * - A change applies to new and changed passwords only. Stored hashes are never
 *   inspected, so no existing user is locked out.
 * - Only the platform owner can change it. The owner is the earliest-created
 *   active admin user across all tenants.
 * - Each change writes an audit entry with the old value, the new value and the
 *   account that made it. The value and the entry share one transaction, so
 *   if the audit write fails the change is not saved.
 */
import {eq, sql} from 'drizzle-orm';
import {productSettings, users} from '@shared/schema';
import {recordRequiredAudit} from '../compliance/audit';
import {
  withAuthenticationBootstrap,
  withProductSettingsContext,
} from '../platform/db';
import {
  PASSWORD_MAXIMUM_LENGTH,
  PASSWORD_MINIMUM_LENGTH_CEILING,
  PASSWORD_MINIMUM_LENGTH_DEFAULT,
  PASSWORD_MINIMUM_LENGTH_FLOOR,
  PASSWORD_MINIMUM_LENGTH_KEY,
  isValidPasswordMinimumLength,
  normalizePasswordMinimumLength,
} from './passwordPolicy.constants';

export interface PasswordPolicy {
  minimumLength: number;
  maximumLength: number;
  defaultMinimumLength: number;
  hardFloor: number;
  ceiling: number;
}

export class PasswordPolicyError extends Error {
  constructor(
    message: string,
    readonly code: 'INVALID_VALUE' | 'NOT_PLATFORM_OWNER' | 'AUDIT_FAILED',
  ) {
    super(message);
    this.name = 'PasswordPolicyError';
  }
}

/** Thrown by storage when the audit entry could not be persisted. */
export class PasswordPolicyAuditError extends Error {
  constructor(readonly cause: unknown) {
    super('Password policy audit entry could not be persisted');
    this.name = 'PasswordPolicyAuditError';
  }
}

export interface PasswordPolicyOwner {
  id: string;
  tenantId: string;
}

export interface PasswordPolicyActor {
  userId: string;
  tenantId: string;
  username?: string | null;
}

/** Storage and owner lookup. Tests replace these with fakes. */
export interface PasswordPolicyDeps {
  /** Raw stored value, or undefined when no row exists. */
  readStoredValue(): Promise<unknown | undefined>;
  /** The platform owner, or null when no active admin exists. */
  getPlatformOwner(): Promise<PasswordPolicyOwner | null>;
  /**
   * Saves the value and its audit entry in one transaction and returns the
   * value that was stored before. Must throw PasswordPolicyAuditError, and
   * leave the stored value unchanged, when the audit entry fails.
   */
  saveWithAudit(
    newValue: number,
    actor: PasswordPolicyActor,
  ): Promise<{previousValue: number}>;
}

/** Same key for every writer, so two first saves cannot both insert. */
const SETTING_LOCK_NAME = 'jawn_vita_efile_diy.password_minimum_length';

const databaseDeps: PasswordPolicyDeps = {
  async readStoredValue() {
    return withProductSettingsContext(async database => {
      const [row] = await database
        .select({value: productSettings.settingValue})
        .from(productSettings)
        .where(eq(productSettings.settingKey, PASSWORD_MINIMUM_LENGTH_KEY))
        .limit(1);
      return row ? row.value : undefined;
    });
  },

  /**
   * The owner is the earliest-created active admin user. The lookup spans
   * tenants, so it uses the authentication bootstrap context, which can read
   * the users table and nothing else.
   */
  async getPlatformOwner() {
    return withAuthenticationBootstrap(async database => {
      const [row] = await database
        .select({id: users.id, tenantId: users.tenantId})
        .from(users)
        .where(sql`${users.role} = 'admin' AND ${users.active} = true`)
        .orderBy(users.createdAt, users.id)
        .limit(1);
      return row ?? null;
    });
  },

  async saveWithAudit(newValue, actor) {
    return withProductSettingsContext(
      async database => {
        await database.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${SETTING_LOCK_NAME}, 0))`,
        );
        const [existing] = await database
          .select({value: productSettings.settingValue})
          .from(productSettings)
          .where(eq(productSettings.settingKey, PASSWORD_MINIMUM_LENGTH_KEY))
          .limit(1);
        const previousValue = existing
          ? normalizePasswordMinimumLength(existing.value)
          : PASSWORD_MINIMUM_LENGTH_DEFAULT;

        await database
          .insert(productSettings)
          .values({
            settingKey: PASSWORD_MINIMUM_LENGTH_KEY,
            settingValue: newValue,
            updatedBy: actor.userId,
          })
          .onConflictDoUpdate({
            target: productSettings.settingKey,
            set: {
              settingValue: newValue,
              updatedBy: actor.userId,
              updatedAt: new Date(),
            },
          });

        try {
          await recordRequiredAudit({
            tenantId: actor.tenantId,
            userId: actor.userId,
            action: 'VITA_PASSWORD_MINIMUM_LENGTH_CHANGED',
            resourceType: 'product_setting',
            resourceId: PASSWORD_MINIMUM_LENGTH_KEY,
            outcome: 'success',
            details: {
              setting: PASSWORD_MINIMUM_LENGTH_KEY,
              oldValue: previousValue,
              newValue,
              changedBy: actor.userId,
              changedByUsername: actor.username ?? null,
              appliesTo: 'new and changed passwords only',
            },
            useExistingTransaction: true,
          });
        } catch (auditError) {
          throw new PasswordPolicyAuditError(auditError);
        }
        return {previousValue};
      },
      {tenantId: actor.tenantId},
    );
  },
};

export interface SetPasswordMinimumLengthInput {
  value: unknown;
  actor: PasswordPolicyActor;
}

export interface SetPasswordMinimumLengthResult {
  previousValue: number;
  newValue: number;
  changed: boolean;
}

export function createPasswordPolicyService(deps: PasswordPolicyDeps) {
  /**
   * Current minimum password length. Call this at every password check.
   * A read failure throws, so a check never silently falls back to a lower value.
   */
  async function getPasswordMinimumLength(): Promise<number> {
    const stored = await deps.readStoredValue();
    return stored === undefined
      ? PASSWORD_MINIMUM_LENGTH_DEFAULT
      : normalizePasswordMinimumLength(stored);
  }

  async function getPasswordPolicy(): Promise<PasswordPolicy> {
    return {
      minimumLength: await getPasswordMinimumLength(),
      maximumLength: PASSWORD_MAXIMUM_LENGTH,
      defaultMinimumLength: PASSWORD_MINIMUM_LENGTH_DEFAULT,
      hardFloor: PASSWORD_MINIMUM_LENGTH_FLOOR,
      ceiling: PASSWORD_MINIMUM_LENGTH_CEILING,
    };
  }

  async function isPlatformOwner(userId: string): Promise<boolean> {
    const owner = await deps.getPlatformOwner();
    return owner !== null && owner.id === userId;
  }

  /**
   * Saves a new minimum. The route checks the owner first; this checks again,
   * so a route mistake cannot skip the rule.
   */
  async function setPasswordMinimumLength(
    input: SetPasswordMinimumLengthInput,
  ): Promise<SetPasswordMinimumLengthResult> {
    if (!isValidPasswordMinimumLength(input.value)) {
      throw new PasswordPolicyError(
        `Minimum password length must be a whole number from ${PASSWORD_MINIMUM_LENGTH_FLOOR} to ${PASSWORD_MINIMUM_LENGTH_CEILING}`,
        'INVALID_VALUE',
      );
    }
    if (!(await isPlatformOwner(input.actor.userId))) {
      throw new PasswordPolicyError(
        'Only the platform owner can change the minimum password length',
        'NOT_PLATFORM_OWNER',
      );
    }

    const newValue = input.value;
    try {
      const {previousValue} = await deps.saveWithAudit(newValue, input.actor);
      return {previousValue, newValue, changed: previousValue !== newValue};
    } catch (error) {
      if (error instanceof PasswordPolicyAuditError) {
        throw new PasswordPolicyError(
          'The change was not saved because the audit record could not be written',
          'AUDIT_FAILED',
        );
      }
      throw error;
    }
  }

  return {
    getPasswordMinimumLength,
    getPasswordPolicy,
    isPlatformOwner,
    setPasswordMinimumLength,
  };
}

const passwordPolicyService = createPasswordPolicyService(databaseDeps);

export const {
  getPasswordMinimumLength,
  getPasswordPolicy,
  isPlatformOwner,
  setPasswordMinimumLength,
} = passwordPolicyService;
