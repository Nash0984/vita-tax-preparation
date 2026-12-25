/**
 * The OpenAPI contract and the mounted Express app must list the same operations.
 * An operation in one and not the other fails this test, so a route cannot be added,
 * removed or renamed without the contract changing in the same PR.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// createApp refuses to start without database settings. These point at nothing and
// are never connected to: no request is sent in this test.
vi.hoisted(() => {
  Object.assign(process.env, {
    JAWN_VITA_EFILE_DIY_DB_HOST: '127.0.0.1',
    JAWN_VITA_EFILE_DIY_DB_PORT: '5432',
    JAWN_VITA_EFILE_DIY_DB_NAME: 'jawn_vita_efile_diy',
    JAWN_VITA_EFILE_DIY_DB_USER: 'jawn_vita_efile_diy_runtime',
    JAWN_VITA_EFILE_DIY_DB_PASSWORD: 'unused-parity-test',
    JAWN_VITA_EFILE_DIY_DB_SSL_MODE: 'disable',
    jawn_vita_efile_diy_session_secret: 'unused-parity-test-secret',
  });
});

import { VITA_API_ROUTE_AUTHORIZATION_BINDINGS, createApp } from '../../server/app';

const CONTRACT_PATH = resolve(__dirname, '../../server/contracts/openapi.v1.json');
const contract = JSON.parse(readFileSync(CONTRACT_PATH, 'utf8')) as {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, OperationObject>>;
  components: { schemas: Record<string, unknown>; responses: Record<string, unknown> };
};

interface OperationObject {
  operationId: string;
  tags: string[];
  'x-guard': 'none' | 'session' | 'route';
  parameters?: Array<{ name: string; in: string; required: boolean }>;
  responses: Record<string, unknown>;
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const ALL_METHODS_MARKER = '_all';

/** ":id" becomes "{id}", "*" becomes "{wildcard}", and a trailing slash goes. */
function toOpenApiPath(expressPath: string): string {
  const converted = expressPath
    .replace(/:([A-Za-z0-9_]+)/g, '{$1}')
    .replace(/\*/g, '{wildcard}')
    .replace(/\/{2,}/g, '/');
  return converted.length > 1 ? converted.replace(/\/$/, '') : converted;
}

type ExpressLayer = {
  route?: { path: string; methods: Record<string, boolean> };
  name?: string;
  handle?: { stack?: ExpressLayer[] };
  regexp?: RegExp;
};

// Matches the mount prefix Express stores for a router, "^\/api\/intake\/?(?=\/|$)" -> "/api/intake".
const MOUNT_PREFIX = /^\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)/;

function mountedOperations(): string[] {
  const found: string[] = [];
  const walk = (stack: ExpressLayer[], prefix: string): void => {
    stack.forEach(layer => {
      if (layer.route) {
        const methods = layer.route.methods[ALL_METHODS_MARKER] ? [...METHODS] : Object.keys(layer.route.methods);
        methods.forEach(method => found.push(`${method.toUpperCase()} ${toOpenApiPath(prefix + layer.route!.path)}`));
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const mount = layer.regexp?.source.match(MOUNT_PREFIX);
        walk(layer.handle.stack, prefix + (mount ? `/${mount[1].replace(/\\\//g, '/')}` : ''));
      }
    });
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  walk((createApp() as any)._router.stack, '');
  return [...new Set(found)].sort();
}

function contractOperations(): string[] {
  return Object.entries(contract.paths)
    .flatMap(([path, item]) => Object.keys(item).map(method => `${method.toUpperCase()} ${path}`))
    .sort();
}

const mounted = mountedOperations();
const documented = contractOperations();

describe('OpenAPI contract parity', () => {
  it('documents every mounted operation', () => {
    expect(mounted.filter(op => !documented.includes(op))).toEqual([]);
  });

  it('lists no operation that is not mounted', () => {
    expect(documented.filter(op => !mounted.includes(op))).toEqual([]);
  });

  it('finds a plausible number of mounted operations, so an empty walk cannot pass', () => {
    const FEWEST_EXPECTED = 100;
    expect(mounted.length).toBeGreaterThanOrEqual(FEWEST_EXPECTED);
  });
});

describe('OpenAPI contract shape', () => {
  const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({ path, method, operation })),
  );

  it('declares an OpenAPI 3 document with a title and version', () => {
    expect(contract.openapi).toMatch(/^3\./);
    expect(contract.info.title.length).toBeGreaterThan(0);
    expect(contract.info.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('gives every operation a unique operationId', () => {
    const ids = operations.map(o => o.operation.operationId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('declares every path parameter that appears in the path', () => {
    const missing = operations.flatMap(({ path, method, operation }) =>
      [...path.matchAll(/\{([^}]+)\}/g)]
        .map(match => match[1])
        .filter(name => !(operation.parameters ?? []).some(p => p.in === 'path' && p.name === name && p.required))
        .map(name => `${method.toUpperCase()} ${path} lacks ${name}`),
    );
    expect(missing).toEqual([]);
  });

  it('lists a 503 database-unavailable response on every operation except health', () => {
    const missing = operations
      .filter(({ path }) => path !== '/api/health')
      .filter(({ operation }) => !('503' in operation.responses))
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect(missing).toEqual([]);
  });

  it('lists a 401 response on every operation guarded by the session', () => {
    const missing = operations
      .filter(({ operation }) => operation['x-guard'] === 'session' && !('401' in operation.responses))
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect(missing).toEqual([]);
  });

  it('defines the shared error body that every error response refers to', () => {
    expect(Object.keys(contract.components.schemas)).toContain('ErrorBody');
    expect(Object.keys(contract.components.responses)).toEqual(
      expect.arrayContaining(['Unauthenticated', 'DatabaseUnavailable']),
    );
  });
});

describe('OpenAPI contract guards match the composition root', () => {
  const PUBLIC_BY_DESIGN = ['GET /api/health', 'GET /api/vita/search'];
  const ROUTE_LOCAL_PREFIX = '/api/auth/';
  const guardOf = (path: string): 'none' | 'session' | 'route' => {
    const key = `GET ${path}`;
    if (PUBLIC_BY_DESIGN.includes(key) || path === '/api/health') return 'none';
    if (path.startsWith(ROUTE_LOCAL_PREFIX)) return 'route';
    return 'session';
  };

  it('marks every operation with the guard the composition root gives it', () => {
    const wrong = Object.entries(contract.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, operation]) => operation['x-guard'] !== guardOf(path))
        .map(([method, operation]) => `${method.toUpperCase()} ${path} is ${operation['x-guard']}, expected ${guardOf(path)}`),
    );
    expect(wrong).toEqual([]);
  });

  it('only marks a path session-guarded when a binding covers it', () => {
    const bound = VITA_API_ROUTE_AUTHORIZATION_BINDINGS.map(binding => binding.path);
    const uncovered = Object.keys(contract.paths).filter(
      path => guardOf(path) === 'session' && !bound.some(prefix => path === prefix || path.startsWith(`${prefix}/`)),
    );
    expect(uncovered).toEqual([]);
  });
});
