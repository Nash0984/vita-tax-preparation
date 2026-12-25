import { DocumentSecurityError } from './errors.js';
import { SupportedContentType } from './contracts.js';

const PDF = Buffer.from('%PDF-');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function startsWith(bytes: Uint8Array, marker: Uint8Array): boolean {
  return bytes.length >= marker.length && marker.every((v, i) => bytes[i] === v);
}

export function validateContent(
  data: Uint8Array,
  contentType: string,
  options: { allowPlainText?: boolean } = {},
): asserts data is Uint8Array {
  if (!(data instanceof Uint8Array) || typeof contentType !== 'string') {
    throw new DocumentSecurityError('INVALID_INPUT', 'Content and content type are required.');
  }
  const type = contentType.toLowerCase();
  const allowed = new Set<SupportedContentType>([
    'application/pdf', 'image/jpeg', 'image/png', 'image/heic',
    ...(options.allowPlainText ? ['text/plain' as const] : []),
  ]);
  if (!allowed.has(type as SupportedContentType)) {
    throw new DocumentSecurityError('UNSUPPORTED_CONTENT_TYPE', 'Content type is not allowed.');
  }
  let valid = false;
  if (type === 'application/pdf') valid = startsWith(data, PDF);
  else if (type === 'image/jpeg') valid = startsWith(data, new Uint8Array([0xff, 0xd8, 0xff]));
  else if (type === 'image/png') valid = startsWith(data, PNG);
  else if (type === 'image/heic') {
    valid = data.length >= 12 && String.fromCharCode(...data.slice(4, 8)) === 'ftyp' &&
      ['heic', 'heix', 'hevc', 'hevx'].includes(String.fromCharCode(...data.slice(8, 12)));
  } else {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      valid = !text.includes('\u0000');
    } catch { valid = false; }
  }
  if (!valid) throw new DocumentSecurityError('CONTENT_MISMATCH', 'Content does not match its declared type.');
}