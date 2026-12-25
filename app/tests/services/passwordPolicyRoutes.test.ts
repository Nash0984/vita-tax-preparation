import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const routes = readFileSync(
  new URL('../../server/identity/auth.routes.ts', import.meta.url),
  'utf8',
);

/** Source text of one router.<method>('<path>', ...) registration. */
function registration(method: 'get' | 'put', path: string): string {
  const start = routes.indexOf(
    `router.${method}(`,
    routes.indexOf(`'${path}'`) - 20,
  );
  expect(
    start,
    `${method.toUpperCase()} ${path} is registered`,
  ).toBeGreaterThan(-1);
  const end = routes.indexOf('\nrouter.', start + 1);
  return routes.slice(start, end === -1 ? undefined : end);
}

describe('password policy route guards', () => {
  it('leaves the rule numbers public for sign-up hints', () => {
    const route = registration('get', '/password-policy');
    expect(route).not.toContain('requireAuth');
    expect(route).not.toContain('requireRole');
  });

  it('puts the managed read behind sign-in and the admin passkey role', () => {
    const route = registration('get', '/password-policy/manage');
    expect(route.indexOf('requireAuth')).toBeGreaterThan(-1);
    expect(route.indexOf("requireRole('admin')")).toBeGreaterThan(
      route.indexOf('requireAuth'),
    );
  });

  it('puts the change behind sign-in and the admin passkey role, in that order', () => {
    const route = registration('put', '/password-policy');
    expect(route.indexOf('requireAuth')).toBeGreaterThan(-1);
    expect(route.indexOf("requireRole('admin')")).toBeGreaterThan(
      route.indexOf('requireAuth'),
    );
  });

  it('no longer fixes the minimum in the activation request schema', () => {
    expect(routes).not.toContain('PASSWORD_MINIMUM_LENGTH');
    expect(routes).toContain('z.string().min(1).max(PASSWORD_MAXIMUM_LENGTH)');
  });
});
