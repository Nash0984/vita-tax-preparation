/**
 * Key provider for the SSN blind index.
 *
 * One master key per key id lives in the deployment's key service. The key for
 * a tenant is derived from it with HKDF-SHA-256, salted with the tenant id, so
 * one taxpayer gets different index values at two sites and a leak of one
 * tenant's derived key does not give another's. A key id is stored on every
 * index row. Rotation adds a new current key and keeps older ids accepted for
 * lookups until their rows are purged at season end.
 *
 * No key is in code or in the repository. Missing or short keys fail closed.
 *
 * Standards: NIST SP 800-57 (key management), NIST SP 800-108 (key derivation),
 * IRS Pub 1075.
 */
import { createHmac, hkdfSync } from 'node:crypto';

export interface BlindIndexKeyring {
  /** Key id written on new rows. */
  readonly currentKeyId: string;
  /** Every key id a lookup tries, current first. */
  acceptedKeyIds(): string[];
  /** Lowercase hex HMAC-SHA-256 of the 9 SSN digits under the tenant key for keyId. */
  index(keyId: string, tenantId: string, digits: string): string;
}

const MIN_KEY_BYTES = 32;
const HKDF_INFO = 'vita-ssn-blind-index/v1';
const DIGITS_ONLY = /^\d{9}$/;

export class BlindIndexKeyError extends Error {
  readonly code = 'BLIND_INDEX_KEY_UNAVAILABLE';
}

export interface MasterKeys {
  currentKeyId: string;
  /** key id to master key bytes. Must include currentKeyId. */
  keys: ReadonlyMap<string, Buffer>;
}

export function createBlindIndexKeyring(master: MasterKeys): BlindIndexKeyring {
  if (master.currentKeyId.trim() === '') throw new BlindIndexKeyError('Blind index key id is empty.');
  master.keys.forEach((key, id) => {
    if (id.trim() === '' || key.length < MIN_KEY_BYTES) {
      throw new BlindIndexKeyError(`Blind index key "${id}" must be at least ${MIN_KEY_BYTES} bytes.`);
    }
  });
  if (!master.keys.has(master.currentKeyId)) {
    throw new BlindIndexKeyError('The current blind index key id has no key.');
  }
  const ids = [master.currentKeyId, ...[...master.keys.keys()].filter((id) => id !== master.currentKeyId)];
  const derived = new Map<string, Buffer>();
  const tenantKey = (keyId: string, tenantId: string): Buffer => {
    const cacheKey = `${keyId}\u0000${tenantId}`;
    const cached = derived.get(cacheKey);
    if (cached) return cached;
    const masterKey = master.keys.get(keyId);
    if (!masterKey) throw new BlindIndexKeyError(`Unknown blind index key id "${keyId}".`);
    const key = Buffer.from(hkdfSync('sha256', masterKey, Buffer.from(tenantId, 'utf8'), HKDF_INFO, MIN_KEY_BYTES));
    derived.set(cacheKey, key);
    return key;
  };
  return {
    currentKeyId: master.currentKeyId,
    acceptedKeyIds: () => [...ids],
    index(keyId, tenantId, digits) {
      if (tenantId.trim() === '') throw new BlindIndexKeyError('A tenant id is required.');
      if (!DIGITS_ONLY.test(digits)) throw new BlindIndexKeyError('The index takes exactly 9 digits.');
      return createHmac('sha256', tenantKey(keyId, tenantId)).update(digits, 'utf8').digest('hex');
    },
  };
}

function decodeKey(value: string, label: string): Buffer {
  const bytes = Buffer.from(value.trim(), 'base64');
  if (bytes.length < MIN_KEY_BYTES) throw new BlindIndexKeyError(`${label} must decode to at least ${MIN_KEY_BYTES} bytes.`);
  return bytes;
}

/**
 * VITA_SSN_INDEX_KEY_ID and VITA_SSN_INDEX_KEY (base64, 32 bytes or more) name the
 * current key. VITA_SSN_INDEX_PREVIOUS_KEYS is optional JSON {"id":"base64",...}
 * for keys still accepted during rotation. Throws when the current key is missing.
 */
export function blindIndexKeyringFromEnvironment(env: NodeJS.ProcessEnv = process.env): BlindIndexKeyring {
  const keyId = env.VITA_SSN_INDEX_KEY_ID?.trim();
  const key = env.VITA_SSN_INDEX_KEY;
  if (!keyId || !key) throw new BlindIndexKeyError('VITA_SSN_INDEX_KEY_ID and VITA_SSN_INDEX_KEY are required.');
  const keys = new Map<string, Buffer>([[keyId, decodeKey(key, 'VITA_SSN_INDEX_KEY')]]);
  const previous = env.VITA_SSN_INDEX_PREVIOUS_KEYS;
  if (previous && previous.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(previous);
    } catch {
      throw new BlindIndexKeyError('VITA_SSN_INDEX_PREVIOUS_KEYS must be JSON.');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new BlindIndexKeyError('VITA_SSN_INDEX_PREVIOUS_KEYS must be a JSON object.');
    }
    Object.entries(parsed).forEach(([id, value]) => {
      if (id !== keyId) keys.set(id, decodeKey(String(value), `Previous key "${id}"`));
    });
  }
  return createBlindIndexKeyring({ currentKeyId: keyId, keys });
}
