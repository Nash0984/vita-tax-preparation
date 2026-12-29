import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPinCipher, keyringFromEnvironment, type PinKeyring } from '../../server/vita/ceremony/pinCipher';

const k1 = randomBytes(32);
const k2 = randomBytes(32);
const ring = (id = 'k1', keys: Record<string, Buffer> = { k1, k2 }): PinKeyring => ({
  currentKeyId: id,
  getKey: (kid) => keys[kid] ?? null,
});

describe('PIN cipher (AES-256-GCM)', () => {
  it('round-trips a PIN', () => {
    const box = createPinCipher(ring());
    expect(box.decrypt(box.encrypt('54321'))).toBe('54321');
  });

  it('does not contain the PIN in the envelope', () => {
    const e = createPinCipher(ring()).encrypt('54321');
    expect(JSON.stringify(e)).not.toContain('54321');
    expect(e).toMatchObject({ v: 1, alg: 'aes-256-gcm', kid: 'k1' });
  });

  it('uses a fresh IV for each encryption', () => {
    const box = createPinCipher(ring());
    const a = box.encrypt('54321') as { iv: string; ct: string };
    const b = box.encrypt('54321') as { iv: string; ct: string };
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('opens an old envelope after the current key changes', () => {
    const old = createPinCipher(ring('k1')).encrypt('11111');
    expect(createPinCipher(ring('k2')).decrypt(old)).toBe('11111');
  });

  it('returns null for a wrong key', () => {
    const e = createPinCipher(ring()).encrypt('54321');
    expect(createPinCipher(ring('k1', { k1: randomBytes(32) })).decrypt(e)).toBeNull();
  });

  it('returns null for an unknown key id', () => {
    const e = createPinCipher(ring()).encrypt('54321');
    expect(createPinCipher(ring('k2', { k2 })).decrypt(e)).toBeNull();
  });

  it.each(['ct', 'iv', 'tag'])('returns null when %s is changed', (field) => {
    const box = createPinCipher(ring());
    const e = { ...(box.encrypt('54321') as Record<string, string>) };
    const buf = Buffer.from(e[field]!, 'base64');
    buf[0] = buf[0]! ^ 1;
    e[field] = buf.toString('base64');
    expect(box.decrypt(e)).toBeNull();
  });

  it('returns null when the key id is re-labelled (it is authenticated)', () => {
    const box = createPinCipher(ring('k1', { k1, k2: k1 }));
    const e = { ...(box.encrypt('54321') as Record<string, string>), kid: 'k2' };
    expect(box.decrypt(e)).toBeNull();
  });

  it.each([null, undefined, '', 'text', 42, {}, { v: 1 }, { v: 2, alg: 'aes-256-gcm' }])('returns null for %j', (bad) => {
    expect(createPinCipher(ring()).decrypt(bad)).toBeNull();
  });

  it('rejects wrong IV length and short GCM authentication tags', () => {
    const box = createPinCipher(ring());
    const valid = box.encrypt('54321') as Record<string, string>;
    expect(box.decrypt({ ...valid, iv: randomBytes(16).toString('base64') })).toBeNull();
    expect(box.decrypt({ ...valid, iv: randomBytes(8).toString('base64') })).toBeNull();
    expect(box.decrypt({ ...valid, tag: Buffer.from(valid.tag!, 'base64').subarray(0, 12).toString('base64') })).toBeNull();
  });

  it('refuses to encrypt without the current key', () => {
    expect(() => createPinCipher(ring('missing')).encrypt('54321')).toThrow(/not available/);
  });
});

describe('keyringFromEnvironment', () => {
  it('reads a 32-byte base64 key', () => {
    const r = keyringFromEnvironment({ VITA_PIN_KEY_ID: 'a', VITA_PIN_KEY: k1.toString('base64') });
    expect(r.currentKeyId).toBe('a');
    expect(r.getKey('a')?.equals(k1)).toBe(true);
    expect(r.getKey('b')).toBeNull();
  });

  it('loads VITA_PIN_PREVIOUS_KEYS for decrypting rotated envelopes', () => {
    const oldBox = createPinCipher(keyringFromEnvironment({
      VITA_PIN_KEY_ID: 'k1',
      VITA_PIN_KEY: k1.toString('base64'),
    }));
    const envelope = oldBox.encrypt('98765');

    const rotatedRing = keyringFromEnvironment({
      VITA_PIN_KEY_ID: 'k2',
      VITA_PIN_KEY: k2.toString('base64'),
      VITA_PIN_PREVIOUS_KEYS: JSON.stringify({ k1: k1.toString('base64') }),
    });
    expect(rotatedRing.currentKeyId).toBe('k2');
    expect(createPinCipher(rotatedRing).decrypt(envelope)).toBe('98765');
  });

  it('rejects malformed or wrong-length VITA_PIN_PREVIOUS_KEYS', () => {
    expect(() => keyringFromEnvironment({
      VITA_PIN_KEY_ID: 'k2',
      VITA_PIN_KEY: k2.toString('base64'),
      VITA_PIN_PREVIOUS_KEYS: 'not-json',
    })).toThrow(/JSON object/);
    expect(() => keyringFromEnvironment({
      VITA_PIN_KEY_ID: 'k2',
      VITA_PIN_KEY: k2.toString('base64'),
      VITA_PIN_PREVIOUS_KEYS: JSON.stringify({ k1: randomBytes(16).toString('base64') }),
    })).toThrow(/32 bytes/);
  });

  it.each([
    [{}],
    [{ VITA_PIN_KEY_ID: 'a' }],
    [{ VITA_PIN_KEY: k1.toString('base64') }],
    [{ VITA_PIN_KEY_ID: '  ', VITA_PIN_KEY: k1.toString('base64') }],
  ])('throws when the variables are missing %j', (env) => {
    expect(() => keyringFromEnvironment(env)).toThrow(/required/);
  });

  it('throws for a key that is not 32 bytes', () => {
    expect(() =>
      keyringFromEnvironment({ VITA_PIN_KEY_ID: 'a', VITA_PIN_KEY: randomBytes(16).toString('base64') }),
    ).toThrow(/32 bytes/);
  });
});
