import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { DocumentSecurityError } from './errors.js';

export function sha256(data: Uint8Array): string {
  try { return createHash('sha256').update(data).digest('hex'); }
  catch { throw new DocumentSecurityError('DIGEST_FAILURE', 'Unable to calculate digest.'); }
}

export async function sha256Stream(stream: AsyncIterable<Uint8Array> | Readable): Promise<string> {
  const hash = createHash('sha256');
  try {
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest('hex');
  } catch {
    throw new DocumentSecurityError('DIGEST_FAILURE', 'Unable to calculate digest.');
  }
}