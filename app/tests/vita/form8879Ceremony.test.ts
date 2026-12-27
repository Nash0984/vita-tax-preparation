import { beforeEach, describe, expect, it } from 'vitest';
import {
  IRS_FORM_8879_TAXPAYER_CONSENT,
  createForm8879Service,
  validateEroPin,
} from '../../server/vita/ceremony/form8879';
import { makeDeps, practiceReturn } from './ceremonyFakes';

type Ctx = ReturnType<typeof makeDeps> & { svc: ReturnType<typeof createForm8879Service> };
let c: Ctx;

function setup(efin?: string | null): Ctx {
  const base = makeDeps({ efin });
  return { ...base, svc: createForm8879Service(base.deps) };
}

async function startAndSign(ctx: Ctx, returnId = 'ret-1') {
  const started = await ctx.svc.createTaxpayerSignatureRequest(returnId, 't@example.test', 'Practice Taxpayer', 'taxpayer-1', 't1');
  ctx.signatures.sign(started.signatureRequestId);
  return started;
}

const ero = { returnId: 'ret-1', eroPin: 54321, preparerUserId: 'ero-1', preparerName: 'Practice ERO' };

beforeEach(() => {
  c = setup();
  c.store.returns.set('ret-1', practiceReturn());
});

describe('validateEroPin', () => {
  it.each([10000, 54321, 99999])('accepts %i', (pin) => expect(validateEroPin(pin).valid).toBe(true));
  it.each([9999, 100000, 0, -12345, 12345.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s', (pin) =>
    expect(validateEroPin(pin).valid).toBe(false),
  );
});

describe('step 1: taxpayer signature request', () => {
  it('creates a request with the IRS consent text and a pending attestation', async () => {
    const r = await c.svc.createTaxpayerSignatureRequest('ret-1', 't@example.test', 'Practice Taxpayer', 'taxpayer-1', 't1');
    expect(r.consentText).toBe(IRS_FORM_8879_TAXPAYER_CONSENT);
    expect(r.consentText).toContain('Rev. December 2026');
    expect(r.consentText).toContain('888-353-4537');
    expect(r.signingUrl).toBe(`/sign/${r.signatureRequestId}`);
    expect(c.store.attestations.get('ret-1')?.status).toBe('pending_taxpayer');
    expect((await c.svc.getForm8879Status('ret-1')).status).toBe('pending_taxpayer');
  });

  it('fails when the return does not exist', async () => {
    await expect(c.svc.createTaxpayerSignatureRequest('nope', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/not found/);
  });

  it.each([['a different user', 'someone-else'], ['an empty id', '']])('refuses a signer that is %s', async (_l, signer) => {
    await expect(c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', signer)).rejects.toThrow(/taxpayer account/);
  });

  it('refuses when the return has no linked taxpayer account', async () => {
    c.store.returns.set('ret-1', practiceReturn({ userId: null }));
    await expect(c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/taxpayer account/);
  });

  it('reuses a live, current request instead of creating a second', async () => {
    const first = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    const second = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    expect(second.signatureRequestId).toBe(first.signatureRequestId);
    expect(c.signatures.requests.size).toBe(1);
  });

  it('issues a new request when the unsigned one has expired', async () => {
    const first = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    c.signatures.requests.get(first.signatureRequestId)!.expiresAt = new Date('2026-01-01T00:00:00Z');
    const second = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    expect(second.signatureRequestId).not.toBe(first.signatureRequestId);
  });

  it('reuses the signed request when the taxpayer already signed the current return', async () => {
    const first = await startAndSign(c);
    const again = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    expect(again.signatureRequestId).toBe(first.signatureRequestId);
  });

  it('voids a pending request and issues a new one when the return changed', async () => {
    const first = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    c.store.returns.set('ret-1', practiceReturn({ totalTax: 241 }));
    const second = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    expect(second.signatureRequestId).not.toBe(first.signatureRequestId);
    expect(c.signatures.voided).toEqual([first.signatureRequestId]);
    expect(second.attestationId).toBe(first.attestationId);
  });

  it('refuses a new request once the taxpayer signed and the ERO is awaited', async () => {
    const s = await startAndSign(c);
    expect(s).toBeTruthy();
    await c.store.updateAttestation('ret-1', { status: 'pending_ero' });
    await expect(c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/awaiting ERO/);
  });

  it('refuses after the ceremony is complete', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    await expect(c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/complete/);
  });

  it('requires the original and its e-file date for an amended return', async () => {
    c.store.returns.set('ret-2', practiceReturn({ id: 'ret-2', isAmended: true, originalReturnId: 'ret-0' }));
    await expect(c.svc.createTaxpayerSignatureRequest('ret-2', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/Amended Form 8879/);
    c.store.returns.set('ret-0', practiceReturn({ id: 'ret-0', efileSubmittedAt: null }));
    await expect(c.svc.createTaxpayerSignatureRequest('ret-2', 'e', 'n', 'taxpayer-1')).rejects.toThrow(/Amended Form 8879/);
    c.store.returns.set('ret-0', practiceReturn({ id: 'ret-0', efileSubmittedAt: new Date('2026-01-05') }));
    await expect(c.svc.createTaxpayerSignatureRequest('ret-2', 'e', 'n', 'taxpayer-1')).resolves.toBeTruthy();
  });
});

describe('step 2: ERO attestation', () => {
  it('completes the ceremony after the taxpayer signs', async () => {
    await startAndSign(c);
    const r = await c.svc.recordEroAttestation(ero);
    expect(r.success).toBe(true);
    const status = await c.svc.getForm8879Status('ret-1');
    expect(status).toMatchObject({ status: 'complete', taxpayerSigned: true, eroAttested: true, preparerUserId: 'ero-1' });
    expect(status.taxpayerTypedName).toBe('Practice Taxpayer');
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
  });

  it('refuses an invalid PIN before touching anything', async () => {
    await startAndSign(c);
    const r = await c.svc.recordEroAttestation({ ...ero, eroPin: 1234 });
    expect(r.success).toBe(false);
    expect(c.store.attestations.get('ret-1')?.status).toBe('pending_taxpayer');
  });

  it('refuses when step 1 never happened', async () => {
    const r = await c.svc.recordEroAttestation(ero);
    expect(r).toMatchObject({ success: false });
    expect(r.error).toMatch(/Complete Step 1/);
  });

  it('refuses when the taxpayer has not signed', async () => {
    await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    const r = await c.svc.recordEroAttestation(ero);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/does not match/);
    expect(c.store.attestations.get('ret-1')?.preparerAttestation).toBe(false);
  });

  it('refuses when the return changed after the taxpayer signed', async () => {
    await startAndSign(c);
    c.store.returns.set('ret-1', practiceReturn({ totalTax: 999 }));
    const r = await c.svc.recordEroAttestation(ero);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/current return content/);
  });

  it('refuses when the taxpayer signed with different consent text', async () => {
    const s = await c.svc.createTaxpayerSignatureRequest('ret-1', 'e', 'n', 'taxpayer-1', 't1');
    c.signatures.sign(s.signatureRequestId, 'Practice Taxpayer', 'I agree to something else');
    expect((await c.svc.recordEroAttestation(ero)).success).toBe(false);
  });

  it('refuses a signature whose verification fails even when the hash matches', async () => {
    const s = await startAndSign(c);
    c.signatures.verifySignature = async () => ({ isValid: false });
    expect((await c.svc.recordEroAttestation(ero)).success).toBe(false);
    expect(s).toBeTruthy();
  });

  describe('separation of duties (fails closed)', () => {
    beforeEach(async () => {
      await startAndSign(c);
    });

    it('refuses an ERO who is the taxpayer', async () => {
      const r = await c.svc.recordEroAttestation({ ...ero, preparerUserId: 'taxpayer-1' });
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/Separation of duties/);
      expect(c.store.attestations.get('ret-1')?.status).toBe('pending_taxpayer');
    });

    it('refuses the same person with stray whitespace', async () => {
      expect((await c.svc.recordEroAttestation({ ...ero, preparerUserId: ' taxpayer-1 ' })).success).toBe(false);
    });

    it.each([
      ['blank ERO id', { preparerUserId: '   ' }],
      ['missing ERO id', { preparerUserId: undefined as unknown as string }],
      ['blank ERO name', { preparerName: '' }],
    ])('refuses a %s', async (_l, patch) => {
      const r = await c.svc.recordEroAttestation({ ...ero, ...patch });
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/identified/);
    });

    it('refuses when the return records no taxpayer account (nothing to compare)', async () => {
      c.store.returns.set('ret-1', practiceReturn({ userId: undefined }));
      const r = await c.svc.recordEroAttestation(ero);
      expect(r.success).toBe(false);
    });
  });

  it('rejects a duplicate attestation', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    const again = await c.svc.recordEroAttestation({ ...ero, eroPin: 11111, preparerUserId: 'ero-2' });
    expect(again.success).toBe(false);
    expect(again.error).toMatch(/duplicate/);
    expect(c.store.attestations.get('ret-1')?.preparerUserId).toBe('ero-1');
  });

  it('lets only one of two racing attestations win', async () => {
    await startAndSign(c);
    const [a, b] = await Promise.all([
      c.svc.recordEroAttestation(ero),
      c.svc.recordEroAttestation({ ...ero, preparerUserId: 'ero-2', eroPin: 22222 }),
    ]);
    expect([a.success, b.success].filter(Boolean)).toHaveLength(1);
  });

  it('never writes the PIN to a log line', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    await c.svc.getEroAttestationForXml('ret-1');
    expect(JSON.stringify(c.logs)).not.toContain('54321');
  });

  it('stores the PIN only encrypted', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    const stored = JSON.stringify(c.store.attestations.get('ret-1'));
    expect(stored).not.toContain('54321');
    expect(stored).toContain('eroPinEncrypted');
  });
});

