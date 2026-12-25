/**
 * node-postgres emits "error" on the pool when the server ends an idle connection (a restart, a
 * failover, an administrator shutdown). With no listener, Node throws it as an uncaught exception and
 * the process dies. The shared pool must listen, log the code, and carry on.
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';

const logged: Array<{ message: string; meta?: Record<string, unknown> }> = [];
vi.mock('../../server/platform/logger.service', () => {
  const stub = {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: (message: string, meta?: Record<string, unknown>) => logged.push({ message, meta }),
  };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});

import { attachPoolErrorHandler } from '../../server/platform/db';

const TERMINATED = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' });

describe('the shared pool survives a connection ended by the server', () => {
  it('without a listener an error event is fatal (the control)', () => {
    expect(() => new EventEmitter().emit('error', TERMINATED)).toThrow('terminating connection');
  });

  it('with the handler attached the event is logged by code and does not throw', () => {
    const pool = new EventEmitter();
    attachPoolErrorHandler(pool as never);
    expect(() => pool.emit('error', TERMINATED)).not.toThrow();
    expect(logged.at(-1)).toMatchObject({ meta: { code: '57P01' } });
    // The message text can carry a host or a value. Only the code is logged.
    expect(JSON.stringify(logged.at(-1))).not.toContain('administrator command');
  });

  it('logs an unknown code for an error with none', () => {
    const pool = new EventEmitter();
    attachPoolErrorHandler(pool as never);
    pool.emit('error', new Error('boom'));
    expect(logged.at(-1)).toMatchObject({ meta: { code: 'unknown' } });
  });
});
