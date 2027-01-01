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

/** A saved return's bank numbers come back masked. A masked number that matches no saved one needs typing again. */
export class DirectDepositReentryRequiredError extends Error {
  readonly code = 'DIRECT_DEPOSIT_REENTRY_REQUIRED';
  constructor() {
    super('Enter the bank routing and account numbers again.');
  }
}

/** The sealed bank numbers could not be opened, for example after the key changed. Nothing is filed with masked numbers. */
export class DirectDepositUnreadableError extends Error {
  readonly code = 'DIRECT_DEPOSIT_UNREADABLE';
  constructor() {
    super('The saved bank numbers cannot be read. Enter them again before filing.');
  }
}

const isMasked = (value: unknown): value is string => typeof value === 'string' && value.startsWith('****');

/** A masked number from the form, replaced by the saved number it stands for. */
function resolveNumber(value: string | undefined, saved: string | undefined): string | undefined {
  if (!isMasked(value)) return value;
  if (typeof saved === 'string' && saved !== '' && maskLast4(saved) === value) return saved;
  throw new DirectDepositReentryRequiredError();
}

/**
 * Seals the bank numbers in `form1040Data` before it is stored. A sealed copy
 * sent in by the caller is dropped. When the form sends back the masked numbers
 * a saved return showed, `previousForm1040Data` supplies the real ones.
 */
export function sealDirectDepositInForm1040Data(
  form1040Data: Record<string, unknown> | null | undefined,
  previousForm1040Data?: Record<string, unknown> | null,
): Record<string, unknown> | null | undefined {
  if (!form1040Data || typeof form1040Data !== 'object') return form1040Data;
  const {
    directDepositEncrypted: _fromCaller,
    refundRoutingNumber: legacyRouting,
    refundAccountNumber: legacyAccount,
    refundAccountType: legacyAccountType,
    form8888Allocations: legacyAllocations,
    ...data
  } = form1040Data;
  // Form 8888 accounts sent at the top level are sealed with the rest.
  if (!data.directDeposit && Array.isArray(legacyAllocations) && legacyAllocations.length > 0) {
    data.directDeposit = {
      mode: 'split_8888',
      allocations: legacyAllocations.map((item) => {
        const a = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          routingNumber: typeof a.routingNumber === 'string' ? a.routingNumber : undefined,
          accountNumber: typeof a.accountNumber === 'string' ? a.accountNumber : undefined,
          accountType: typeof a.accountType === 'string' ? a.accountType : undefined,
          amountDollars:
            typeof a.amountDollars === 'string'
              ? a.amountDollars
              : typeof a.amountCents === 'number'
                ? String(a.amountCents / 100)
                : undefined,
        };
      }),
    };
  }
  // Older stored returns kept one account in top-level fields. They are sealed too.
  if (!data.directDeposit && (legacyRouting || legacyAccount)) {
    data.directDeposit = {
      mode: 'single',
      routingNumber: typeof legacyRouting === 'string' ? legacyRouting : undefined,
      accountNumber: typeof legacyAccount === 'string' ? legacyAccount : undefined,
      accountType: typeof legacyAccountType === 'string' ? legacyAccountType : undefined,
    };
  }
  const dd = data.directDeposit as PlainDirectDeposit | undefined;
  if (!dd || typeof dd !== 'object' || (dd.mode !== 'single' && dd.mode !== 'split_8888')) {
    return data;
  }

  // The saved numbers are opened only when the form sent back masked ones, so
  // newly typed numbers replace a saved copy even if it can no longer be opened.
  const sentMasked =
    isMasked(dd.routingNumber) ||
    isMasked(dd.accountNumber) ||
    (Array.isArray(dd.allocations) && dd.allocations.some((a) => isMasked(a.routingNumber) || isMasked(a.accountNumber)));
  const saved =
    sentMasked && previousForm1040Data && typeof previousForm1040Data === 'object'
      ? unsealDirectDepositFromForm1040Data(previousForm1040Data)
      : undefined;
  const savedAllocations = Array.isArray(saved?.allocations) ? saved!.allocations! : [];
  const plain: PlainDirectDeposit = {
    ...dd,
    routingNumber: resolveNumber(dd.routingNumber, saved?.routingNumber),
    accountNumber: resolveNumber(dd.accountNumber, saved?.accountNumber),
    allocations: Array.isArray(dd.allocations)
      ? dd.allocations.map((a, index) => ({
          ...a,
          routingNumber: resolveNumber(a.routingNumber, savedAllocations[index]?.routingNumber),
          accountNumber: resolveNumber(a.accountNumber, savedAllocations[index]?.accountNumber),
        }))
      : dd.allocations,
  };

  const hasNumbers =
    Boolean(plain.routingNumber || plain.accountNumber) ||
    (plain.allocations ?? []).some((a) => Boolean(a.routingNumber || a.accountNumber));
  if (!hasNumbers) return data;

  const sealed = encryptJson(plain);
  const masked: PlainDirectDeposit = {
    mode: plain.mode,
    accountType: plain.accountType,
    routingNumber: plain.routingNumber ? maskLast4(plain.routingNumber) : '',
    accountNumber: plain.accountNumber ? maskLast4(plain.accountNumber) : '',
    allocations: Array.isArray(plain.allocations)
      ? plain.allocations.map((a) => ({
          accountType: a.accountType,
          amountDollars: a.amountDollars,
          routingNumber: a.routingNumber ? maskLast4(a.routingNumber) : '',
          accountNumber: a.accountNumber ? maskLast4(a.accountNumber) : '',
        }))
      : [],
  };

  return {
    ...data,
    directDeposit: masked,
    directDepositEncrypted: sealed,
  };
}

