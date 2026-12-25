/**
 * Ports for the Form 8879 ceremony. The ceremony holds the rules. The
 * database, signature provider, encryption and clock are injected, so each can
 * be faked in tests and swapped by a deployment.
 */

/** A federal return as the ceremony sees it. Other fields are hashed into the signed snapshot. */
export interface Form8879ReturnRecord {
  id: string;
  /** The taxpayer account linked to the return. */
  userId?: string | null;
  /** The spouse's own account on a married filing jointly return. */
  spouseUserId?: string | null;
  tenantId?: string | null;
  isAmended?: boolean | null;
  originalReturnId?: string | null;
  efileSubmittedAt?: Date | null;
  [field: string]: unknown;
}

export type Form8879Phase = 'pending_taxpayer' | 'pending_ero' | 'complete';

export interface EroAttestationRecord {
  id: string;
  federalReturnId: string;
  tenantId: string | null;
  status: Form8879Phase;
  taxpayerSignatureRequestId: string | null;
  taxpayerSignedAt: Date | null;
  taxpayerTypedName: string | null;
  /** Joint returns: the spouse's signature request, time and typed name. */
  spouseSignatureRequestId: string | null;
  spouseSignedAt: Date | null;
  spouseTypedName: string | null;
  /** Opaque ciphertext from SecretBox.encrypt. */
  eroPinEncrypted: unknown | null;
  preparerAttestation: boolean;
  preparerUserId: string | null;
  preparerName: string | null;
  attestedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Form8879Store {
  getReturn(returnId: string): Promise<Form8879ReturnRecord | null>;
  getAttestation(returnId: string): Promise<EroAttestationRecord | null>;
  insertAttestation(record: EroAttestationRecord): Promise<void>;
  /** Unconditional update. */
  updateAttestation(returnId: string, patch: Partial<EroAttestationRecord>): Promise<void>;
  /**
   * Compare-and-set: apply the patch only while the status is one of `expected`.
   * Returns false when no row matched, so two concurrent attestations cannot both win.
   */
  updateAttestationIfStatus(
    returnId: string,
    expected: readonly Form8879Phase[],
    patch: Partial<EroAttestationRecord>,
  ): Promise<boolean>;
}

export interface SignatureRequestView {
  id: string;
  documentId: string;
  documentType: string;
  documentHash: string;
  signerId: string;
  status: string; // pending | viewed | signed | expired | voided
  expiresAt: Date;
  signedAt?: Date;
  signatureData?: {
    typedName?: string;
    consentText?: string;
    consentAccepted?: boolean;
  };
}

export interface SignaturePort {
  getSignatureRequest(requestId: string): Promise<SignatureRequestView | null>;
  createSignatureRequest(input: {
    documentType: 'tax_authorization';
    documentId: string;
    documentContent: string;
    signerEmail: string;
    signerName: string;
    signerRole: 'applicant';
    signerId: string;
    expirationHours: number;
    customConsentText: string;
    tenantId: string;
  }): Promise<{ requestId: string; signingUrl: string; expiresAt: Date }>;
  voidSignatureRequest(requestId: string, reason: string, voidedBy: string): Promise<void>;
  /** True only when the stored signature still covers exactly this content. */
  verifySignature(requestId: string, documentContent: string): Promise<{ isValid: boolean }>;
}

/** Authenticated encryption for the ERO PIN. */
export interface SecretBox {
  encrypt(plaintext: string): unknown;
  /** Null when the ciphertext cannot be opened. */
  decrypt(ciphertext: unknown): string | null;
}

export interface CeremonyLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface Form8879Deps {
  store: Form8879Store;
  signatures: SignaturePort;
  secretBox: SecretBox;
  logger: CeremonyLogger;
  now(): Date;
  /** Random attestation id, e.g. `ero_` plus 32 hex characters. */
  newAttestationId(): string;
  /** The ERO's six-digit EFIN, or null when not configured. */
  eroEfin(): string | null;
}
