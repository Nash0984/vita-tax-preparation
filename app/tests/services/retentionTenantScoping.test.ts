/**
 * Retention operations must be strictly tenant-scoped. A coordinator in tenant A
 * must never be able to purge, hold, or sweep another tenant's records, and
 * cross-tenant ids must be non-enumerating (treated as not-found, no mutation).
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
  sweepExpired,
  sweepExpiredAllTenants,
  purge,
  setLegalHold,
} from '../../server/compliance/retention.service';
import { vitaIntakeSessions } from '@shared/schema';

const PAST = new Date('2000-01-01T00:00:00Z');
const NOW = new Date('2030-01-01T00:00:00Z');

function seedSession(o: {
  id: string;
  tenantId: string;
  purgeEligibleAt?: Date | null;
  legalHold?: boolean;
  retentionDeadline?: Date | null;
  purgedAt?: Date | null;
}) {
  fakeDb.rows(vitaIntakeSessions).push({
    id: o.id,
    tenant_id: o.tenantId,
    tax_year: 2024,
    workflow_state: 'complete',
    retention_category: 'tax_7yr',
    retention_deadline: o.retentionDeadline ?? PAST,
    purge_eligible_at: o.purgeEligibleAt ?? null,
    purged_at: o.purgedAt ?? null,
    legal_hold: o.legalHold ?? false,
  });
}

beforeEach(() => {
  fakeDb.reset();
});

function rowById(id: string) {
  return fakeDb.rows(vitaIntakeSessions).find((r) => r.id === id);
}

describe('retention tenant scoping', () => {
  it("purge of another tenant's session -> not_found, no mutation", async () => {
    seedSession({ id: 's-b', tenantId: 'tenant-b', purgeEligibleAt: PAST });
    const res = await purge('s-b', 'tenant-a', 'coordinator-a');
    expect(res.purged).toBe(false);
    expect(res.reason).toBe('not_found');
    // Row is untouched.
    expect(rowById('s-b')?.purged_at ?? null).toBeNull();
  });

  it("purge of own tenant's eligible session succeeds", async () => {
    seedSession({ id: 's-a', tenantId: 'tenant-a', purgeEligibleAt: PAST });
    const res = await purge('s-a', 'tenant-a', 'coordinator-a');
    expect(res.purged).toBe(true);
    expect(rowById('s-a')?.purged_at).toBeTruthy();
  });

  it("setLegalHold on another tenant's session -> not_found, no mutation", async () => {
    seedSession({ id: 'h-b', tenantId: 'tenant-b', legalHold: false });
    const res = await setLegalHold('h-b', true, 'tenant-a', 'coordinator-a');
    expect(res.updated).toBe(false);
    expect(res.reason).toBe('not_found');
    expect(rowById('h-b')?.legal_hold).toBe(false);
  });

  it("setLegalHold on own tenant's session mutates", async () => {
    seedSession({ id: 'h-a', tenantId: 'tenant-a', legalHold: false });
    const res = await setLegalHold('h-a', true, 'tenant-a', 'coordinator-a');
    expect(res.updated).toBe(true);
    expect(rowById('h-a')?.legal_hold).toBe(true);
  });

  it("sweepExpired only marks the caller's tenant rows", async () => {
    seedSession({
      id: 'sweep-a',
      tenantId: 'tenant-a',
      retentionDeadline: PAST,
    });
    seedSession({
      id: 'sweep-b',
      tenantId: 'tenant-b',
      retentionDeadline: PAST,
    });

    const res = await sweepExpired('tenant-a', NOW);
    expect(res.markedEligible).toBe(1);
    expect(rowById('sweep-a')?.purge_eligible_at).toBeTruthy();
    // Other tenant's row is untouched.
    expect(rowById('sweep-b')?.purge_eligible_at ?? null).toBeNull();
  });

  it('sweepExpired respects legal hold within the tenant', async () => {
    seedSession({
      id: 'held-a',
      tenantId: 'tenant-a',
      retentionDeadline: PAST,
      legalHold: true,
    });
    const res = await sweepExpired('tenant-a', NOW);
    expect(res.markedEligible).toBe(0);
    expect(rowById('held-a')?.purge_eligible_at ?? null).toBeNull();
  });

  it('sweepExpired requires a tenantId', async () => {
    await expect(sweepExpired('' as any, NOW)).rejects.toThrow(/tenantId/);
  });

  it('platform-level sweepExpiredAllTenants marks across all tenants (internal only)', async () => {
    seedSession({ id: 'all-a', tenantId: 'tenant-a', retentionDeadline: PAST });
    seedSession({ id: 'all-b', tenantId: 'tenant-b', retentionDeadline: PAST });
    const res = await sweepExpiredAllTenants(NOW);
    expect(res.markedEligible).toBe(2);
    expect(rowById('all-a')?.purge_eligible_at).toBeTruthy();
    expect(rowById('all-b')?.purge_eligible_at).toBeTruthy();
  });
});
