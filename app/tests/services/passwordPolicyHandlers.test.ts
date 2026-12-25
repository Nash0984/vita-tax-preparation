import type {Request, Response} from 'express';
import {describe, expect, it, vi} from 'vitest';
import {createPasswordPolicyHandlers} from '../../server/identity/passwordPolicy.handlers';
import {PasswordPolicyError} from '../../server/identity/passwordPolicy.service';

const POLICY = {
  minimumLength: 8,
  maximumLength: 128,
  defaultMinimumLength: 8,
  hardFloor: 6,
  ceiling: 64,
};

function fakeService(overrides: Record<string, unknown> = {}) {
  return {
    getPasswordPolicy: vi.fn(async () => POLICY),
    isPlatformOwner: vi.fn(async (userId: string) => userId === 'owner-1'),
    setPasswordMinimumLength: vi.fn(async () => ({
      previousValue: 8,
      newValue: 12,
      changed: true,
    })),
    ...overrides,
  };
}

function fakeResponse() {
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      response.statusCode = code;
      return response;
    },
    set(name: string, value: string) {
      response.headers[name] = value;
      return response;
    },
    json(payload: unknown) {
      response.body = payload;
      return response;
    },
  };
  return response;
}

function requestFor(
  user: {id: string; tenantId: string; username?: string} | null,
  body?: unknown,
): Request {
  return {user, body} as unknown as Request;
}

async function call(
  handler: (req: Request, res: Response) => Promise<void>,
  req: Request,
) {
  const res = fakeResponse();
  await handler(req, res as unknown as Response);
  return res;
}

const OWNER = {id: 'owner-1', tenantId: 'tenant-a', username: 'owner'};
const OTHER_ADMIN = {id: 'admin-2', tenantId: 'tenant-a', username: 'other'};

describe('password policy handlers', () => {
  it('GET returns the rule numbers and forbids caching', async () => {
    const handlers = createPasswordPolicyHandlers(fakeService());
    const res = await call(handlers.getPolicy, requestFor(null));
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(POLICY);
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('managed GET tells the owner canEdit: true and another admin false', async () => {
    const handlers = createPasswordPolicyHandlers(fakeService());
    const ownerRes = await call(handlers.getManagedPolicy, requestFor(OWNER));
    const otherRes = await call(
      handlers.getManagedPolicy,
      requestFor(OTHER_ADMIN),
    );
    expect(ownerRes.body).toEqual({...POLICY, canEdit: true});
    expect(otherRes.body).toEqual({...POLICY, canEdit: false});
  });

  it('PUT refuses a second admin with 403 and never calls the service to save', async () => {
    const service = fakeService();
    const handlers = createPasswordPolicyHandlers(service);
    const res = await call(
      handlers.putMinimumLength,
      requestFor(OTHER_ADMIN, {minimumLength: 10}),
    );
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_PLATFORM_OWNER',
        message:
          'Only the platform owner can change the minimum password length',
      },
    });
    expect(service.setPasswordMinimumLength).not.toHaveBeenCalled();
  });

  it('PUT refuses a request with no signed-in user', async () => {
    const service = fakeService();
    const handlers = createPasswordPolicyHandlers(service);
    const res = await call(
      handlers.putMinimumLength,
      requestFor(null, {minimumLength: 10}),
    );
    expect(res.statusCode).toBe(403);
    expect(service.setPasswordMinimumLength).not.toHaveBeenCalled();
  });

  it('PUT passes the owner, tenant and value to the service and returns the new policy', async () => {
    const service = fakeService();
    const handlers = createPasswordPolicyHandlers(service);
    const res = await call(
      handlers.putMinimumLength,
      requestFor(OWNER, {minimumLength: 12}),
    );
    expect(service.setPasswordMinimumLength).toHaveBeenCalledWith({
      value: 12,
      actor: {userId: 'owner-1', tenantId: 'tenant-a', username: 'owner'},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      ...POLICY,
      previousValue: 8,
      newValue: 12,
      changed: true,
    });
  });

  it.each([
    ['INVALID_VALUE', 400],
    ['NOT_PLATFORM_OWNER', 403],
    ['AUDIT_FAILED', 503],
  ] as const)('PUT maps %s to status %i', async (code, status) => {
    const service = fakeService({
      setPasswordMinimumLength: vi.fn(async () => {
        throw new PasswordPolicyError('refused', code);
      }),
    });
    const handlers = createPasswordPolicyHandlers(service);
    const res = await call(
      handlers.putMinimumLength,
      requestFor(OWNER, {minimumLength: 3}),
    );
    expect(res.statusCode).toBe(status);
    expect(res.body).toEqual({error: {code, message: 'refused'}});
  });

  it('PUT rethrows an unexpected error for the error middleware', async () => {
    const service = fakeService({
      setPasswordMinimumLength: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const handlers = createPasswordPolicyHandlers(service);
    await expect(
      call(handlers.putMinimumLength, requestFor(OWNER, {minimumLength: 12})),
    ).rejects.toThrow('boom');
  });
});
