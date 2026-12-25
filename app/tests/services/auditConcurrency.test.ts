/**
 * Concurrency-safety of the tamper-evident audit chain.
 *
 * Fires many concurrent recordAudit() calls for a single tenant and asserts the
 * reconstructed chain still verifies with strictly-linked hashes and no
 * duplicated prevHash (which would indicate a forked chain from a read/insert
 * race).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

vi.mock('../../server/platform/logger.service', () => {
  const stub = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { logger: stub, createLogger: () => stub, redact: (x: unknown) => x };
});
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } =
    await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => ({
  db: fakeDb,
  pool: {},
  isDatabaseConfigured: () => true,
  getPool: () => ({}),
  closeDatabase: async () => {},
}));

import {
  recordAudit,
  auditReconstruction,
} from '../../server/compliance/audit';
import { auditLogs } from '@shared/schema';

beforeEach(() => {
  fakeDb.reset();
  process.env.AUDIT_HMAC_KEY = 'audit-concurrency-test-key';
});

describe('audit chain concurrency', () => {
  it('does not assign a tenantless audit event to an invented tenant', async () => {
    const result = await recordAudit({
      action: 'TENANTLESS_EVENT',
      resourceType: 'return',
      resourceId: 'ret-no-tenant',
    });

    expect(result).toBeNull();
    expect(fakeDb.rows(auditLogs)).toHaveLength(0);
  });

  it('serializes ~20 concurrent appends for one tenant into a single linked chain', async () => {
    const N = 20;
    const returnId = 'ret-concurrent';

    // Fire all appends concurrently.
    await Promise.all(
      Array.from({ length: N }, (_, i) =>
        recordAudit({
          tenantId: 'default',
          action: 'VITA_CONCURRENT_EVENT',
          resourceType: 'return',
          resourceId: returnId,
          outcome: 'success',
          details: { i },
        }),
      ),
    );

    const rows = fakeDb.rows(auditLogs);
    expect(rows).toHaveLength(N);

    // No duplicated prevHash values (a fork would reuse a prevHash).
    const prevHashes = rows
      .map((r) => r.prev_hash)
      .filter((h) => h !== null && h !== undefined);
    expect(new Set(prevHashes).size).toBe(prevHashes.length);

    // Exactly one genesis entry (prevHash === null).
    const genesis = rows.filter(
      (r) => r.prev_hash === null || r.prev_hash === undefined,
    );
    expect(genesis).toHaveLength(1);

    // Entry hashes are all unique.
    const entryHashes = rows.map((r) => r.entry_hash);
    expect(new Set(entryHashes).size).toBe(entryHashes.length);
    expect(entryHashes.every((hash) => hash.startsWith('hmac-sha256:v1:'))).toBe(
      true,
    );

    // Reconstruction verifies the full chain.
    const result = await auditReconstruction(returnId, 'default');
    expect(result.events).toHaveLength(N);
    expect(result.chainVerified).toBe(true);
    expect(result.firstBrokenAt).toBeNull();

    // Each entry's prevHash strictly links to the previous entry's entryHash.
    const ordered = rows.slice().sort((a, b) => a.seq - b.seq);
    for (let i = 1; i < ordered.length; i++) {
      expect(ordered[i].prev_hash).toBe(ordered[i - 1].entry_hash);
    }
  });

  it("keeps two tenants' chains independent under concurrency", async () => {
    await Promise.all([
      ...Array.from({ length: 10 }, () =>
        recordAudit({
          tenantId: 'tenant-a',
          action: 'A',
          resourceType: 'return',
          resourceId: 'ra',
        }),
      ),
      ...Array.from({ length: 10 }, () =>
        recordAudit({
          tenantId: 'tenant-b',
          action: 'B',
          resourceType: 'return',
          resourceId: 'rb',
        }),
      ),
    ]);

    const a = await auditReconstruction('ra', 'tenant-a');
    const b = await auditReconstruction('rb', 'tenant-b');
    expect(a.events).toHaveLength(10);
    expect(b.events).toHaveLength(10);
    expect(a.chainVerified).toBe(true);
    expect(b.chainVerified).toBe(true);
  });

  it('rejects a chain when it is verified with a different external key', async () => {
    await recordAudit({
      tenantId: 'tenant-a',
      action: 'PRIVILEGED_CHANGE',
      resourceType: 'site',
      resourceId: 'site-a',
    });

    process.env.AUDIT_HMAC_KEY = 'different-audit-verification-key';
    const result = await auditReconstruction('site-a', 'tenant-a');

    expect(result.chainVerified).toBe(false);
    expect(result.firstBrokenAt).not.toBeNull();
  });
});
