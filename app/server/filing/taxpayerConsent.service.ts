/**
 * IRC 7216 taxpayer consents: the consent to use and the consent to disclose
 * tax return information (26 CFR 301.7216-3; Rev. Proc. 2013-14).
 *
 * - Checks the details a 'use' or 'disclosure' consent must carry: preparer,
 *   purpose, information covered, typed signature, end date and copy time; a
 *   disclosure also names the recipient.
 * - consentCopy: the executed consent the taxpayer keeps (301.7216-3(c)(3)).
 * - listReturnConsents: the consents the owning taxpayer gave on one return,
 *   for the consent screens' past-consent list.
 * - revokeConsent: records that the owning taxpayer revoked a consent.
 *
 * captureConsent in consentSignature.service.ts stores every consent type and
 * calls the checks here for 'use' and 'disclosure'.
 *
 * Data handled: consent rows, including the taxpayer's typed name and the
 * consent details they entered. Audit rows store keys and dates only.
 * Access: callers authorize the taxpayer first; listReturnConsents and
 * revokeConsent also check that the caller gave the consent.
 */

import { and, desc, eq } from 'drizzle-orm';
import { db } from '../platform/db';
import { consentRecords } from '@shared/schema';
import type { ConsentRecord } from '@shared/schema';
import { recordAudit } from '../compliance/audit';
import { requireProductTenantId } from '../platform/tenantContext';

/** IRC 7216 consent types that need the details in TaxpayerConsentDetails. */
export const IRC_7216_CONSENT_TYPES = ['use', 'disclosure'] as const;
export type Irc7216ConsentType = (typeof IRC_7216_CONSENT_TYPES)[number];

/**
 * Server-governed wording version for each IRC 7216 consent. The screens show
 * the Rev. Proc. 2013-14 section 5.04(1) mandatory statements for this
 * version; the client never chooses it.
 */
export const IRC_7216_FORM_VERSIONS: Record<Irc7216ConsentType, string> = {
  use: 'irc-7216-use:rev-proc-2013-14:1.0.0',
  disclosure: 'irc-7216-disclosure:rev-proc-2013-14:1.0.0',
};

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/** Years a consent lasts when the taxpayer sets no end date. */
const DEFAULT_CONSENT_YEARS = 1;

export function isIrc7216ConsentType(
  consentType: string,
): consentType is Irc7216ConsentType {
  return (IRC_7216_CONSENT_TYPES as readonly string[]).includes(consentType);
}

/**
 * The end date of a consent: the taxpayer's date, or one year after signing
 * when none is set (26 CFR 301.7216-3(b)(5)).
 */
export function consentExpiresAt(signedAt: Date, requested?: Date): Date {
  if (requested) return requested;
  const end = new Date(signedAt);
  end.setUTCFullYear(end.getUTCFullYear() + DEFAULT_CONSENT_YEARS);
  return end;
}

/** IRC 7216 details stored with a 'use' or 'disclosure' consent. */
export interface TaxpayerConsentDetails {
  preparerName: string;
  purpose: string;
  recipientName?: string;
  informationCovered: string;
  expiresAt: Date;
  signedName: string;
  copyGivenAt: Date;
}

function consentDetailsError(message: string): Error {
  return Object.assign(new Error(message), {
    code: 'CONSENT_DETAILS_REQUIRED',
    statusCode: HTTP_UNPROCESSABLE,
  });
}

/** Refuse a 'use' or 'disclosure' consent that is missing a required detail. */
export function assertTaxpayerConsentDetails(
  consentType: string,
  details: TaxpayerConsentDetails | undefined,
  signedAt: Date,
): void {
  if (!isIrc7216ConsentType(consentType)) {
    if (details)
      throw consentDetailsError(
        'Only use and disclosure consents carry IRC 7216 details',
      );
    return;
  }
  const required = details && [
    details.preparerName,
    details.purpose,
    details.informationCovered,
    details.signedName,
  ];
  if (!details || !required?.every((value) => value?.trim())) {
    throw consentDetailsError(
      'A use or disclosure consent needs the preparer, purpose, information covered and signed name',
    );
  }
  if (
    (consentType === 'disclosure') !==
    Boolean(details.recipientName?.trim())
  ) {
    throw consentDetailsError(
      'A disclosure consent, and only a disclosure consent, names the recipient',
    );
  }
  if (!(details.expiresAt > signedAt)) {
    throw consentDetailsError('A consent must end after the date it is signed');
  }
}

const NO_DETAIL_COLUMNS = {
  preparerName: null,
  purpose: null,
  recipientName: null,
  informationCovered: null,
  expiresAt: null,
  signedName: null,
  copyGivenAt: null,
};

/** IRC 7216 detail columns for a consent row; all null for other types. */
export function detailColumns(details: TaxpayerConsentDetails | undefined) {
  if (!details) return NO_DETAIL_COLUMNS;
  return { ...details, recipientName: details.recipientName ?? null };
}

/** Hours behind UTC of the earliest time zone on Earth (UTC-12). */
const EARLIEST_ZONE_HOURS = 12;
const MS_PER_HOUR = 3_600_000;
/** Characters in a "YYYY-MM-DD" date. */
const ISO_DATE_LENGTH = 10;

