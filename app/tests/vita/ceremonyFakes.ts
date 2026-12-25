import crypto from 'node:crypto';
import {
  type EroAttestationRecord,
  type Form8879Deps,
  type Form8879Phase,
  type Form8879ReturnRecord,
  type SignaturePort,
  type SignatureRequestView,
} from '../../server/vita/ceremony/ports';
import { IRS_FORM_8879_TAXPAYER_CONSENT } from '../../server/vita/ceremony/form8879';

export class FakeStore {
  returns = new Map<string, Form8879ReturnRecord>();
  attestations = new Map<string, EroAttestationRecord>();
  async getReturn(id: string) {
    const r = this.returns.get(id);
    return r ? structuredClone(r) : null;
  }
  async getAttestation(returnId: string) {
    const a = this.attestations.get(returnId);
    return a ? { ...a } : null;
  }
  async insertAttestation(record: EroAttestationRecord) {
    this.attestations.set(record.federalReturnId, { ...record });
  }
  async updateAttestation(returnId: string, patch: Partial<EroAttestationRecord>) {
    const a = this.attestations.get(returnId);
    if (a) Object.assign(a, patch);
  }
  async updateAttestationIfStatus(
    returnId: string,
    expected: readonly Form8879Phase[],
    patch: Partial<EroAttestationRecord>,
  ) {
    const a = this.attestations.get(returnId);
    if (!a || !expected.includes(a.status)) return false;
    Object.assign(a, patch);
    return true;
  }
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export class FakeSignatures implements SignaturePort {
  requests = new Map<string, SignatureRequestView & { content: string }>();
  voided: string[] = [];
  private n = 0;
  async getSignatureRequest(id: string) {
    const r = this.requests.get(id);
    return r ? { ...r } : null;
  }
  async createSignatureRequest(input: Parameters<SignaturePort['createSignatureRequest']>[0]) {
    const id = `sig-${++this.n}`;
    const expiresAt = new Date('2026-02-01T00:00:00Z');
    this.requests.set(id, {
      id,
      documentId: input.documentId,
      documentType: input.documentType,
      documentHash: sha(input.documentContent),
      signerId: input.signerId,
      status: 'pending',
      expiresAt,
      content: input.documentContent,
    });
    return { requestId: id, signingUrl: `/sign/${id}`, expiresAt };
  }
  async voidSignatureRequest(id: string) {
    this.voided.push(id);
    const r = this.requests.get(id);
    if (r) r.status = 'voided';
  }
  async verifySignature(id: string, content: string) {
    const r = this.requests.get(id);
    return { isValid: Boolean(r && r.status === 'signed' && r.documentHash === sha(content)) };
  }
  /** Test helper: the taxpayer signs. */
  sign(id: string, typedName = 'Practice Taxpayer', consent = IRS_FORM_8879_TAXPAYER_CONSENT) {
    const r = this.requests.get(id)!;
    r.status = 'signed';
    r.signedAt = new Date('2026-01-20T12:00:00Z');
    r.signatureData = { typedName, consentText: consent, consentAccepted: true };
  }
}

export function makeDeps(opts: { efin?: string | null } = {}) {
  const store = new FakeStore();
  const signatures = new FakeSignatures();
  const logs: Array<{ level: string; message: string; meta?: Record<string, unknown> }> = [];
  const log = (level: string) => (message: string, meta?: Record<string, unknown>) => {
    logs.push({ level, message, meta });
  };
  let ids = 0;
  const deps: Form8879Deps = {
    store,
    signatures,
    secretBox: {
      encrypt: (plain) => ({ v: 1, data: Buffer.from(plain).toString('base64') }),
      decrypt: (c) => {
        const box = c as { data?: string };
        return box?.data ? Buffer.from(box.data, 'base64').toString() : null;
      },
    },
    logger: { info: log('info'), warn: log('warn'), error: log('error') },
    now: () => new Date('2026-01-21T09:00:00Z'),
    newAttestationId: () => `ero_${String(++ids).padStart(32, '0')}`,
    eroEfin: () => (opts.efin === undefined ? '123456' : opts.efin),
  };
  return { deps, store, signatures, logs };
}

export const practiceReturn = (overrides: Partial<Form8879ReturnRecord> = {}): Form8879ReturnRecord => ({
  id: 'ret-1',
  userId: 'taxpayer-1',
  tenantId: 't1',
  taxYear: 2025,
  filingStatus: 'single',
  totalTax: 240,
  formData: { calculations: { totalIncome: 12500, taxOwed: 240 } },
  isAmended: false,
  ...overrides,
});
