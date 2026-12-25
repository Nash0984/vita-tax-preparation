import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertCapabilityPayload, CapabilityPayload, SignedCapability } from './contracts.js';
import { DocumentSecurityError } from './errors.js';

function canonical(payload: CapabilityPayload): string {
  assertCapabilityPayload(payload);
  return [payload.subject, payload.action, payload.resource, payload.nonce,
    payload.issuedAt, payload.expiresAt].map(String).join('\u001f');
}

function signature(payload: CapabilityPayload, secret: string): Buffer {
  if (!secret) throw new DocumentSecurityError('INVALID_INPUT', 'Signing secret is required.');
  return createHmac('sha256', secret).update(canonical(payload), 'utf8').digest();
}

export function signCapability(payload: CapabilityPayload, secret: string): SignedCapability {
  return { ...payload, signature: signature(payload, secret).toString('base64url') };
}

export function verifyCapability(
  capability: SignedCapability,
  secret: string,
  now = Math.floor(Date.now() / 1000),
): CapabilityPayload {
  assertCapabilityPayload(capability);
  if (typeof capability.signature !== 'string') {
    throw new DocumentSecurityError('INVALID_CAPABILITY', 'Capability signature is invalid.');
  }
  const expected = signature(capability, secret);
  let actual: Buffer;
  try { actual = Buffer.from(capability.signature, 'base64url'); }
  catch { throw new DocumentSecurityError('INVALID_CAPABILITY', 'Capability signature is invalid.'); }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new DocumentSecurityError('INVALID_CAPABILITY', 'Capability signature is invalid.');
  }
  if (!Number.isSafeInteger(now) || now < capability.issuedAt || now >= capability.expiresAt) {
    throw new DocumentSecurityError('EXPIRED_CAPABILITY', 'Capability is expired or not yet valid.');
  }
  return {
    subject: capability.subject, action: capability.action, resource: capability.resource,
    nonce: capability.nonce, issuedAt: capability.issuedAt, expiresAt: capability.expiresAt,
  };
}