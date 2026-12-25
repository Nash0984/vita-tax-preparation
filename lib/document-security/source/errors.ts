export type DocumentSecurityErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_FILENAME'
  | 'UNSUPPORTED_CONTENT_TYPE'
  | 'CONTENT_MISMATCH'
  | 'INVALID_CAPABILITY'
  | 'EXPIRED_CAPABILITY'
  | 'DIGEST_FAILURE';

export class DocumentSecurityError extends Error {
  readonly code: DocumentSecurityErrorCode;

  constructor(code: DocumentSecurityErrorCode, message: string) {
    super(message);
    this.name = 'DocumentSecurityError';
    this.code = code;
  }
}