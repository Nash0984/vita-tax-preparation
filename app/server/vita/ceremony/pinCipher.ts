/**
 * AES-256-GCM envelope for the ERO PIN at rest.
 *
 * The key comes from the deployment (a key service or environment secret),
 * never from code or the database. Each envelope names its key id, so a new key
 * can be added and old envelopes still open. A wrong key, a changed envelope or
 * a malformed one all give null from decrypt. Nothing here logs the plaintext.
 *
 * Standards: NIST SP 800-38D (GCM, 96-bit random IV), NIST SP 800-57 key
 * management by key id, IRS Pub 1075 encryption of FTI at rest.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SecretBox } from './ports';

export interface PinKeyring {
  /** The key id used for new envelopes. */
  currentKeyId: string;
  /** 32-byte key for an id, or null when unknown. */
  getKey(keyId: string): Buffer | null;
}

export interface PinEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  kid: string;
  iv: string;
  tag: string;
  ct: string;
}

const b64 = (b: Buffer) => b.toString('base64');

/** Keyring from `VITA_PIN_KEY_ID`, `VITA_PIN_KEY` (32 bytes, base64), and optional `VITA_PIN_PREVIOUS_KEYS` JSON map. */
export function keyringFromEnvironment(env: NodeJS.ProcessEnv = process.env): PinKeyring {
  const keyId = env.VITA_PIN_KEY_ID?.trim();
  const raw = env.VITA_PIN_KEY?.trim();
  if (!keyId || !raw) {
    throw new Error('VITA_PIN_KEY_ID and VITA_PIN_KEY are required to protect the ERO PIN.');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('VITA_PIN_KEY must be 32 bytes, base64 encoded.');
  }
  const keys = new Map<string, Buffer>([[keyId, key]]);
  const previousRaw = env.VITA_PIN_PREVIOUS_KEYS?.trim();
  if (previousRaw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(previousRaw);
    } catch {
      throw new Error('VITA_PIN_PREVIOUS_KEYS must be a JSON object mapping key IDs to 32-byte base64 keys.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('VITA_PIN_PREVIOUS_KEYS must be a JSON object mapping key IDs to 32-byte base64 keys.');
    }
    for (const [prevId, prevValue] of Object.entries(parsed as Record<string, unknown>)) {
      if (!prevId.trim() || typeof prevValue !== 'string') {
        throw new Error('VITA_PIN_PREVIOUS_KEYS entries must be non-empty key IDs mapped to base64 strings.');
      }
      const prevKey = Buffer.from(prevValue.trim(), 'base64');
      if (prevKey.length !== 32) {
        throw new Error(`Previous PIN key "${prevId}" must be 32 bytes, base64 encoded.`);
      }
      if (!keys.has(prevId)) keys.set(prevId, prevKey);
    }
  }
  return { currentKeyId: keyId, getKey: (id) => keys.get(id) ?? null };
}

export function createPinCipher(keyring: PinKeyring): SecretBox {
  return {
    encrypt(plaintext: string): PinEnvelope {
      const key = keyring.getKey(keyring.currentKeyId);
      if (!key || key.length !== 32) throw new Error('The current PIN key is not available.');
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      // The key id is authenticated, so an envelope cannot be re-labelled.
      cipher.setAAD(Buffer.from(keyring.currentKeyId, 'utf8'));
      const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return {
        v: 1,
        alg: 'aes-256-gcm',
        kid: keyring.currentKeyId,
        iv: b64(iv),
        tag: b64(cipher.getAuthTag()),
        ct: b64(ct),
      };
    },
    decrypt(ciphertext: unknown): string | null {
      try {
        const e = ciphertext as Partial<PinEnvelope> | null;
        if (!e || e.v !== 1 || e.alg !== 'aes-256-gcm') return null;
        if (!e.kid || !e.iv || !e.tag || !e.ct) return null;
        const key = keyring.getKey(e.kid);
        if (!key || key.length !== 32) return null;
        const iv = Buffer.from(e.iv, 'base64');
        const tag = Buffer.from(e.tag, 'base64');
        // NIST SP 800-38D: require full 96-bit IV and 128-bit GCM authentication tag.
        if (iv.length !== 12 || tag.length !== 16) return null;
        const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
        decipher.setAAD(Buffer.from(e.kid, 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(Buffer.from(e.ct, 'base64')), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
