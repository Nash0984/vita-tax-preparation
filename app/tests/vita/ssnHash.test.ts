import { describe, expect, it, vi } from 'vitest';
import {
  createSsnHasher,
  maskSsn,
  normalizeSsn,
  ssnHashesMatch,
} from '../../server/vita/privacy/ssnHash';

const hmacSsn = vi.fn((digits: string, tenantId: string | null | undefined) => `v1:${tenantId ?? 'none'}:${digits}`);
const { hashSsn } = createSsnHasher({ hmacSsn });
const PRACTICE = '900-70-0001';

describe('hashSsn', () => {
  it('gives one value for hyphenated, bare and spaced forms', () => {
    const a = hashSsn('900-70-0001', 't1');
    expect(a).not.toBeNull();
    expect(hashSsn('900700001', 't1')).toBe(a);
    expect(hashSsn('900 70 0001', 't1')).toBe(a);
  });

  it('passes only the 9 digits to the provider', () => {
    hmacSsn.mockClear();
    hashSsn(PRACTICE, 't1');
    expect(hmacSsn).toHaveBeenCalledWith('900700001', 't1');
  });

  it('scopes by tenant', () => {
    expect(hashSsn(PRACTICE, 't1')).not.toBe(hashSsn(PRACTICE, 't2'));
  });

  it.each(['', '12345678', '1234567890', 'abcdefghi', '123-45-678'])(
    'returns null and never calls the provider for %j',
    (bad) => {
      hmacSsn.mockClear();
      expect(hashSsn(bad, 't1')).toBeNull();
      expect(hmacSsn).not.toHaveBeenCalled();
    },
  );

  it('returns null for a non-string', () => {
    expect(hashSsn(undefined as unknown as string, 't1')).toBeNull();
    expect(hashSsn(900700001 as unknown as string, 't1')).toBeNull();
  });
});

describe('ssnHashesMatch', () => {
  it('matches equal hashes', () => expect(ssnHashesMatch('v1:a', 'v1:a')).toBe(true));
  it('rejects different hashes and different lengths', () => {
    expect(ssnHashesMatch('v1:a', 'v1:b')).toBe(false);
    expect(ssnHashesMatch('v1:a', 'v1:aa')).toBe(false);
  });
  it.each([[null, 'x'], ['x', null], [undefined, undefined], ['', '']])('rejects missing input %j', (a, b) => {
    expect(ssnHashesMatch(a as string | null, b as string | null)).toBe(false);
  });
});

describe('maskSsn', () => {
  it.each([
    ['900-70-0001', 'XXX-XX-0001'],
    ['900700001', 'XXX-XX-0001'],
    ['900 70 0001', 'XXX-XX-0001'],
  ])('masks %s', (input, expected) => expect(maskSsn(input)).toBe(expected));

  it.each(['', '123', undefined, null, 123456789, 'abc'])('does not echo unusable input %j', (bad) => {
    expect(maskSsn(bad)).toBe('XXX-XX-XXXX');
  });

  it('never returns more than the last four digits', () => {
    expect(maskSsn('900-70-0001')).not.toMatch(/\d{5}/);
  });
});

describe('normalizeSsn', () => {
  it('returns 9 digits or null', () => {
    expect(normalizeSsn('900-70-0001')).toBe('900700001');
    expect(normalizeSsn('9007000')).toBeNull();
  });
});
