/**
 * Form 8879 e-signature ceremony (IRS Pub 1345 section 4.2.2).
 *
 * Two parties sign before any MeF transmission:
 *   1. The taxpayer signs the exact return content with the IRS consent text.
 *      On a married filing jointly return the spouse signs the same content too.
 *   2. The ERO enters a self-selected 5-digit PIN and attests.
 *
 * Fail-closed rules, each covered by a test:
 *   - The ERO must be a known person and must not be the taxpayer.
 *   - The taxpayer signature must be bound to the current return content. A
 *     change after signing voids the authorization until the taxpayer signs again.
 *   - An amended return needs its original and the original's e-file date.
 *   - A completed ceremony is final. A second attestation is refused, including
 *     two that race, because completion is a compare-and-set.
 *   - The PIN is encrypted, never logged, and returned only for the XML payload.
 */
import crypto from 'node:crypto';
import {
  createForm8879ReturnSnapshot,
  isForm8879RequestBoundToReturn,
} from './form8879.returnSnapshot';
import type {
  EroAttestationRecord,
  Form8879Deps,
  Form8879Phase,
  Form8879ReturnRecord,
  SignatureRequestView,
} from './ports';

export const IRS_FORM_8879_TAXPAYER_CONSENT =
  'Under penalties of perjury, I declare that I have examined a copy of my ' +
  'income tax return (federal Form 1040 series) for the tax year shown on this ' +
  'form and accompanying schedules and statements, and to the best of my knowledge ' +
  'and belief, they are true, correct, and complete. I further declare that the ' +
  'amounts in Part I above are the amounts shown on the copy of my electronic ' +
  'income tax return. I consent to allow my intermediate service provider, ' +
  'transmitter, or electronic return originator (ERO) to send my return to the ' +
  'IRS and to receive from the IRS (a) an acknowledgment of receipt or reason for ' +
  'rejection of the transmission, (b) the reason for any delay in processing the ' +
  'return or refund, and (c) the date of any refund. If applicable, I authorize ' +
  'the U.S. Treasury and its designated Financial Agent to initiate an ACH ' +
  'electronic funds withdrawal (direct debit) entry to the financial institution ' +
  'account indicated in the tax preparation software for payment of my Federal ' +
  'taxes owed on this return and/or a payment of estimated tax, and the financial ' +
  'institution to debit the entry to this account. This authorization is to ' +
  'remain in full force and effect until I notify the U.S. Treasury Financial ' +
  'Agent to terminate the authorization. To revoke (cancel) a payment, I must ' +
  'contact the U.S. Treasury Financial Agent at 1-888-353-4537. Payment ' +
  'cancellation requests must be received no later than 2 business days prior to ' +
  'the payment (settlement) date. I also authorize the financial institutions ' +
  'involved in the processing of the electronic payment of taxes to receive ' +
  'confidential information necessary to answer inquiries and resolve issues ' +
  'related to the payment. (IRS Form 8879, Rev. 2024 — Declaration of Taxpayer)';

export interface Form8879Status {
  federalReturnId: string;
  status: Form8879Phase | 'not_started';
  taxpayerSigned: boolean;
  taxpayerSignedAt?: Date;
  taxpayerTypedName?: string;
  eroAttested: boolean;
  attestedAt?: Date;
  preparerUserId?: string;
  attestationId?: string;
  /** The current taxpayer signature request, for the signing step. Never the PIN. */
  signatureRequestId?: string;
  /** Joint returns: the spouse signs too. */
  spouseRequired: boolean;
  spouseSigned: boolean;
  spouseSignedAt?: Date;
  spouseTypedName?: string;
  spouseSignatureRequestId?: string;
}

export interface CreateTaxpayerSignatureResult {
  signatureRequestId: string;
  signingUrl: string;
  expiresAt: Date;
  attestationId: string;
  consentText: string;
}

export interface EroAttestInput {
  returnId: string;
  eroPin: number;
  preparerUserId: string;
  preparerName: string;
}

export interface EroAttestResult {
  success: boolean;
  attestationId?: string;
  error?: string;
}

