import { afterEach, describe, expect, it, vi } from 'vitest';
import { bridgeTransport } from '../../server/filing/mefTransport';

const input = { submissionId: 'id-1', xml: '<Return/>' };
afterEach(() => vi.restoreAllMocks());

describe('bridgeTransport', () => {
  it('posts the signed XML unchanged with the submission ID', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<ok/>', { status: 200 }));
    await expect(bridgeTransport('https://bridge.test').send(input)).resolves.toEqual({ httpStatus: 200, body: '<ok/>' });
    expect(fetchMock).toHaveBeenCalledWith('https://bridge.test', expect.objectContaining({
      method: 'POST', body: '<Return/>', redirect: 'manual',
      headers: { 'Content-Type': 'application/xml', 'X-MeF-Submission-ID': 'id-1' },
    }));
  });

  it('throws network errors so the caller can retry', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));
    await expect(bridgeTransport('https://bridge.test').send(input)).rejects.toThrow('timeout');
  });
});
