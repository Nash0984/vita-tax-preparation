/**
 * Form 8879 for a married filing jointly return carries a signature line for each spouse.
 * The ceremony needs both signatures, each bound to the same current return content, before the
 * ERO attests. A single filer is unchanged.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createForm8879Service } from '../../server/vita/ceremony/form8879';
import { makeDeps, practiceReturn } from './ceremonyFakes';

type Ctx = ReturnType<typeof makeDeps> & { svc: ReturnType<typeof createForm8879Service> };
let c: Ctx;

const EMAIL = 'practice@example.test';
const ero = { returnId: 'ret-1', eroPin: 54321, preparerUserId: 'ero-1', preparerName: 'Practice ERO' };

const joint = () => practiceReturn({ filingStatus: 'married_joint', spouseUserId: 'spouse-1' });

function setup(): Ctx {
  const base = makeDeps();
  return { ...base, svc: createForm8879Service(base.deps) };
}

const taxpayerRequest = (ctx: Ctx) => ctx.svc.createTaxpayerSignatureRequest('ret-1', EMAIL, 'Practice Taxpayer', 'taxpayer-1', 't1');
const spouseRequest = (ctx: Ctx, signerId = 'spouse-1') => ctx.svc.createSpouseSignatureRequest('ret-1', EMAIL, 'Practice Spouse', signerId, 't1');

async function bothSign(ctx: Ctx) {
  const t = await taxpayerRequest(ctx);
  const s = await spouseRequest(ctx);
  ctx.signatures.sign(t.signatureRequestId, 'Practice Taxpayer');
  ctx.signatures.sign(s.signatureRequestId, 'Practice Spouse');
  return { t, s };
}

beforeEach(() => {
  c = setup();
  c.store.returns.set('ret-1', joint());
});

describe('spouse signature request', () => {
  it('is created for the linked spouse, with the same return snapshot as the taxpayer', async () => {
    const t = await taxpayerRequest(c);
    const s = await spouseRequest(c);
    expect(s.signatureRequestId).not.toBe(t.signatureRequestId);
    expect(c.signatures.requests.get(s.signatureRequestId)).toMatchObject({ signerId: 'spouse-1' });
    expect(c.signatures.requests.get(s.signatureRequestId)!.documentHash).toBe(c.signatures.requests.get(t.signatureRequestId)!.documentHash);
    expect(s.consentText).toBe(t.consentText);
  });

  it('can be the first step, and the taxpayer step then joins the same ceremony', async () => {
    const s = await spouseRequest(c);
    const t = await taxpayerRequest(c);
    expect(t.attestationId).toBe(s.attestationId);
    expect(c.store.attestations.size).toBe(1);
  });

  it('is refused for anyone but the linked spouse', async () => {
    await expect(spouseRequest(c, 'taxpayer-1')).rejects.toThrow(/spouse/i);
    await expect(spouseRequest(c, 'someone-else')).rejects.toThrow(/spouse/i);
    expect(c.signatures.requests.size).toBe(0);
  });

  it('is refused when no spouse is linked, and for a single filer', async () => {
    c.store.returns.set('ret-1', practiceReturn({ filingStatus: 'married_joint', spouseUserId: null }));
    await expect(spouseRequest(c, 'spouse-1')).rejects.toThrow(/spouse/i);
    c.store.returns.set('ret-1', practiceReturn({ filingStatus: 'single', spouseUserId: 'spouse-1' }));
    await expect(spouseRequest(c, 'spouse-1')).rejects.toThrow(/joint/i);
  });

  it('returns the same link while the unsigned request still covers the return', async () => {
    const first = await spouseRequest(c);
    const again = await spouseRequest(c);
    expect(again.signatureRequestId).toBe(first.signatureRequestId);
    expect(c.signatures.voided).toEqual([]);
  });

  it('replaces an unsigned request when the return changed, and voids the old one', async () => {
    const first = await spouseRequest(c);
    c.store.returns.set('ret-1', { ...joint(), totalTax: 999 });
    const next = await spouseRequest(c);
    expect(next.signatureRequestId).not.toBe(first.signatureRequestId);
    expect(c.signatures.voided).toContain(first.signatureRequestId);
  });
});

describe('status and the ERO step on a joint return', () => {
  it('stays pending_taxpayer until both have signed', async () => {
    const t = await taxpayerRequest(c);
    const s = await spouseRequest(c);
    c.signatures.sign(t.signatureRequestId, 'Practice Taxpayer');
    expect(await c.svc.getForm8879Status('ret-1')).toMatchObject({ status: 'pending_taxpayer', spouseRequired: true, taxpayerSigned: true, spouseSigned: false });
    c.signatures.sign(s.signatureRequestId, 'Practice Spouse');
    expect(await c.svc.getForm8879Status('ret-1')).toMatchObject({ status: 'pending_ero', taxpayerSigned: true, spouseSigned: true, spouseTypedName: 'Practice Spouse' });
  });

  it('shows spouse-first the same way', async () => {
    const s = await spouseRequest(c);
    const t = await taxpayerRequest(c);
    c.signatures.sign(s.signatureRequestId, 'Practice Spouse');
    expect(await c.svc.getForm8879Status('ret-1')).toMatchObject({ status: 'pending_taxpayer', taxpayerSigned: false, spouseSigned: true });
    c.signatures.sign(t.signatureRequestId, 'Practice Taxpayer');
    expect((await c.svc.getForm8879Status('ret-1')).status).toBe('pending_ero');
  });

  it('refuses the ERO while the spouse has not signed, and names the spouse', async () => {
    const t = await taxpayerRequest(c);
    await spouseRequest(c);
    c.signatures.sign(t.signatureRequestId);
    const result = await c.svc.recordEroAttestation(ero);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/spouse/i);
    expect(c.store.attestations.get('ret-1')!.status).not.toBe('complete');
  });

  it('refuses the ERO when only the spouse signed', async () => {
    await taxpayerRequest(c);
    const s = await spouseRequest(c);
    c.signatures.sign(s.signatureRequestId);
    expect((await c.svc.recordEroAttestation(ero)).success).toBe(false);
  });

  it('refuses the spouse as ERO (separation of duties)', async () => {
    await bothSign(c);
    const result = await c.svc.recordEroAttestation({ ...ero, preparerUserId: 'spouse-1' });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/separation/i);
  });

  it('completes after both sign and the ERO attests, and records the spouse name and time', async () => {
    await bothSign(c);
    expect((await c.svc.recordEroAttestation(ero)).success).toBe(true);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
    const stored = c.store.attestations.get('ret-1')!;
    expect(stored).toMatchObject({ status: 'complete', spouseTypedName: 'Practice Spouse' });
    expect(stored.spouseSignedAt).toBeInstanceOf(Date);
    expect(await c.svc.getEroAttestationForXml('ret-1')).toMatchObject({ taxpayerTypedName: 'Practice Taxpayer', spouseTypedName: 'Practice Spouse' });
  });
});

describe('the gate on a joint return', () => {
  it('is false when the spouse signature is voided or the return changes after attestation', async () => {
    const { s } = await bothSign(c);
    await c.svc.recordEroAttestation(ero);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
    await c.signatures.voidSignatureRequest(s.signatureRequestId);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
  });

  it('is false after the return content changes, because both signatures stop matching', async () => {
    await bothSign(c);
    await c.svc.recordEroAttestation(ero);
    c.store.returns.set('ret-1', { ...joint(), totalTax: 5000 });
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
  });

  it('is false when a joint ceremony was completed without any spouse request (legacy row)', async () => {
    const t = await taxpayerRequest(c);
    c.signatures.sign(t.signatureRequestId);
    // A ceremony row that reached complete before the spouse step existed.
    const row = c.store.attestations.get('ret-1')!;
    Object.assign(row, { status: 'complete', preparerAttestation: true, preparerUserId: 'ero-1', preparerName: 'Practice ERO', eroPinEncrypted: { v: 1, data: 'NTQzMjE=' }, attestedAt: new Date('2026-01-21T09:00:00Z') });
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(false);
  });
});

describe('a single filer', () => {
  it('is unchanged: no spouse needed, and the spouse request is refused', async () => {
    c.store.returns.set('ret-1', practiceReturn());
    const t = await taxpayerRequest(c);
    c.signatures.sign(t.signatureRequestId);
    expect(await c.svc.getForm8879Status('ret-1')).toMatchObject({ status: 'pending_ero', spouseRequired: false });
    expect((await c.svc.recordEroAttestation(ero)).success).toBe(true);
    expect(await c.svc.isForm8879Complete('ret-1')).toBe(true);
    expect((await c.svc.getEroAttestationForXml('ret-1'))!.spouseTypedName).toBeUndefined();
  });
});
