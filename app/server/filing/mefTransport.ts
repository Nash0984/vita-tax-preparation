/**
 * How a signed return leaves the server. The filing rules (status, retry, audit)
 * stay in mefTransmission.service.ts, so another transport can replace this one.
 */
import { MEF_SUBMISSION_ID_HEADER } from './mefSubmissionId';

export interface MefTransport {
  /** Network errors are thrown. An unreadable reply body comes back empty. */
  send(input: { submissionId: string; xml: string }): Promise<{ httpStatus: number; body: string }>;
}

const TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function bridgeTransport(endpoint: string): MefTransport {
  return {
    async send({ submissionId, xml }) {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/xml', [MEF_SUBMISSION_ID_HEADER]: submissionId },
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        body: xml,
      });
      const body = await readBoundedText(resp, MAX_BODY_BYTES).catch(() => '');
      return { httpStatus: resp.status, body };
    },
  };
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`MeF response exceeded ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}
