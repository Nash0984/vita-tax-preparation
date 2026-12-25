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

export function assertCapabilityPayload(payload: CapabilityPayload): void {
  if (!payload || typeof payload !== 'object' ||
      typeof payload.subject !== 'string' || !payload.subject ||
      typeof payload.action !== 'string' || !payload.action ||
      typeof payload.resource !== 'string' || !payload.resource ||
      typeof payload.nonce !== 'string' || !payload.nonce ||
      !Number.isSafeInteger(payload.issuedAt) ||
      !Number.isSafeInteger(payload.expiresAt) ||
      payload.expiresAt <= payload.issuedAt) {
    throw new DocumentSecurityError('INVALID_CAPABILITY', 'Capability payload is invalid.');
  }
}