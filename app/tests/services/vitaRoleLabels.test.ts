import { describe, expect, it } from 'vitest';
import {
  getVitaRoleDisplayName,
  VITA_ASSIGNMENT_ROLE_OPTIONS,
} from '../../source/lib/vitaRoleLabels';
import {
  canCorrect,
  canRetry,
  canSign,
  canSubmit,
} from '../../source/pages/ReviewQueue';

describe('VITA role display names', () => {
  it('uses the canonical titles for each assignable product role', () => {
    expect(VITA_ASSIGNMENT_ROLE_OPTIONS).toEqual([
      { value: 'vita_preparer', label: 'VITA Certified Preparer' },
      { value: 'vita_quality_reviewer', label: 'VITA Quality Reviewer' },
      { value: 'vita_site_coordinator', label: 'VITA Site Coordinator' },
    ]);
    for (const { value, label } of VITA_ASSIGNMENT_ROLE_OPTIONS) {
      expect(getVitaRoleDisplayName(value)).toBe(label);
    }
  });

  it('identifies an unrecognized role instead of presenting it as a known role', () => {
    expect(getVitaRoleDisplayName('unknown')).toBe(
      'Unrecognized VITA role (unknown)',
    );
  });
});
describe('review queue buttons by role and return status', () => {
  const roles = [
    'taxpayer',
    'vita_preparer',
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ] as const;
  const statuses = [
    'draft',
    'prepared',
    'reviewed',
    'signed',
    'transmitted',
    'accepted',
    'rejected',
  ] as const;
  const preparerSide = new Set([
    'vita_preparer',
    'vita_site_coordinator',
    'admin',
  ]);
  const transmitSide = new Set([
    'vita_quality_reviewer',
    'vita_site_coordinator',
    'admin',
  ]);
  const expected = {
    canSign: (role: string, status: string) =>
      preparerSide.has(role) && status === 'reviewed',
    canSubmit: (role: string, status: string) =>
      transmitSide.has(role) && (status === 'reviewed' || status === 'signed'),
    canRetry: (role: string, status: string) =>
      transmitSide.has(role) && status === 'rejected',
    canCorrect: (role: string, status: string) =>
      preparerSide.has(role) &&
      (status === 'rejected' || status === 'accepted'),
  };
  const actual = { canSign, canSubmit, canRetry, canCorrect };

  for (const name of Object.keys(expected) as (keyof typeof expected)[]) {
    it(`${name} matches the server rule for every role and status`, () => {
      const rows = roles.flatMap((role) =>
        statuses.map((status) => ({
          role,
          status,
          shown: actual[name]({ role }, status),
        })),
      );
      expect(rows).toEqual(
        rows.map(({ role, status }) => ({
          role,
          status,
          shown: expected[name](role, status),
        })),
      );
    });
  }

  it('shows no button to a signed-out user', () => {
    for (const status of statuses) {
      expect(
        [canSign, canSubmit, canRetry, canCorrect].map((f) => f(null, status)),
      ).toEqual([false, false, false, false]);
    }
  });

  it('keeps Quality Reviewers off the preparer buttons and preparers off transmit', () => {
    expect(canSign({ role: 'vita_quality_reviewer' }, 'reviewed')).toBe(false);
    expect(canCorrect({ role: 'vita_quality_reviewer' }, 'rejected')).toBe(
      false,
    );
    expect(canSubmit({ role: 'vita_preparer' }, 'signed')).toBe(false);
    expect(canRetry({ role: 'vita_preparer' }, 'rejected')).toBe(false);
  });
});