/**
 * The real bank numbers, for filing documents only. A return saved before
 * sealing existed keeps plain numbers and reads as it is. A sealed copy that
 * cannot be opened throws, so no document goes out with masked numbers.
 */
export function unsealDirectDepositFromForm1040Data(
  form1040Data: Record<string, unknown>,
): PlainDirectDeposit | undefined {
  if (form1040Data.directDepositEncrypted) {
    const decrypted = decryptJson<PlainDirectDeposit>(form1040Data.directDepositEncrypted);
    if (!decrypted) throw new DirectDepositUnreadableError();
    return decrypted;
  }
  const dd = form1040Data.directDeposit as PlainDirectDeposit | undefined;
  if (dd && typeof dd === 'object') return dd;
  const { refundRoutingNumber, refundAccountNumber, refundAccountType } = form1040Data;
  if (typeof refundRoutingNumber === 'string' || typeof refundAccountNumber === 'string') {
    return {
      mode: 'single',
      routingNumber: typeof refundRoutingNumber === 'string' ? refundRoutingNumber : undefined,
      accountNumber: typeof refundAccountNumber === 'string' ? refundAccountNumber : undefined,
      accountType: typeof refundAccountType === 'string' ? refundAccountType : undefined,
    };
  }
  return undefined;
}

/** form1040Data for a response: the sealed copy never leaves the server, and older top-level numbers go out masked. */
export function withoutSealedDirectDeposit(form1040Data: unknown): unknown {
  if (!form1040Data || typeof form1040Data !== 'object' || Array.isArray(form1040Data)) return form1040Data;
  const { directDepositEncrypted: _sealed, ...rest } = form1040Data as Record<string, unknown>;
  for (const key of ['refundRoutingNumber', 'refundAccountNumber'] as const) {
    if (typeof rest[key] === 'string') rest[key] = maskLast4(rest[key] as string);
  }
  if (Array.isArray(rest.form8888Allocations)) {
    rest.form8888Allocations = rest.form8888Allocations.map((item) => {
      const a = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        ...a,
        ...(typeof a.routingNumber === 'string' ? { routingNumber: maskLast4(a.routingNumber) } : {}),
        ...(typeof a.accountNumber === 'string' ? { accountNumber: maskLast4(a.accountNumber) } : {}),
      };
    });
  }
  return rest;
}