export interface EroXmlAttestation {
  taxpayerTypedName: string;
  /** Joint returns only. */
  spouseTypedName?: string;
  eroPin: string;
  signatureDate: string;
  preparerName: string;
  preparerEFIN: string | null;
}

export function validateEroPin(pin: number): { valid: boolean; error?: string } {
  if (!Number.isInteger(pin)) return { valid: false, error: 'ERO PIN must be an integer' };
  if (pin < 10000 || pin > 99999) {
    return {
      valid: false,
      error: 'ERO PIN must be a 5-digit number between 10000 and 99999 (IRS Pub 1345 §4.2.2)',
    };
  }
  return { valid: true };
}

function isKnownId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0;
}

export function createForm8879Service(deps: Form8879Deps) {
  const { store, signatures, secretBox, logger } = deps;

  async function getAmendedOriginal(
    record: Form8879ReturnRecord,
  ): Promise<Form8879ReturnRecord | null> {
    if (!record.isAmended || !record.originalReturnId) return null;
    return store.getReturn(record.originalReturnId);
  }

  const isJoint = (record: Form8879ReturnRecord) => record.filingStatus === 'married_joint';

  /** A signer's signature request, only when it is bound to the current return and that signer. */
  async function boundSignatureFor(
    requestId: string | null,
    signerUserId: string | null | undefined,
    record: Form8879ReturnRecord,
    verify: boolean,
    amendedOriginal?: Form8879ReturnRecord | null,
  ): Promise<SignatureRequestView | null> {
    if (!requestId) return null;
    const request = await signatures.getSignatureRequest(requestId);
    const original =
      amendedOriginal === undefined ? await getAmendedOriginal(record) : amendedOriginal;
    if (!request) return null;
    if (record.isAmended && (!original || !original.efileSubmittedAt)) return null;
    const bound = isForm8879RequestBoundToReturn({
      returnId: record.id,
      returnRecord: record,
      amendedOriginalReturn: original,
      signatureRequest: request,
      taxpayerUserId: signerUserId ?? null,
      expectedConsentText: IRS_FORM_8879_TAXPAYER_CONSENT,
    });
    if (!bound) return null;
    if (verify) {
      const verification = await signatures.verifySignature(
        request.id,
        createForm8879ReturnSnapshot(record, original),
      );
      if (!verification.isValid) return null;
    }
    return request;
  }

  /** The taxpayer's signature request, only when it is bound to the current return. */
  function boundSignature(
    attestation: EroAttestationRecord,
    record: Form8879ReturnRecord,
    verify: boolean,
    amendedOriginal?: Form8879ReturnRecord | null,
  ): Promise<SignatureRequestView | null> {
    return boundSignatureFor(attestation.taxpayerSignatureRequestId, record.userId, record, verify, amendedOriginal);
  }

  /** The spouse's signature request on a joint return, only when it is bound to the current return. */
  function boundSpouseSignature(
    attestation: EroAttestationRecord,
    record: Form8879ReturnRecord,
    verify: boolean,
    amendedOriginal?: Form8879ReturnRecord | null,
  ): Promise<SignatureRequestView | null> {
    if (!isJoint(record) || !isKnownId(record.spouseUserId)) return Promise.resolve(null);
    return boundSignatureFor(attestation.spouseSignatureRequestId, record.spouseUserId, record, verify, amendedOriginal);
  }

  return {
    validateEroPin,

    /** Step 1: create, or return the current, taxpayer signature request. */
    async createTaxpayerSignatureRequest(
      returnId: string,
      signerEmail: string,
      signerName: string,
      signerId: string,
      tenantId?: string,
    ): Promise<CreateTaxpayerSignatureResult> {
      const record = await store.getReturn(returnId);
      if (!record) throw new Error('Federal tax return not found for Form 8879 signing');
      if (!isKnownId(record.userId) || record.userId !== signerId) {
        throw new Error('Form 8879 signer must be the taxpayer account linked to this return');
      }
      const original = await getAmendedOriginal(record);
      if (record.isAmended && (!original || !original.efileSubmittedAt)) {
        throw new Error(
          'Amended Form 8879 requires the linked original return and its e-file submission date.',
        );
      }

      const existing = await store.getAttestation(returnId);
      if (existing) {
        if (existing.status === 'complete') {
          throw new Error(
            'Form 8879 ceremony is complete and its ERO attestation is retained. ' +
              'If the return changed after signing, an authorized correction is required.',
          );
        }
        if (existing.taxpayerSignatureRequestId) {
          const stored = await signatures.getSignatureRequest(existing.taxpayerSignatureRequestId);
          const current = await boundSignature(existing, record, false, original);
          if (existing.status === 'pending_ero' && current) {
            throw new Error(
              'Taxpayer has signed the current return. Form 8879 is awaiting ERO attestation.',
            );
          }
          if (current && current.status !== 'expired' && current.status !== 'voided') {
            return {
              signatureRequestId: existing.taxpayerSignatureRequestId,
              signingUrl: `/sign/${existing.taxpayerSignatureRequestId}`,
              expiresAt: current.expiresAt,
              attestationId: existing.id,
              consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
            };
          }
          // An unsigned request for this exact content is still the right link.
          // Replacing it would break the link already sent to the taxpayer.
          const snapshotHash = crypto
            .createHash('sha256')
            .update(createForm8879ReturnSnapshot(record, original))
            .digest('hex');
          if (
            stored &&
            (stored.status === 'pending' || stored.status === 'viewed') &&
            stored.documentHash === snapshotHash &&
            stored.expiresAt.getTime() > deps.now().getTime()
          ) {
            return {
              signatureRequestId: stored.id,
              signingUrl: `/sign/${stored.id}`,
              expiresAt: stored.expiresAt,
              attestationId: existing.id,
              consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
            };
          }
          if (stored && (stored.status === 'pending' || stored.status === 'viewed')) {
            await signatures.voidSignatureRequest(
              stored.id,
              'Federal return content changed before taxpayer signing',
              'system',
            );
          }
        }
      }

      const created = await signatures.createSignatureRequest({
        documentType: 'tax_authorization',
        documentId: `form8879-${returnId}`,
        documentContent: createForm8879ReturnSnapshot(record, original),
        signerEmail,
        signerName,
        signerRole: 'applicant',
        signerId,
        expirationHours: 72,
        customConsentText: IRS_FORM_8879_TAXPAYER_CONSENT,
        tenantId: tenantId ?? record.tenantId ?? '',
      });

      const now = deps.now();
      if (existing) {
        await store.updateAttestation(returnId, {
          taxpayerSignatureRequestId: created.requestId,
          status: 'pending_taxpayer',
          taxpayerSignedAt: null,
          taxpayerTypedName: null,
          updatedAt: now,
        });
        return {
          signatureRequestId: created.requestId,
          signingUrl: created.signingUrl,
          expiresAt: created.expiresAt,
          attestationId: existing.id,
          consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
        };
      }

      const attestationId = deps.newAttestationId();
      await store.insertAttestation({
        id: attestationId,
        federalReturnId: returnId,
        tenantId: tenantId || null,
        status: 'pending_taxpayer',
        taxpayerSignatureRequestId: created.requestId,
        taxpayerSignedAt: null,
        taxpayerTypedName: null,
        spouseSignatureRequestId: null,
        spouseSignedAt: null,
        spouseTypedName: null,
        eroPinEncrypted: null,
        preparerAttestation: false,
        preparerUserId: null,
        preparerName: null,
        attestedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      logger.info('[Form8879] taxpayer signature request created', {
        returnId,
        attestationId,
        signatureRequestId: created.requestId,
      });
      return {
        signatureRequestId: created.requestId,
        signingUrl: created.signingUrl,
        expiresAt: created.expiresAt,
        attestationId,
        consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
      };
    },

    /**
     * Joint returns: create, or return the current, spouse signature request. The spouse signs
     * the same return content as the taxpayer, under the same consent text.
     */
    async createSpouseSignatureRequest(
      returnId: string,
      signerEmail: string,
      signerName: string,
      signerId: string,
      tenantId?: string,
    ): Promise<CreateTaxpayerSignatureResult> {
      const record = await store.getReturn(returnId);
      if (!record) throw new Error('Federal tax return not found for Form 8879 signing');
      if (!isJoint(record)) {
        throw new Error('Only a married filing jointly return has a spouse signature');
      }
      if (
        !isKnownId(record.spouseUserId) ||
        record.spouseUserId !== signerId ||
        (isKnownId(record.userId) && record.userId === signerId)
      ) {
        throw new Error('Form 8879 spouse signer must be the spouse account linked to this return');
      }
      const original = await getAmendedOriginal(record);
      if (record.isAmended && (!original || !original.efileSubmittedAt)) {
        throw new Error(
          'Amended Form 8879 requires the linked original return and its e-file submission date.',
        );
      }
      const snapshot = createForm8879ReturnSnapshot(record, original);
      const snapshotHash = crypto.createHash('sha256').update(snapshot).digest('hex');

      const existing = await store.getAttestation(returnId);
      if (existing?.status === 'complete') {
        throw new Error(
          'Form 8879 ceremony is complete and its ERO attestation is retained. ' +
            'If the return changed after signing, an authorized correction is required.',
        );
      }
      if (existing?.spouseSignatureRequestId) {
        const stored = await signatures.getSignatureRequest(existing.spouseSignatureRequestId);
        const current = await boundSpouseSignature(existing, record, false, original);
        if (current) {
          throw new Error('The spouse has signed the current return.');
        }
        if (
          stored &&
          (stored.status === 'pending' || stored.status === 'viewed') &&
          stored.documentHash === snapshotHash &&
          stored.expiresAt.getTime() > deps.now().getTime()
        ) {
          return {
            signatureRequestId: stored.id,
            signingUrl: `/sign/${stored.id}`,
            expiresAt: stored.expiresAt,
            attestationId: existing.id,
            consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
          };
        }
        if (stored && (stored.status === 'pending' || stored.status === 'viewed')) {
          await signatures.voidSignatureRequest(
            stored.id,
            'Federal return content changed before spouse signing',
            'system',
          );
        }
      }

      const created = await signatures.createSignatureRequest({
        documentType: 'tax_authorization',
        documentId: `form8879-${returnId}`,
        documentContent: snapshot,
        signerEmail,
        signerName,
        signerRole: 'applicant',
        signerId,
        expirationHours: 72,
        customConsentText: IRS_FORM_8879_TAXPAYER_CONSENT,
        tenantId: tenantId ?? record.tenantId ?? '',
      });

      const now = deps.now();
      if (existing) {
        await store.updateAttestation(returnId, {
          spouseSignatureRequestId: created.requestId,
          spouseSignedAt: null,
          spouseTypedName: null,
          status: 'pending_taxpayer',
          updatedAt: now,
        });
        return {
          signatureRequestId: created.requestId,
          signingUrl: created.signingUrl,
          expiresAt: created.expiresAt,
          attestationId: existing.id,
          consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
        };
      }
      const attestationId = deps.newAttestationId();
      await store.insertAttestation({
        id: attestationId,
        federalReturnId: returnId,
        tenantId: tenantId || null,
        status: 'pending_taxpayer',
        taxpayerSignatureRequestId: null,
        taxpayerSignedAt: null,
        taxpayerTypedName: null,
        spouseSignatureRequestId: created.requestId,
        spouseSignedAt: null,
        spouseTypedName: null,
        eroPinEncrypted: null,
        preparerAttestation: false,
        preparerUserId: null,
        preparerName: null,
        attestedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      logger.info('[Form8879] spouse signature request created', {
        returnId,
        attestationId,
        signatureRequestId: created.requestId,
      });
      return {
        signatureRequestId: created.requestId,
        signingUrl: created.signingUrl,
        expiresAt: created.expiresAt,
        attestationId,
        consentText: IRS_FORM_8879_TAXPAYER_CONSENT,
      };
    },

    /** Step 2: the ERO enters a PIN and attests. */
    async recordEroAttestation(input: EroAttestInput): Promise<EroAttestResult> {
      const pin = validateEroPin(input.eroPin);
      if (!pin.valid) return { success: false, error: pin.error };

      const attestation = await store.getAttestation(input.returnId);
      if (!attestation) {
        return {
          success: false,
          error: 'Form 8879 taxpayer signature not yet initiated for this return. Complete Step 1 first.',
        };
      }
      if (attestation.status === 'complete') {
        return {
          success: false,
          error: 'Form 8879 ceremony is already complete for this return (duplicate signing rejected)',
        };
      }

      const record = await store.getReturn(input.returnId);
      if (!record) {
        return { success: false, error: 'Federal tax return was not found for Form 8879 verification.' };
      }

      // Separation of duties, fail closed: the ERO must be known and must not be the taxpayer.
      if (!isKnownId(input.preparerUserId) || !isKnownId(input.preparerName)) {
        return { success: false, error: 'The ERO must be identified by user and name before attesting.' };
      }
      if (!isKnownId(record.userId)) {
        return {
          success: false,
          error: 'The taxpayer account for this return is not recorded, so the ERO cannot be checked against it.',
        };
      }
      if (input.preparerUserId.trim() === record.userId.trim()) {
        logger.warn('[Form8879] ERO attestation refused: ERO is the taxpayer', {
          returnId: input.returnId,
        });
        return {
          success: false,
          error: 'Separation of duties: the ERO cannot be the taxpayer who signed the return.',
        };
      }

      if (isJoint(record) && isKnownId(record.spouseUserId) && input.preparerUserId.trim() === record.spouseUserId.trim()) {
        return {
          success: false,
          error: 'Separation of duties: the ERO cannot be the spouse who signed the return.',
        };
      }

      const signature = await boundSignature(attestation, record, true);
      if (!signature) {
        return {
          success: false,
          error:
            'Taxpayer signature does not match the current return content or required consent. ' +
            'Issue a new Form 8879 request before ERO attestation.',
        };
      }
      let spouseSignature: SignatureRequestView | null = null;
      if (isJoint(record)) {
        spouseSignature = await boundSpouseSignature(attestation, record, true);
        if (!spouseSignature) {
          return {
            success: false,
            error:
              'The spouse signature is missing or does not match the current return content. ' +
              'A joint return needs both spouses to sign before ERO attestation.',
          };
        }
      }

      const now = deps.now();
      const won = await store.updateAttestationIfStatus(
        input.returnId,
        ['pending_taxpayer', 'pending_ero'],
        {
          eroPinEncrypted: secretBox.encrypt(String(input.eroPin)),
          preparerAttestation: true,
          preparerUserId: input.preparerUserId.trim(),
          preparerName: input.preparerName.trim(),
          attestedAt: now,
          status: 'complete',
          taxpayerTypedName: signature.signatureData?.typedName ?? null,
          taxpayerSignedAt: signature.signedAt ?? null,
          ...(spouseSignature
            ? {
                spouseTypedName: spouseSignature.signatureData?.typedName ?? null,
                spouseSignedAt: spouseSignature.signedAt ?? null,
              }
            : {}),
          updatedAt: now,
        },
      );
      if (!won) {
        return {
          success: false,
          error: 'Form 8879 ceremony is already complete for this return (duplicate signing rejected)',
        };
      }

      logger.info('[Form8879] ERO attestation recorded', {
        returnId: input.returnId,
        attestationId: attestation.id,
        preparerUserId: input.preparerUserId,
      });
      return { success: true, attestationId: attestation.id };
    },

    async getForm8879Status(returnId: string): Promise<Form8879Status> {
      const att = await store.getAttestation(returnId);
      const record = await store.getReturn(returnId);
      const spouseRequired = record ? isJoint(record) : false;
      if (!att) {
        return {
          federalReturnId: returnId,
          status: 'not_started',
          taxpayerSigned: false,
          eroAttested: false,
          spouseRequired,
          spouseSigned: false,
        };
      }
      let taxpayerSigned = false;
      let signedAt: Date | undefined;
      let typedName: string | undefined;
      let spouseSigned = false;
      let spouseSignedAt: Date | undefined;
      let spouseTypedName: string | undefined;
      let status: Form8879Phase = att.status;

      if (record) {
        const request = await boundSignature(att, record, false);
        if (request && request.status === 'signed') {
          taxpayerSigned = true;
          signedAt = request.signedAt;
          typedName = att.taxpayerTypedName ?? request.signatureData?.typedName;
        }
        if (spouseRequired) {
          const spouseRequest = await boundSpouseSignature(att, record, false);
          if (spouseRequest && spouseRequest.status === 'signed') {
            spouseSigned = true;
            spouseSignedAt = spouseRequest.signedAt;
            spouseTypedName = att.spouseTypedName ?? spouseRequest.signatureData?.typedName;
          }
        }
        const everyoneSigned = taxpayerSigned && (!spouseRequired || spouseSigned);
        if (everyoneSigned && att.status === 'pending_taxpayer') {
          status = 'pending_ero';
          // Best effort: the status shown is correct even when the write fails.
          await store
            .updateAttestationIfStatus(returnId, ['pending_taxpayer'], {
              status: 'pending_ero',
              updatedAt: deps.now(),
            })
            .catch((err) =>
              logger.warn('[Form8879] status advance failed', {
                error: err instanceof Error ? err.message : String(err),
              }),
            );
        } else if (!everyoneSigned && att.status === 'pending_ero') {
          // A signature stopped matching, for example after the return changed.
          status = 'pending_taxpayer';
        }
      }
      return {
        federalReturnId: returnId,
        status,
        taxpayerSigned,
        taxpayerSignedAt: att.taxpayerSignedAt ?? signedAt,
        taxpayerTypedName: att.taxpayerTypedName ?? typedName,
        eroAttested: att.preparerAttestation,
        attestedAt: att.attestedAt ?? undefined,
        preparerUserId: att.preparerUserId ?? undefined,
        attestationId: att.id,
        signatureRequestId: att.taxpayerSignatureRequestId ?? undefined,
        spouseRequired,
        spouseSigned,
        spouseSignedAt: att.spouseSignedAt ?? spouseSignedAt,
        spouseTypedName,
        spouseSignatureRequestId: att.spouseSignatureRequestId ?? undefined,
      };
    },

    /** True when the taxpayer's signature still matches the current return. */
    async isTaxpayerSignatureCurrent(
      returnId: string,
      snapshot?: Form8879ReturnRecord,
      amendedOriginal?: Form8879ReturnRecord | null,
    ): Promise<boolean> {
      const att = await store.getAttestation(returnId);
      const record = snapshot ?? (await store.getReturn(returnId));
      if (!att || !record) return false;
      return Boolean(await boundSignature(att, record, false, amendedOriginal));
    },

    /** The transmission gate: both signatures present, bound to the current return, and verified. */
    async isForm8879Complete(
      returnId: string,
      snapshot?: Form8879ReturnRecord,
      amendedOriginal?: Form8879ReturnRecord | null,
    ): Promise<boolean> {
      const att = await store.getAttestation(returnId);
      const record = snapshot ?? (await store.getReturn(returnId));
      if (
        !att ||
        att.status !== 'complete' ||
        !record ||
        !att.preparerAttestation ||
        !isKnownId(att.preparerUserId) ||
        !att.eroPinEncrypted ||
        !att.attestedAt
      ) {
        return false;
      }
      if (!(await boundSignature(att, record, true, amendedOriginal))) return false;
      // A joint return also needs the spouse's signature, bound and verified.
      if (isJoint(record)) return Boolean(await boundSpouseSignature(att, record, true, amendedOriginal));
      return true;
    },

    /** The attestation for the MeF XML AuthorizationRecord. The PIN is never logged. */
    async getEroAttestationForXml(returnId: string): Promise<EroXmlAttestation | null> {
      if (!(await this.isForm8879Complete(returnId))) return null;
      const att = await store.getAttestation(returnId);
      if (!att || att.status !== 'complete' || !att.eroPinEncrypted || !att.attestedAt) return null;
      let pin: string | null;
      try {
        pin = secretBox.decrypt(att.eroPinEncrypted);
      } catch {
        logger.error('[Form8879] ERO PIN could not be decrypted', { returnId });
        return null;
      }
      if (!pin) return null;
      return {
        taxpayerTypedName: att.taxpayerTypedName || '',
        ...(att.spouseTypedName ? { spouseTypedName: att.spouseTypedName } : {}),
        eroPin: pin,
        signatureDate: att.attestedAt.toISOString().split('T')[0]!,
        preparerName: att.preparerName || '',
        preparerEFIN: deps.eroEfin(),
      };
    },
  };
}

export type Form8879Service = ReturnType<typeof createForm8879Service>;
