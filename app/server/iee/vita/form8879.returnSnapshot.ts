import crypto from 'crypto';

const VOLATILE_RETURN_FIELDS = new Set([
  'efileStatus',
  'efileSubmittedAt',
  'efileAcceptedAt',
  'efileRejectedAt',
  'efileTransmissionId',
  'efileRejectionCodes',
  'validationErrors',
  'qualityReview',
  'createdAt',
  'updatedAt',
]);

function canonicalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  return value;
}

/**
 * Create the exact, deterministic return snapshot that the Form 8879 signature
 * is associated with. Lifecycle-only fields are excluded because the e-file
 * workflow updates them after the taxpayer signs; return identity, tax data,
 * amendment data, and all form data remain bound to the signature.
 *
 * The snapshot is hashed by SignatureService and is not stored as plaintext in
 * the signature request.
 */
export function createForm8879ReturnSnapshot(
  returnRecord: object,
  amendedOriginalReturn?: object | null,
): string {
  const record = returnRecord as Record<string, unknown>;
  const returnContent = Object.fromEntries(
    Object.keys(record)
      .filter((key) => !VOLATILE_RETURN_FIELDS.has(key))
      .sort()
      .map((key) => [key, canonicalize(record[key])]),
  );
  const originalRecord = amendedOriginalReturn as
    | Record<string, unknown>
    | null
    | undefined;
  const amendedOriginalContent =
    record.isAmended === true
      ? originalRecord
        ? canonicalize({
            id: originalRecord.id,
            refundAmount: originalRecord.refundAmount,
            amountOwed: originalRecord.amountOwed,
            efileSubmittedAt: originalRecord.efileSubmittedAt,
          })
        : null
      : undefined;

  return JSON.stringify({
    documentType: 'IRS_FORM_8879_RETURN_SNAPSHOT',
    snapshotVersion: 1,
    returnContent,
    ...(record.isAmended === true ? { amendedOriginalContent } : {}),
  });
}

/**
 * Pure check used before starting the ERO step and before e-file transmission.
 * This binds the signature request to this return, rather than merely to a
 * matching return ID.
 */
export function isForm8879RequestBoundToReturn(input: {
  returnId: string;
  returnRecord: object;
  amendedOriginalReturn?: object | null;
  signatureRequest: {
    documentId: string;
    documentType: string;
    documentHash: string;
    signerId: string;
    status: string;
    signatureData?: {
      typedName?: string;
      consentText?: string;
      consentAccepted?: boolean;
    };
  } | null;
  taxpayerUserId: string | null;
  expectedConsentText: string;
}): boolean {
  const request = input.signatureRequest;
  if (
    !request ||
    request.documentId !== `form8879-${input.returnId}` ||
    request.documentType !== 'tax_authorization' ||
    request.status !== 'signed' ||
    !input.taxpayerUserId ||
    request.signerId !== input.taxpayerUserId ||
    !request.signatureData?.typedName?.trim() ||
    request.signatureData.consentAccepted !== true ||
    request.signatureData.consentText !== input.expectedConsentText
  ) {
    return false;
  }

  const returnRecord = input.returnRecord as Record<string, unknown>;
  if (returnRecord.isAmended === true) {
    const originalRecord = input.amendedOriginalReturn as
      | Record<string, unknown>
      | null
      | undefined;
    if (
      !originalRecord ||
      !returnRecord.originalReturnId ||
      !originalRecord.id ||
      originalRecord.id !== returnRecord.originalReturnId ||
      !originalRecord.efileSubmittedAt
    ) {
      return false;
    }
  }

  const currentHash = crypto
    .createHash('sha256')
    .update(
      createForm8879ReturnSnapshot(
        input.returnRecord,
        input.amendedOriginalReturn,
      ),
    )
    .digest('hex');
  return request.documentHash === currentHash;
}