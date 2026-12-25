import {describe, expect, it, vi} from 'vitest';
import {
  PasswordPolicyAuditError,
  PasswordPolicyError,
  createPasswordPolicyService,
  type PasswordPolicyActor,
  type PasswordPolicyDeps,
} from '../../server/identity/passwordPolicy.service';

const OWNER_ID = 'owner-1';
const OWNER_ACTOR: PasswordPolicyActor = {
  userId: OWNER_ID,
  tenantId: 'tenant-a',
  username: 'owner',
};
const OTHER_ACTOR: PasswordPolicyActor = {
  userId: 'admin-2',
  tenantId: 'tenant-a',
  username: 'second-admin',
};

/** In-memory storage that mirrors the real one: value, owner and audit trail. */
function fakeDeps(initial?: unknown, owner: string | null = OWNER_ID) {
  const state = {stored: initial, audits: [] as unknown[]};
  const deps: PasswordPolicyDeps = {
    readStoredValue: vi.fn(async () => state.stored),
    getPlatformOwner: vi.fn(async () =>
      owner ? {id: owner, tenantId: 'tenant-a'} : null,
    ),
    saveWithAudit: vi.fn(async (newValue, actor) => {
      const previousValue = typeof state.stored === 'number' ? state.stored : 8;
      state.stored = newValue;
      state.audits.push({
        oldValue: previousValue,
        newValue,
        changedBy: actor.userId,
      });
      return {previousValue};
    }),
  };
  return {deps, state};
}

describe('password policy service: reading', () => {
  it('returns the default 8 when no value is stored', async () => {
    const {deps} = fakeDeps(undefined);
    const service = createPasswordPolicyService(deps);
    expect(await service.getPasswordMinimumLength()).toBe(8);
  });

  it('returns the stored value', async () => {
    const service = createPasswordPolicyService(fakeDeps(12).deps);
    expect(await service.getPasswordMinimumLength()).toBe(12);
  });

  it('never returns less than the floor of 6, even for a damaged row', async () => {
    const service = createPasswordPolicyService(fakeDeps(2).deps);
    expect(await service.getPasswordMinimumLength()).toBe(6);
  });

  it('never returns more than the ceiling of 64', async () => {
    const service = createPasswordPolicyService(fakeDeps(900).deps);
    expect(await service.getPasswordMinimumLength()).toBe(64);
  });

  it('fails closed: a read error is thrown, never turned into a default', async () => {
    const {deps} = fakeDeps(undefined);
    deps.readStoredValue = vi.fn(async () => {
      throw new Error('database unavailable');
    });
    const service = createPasswordPolicyService(deps);
    await expect(service.getPasswordMinimumLength()).rejects.toThrow(
      'database unavailable',
    );
  });

  it('reports the rule numbers for form hints', async () => {
    const service = createPasswordPolicyService(fakeDeps(10).deps);
    expect(await service.getPasswordPolicy()).toEqual({
      minimumLength: 10,
      maximumLength: 128,
      defaultMinimumLength: 8,
      hardFloor: 6,
      ceiling: 64,
    });
  });
});

describe('password policy service: owner only', () => {
  it('names the owner as the only account that may edit', async () => {
    const service = createPasswordPolicyService(fakeDeps().deps);
    expect(await service.isPlatformOwner(OWNER_ID)).toBe(true);
    expect(await service.isPlatformOwner('admin-2')).toBe(false);
  });

  it('rejects a second admin and saves nothing', async () => {
    const {deps, state} = fakeDeps(8);
    const service = createPasswordPolicyService(deps);
    await expect(
      service.setPasswordMinimumLength({value: 10, actor: OTHER_ACTOR}),
    ).rejects.toMatchObject({code: 'NOT_PLATFORM_OWNER'});
    expect(deps.saveWithAudit).not.toHaveBeenCalled();
    expect(state.stored).toBe(8);
  });

  it('rejects everyone when no owner exists', async () => {
    const {deps} = fakeDeps(8, null);
    const service = createPasswordPolicyService(deps);
    await expect(
      service.setPasswordMinimumLength({value: 10, actor: OWNER_ACTOR}),
    ).rejects.toMatchObject({code: 'NOT_PLATFORM_OWNER'});
    expect(deps.saveWithAudit).not.toHaveBeenCalled();
  });
});

describe('password policy service: range', () => {
  it.each([5, 0, -1, 65, 1000, 8.5, '10', null, undefined, NaN])(
    'rejects %s without checking the owner or saving',
    async value => {
      const {deps} = fakeDeps(8);
      const service = createPasswordPolicyService(deps);
      await expect(
        service.setPasswordMinimumLength({value, actor: OWNER_ACTOR}),
      ).rejects.toMatchObject({code: 'INVALID_VALUE'});
      expect(deps.saveWithAudit).not.toHaveBeenCalled();
    },
  );

  it.each([6, 8, 15, 64])('accepts %i', async value => {
    const {deps, state} = fakeDeps(8);
    const service = createPasswordPolicyService(deps);
    const result = await service.setPasswordMinimumLength({
      value,
      actor: OWNER_ACTOR,
    });
    expect(result.newValue).toBe(value);
    expect(state.stored).toBe(value);
  });
});

describe('password policy service: saving', () => {
  it('records old value, new value and who changed it', async () => {
    const {deps, state} = fakeDeps(8);
    const service = createPasswordPolicyService(deps);
    const result = await service.setPasswordMinimumLength({
      value: 12,
      actor: OWNER_ACTOR,
    });
    expect(result).toEqual({previousValue: 8, newValue: 12, changed: true});
    expect(deps.saveWithAudit).toHaveBeenCalledWith(12, OWNER_ACTOR);
    expect(state.audits).toEqual([
      {oldValue: 8, newValue: 12, changedBy: OWNER_ID},
    ]);
  });

  it('reports an unchanged value as changed: false', async () => {
    const service = createPasswordPolicyService(fakeDeps(8).deps);
    const result = await service.setPasswordMinimumLength({
      value: 8,
      actor: OWNER_ACTOR,
    });
    expect(result.changed).toBe(false);
  });

  it('turns an audit failure into AUDIT_FAILED', async () => {
    const {deps} = fakeDeps(8);
    deps.saveWithAudit = vi.fn(async () => {
      throw new PasswordPolicyAuditError(new Error('audit chain unavailable'));
    });
    const service = createPasswordPolicyService(deps);
    const failure = await service
      .setPasswordMinimumLength({value: 12, actor: OWNER_ACTOR})
      .catch(error => error);
    expect(failure).toBeInstanceOf(PasswordPolicyError);
    expect(failure.code).toBe('AUDIT_FAILED');
  });

  it('passes any other storage error through unchanged', async () => {
    const {deps} = fakeDeps(8);
    deps.saveWithAudit = vi.fn(async () => {
      throw new Error('connection reset');
    });
    const service = createPasswordPolicyService(deps);
    await expect(
      service.setPasswordMinimumLength({value: 12, actor: OWNER_ACTOR}),
    ).rejects.toThrow('connection reset');
  });
});
