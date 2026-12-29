/**
 * PostgreSQL adapters for the Form 8879 ceremony ports.
 *
 * Call these inside `withTenantDatabaseContext`. Row-level security then limits
 * every statement to that tenant, and the tenant id on each insert comes from
 * the caller, never from request data. Tables: migration
 * 0008_form8879_ceremony.sql.
 */
import { createHmac, timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../platform/db';
import type {
  EroAttestationRecord,
  Form8879Phase,
  Form8879ReturnRecord,
  Form8879Store,
  SignaturePort,
  SignatureRequestView,
} from './ports';

type Row = Record<string, unknown>;

async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  const result = (await db.execute(query)) as unknown as { rows: Row[] };
  return result.rows;
}

const asDate = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)));

/** The end of the filing season in which a record was created. The seasonal deletion job removes rows past this date. */
export type RetainUntil = (createdAt: Date) => Date | Promise<Date>;

/** Default: December 31 UTC of the year after creation when no active site sets season_ends_at. */
export const retainUntilEndOfNextYear = (createdAt: Date): Date =>
  new Date(Date.UTC(createdAt.getUTCFullYear() + 1, 11, 31, 23, 59, 59));

function toAttestation(r: Row): EroAttestationRecord {
  return {
    id: String(r.id),
    federalReturnId: String(r.federal_return_id),
    tenantId: (r.tenant_id as string | null) ?? null,
    status: r.status as Form8879Phase,
    taxpayerSignatureRequestId: (r.taxpayer_signature_request_id as string | null) ?? null,
    taxpayerSignedAt: asDate(r.taxpayer_signed_at),
    taxpayerTypedName: (r.taxpayer_typed_name as string | null) ?? null,
    spouseSignatureRequestId: (r.spouse_signature_request_id as string | null) ?? null,
    spouseSignedAt: asDate(r.spouse_signed_at),
    spouseTypedName: (r.spouse_typed_name as string | null) ?? null,
    eroPinEncrypted: r.ero_pin_encrypted ?? null,
    preparerAttestation: Boolean(r.preparer_attestation),
    preparerUserId: (r.preparer_user_id as string | null) ?? null,
    preparerName: (r.preparer_name as string | null) ?? null,
    attestedAt: asDate(r.attested_at),
    createdAt: asDate(r.created_at) ?? new Date(0),
    updatedAt: asDate(r.updated_at) ?? new Date(0),
  };
}

const COLUMN_FOR: Record<string, string> = {
  status: 'status',
  taxpayerSignatureRequestId: 'taxpayer_signature_request_id',
  taxpayerSignedAt: 'taxpayer_signed_at',
  taxpayerTypedName: 'taxpayer_typed_name',
  spouseSignatureRequestId: 'spouse_signature_request_id',
  spouseSignedAt: 'spouse_signed_at',
  spouseTypedName: 'spouse_typed_name',
  eroPinEncrypted: 'ero_pin_encrypted',
  preparerAttestation: 'preparer_attestation',
  preparerUserId: 'preparer_user_id',
  preparerName: 'preparer_name',
  attestedAt: 'attested_at',
  updatedAt: 'updated_at',
};

function setClause(patch: Partial<EroAttestationRecord>) {
  const parts = Object.entries(patch)
    .filter(([key, value]) => key in COLUMN_FOR && value !== undefined)
    .map(([key, value]) => {
      const column = sql.raw(COLUMN_FOR[key]!);
      if (key === 'eroPinEncrypted') {
        return value === null ? sql`${column} = NULL` : sql`${column} = ${JSON.stringify(value)}::jsonb`;
      }
      return sql`${column} = ${value}`;
    });
  if (parts.length === 0) throw new Error('No known column in the attestation patch.');
  return sql.join(parts, sql`, `);
}

export interface PgStoreOptions {
  /** Reads the federal return for a tenant. Supplied by the caller: the return table is owned elsewhere. */
  loadReturn(returnId: string): Promise<Form8879ReturnRecord | null>;
  retainUntil?: RetainUntil;
}

