import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../utils/fakeDb';

vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  const { makeDrizzleOperatorMocks } = await import('../utils/drizzleOperators');
  return makeDrizzleOperatorMocks(actual as any);
});
vi.mock('../../server/platform/db', () => ({
  db: fakeDb,
  getCurrentTenantId: () => 'tenant-a',
  withAuthenticationBootstrap: vi.fn(),
}));

import { storage } from '../../server/intake/storage';
import { federalTaxReturns, vitaIntakeSessions } from '@shared/schema';

beforeEach(() => {
  fakeDb.reset();
});

describe('VITA assigned-return list scope', () => {
  it('lists only returns attached to the preparer’s tenant-local assigned sessions', async () => {
    fakeDb.rows(vitaIntakeSessions).push(
      {
        id: 'intake-a',
        tenant_id: 'tenant-a',
        assigned_volunteer_id: 'preparer-a',
      },
      {
        id: 'intake-b',
        tenant_id: 'tenant-a',
        assigned_volunteer_id: 'preparer-b',
      },
      {
        id: 'intake-other-tenant',
        tenant_id: 'tenant-b',
        assigned_volunteer_id: 'preparer-a',
      },
    );
    fakeDb.rows(federalTaxReturns).push(
      {
        id: 'return-a',
        tenant_id: 'tenant-a',
        intake_session_id: 'intake-a',
        updated_at: new Date('2026-01-01T00:00:00Z'),
      },
      {
        id: 'return-b',
        tenant_id: 'tenant-a',
        intake_session_id: 'intake-b',
        updated_at: new Date('2026-01-02T00:00:00Z'),
      },
      {
        id: 'return-other-tenant',
        tenant_id: 'tenant-b',
        intake_session_id: 'intake-other-tenant',
        updated_at: new Date('2026-01-03T00:00:00Z'),
      },
      {
        id: 'return-unassigned',
        tenant_id: 'tenant-a',
        intake_session_id: null,
        updated_at: new Date('2026-01-04T00:00:00Z'),
      },
    );

    const returns = await storage.getFederalTaxReturns({
      tenantId: 'tenant-a',
      assignedVolunteerId: 'preparer-a',
    });

    expect(returns.map((taxReturn) => taxReturn.id)).toEqual(['return-a']);
  });

  it('returns no return rows when the preparer has no assignments', async () => {
    fakeDb.rows(federalTaxReturns).push({
      id: 'return-unassigned',
      tenant_id: 'tenant-a',
      intake_session_id: null,
      updated_at: new Date(),
    });

    await expect(
      storage.getFederalTaxReturns({
        tenantId: 'tenant-a',
        assignedVolunteerId: 'preparer-a',
      }),
    ).resolves.toEqual([]);
  });
});