/**
 * True when the end date, "YYYY-MM-DD", is after the day the consent is
 * signed. The server does not know the taxpayer's time zone, so the signing
 * day is the earliest calendar date of that moment anywhere (UTC-12). The
 * consent screen checks the same rule against the taxpayer's own date, which
 * is never earlier, so a date the screen accepts is never refused here.
 */
export function endsAfterSigningDate(
  expiresOn: string,
  signedAt: Date,
): boolean {
  const earliest = new Date(
    signedAt.getTime() - EARLIEST_ZONE_HOURS * MS_PER_HOUR,
  );
  return expiresOn > earliest.toISOString().slice(0, ISO_DATE_LENGTH);
}

/** End of the given UTC calendar day. */
export function endOfDay(isoDate: string): Date {
  return new Date(`${isoDate}T23:59:59.999Z`);
}

/** The executed consent, as the taxpayer's copy (301.7216-3(c)(3)). */
export function consentCopy(record: ConsentRecord) {
  return {
    id: record.id,
    returnId: record.returnId,
    consentType: record.consentType,
    formVersion: record.formVersion,
    preparerName: record.preparerName,
    purpose: record.purpose,
    recipientName: record.recipientName,
    informationCovered: record.informationCovered,
    signedName: record.signedName,
    signedAt: record.grantedAt,
    expiresAt: record.expiresAt,
    copyGivenAt: record.copyGivenAt,
    revokedAt: record.revokedAt,
  };
}

export interface ListReturnConsentsInput {
  tenantId: string;
  returnId: string;
  userId: string;
}

/**
 * One past consent as the list shows it. It leaves out the preparer, the
 * typed name, IP and browser: the list needs only what the consent covers,
 * its dates, and whether it was revoked. Purpose and information covered are
 * null on a consent stored before migration 0004.
 */
function pastConsent(record: ConsentRecord) {
  return {
    id: record.id,
    consentType: record.consentType,
    purpose: record.purpose,
    recipientName: record.recipientName,
    informationCovered: record.informationCovered,
    signedAt: record.grantedAt,
    // A consent stored before migration 0004 has no end date: it lasts one
    // year from signing (26 CFR 301.7216-3(b)(5)).
    expiresAt: record.expiresAt ?? consentExpiresAt(record.grantedAt),
    revokedAt: record.revokedAt,
  };
}

/**
 * Consents the taxpayer gave on one return, newest first. The caller has
 * already authorized the taxpayer as the return's owner; the userId filter
 * also leaves out any row another user wrote on that return.
 */
export async function listReturnConsents(input: ListReturnConsentsInput) {
  const tenantId = requireProductTenantId(input.tenantId);
  const rows = await db
    .select()
    .from(consentRecords)
    .where(
      and(
        eq(consentRecords.tenantId, tenantId),
        eq(consentRecords.returnId, input.returnId),
        eq(consentRecords.userId, input.userId),
      ),
    )
    .orderBy(desc(consentRecords.grantedAt));
  return rows.map(pastConsent);
}

function consentInTenant(consentId: string, tenantId: string) {
  return and(
    eq(consentRecords.id, consentId),
    eq(consentRecords.tenantId, tenantId),
  );
}

export interface RevokeConsentInput {
  tenantId: string;
  consentId: string;
  userId: string;
}

function revokeError(message: string, code: string, statusCode: number): Error {
  return Object.assign(new Error(message), { code, statusCode });
}

/**
 * Record that the taxpayer who gave a consent revoked it. Another user gets
 * 404 so consent ids cannot be probed; both outcomes are audited.
 */
export async function revokeConsent(
  input: RevokeConsentInput,
): Promise<ConsentRecord> {
  const tenantId = requireProductTenantId(input.tenantId);
  const found = await db
    .select()
    .from(consentRecords)
    .where(consentInTenant(input.consentId, tenantId))
    .limit(1);
  const consent = found[0];
  if (!consent || consent.userId !== input.userId) {
    await recordAudit({
      tenantId,
      userId: input.userId,
      action: 'VITA_CONSENT_REVOKE_DENIED',
      resourceType: 'consent',
      resourceId: input.consentId,
      outcome: 'denied',
      details: { reason: consent ? 'not_consent_owner' : 'not_found' },
    });
    throw revokeError('Consent not found', 'NOT_FOUND', HTTP_NOT_FOUND);
  }
  if (consent.revokedAt) {
    throw revokeError(
      'This consent was already revoked',
      'CONSENT_ALREADY_REVOKED',
      HTTP_CONFLICT,
    );
  }
  const revokedAt = new Date();
  const rows = await db
    .update(consentRecords)
    .set({ revokedAt })
    .where(consentInTenant(consent.id, tenantId))
    .returning();
  await recordAudit({
    tenantId,
    userId: input.userId,
    action: 'VITA_CONSENT_REVOKED',
    resourceType: consent.returnId ? 'return' : 'consent',
    resourceId: consent.returnId ?? consent.id,
    outcome: 'success',
    details: { consentId: consent.id, consentType: consent.consentType },
  });
  return rows[0] ?? { ...consent, revokedAt };
}