export function createPgForm8879Store(options: PgStoreOptions): Form8879Store {
  const retain = options.retainUntil ?? retainUntilEndOfNextYear;
  return {
    getReturn: (id) => options.loadReturn(id),

    async getAttestation(returnId) {
      const found = await rows(
        sql`SELECT * FROM jawn_vita_efile_diy.form8879_ceremonies WHERE federal_return_id = ${returnId} LIMIT 1`,
      );
      return found[0] ? toAttestation(found[0]) : null;
    },

    async insertAttestation(record) {
      if (!record.tenantId) throw new Error('A ceremony needs a tenant id.');
      const retainUntil = await retain(record.createdAt);
      await db.execute(sql`
        INSERT INTO jawn_vita_efile_diy.form8879_ceremonies
          (id, tenant_id, federal_return_id, status, taxpayer_signature_request_id,
           spouse_signature_request_id, preparer_attestation, retain_until, created_at, updated_at)
        VALUES (${record.id}, ${record.tenantId}, ${record.federalReturnId}, ${record.status},
                ${record.taxpayerSignatureRequestId}, ${record.spouseSignatureRequestId}, ${record.preparerAttestation},
                ${retainUntil}, ${record.createdAt}, ${record.updatedAt})`);
    },

    async updateAttestation(returnId, patch) {
      await db.execute(sql`
        UPDATE jawn_vita_efile_diy.form8879_ceremonies SET ${setClause(patch)}
         WHERE federal_return_id = ${returnId}`);
    },

    async updateAttestationIfStatus(returnId, expected, patch) {
      const inTenantTx =
        (db as unknown as Record<symbol, unknown>)[
          Symbol.for('jawn.vita.tenantDatabaseActive')
        ] === true;
      const runUpdate = () =>
        rows(sql`
          UPDATE jawn_vita_efile_diy.form8879_ceremonies SET ${setClause(patch)}
           WHERE federal_return_id = ${returnId}
             AND status IN (${sql.join(expected.map((status) => sql`${status}`), sql`, `)})
          RETURNING id`);
      if (!inTenantTx) {
        return (await runUpdate()).length > 0;
      }
      await db.execute(sql`SAVEPOINT form8879_status_sync`);
      try {
        const updated = await runUpdate();
        await db.execute(sql`RELEASE SAVEPOINT form8879_status_sync`);
        return updated.length > 0;
      } catch (error) {
        await db.execute(sql`ROLLBACK TO SAVEPOINT form8879_status_sync`);
        await db.execute(sql`RELEASE SAVEPOINT form8879_status_sync`);
        throw error;
      }
    },
  };
}

/** HMAC key supplied by the deployment (for example the audit HMAC key). */
export interface MacKey {
  keyId: string;
  secret: Buffer;
}

function mac(key: MacKey, parts: readonly string[]): string {
  return createHmac('sha256', key.secret).update(parts.join('\n')).digest('hex');
}

function toView(r: Row): SignatureRequestView {
  return {
    id: String(r.id),
    documentId: String(r.document_id),
    documentType: String(r.document_type),
    documentHash: String(r.document_hash),
    signerId: String(r.signer_id),
    status: String(r.status),
    expiresAt: asDate(r.expires_at) ?? new Date(0),
    signedAt: asDate(r.signed_at) ?? undefined,
    signatureData:
      r.status === 'signed'
        ? {
            typedName: (r.typed_name as string | null) ?? undefined,
            consentText: (r.consent_text as string | null) ?? undefined,
            consentAccepted: (r.consent_accepted as boolean | null) ?? undefined,
          }
        : undefined,
  };
}

export interface PgSignatureOptions {
  macKey: MacKey;
  now(): Date;
  retainUntil?: RetainUntil;
}

export interface PgSignatureAdapter extends SignaturePort {
  /** The taxpayer signs. Fails unless the request is open, unexpired and the signer is the named one. */
  recordTaxpayerSignature(input: {
    requestId: string;
    signerId: string;
    typedName: string;
    consentText: string;
    consentAccepted: boolean;
  }): Promise<{ signed: boolean; reason?: string }>;
}

