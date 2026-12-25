import { beforeEach, describe, expect, it, vi } from 'vitest';

const hmac = vi.fn((digits: string, tenantId: string | null | undefined) => `v1:${tenantId ?? 'none'}:${digits}`);
vi.mock('../../server/iee/vita/privacy/piiBlindIndex', () => ({
  hmacVitaSsnBlindIndex: (digits: string, tenantId: string | null | undefined) => hmac(digits, tenantId),
}));

import { hashSsn, ssnHashesMatch } from '../../server/iee/vita/privacy/vitaSsnHash';

const PRACTICE = '900-70-0001';

describe('hashSsn', () => {
  beforeEach(() => hmac.mockClear());

  it('gives one value for hyphenated, bare and spaced forms', () => {
    const a = hashSsn('900-70-0001', 't1');
    expect(hashSsn('900700001', 't1')).toBe(a);
    expect(hashSsn('900 70 0001', 't1')).toBe(a);
    expect(a).not.toBeNull();
  });

  it('passes only the 9 digits to the blind index, never the formatted SSN', () => {
    hashSsn(PRACTICE, 't1');
    expect(hmac).toHaveBeenCalledWith('900700001', 't1');
  });

  it('scopes by tenant', () => {
    expect(hashSsn(PRACTICE, 't1')).not.toBe(hashSsn(PRACTICE, 't2'));
  });

  it.each(['', '12345678', '1234567890', 'abcdefghi', '123-45-678'])(
    'returns null and never calls the blind index for %j',
    (bad) => {
      expect(hashSsn(bad, 't1')).toBeNull();
      expect(hmac).not.toHaveBeenCalled();
    },
  );

  it('returns null for a non-string', () => {
    expect(hashSsn(undefined as unknown as string, 't1')).toBeNull();
    expect(hashSsn(900700001 as unknown as string, 't1')).toBeNull();
  });
});

describe('ssnHashesMatch', () => {
  it('matches equal hashes', () => {
    expect(ssnHashesMatch('v1:a', 'v1:a')).toBe(true);
  });
  it('rejects different hashes and different lengths', () => {
    expect(ssnHashesMatch('v1:a', 'v1:b')).toBe(false);
    expect(ssnHashesMatch('v1:a', 'v1:aa')).toBe(false);
  });
  it.each([[null, 'x'], ['x', null], [undefined, undefined], ['', '']])(
    'rejects missing input %j',
    (a, b) => {
      expect(ssnHashesMatch(a as string | null, b as string | null)).toBe(false);
    },
  );
});
