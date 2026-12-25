import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  federalReturn: {
    id: 'return-1',
    tenantId: 'tenant-a',
    taxpayerUserId: 'taxpayer-a',
    intakeSessionId: 'intake-1',
  } as Record<string, unknown> | undefined,
  intakeSession: {
    id: 'intake-1',
    tenantId: 'tenant-a',
    assignedVolunteerId: 'preparer-a',
  } as Record<string, unknown> | undefined,
  getIntakeSessionForTenant: vi.fn(),
  recordRequiredDenialAudit: vi.fn().mockResolvedValue(true),
}));

vi.mock('../../server/intake/storage', () => ({
  storage: {
    getFederalTaxReturn: vi.fn(async () => fixture.federalReturn),
    getIntakeSessionForTenant: fixture.getIntakeSessionForTenant,
  },
}));

vi.mock('../../server/compliance/audit', () => ({
  recordRequiredDenialAudit: fixture.recordRequiredDenialAudit,
}));

import { AuthorizationError, authorizeReturn } from '../../server/filing/returnAccess';

describe('VITA preparer return assignment boundary', () => {
  beforeEach(() => {
    fixture.federalReturn = {
      id: 'return-1',
      tenantId: 'tenant-a',
      taxpayerUserId: 'taxpayer-a',
      intakeSessionId: 'intake-1',
    };
    fixture.intakeSession = {
      id: 'intake-1',
      tenantId: 'tenant-a',
      assignedVolunteerId: 'preparer-a',
    };
    fixture.getIntakeSessionForTenant.mockImplementation(async () => fixture.intakeSession);
    fixture.getIntakeSessionForTenant.mockClear();
    fixture.recordRequiredDenialAudit.mockClear();
  });

  it('allows a preparer only when the linked tenant session is assigned to that user', async () => {
    await expect(
      authorizeReturn(
        { userId: 'preparer-a', role: 'vita_preparer', tenantId: 'tenant-a' },
        'return-1',
        { roles: ['vita_preparer'], action: 'return_get' },
      ),
    ).resolves.toMatchObject({ id: 'return-1' });
    expect(fixture.getIntakeSessionForTenant).toHaveBeenCalledWith(
      'intake-1',
      'tenant-a',
    );
  });

  it('hides another preparer assignment as a missing return and records denial', async () => {
    await expect(
      authorizeReturn(
        { userId: 'preparer-b', role: 'vita_preparer', tenantId: 'tenant-a' },
        'return-1',
        { roles: ['vita_preparer'], action: 'return_get' },
      ),
    ).rejects.toMatchObject<Partial<AuthorizationError>>({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(fixture.recordRequiredDenialAudit).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        tenantId: 'tenant-a',
        userId: 'preparer-b',
        details: expect.objectContaining({
          reason: 'return_not_assigned_to_preparer',
        }),
      }),
    );
  });

  it('fails closed for an unlinked return rather than treating it as tenant-assigned', async () => {
    fixture.federalReturn = { ...fixture.federalReturn, intakeSessionId: null };

    await expect(
      authorizeReturn(
        { userId: 'preparer-a', role: 'vita_preparer', tenantId: 'tenant-a' },
        'return-1',
        { roles: ['vita_preparer'] },
      ),
    ).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(fixture.getIntakeSessionForTenant).not.toHaveBeenCalled();
  });

  it('does not apply preparer assignment policy to an explicitly allowed QC reviewer', async () => {
    await expect(
      authorizeReturn(
        { userId: 'reviewer-a', role: 'vita_quality_reviewer', tenantId: 'tenant-a' },
        'return-1',
        { roles: ['vita_quality_reviewer'] },
      ),
    ).resolves.toMatchObject({ id: 'return-1' });
    expect(fixture.getIntakeSessionForTenant).not.toHaveBeenCalled();
  });
});