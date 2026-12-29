import { DocumentSecurityError } from './errors.js';

export type SupportedContentType =
  | 'application/pdf'
  | 'image/jpeg'
  | 'image/png'
  | 'image/heic'
  | 'text/plain';

export interface UploadMetadata {
  filename: string;
  contentType: SupportedContentType;
  size: number;
  digestSha256?: string;
}

export interface CapabilityPayload {
  subject: string;
  action: string;
  resource: string;
  nonce: string;
  issuedAt: number;
  expiresAt: number;
}

export interface SignedCapability extends CapabilityPayload {
  signature: string;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function assertCapabilityPayload(payload: CapabilityPayload): void {
  if (!payload || typeof payload !== 'object' ||
      typeof payload.subject !== 'string' || !payload.subject ||
      typeof payload.action !== 'string' || !payload.action ||
      typeof payload.resource !== 'string' || !payload.resource ||
      typeof payload.nonce !== 'string' || !payload.nonce ||
      CONTROL_CHAR_RE.test(payload.subject) ||
      CONTROL_CHAR_RE.test(payload.action) ||
      CONTROL_CHAR_RE.test(payload.resource) ||
      CONTROL_CHAR_RE.test(payload.nonce) ||
      !Number.isSafeInteger(payload.issuedAt) ||
      !Number.isSafeInteger(payload.expiresAt) ||
      payload.expiresAt <= payload.issuedAt) {
    throw new DocumentSecurityError('INVALID_CAPABILITY', 'Capability payload is invalid.');
  }
}