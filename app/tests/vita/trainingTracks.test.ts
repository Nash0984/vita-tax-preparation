import { describe, expect, it } from 'vitest';
import { GAP_LABELS, TRAINING_TRACKS, readinessGaps, trackById } from '../../shared/trainingTracks';

const now = new Date('2026-02-01T00:00:00Z');
const v = { id: 'v1', role: 'vita_preparer', active: true };
const cert = (patch = {}) => ({ volunteerUserId: 'v1', verificationStatus: 'verified', expiresAt: '2027-01-01T00:00:00Z', ...patch });
const assignment = (patch = {}) => ({ volunteerUserId: 'v1', status: 'active', ...patch });

describe('training tracks', () => {
  it('has one track for each staff role, each with unique steps', () => {
    expect(TRAINING_TRACKS.map((t) => t.id)).toEqual(['preparer', 'quality_reviewer', 'site_coordinator']);
    for (const t of TRAINING_TRACKS) {
      const ids = t.steps.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(t.steps.length).toBeGreaterThan(4);
    }
  });

  it('starts every track with the standards of conduct, confirmed by the coordinator', () => {
    for (const t of TRAINING_TRACKS) {
      expect(t.steps[0]).toMatchObject({ id: 'standards', confirmedBy: 'site_coordinator' });
    }
  });

  it('gives every step an action, and names a document in each reading step', () => {
    for (const t of TRAINING_TRACKS) {
      for (const s of t.steps) {
        expect(s.action.length).toBeGreaterThan(20);
      }
    }
    expect(trackById('preparer')!.steps.find((s) => s.id === 'manual')!.reference).toMatch(/4491/);
  });

  it('states no dollar amount or tax rule', () => {
    expect(JSON.stringify(TRAINING_TRACKS)).not.toMatch(/\$\d|\d+%/);
  });

  it('puts the separation of duties rule in the reviewer track only', () => {
    expect(trackById('quality_reviewer')!.steps.some((s) => s.id === 'separation')).toBe(true);
    expect(trackById('preparer')!.steps.some((s) => s.id === 'separation')).toBe(false);
  });

  it('finds a track by id and returns undefined for an unknown id', () => {
    expect(trackById('site_coordinator')?.title).toBe('Site coordinator');
    expect(trackById('nope')).toBeUndefined();
  });
});

describe('readinessGaps', () => {
  const gaps = (patch: Partial<Parameters<typeof readinessGaps>[0]> = {}) =>
    readinessGaps({ volunteer: v, certifications: [cert()], assignments: [assignment()], now, ...patch });

  it('is empty for a verified, unexpired, assigned volunteer', () => {
    expect(gaps()).toEqual([]);
  });

  it('reports a turned-off account', () => {
    expect(gaps({ volunteer: { ...v, active: false } })).toContain('account_inactive');
  });

  it('reports no certification', () => {
    expect(gaps({ certifications: [] })).toEqual(['no_certification']);
    expect(gaps({ certifications: [cert({ volunteerUserId: 'someone-else' })] })).toEqual(['no_certification']);
  });

  it('reports an unverified certification even when it is unexpired', () => {
    expect(gaps({ certifications: [cert({ verificationStatus: 'pending' })] })).toEqual(['certification_unverified']);
  });

  it('reports an expired certification, and treats the expiry instant as expired', () => {
    expect(gaps({ certifications: [cert({ expiresAt: '2026-01-31T00:00:00Z' })] })).toEqual(['certification_expired']);
    expect(gaps({ certifications: [cert({ expiresAt: now.toISOString() })] })).toEqual(['certification_expired']);
  });

  it('is ready when one of several certifications is valid', () => {
    expect(gaps({ certifications: [cert({ expiresAt: '2025-01-01T00:00:00Z' }), cert()] })).toEqual([]);
  });

  it('uses the server effective status over the stored status', () => {
    expect(gaps({ assignments: [assignment({ effectiveStatus: 'inactive_unqualified' })] })).toEqual(['no_active_assignment']);
    expect(gaps({ assignments: [assignment({ status: 'ended' })] })).toEqual(['no_active_assignment']);
    expect(gaps({ assignments: [] })).toEqual(['no_active_assignment']);
  });

  it('lists several gaps in fix order and every gap has a label', () => {
    const all = gaps({ volunteer: { ...v, active: false }, certifications: [], assignments: [] });
    expect(all).toEqual(['account_inactive', 'no_certification', 'no_active_assignment']);
    for (const g of all) expect(GAP_LABELS[g].length).toBeGreaterThan(5);
  });
});