export function createPgSignatureAdapter(options: PgSignatureOptions): PgSignatureAdapter {
  const retain = options.retainUntil ?? retainUntilEndOfNextYear;

  const macParts = (r: Row) => [
    String(r.id),
    String(r.document_hash),
    String(r.signer_id),
    String(asDate(r.signed_at)?.toISOString()),
    String(r.typed_name ?? ''),
    String(r.consent_text ?? ''),
  ];

  return {
    async getSignatureRequest(requestId) {
      const found = await rows(
        sql`SELECT * FROM jawn_vita_efile_diy.form8879_signature_requests WHERE id = ${requestId} LIMIT 1`,
      );
      if (!found[0]) return null;
      const view = toView(found[0]);
      // A signed row whose MAC does not match was edited after signing.
      if (found[0].status === 'signed') {
        const expected = mac(options.macKey, macParts(found[0]));
        const stored = String(found[0].signature_mac ?? '');
        const ok =
          stored.length === expected.length &&
          timingSafeEqual(Buffer.from(stored), Buffer.from(expected));
        if (!ok) return { ...view, status: 'voided', signatureData: undefined };
      }
      if (['pending', 'viewed'].includes(view.status) && view.expiresAt.getTime() <= options.now().getTime()) {
        return { ...view, status: 'expired' };
      }
      return view;
    },

    async createSignatureRequest(input) {
      const id = `sig_${randomBytes(16).toString('hex')}`;
      const now = options.now();
      const expiresAt = new Date(now.getTime() + input.expirationHours * 3_600_000);
      const hash = createHash('sha256').update(input.documentContent).digest('hex');
      const returnId = input.documentId.replace(/^form8879-/, '');
      const retainUntil = await retain(now);
      await db.execute(sql`
        INSERT INTO jawn_vita_efile_diy.form8879_signature_requests
          (id, tenant_id, federal_return_id, document_id, document_type, document_hash,
           signer_id, status, expires_at, retain_until, created_at)
        VALUES (${id}, ${input.tenantId}, ${returnId}, ${input.documentId}, ${input.documentType},
                ${hash}, ${input.signerId}, 'pending', ${expiresAt}, ${retainUntil}, ${now})`);
      return { requestId: id, signingUrl: `/sign/${id}`, expiresAt };
    },

    async voidSignatureRequest(requestId, reason, voidedBy) {
      await db.execute(sql`
        UPDATE jawn_vita_efile_diy.form8879_signature_requests
           SET status = 'voided', voided_reason = ${reason}, voided_by = ${voidedBy}
         WHERE id = ${requestId} AND status IN ('pending', 'viewed')`);
    },

    async verifySignature(requestId, documentContent) {
      const found = await rows(
        sql`SELECT * FROM jawn_vita_efile_diy.form8879_signature_requests WHERE id = ${requestId} LIMIT 1`,
      );
      const r = found[0];
      if (!r || r.status !== 'signed') return { isValid: false };
      const hash = createHash('sha256').update(documentContent).digest('hex');
      if (hash !== r.document_hash) return { isValid: false };
      const expected = mac(options.macKey, macParts(r));
      const stored = String(r.signature_mac ?? '');
      return {
        isValid: stored.length === expected.length && timingSafeEqual(Buffer.from(stored), Buffer.from(expected)),
      };
    },

    async recordTaxpayerSignature(input) {
      if (!input.consentAccepted) return { signed: false, reason: 'Consent was not accepted.' };
      if (!input.typedName.trim()) return { signed: false, reason: 'A typed name is required.' };
      const found = await rows(
        sql`SELECT * FROM jawn_vita_efile_diy.form8879_signature_requests WHERE id = ${input.requestId} LIMIT 1`,
      );
      const r = found[0];
      if (!r) return { signed: false, reason: 'Signature request not found.' };
      if (r.signer_id !== input.signerId) return { signed: false, reason: 'Signer does not match the request.' };
      if (!['pending', 'viewed'].includes(String(r.status))) {
        return { signed: false, reason: `Request is ${String(r.status)}.` };
      }
      const now = options.now();
      if ((asDate(r.expires_at) as Date).getTime() <= now.getTime()) {
        return { signed: false, reason: 'Request has expired.' };
      }
      const signedRow = {
        ...r,
        signed_at: now,
        typed_name: input.typedName.trim(),
        consent_text: input.consentText,
      };
      const signature = mac(options.macKey, macParts(signedRow));
      const updated = await rows(sql`
        UPDATE jawn_vita_efile_diy.form8879_signature_requests
           SET status = 'signed', signed_at = ${now}, typed_name = ${input.typedName.trim()},
               consent_text = ${input.consentText}, consent_accepted = TRUE, signature_mac = ${signature}
         WHERE id = ${input.requestId} AND status IN ('pending', 'viewed')
        RETURNING id`);
      return updated.length ? { signed: true } : { signed: false, reason: 'Request changed while signing.' };
    },
  };
}

/** Deletes ceremonies and signature requests whose retention date has passed. Run by the seasonal deletion job. */
export async function purgeExpiredCeremonies(now: Date): Promise<{ ceremonies: number; signatureRequests: number }> {
  const ceremonies = await rows(sql`
    DELETE FROM jawn_vita_efile_diy.form8879_ceremonies WHERE retain_until <= ${now} RETURNING id`);
  const signatureRequests = await rows(sql`
    DELETE FROM jawn_vita_efile_diy.form8879_signature_requests s
     WHERE s.retain_until <= ${now}
       AND NOT EXISTS (SELECT 1 FROM jawn_vita_efile_diy.form8879_ceremonies c
                        WHERE c.taxpayer_signature_request_id = s.id
                           OR c.spouse_signature_request_id = s.id)
    RETURNING s.id`);
  return { ceremonies: ceremonies.length, signatureRequests: signatureRequests.length };
}
