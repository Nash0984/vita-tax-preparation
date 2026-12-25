import { describe, expect, it } from 'vitest';
import {
  BlindIndexKeyError,
  blindIndexKeyringFromEnvironment,
  createBlindIndexKeyring,
} from '../../server/vita/carryforward/blindIndexKeys';

// Fake keys. Real keys come from the key service, never from this repository.
const keyA = Buffer.alloc(32, 1);
const keyB = Buffer.alloc(32, 2);
const ring = (current = 'k1', keys: [string, Buffer][] = [['k1', keyA]]) =>
  createBlindIndexKeyring({ currentKeyId: current, keys: new Map(keys) });

describe('createBlindIndexKeyring', () => {
  it('gives 64 lowercase hex characters and the same value every time', () => {
    const r = ring();
    const first = r.index('k1', 'tenant-a', '123456789');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(r.index('k1', 'tenant-a', '123456789')).toBe(first);
  });

  it('does not contain the SSN digits', () => {
    expect(ring().index('k1', 'tenant-a', '123456789')).not.toContain('123456789');
  });

  it('gives a different value per tenant, per key and per SSN', () => {
    const r = ring('k1', [['k1', keyA], ['k2', keyB]]);
    const base = r.index('k1', 'tenant-a', '123456789');
    expect(r.index('k1', 'tenant-b', '123456789')).not.toBe(base);
    expect(r.index('k2', 'tenant-a', '123456789')).not.toBe(base);
    expect(r.index('k1', 'tenant-a', '123456788')).not.toBe(base);
  });

  it('puts the current key first and lists every accepted key', () => {
    const r = ring('k2', [['k1', keyA], ['k2', keyB]]);
    expect(r.currentKeyId).toBe('k2');
    expect(r.acceptedKeyIds()).toEqual(['k2', 'k1']);
  });

  it('refuses short keys, a missing current key and an empty id', () => {
    expect(() => ring('k1', [['k1', Buffer.alloc(16)]])).toThrow(BlindIndexKeyError);
    expect(() => ring('k9', [['k1', keyA]])).toThrow(/no key/);
    expect(() => ring(' ', [[' ', keyA]])).toThrow(BlindIndexKeyError);
  });

  it('refuses anything but 9 digits, an empty tenant and an unknown key id', () => {
    const r = ring();
    expect(() => r.index('k1', 'tenant-a', '123-45-6789')).toThrow(/9 digits/);
    expect(() => r.index('k1', ' ', '123456789')).toThrow(/tenant/);
    expect(() => r.index('nope', 'tenant-a', '123456789')).toThrow(/Unknown/);
  });
});

describe('blindIndexKeyringFromEnvironment', () => {
  const b64 = (buffer: Buffer) => buffer.toString('base64');

  it('fails closed when the current key is missing', () => {
    expect(() => blindIndexKeyringFromEnvironment({})).toThrow(BlindIndexKeyError);
    expect(() => blindIndexKeyringFromEnvironment({ VITA_SSN_INDEX_KEY_ID: 'k1' })).toThrow(BlindIndexKeyError);
    expect(() => blindIndexKeyringFromEnvironment({ VITA_SSN_INDEX_KEY: b64(keyA) })).toThrow(BlindIndexKeyError);
  });

  it('refuses a key under 32 bytes', () => {
    expect(() =>
      blindIndexKeyringFromEnvironment({ VITA_SSN_INDEX_KEY_ID: 'k1', VITA_SSN_INDEX_KEY: b64(Buffer.alloc(8)) }),
    ).toThrow(/at least 32/);
  });

  it('reads the current key and previous keys', () => {
    const r = blindIndexKeyringFromEnvironment({
      VITA_SSN_INDEX_KEY_ID: 'k2',
      VITA_SSN_INDEX_KEY: b64(keyB),
      VITA_SSN_INDEX_PREVIOUS_KEYS: JSON.stringify({ k1: b64(keyA) }),
    });
    expect(r.acceptedKeyIds()).toEqual(['k2', 'k1']);
    expect(r.index('k1', 't', '123456789')).toBe(ring().index('k1', 't', '123456789'));
  });

  it('refuses malformed previous keys', () => {
    const base = { VITA_SSN_INDEX_KEY_ID: 'k2', VITA_SSN_INDEX_KEY: b64(keyB) };
    expect(() => blindIndexKeyringFromEnvironment({ ...base, VITA_SSN_INDEX_PREVIOUS_KEYS: '{oops' })).toThrow(/JSON/);
    expect(() => blindIndexKeyringFromEnvironment({ ...base, VITA_SSN_INDEX_PREVIOUS_KEYS: '[]' })).toThrow(/object/);
  });
});
