import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../platform/db';
import { volunteerCertifications } from '@shared/schema';

export type CertificationLevel = 'basic' | 'advanced';
export type AssignmentDuty =
  | 'vita_preparer'
  | 'vita_quality_reviewer'
  | 'vita_site_coordinator';

export type CertificationRecord = {
  id?: string;
  volunteerUserId: string;
  level: string;
  issuedAt: Date;
  expiresAt: Date;
  verificationStatus: string;
  certificationNumber?: string;
};

export function isCertificationActive(
  certification: CertificationRecord,
  now = new Date(),
): boolean {
  return (
    certification.verificationStatus === 'verified' &&
    certification.issuedAt <= now &&
    certification.expiresAt > now &&
    (certification.level === 'basic' || certification.level === 'advanced')
  );
}

export function certificationQualifiesForDuty(
  certification: CertificationRecord,
  duty: AssignmentDuty,
  now = new Date(),
): boolean {
  if (!isCertificationActive(certification, now)) return false;
  return duty === 'vita_preparer'
    ? certification.level === 'basic' || certification.level === 'advanced'
    : certification.level === 'advanced';
}

export function volunteerQualifiesForDuty(
  volunteer: { role: string; active: boolean },
  duty: AssignmentDuty,
  certifications: CertificationRecord[],
  now = new Date(),
): boolean {
  return (
    volunteer.active &&
    volunteer.role === duty &&
    certifications.some((certification) =>
      certificationQualifiesForDuty(certification, duty, now),
    )
  );
}

export async function getVolunteerCertifications(
  volunteerUserId: string,
  tenantId: string,
): Promise<CertificationRecord[]> {
  return db
    .select()
    .from(volunteerCertifications)
    .where(
      and(
        eq(volunteerCertifications.volunteerUserId, volunteerUserId),
        eq(volunteerCertifications.tenantId, tenantId),
      ),
    );
}

export async function getCertificationsForVolunteers(
  volunteerUserIds: string[],
  tenantId: string,
): Promise<Map<string, CertificationRecord[]>> {
  const byVolunteer = new Map<string, CertificationRecord[]>();
  if (volunteerUserIds.length === 0) return byVolunteer;
  const rows = await db
    .select()
    .from(volunteerCertifications)
    .where(
      and(
        inArray(volunteerCertifications.volunteerUserId, volunteerUserIds),
        eq(volunteerCertifications.tenantId, tenantId),
      ),
    );
  for (const row of rows) {
    const list = byVolunteer.get(row.volunteerUserId);
    if (list) list.push(row);
    else byVolunteer.set(row.volunteerUserId, [row]);
  }
  return byVolunteer;
}

export async function getBestActiveCertification(
  volunteerUserId: string,
  tenantId: string,
  now = new Date(),
): Promise<CertificationRecord | null> {
  const active = (await getVolunteerCertifications(volunteerUserId, tenantId))
    .filter((certification) => isCertificationActive(certification, now))
    .sort((left, right) => {
      if (left.level !== right.level) return left.level === 'advanced' ? -1 : 1;
      return right.expiresAt.getTime() - left.expiresAt.getTime();
    });
  return active[0] ?? null;
}