import { basename } from 'node:path';
import { DocumentSecurityError } from './errors.js';

/** Produces a safe display/storage name without retaining path semantics. */
export function normalizeFilename(input: string): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 255) {
    throw new DocumentSecurityError('INVALID_FILENAME', 'Filename is invalid.');
  }
  const normalized = basename(input.normalize('NFKC').replaceAll('\\', '/'))
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._() -]/gu, '_')
    .replace(/^\.+$/, '')
    .trim();
  if (!normalized || normalized === '.' || normalized === '..') {
    throw new DocumentSecurityError('INVALID_FILENAME', 'Filename is invalid.');
  }
  return normalized.slice(0, 255);
}