describe('transmission gate: isForm8879Complete', () => {
  it('is false before any step, after step 1, and after step 2 only', async () => {
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
    await startAndSign(c);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
    await c.svc.recordEroAttestation(ero);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
  });

  it('turns false when the return changes after both signatures', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    c.store.returns.set('ret-1', practiceReturn({ totalTax: 241 }));
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
  });

  it('is true again after the content is restored exactly', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    c.store.returns.set('ret-1', practiceReturn({ totalTax: 241 }));
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
    c.store.returns.set('ret-1', practiceReturn());
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
  });

  it.each([
    ['missing ERO user', { preparerUserId: null }],
    ['missing PIN', { eroPinEncrypted: null }],
    ['missing attested time', { attestedAt: null }],
    ['attestation flag off', { preparerAttestation: false }],
    ['not complete', { status: 'pending_ero' as const }],
  ])('is false with %s', async (_l, patch) => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    await c.store.updateAttestation('ret-1', patch);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
  });

  it('accepts a supplied snapshot instead of reading the store', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    expect(await c.svc.isForm8879Complete('ret-1', practiceReturn({ totalTax: 1 }))).toBe(false);
    expect(await c.svc.isForm8879Complete('ret-1', practiceReturn())).toBe(true);
  });

  it('is false for an unknown return', async () => {
    expect(await c.svc.isForm8879Complete('missing')).toBe(false);
    expect(await c.svc.isTaxpayerSignatureCurrent('missing')).toBe(false);
  });
});

