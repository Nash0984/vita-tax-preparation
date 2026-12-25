import { describe, expect, it } from 'vitest';
import {
  assertSeparationOfDuties,
  evaluateSeparationOfDuties,
  SeparationOfDutiesError,
} from '../../server/vita/sod/separationOfDuties';

describe('evaluateSeparationOfDuties (fails closed)', () => {
  it('allows two different known people', () => {
    expect(evaluateSeparationOfDuties({ preparerId: 'u1', reviewerId: 'u2' })).toEqual({ allowed: true });
  });

  it('denies the same person', () => {
    expect(evaluateSeparationOfDuties({ preparerId: 'u1', reviewerId: 'u1' })).toEqual({
      allowed: false,
      reason: 'reviewer_is_preparer',
    });
  });

  it('denies the same person with stray whitespace', () => {
    expect(evaluateSeparationOfDuties({ preparerId: ' u1', reviewerId: 'u1 ' })).toEqual({
      allowed: false,
      reason: 'reviewer_is_preparer',
    });
  });

  it.each([undefined, null, '', '   ', 0, 42, {}, []])('denies an unknown preparer %j', (preparerId) => {
    expect(evaluateSeparationOfDuties({ preparerId, reviewerId: 'u2' })).toEqual({
      allowed: false,
      reason: 'preparer_unknown',
    });
  });

  it.each([undefined, null, '', '   ', 0, {}])('denies an unknown reviewer %j', (reviewerId) => {
    expect(evaluateSeparationOfDuties({ preparerId: 'u1', reviewerId })).toEqual({
      allowed: false,
      reason: 'reviewer_unknown',
    });
  });

  it('denies when both are unknown (null === null must not pass)', () => {
    expect(evaluateSeparationOfDuties({ preparerId: null, reviewerId: null }).allowed).toBe(false);
  });
});

describe('assertSeparationOfDuties', () => {
  it('returns for different known people', () => {
    expect(() => assertSeparationOfDuties({ preparerId: 'a', reviewerId: 'b' })).not.toThrow();
  });

  it.each([
    [{ preparerId: 'a', reviewerId: 'a' }, 'SOD_VIOLATION'],
    [{ preparerId: null, reviewerId: 'a' }, 'SOD_PREPARER_UNKNOWN'],
    [{ preparerId: 'a', reviewerId: undefined }, 'SOD_REVIEWER_UNKNOWN'],
  ])('throws with the matching code %j', (input, code) => {
    try {
      assertSeparationOfDuties(input);
      throw new Error('did not throw');
    } catch (err) {
      expect(err).toBeInstanceOf(SeparationOfDutiesError);
      expect((err as SeparationOfDutiesError).code).toBe(code);
    }
  });
});
