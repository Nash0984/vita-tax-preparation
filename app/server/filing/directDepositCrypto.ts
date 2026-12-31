/**
 * Authenticated AES-256-GCM encryption at rest for direct-deposit and Form 8888
 * bank routing/account numbers inside `form1040Data`.
 *
 * Plaintext routing and account numbers are sealed into `directDepositEncrypted`
 * before persistence, leaving only masked last-4 values in `directDeposit` for
 * UI display. Decryption happens only at the PDF/XML document-generation
 * boundary in `buildReturnDocumentData`.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { deriveIntegrityKey } from '../compliance/audit';

export interface SealedEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ct: string;
}

export interface PlainDirectDeposit {
  mode?: string;
  routingNumber?: string;
  accountType?: string;
  accountNumber?: string;
  allocations?: Array<{
    routingNumber?: string;
    accountType?: string;
    accountNumber?: string;
    amountDollars?: string;
  }>;
}

function getKey(): Buffer {
  return deriveIntegrityKey('direct-deposit-v1');
}

function maskLast4(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('****')) return trimmed;
  return `****${trimmed.slice(-4)}`;
}

function encryptJson(payload: unknown): SealedEnvelope {
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('direct-deposit-v1', 'utf8'));
  const ct = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

function decryptJson<T>(envelope: unknown): T | null {
  try {
    const e = envelope as Partial<SealedEnvelope> | null;
    if (!e || e.v !== 1 || e.alg !== 'aes-256-gcm' || !e.iv || !e.tag || !e.ct) {
      return null;
    }
    const iv = Buffer.from(e.iv, 'base64');
    const tag = Buffer.from(e.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', getKey(), iv, {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from('direct-deposit-v1', 'utf8'));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(e.ct, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plain) as T;
  } catch {
    return null;
  }
}

export function sealDirectDepositInForm1040Data(
  form1040Data: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null | undefined {
  if (!form1040Data || typeof form1040Data !== 'object') return form1040Data;
  const dd = form1040Data.directDeposit as PlainDirectDeposit | undefined;
  if (!dd || typeof dd !== 'object') return form1040Data;

  const hasSinglePlain =
    dd.mode === 'single' &&
    typeof dd.routingNumber === 'string' &&
    !dd.routingNumber.startsWith('****') &&
    typeof dd.accountNumber === 'string' &&
    !dd.accountNumber.startsWith('****');

  const hasSplitPlain =
    dd.mode === 'split_8888' &&
    Array.isArray(dd.allocations) &&
    dd.allocations.some(
      (a) =>
        (typeof a.routingNumber === 'string' && !a.routingNumber.startsWith('****')) ||
        (typeof a.accountNumber === 'string' && !a.accountNumber.startsWith('****')),
    );

  if (!hasSinglePlain && !hasSplitPlain) {
    return form1040Data;
  }

  const sealed = encryptJson(dd);
  const masked: PlainDirectDeposit = {
    mode: dd.mode,
    accountType: dd.accountType,
    routingNumber: dd.routingNumber ? maskLast4(dd.routingNumber) : '',
    accountNumber: dd.accountNumber ? maskLast4(dd.accountNumber) : '',
    allocations: Array.isArray(dd.allocations)
      ? dd.allocations.map((a) => ({
          accountType: a.accountType,
          amountDollars: a.amountDollars,
          routingNumber: a.routingNumber ? maskLast4(a.routingNumber) : '',
          accountNumber: a.accountNumber ? maskLast4(a.accountNumber) : '',
        }))
      : [],
  };

  return {
    ...form1040Data,
    directDeposit: masked,
    directDepositEncrypted: sealed,
  };
}

export function unsealDirectDepositFromForm1040Data(
  form1040Data: Record<string, unknown>,
): PlainDirectDeposit | undefined {
  if (form1040Data.directDepositEncrypted) {
    const decrypted = decryptJson<PlainDirectDeposit>(
      form1040Data.directDepositEncrypted,
    );
    if (decrypted) return decrypted;
  }
  const dd = form1040Data.directDeposit as PlainDirectDeposit | undefined;
  return dd && typeof dd === 'object' ? dd : undefined;
}