describe('getEroAttestationForXml', () => {
  it('returns the PIN, typed name, date and EFIN once complete', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    expect(await c.svc.getEroAttestationForXml('ret-1')).toEqual({
      taxpayerTypedName: 'Practice Taxpayer',
      eroPin: '54321',
      signatureDate: '2026-01-21',
      preparerName: 'Practice ERO',
      preparerEFIN: '123456',
    });
  });

  it('returns a null EFIN when none is configured', async () => {
    c = setup(null);
    c.store.returns.set('ret-1', practiceReturn());
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    expect((await c.svc.getEroAttestationForXml('ret-1'))?.preparerEFIN).toBeNull();
  });

  it('returns null before completion', async () => {
    await startAndSign(c);
    expect(await c.svc.getEroAttestationForXml('ret-1')).toBeNull();
  });

  it('returns null and logs without the PIN when decryption throws', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    c.deps.secretBox.decrypt = () => {
      throw new Error('key unavailable');
    };
    expect(await c.svc.getEroAttestationForXml('ret-1')).toBeNull();
    expect(c.logs.some((l) => l.level === 'error')).toBe(true);
    expect(JSON.stringify(c.logs)).not.toContain('54321');
  });

  it('returns null when the ciphertext cannot be opened', async () => {
    await startAndSign(c);
    await c.svc.recordEroAttestation(ero);
    c.deps.secretBox.decrypt = () => null;
    expect(await c.svc.getEroAttestationForXml('ret-1')).toBeNull();
  });
});

describe('getForm8879Status', () => {
  it('is not_started with no attestation', async () => {
    expect(await c.svc.getForm8879Status('ret-1')).toEqual({
      federalReturnId: 'ret-1',
      status: 'not_started',
      taxpayerSigned: false,
      eroAttested: false,
      spouseRequired: false,
      spouseSigned: false,
    });
  });

  it('advances pending_taxpayer to pending_ero once the taxpayer signed', async () => {
    await startAndSign(c);
    const s = await c.svc.getForm8879Status('ret-1');
    expect(s.status).toBe('pending_ero');
    expect(s.taxpayerSigned).toBe(true);
    expect(c.store.attestations.get('ret-1')?.status).toBe('pending_ero');
  });

  it('still reports pending_ero when the status write fails', async () => {
    await startAndSign(c);
    c.store.updateAttestationIfStatus = async () => {
      throw new Error('write failed');
    };
    expect((await c.svc.getForm8879Status('ret-1')).status).toBe('pending_ero');
    expect(c.logs.some((l) => l.level === 'warn')).toBe(true);
  });

  it('does not report taxpayerSigned for a stale signature', async () => {
    await startAndSign(c);
    c.store.returns.set('ret-1', practiceReturn({ totalTax: 500 }));
    const s = await c.svc.getForm8879Status('ret-1');
    expect(s.taxpayerSigned).toBe(false);
    expect(s.status).toBe('pending_taxpayer');
  });
});
