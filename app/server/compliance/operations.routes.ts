import { Router, type ErrorRequestHandler } from 'express';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { nanoid } from 'nanoid';
import { requireAuth } from '../identity/auth';
import { requireRole } from '../identity/rbac';
import { db } from '../platform/db';
import {
  users, vitaSponsors, vitaSites, volunteerCertifications,
  volunteerSiteAssignments, vitaSiteHours,
} from '@shared/schema';
import { recordAudit, recordRequiredDenialAudit } from './audit';
import { requireProductTenantId } from '../platform/tenantContext';
import {
  volunteerQualifiesForDuty,
  type CertificationRecord,
} from '../tax/certificationAuthority.service';
import { purgeExpiredSeasonalRecords } from './seasonalRetention';

const router = Router();
router.use(requireAuth, requireRole('vita_site_coordinator', 'admin'));

const idSchema = z.string().trim().min(1).max(128);
const text = (max = 255) => z.string().trim().min(1).max(max);
const optionalText = (max = 255) => z.string().trim().max(max).nullable().optional();
const date = z.coerce.date();
const certificationLevel = z.enum(['basic', 'advanced']);
const assignmentRole = z.enum([
  'vita_preparer',
  'vita_quality_reviewer',
  'vita_site_coordinator',
]);
const sponsorInput = z.object({
  name: text(), contactName: optionalText(), contactEmail: z.string().email().max(255).nullable().optional(),
  contactPhone: optionalText(), active: z.boolean().optional(),
});
const siteInput = z.object({
  sponsorId: idSchema, name: text(), addressLine1: text(), addressLine2: optionalText(),
  city: text(128), state: z.string().trim().length(2).toUpperCase(), postalCode: text(20),
  contactName: optionalText(), contactEmail: z.string().email().max(255).nullable().optional(),
  contactPhone: optionalText(), active: z.boolean().optional(),
  appointmentCapacity: z.number().int().nonnegative().optional(),
  concurrentCapacity: z.number().int().nonnegative().optional(),
  seasonEndsAt: date.nullable().optional(),
});
const certInput = z.object({
  volunteerUserId: idSchema, level: certificationLevel, certificationNumber: text(128),
  issuedAt: date, expiresAt: date, verificationStatus: z.enum(['pending', 'verified', 'rejected']).optional(),
});
const assignmentInput = z.object({
  volunteerUserId: idSchema, siteId: idSchema, role: assignmentRole,
  status: z.enum(['active', 'inactive', 'ended']).optional(), startsAt: date, endsAt: date.nullable().optional(),
  weeklyCapacityHours: z.number().int().min(0).max(168),
});
const hoursBase = z.object({
  siteId: idSchema, weekday: z.number().int().min(0).max(6), openTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  closeTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), closed: z.boolean(),
});
const hoursInput = hoursBase.superRefine((value, ctx) => {
  if (!value.closed && (!value.openTime || !value.closeTime || value.closeTime <= value.openTime)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Open and close times are required and close must be later', path: ['closeTime'] });
  }
  if (value.closed && (value.openTime || value.closeTime)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Closed hours cannot have times', path: ['closed'] });
});

function tenant(req: any): string {
  return requireProductTenantId(req.tenant?.tenantId);
}
function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode, code: statusCode === 404 ? 'NOT_FOUND' : statusCode === 409 ? 'CONFLICT' : 'BAD_REQUEST' });
}
function body<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) fail(400, parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  return parsed.data;
}
async function audited(req: any, action: string, resourceType: string, resourceId: string, rollback?: () => Promise<void>) {
  const event = await recordAudit({ tenantId: tenant(req), userId: req.user?.id, action, resourceType, resourceId, details: { status: 'success', resourceType, resourceId }, useExistingTransaction: true });
  if (!event) {
    if (rollback) await rollback();
    fail(500, 'The operation could not be audited and was rolled back');
  }
}
function notFound(_res: unknown): never {
  fail(404, 'Resource not found');
}
function requireAssignmentQualification(
  volunteer: { role: string; active: boolean },
  role: z.infer<typeof assignmentRole>,
  certifications: Array<{
    volunteerUserId: string;
    level: string;
    issuedAt: Date;
    expiresAt: Date;
    verificationStatus: string;
  }>,
): void {
  if (
    volunteer.active &&
    volunteer.role === role &&
    volunteerQualifiesForDuty(
      volunteer,
      role,
      certifications,
    )
  ) {
    return;
  }
  if (!volunteer.active || volunteer.role !== role) {
    fail(409, 'Volunteer role does not qualify for the requested assignment');
  }
  fail(
    409,
    role === 'vita_preparer'
      ? 'Volunteer has no active verified certification'
      : 'Privileged assignment requires an active verified advanced certification',
  );
}

async function ensureCertificationChangePreservesAssignments(
  tenantId: string,
  existing: typeof volunteerCertifications.$inferSelect,
  replacement: typeof volunteerCertifications.$inferSelect | null,
): Promise<void> {
  const affectedVolunteerIds = new Set([
    existing.volunteerUserId,
    replacement?.volunteerUserId,
  ]);
  for (const volunteerUserId of affectedVolunteerIds) {
    if (!volunteerUserId) continue;
    const assignments = await db
      .select()
      .from(volunteerSiteAssignments)
      .where(
        and(
          eq(volunteerSiteAssignments.tenantId, tenantId),
          eq(volunteerSiteAssignments.volunteerUserId, volunteerUserId),
          eq(volunteerSiteAssignments.status, 'active'),
        ),
      );
    if (assignments.length === 0) continue;
    const volunteer = await db
      .select({ role: users.role, active: users.active })
      .from(users)
      .where(
        and(eq(users.id, volunteerUserId), eq(users.tenantId, tenantId)),
      );
    const certifications = (await db
      .select()
      .from(volunteerCertifications)
      .where(
        and(
          eq(volunteerCertifications.tenantId, tenantId),
          eq(volunteerCertifications.volunteerUserId, volunteerUserId),
        ),
      ))
      .filter((certification) => certification.id !== existing.id);
    if (replacement?.volunteerUserId === volunteerUserId) {
      certifications.push(replacement);
    }
    const invalid = assignments.some(
      (assignment) =>
        !volunteer[0] ||
        !volunteerQualifiesForDuty(
          volunteer[0],
          assignmentRole.parse(assignment.role),
          certifications as CertificationRecord[],
        ),
    );
    if (invalid) {
      fail(
        409,
        'Certification supports an active assignment; end the assignment before changing or deleting it',
      );
    }
  }
}

router.get('/site/operations', async (req, res, next) => {
  try {
    const t = tenant(req);
    const sponsors = await db.select().from(vitaSponsors).where(eq(vitaSponsors.tenantId, t));
    const sites = await db.select().from(vitaSites).where(eq(vitaSites.tenantId, t));
    const certifications = await db.select().from(volunteerCertifications).where(eq(volunteerCertifications.tenantId, t));
    const assignmentRows = await db.select().from(volunteerSiteAssignments).where(eq(volunteerSiteAssignments.tenantId, t));
    const hours = await db.select().from(vitaSiteHours).where(eq(vitaSiteHours.tenantId, t));
    const volunteers = await db.select({ id: users.id, username: users.username, role: users.role, active: users.active }).from(users)
      .where(and(eq(users.tenantId, t), inArray(users.role, ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'])));
    const assignments = assignmentRows.map((assignment) => {
      const volunteer = volunteers.find(
        (candidate) => candidate.id === assignment.volunteerUserId,
      );
      const qualified =
        assignment.status === 'active' &&
        volunteer &&
        volunteerQualifiesForDuty(
          volunteer,
          assignmentRole.parse(assignment.role),
          certifications.filter(
            (certification) =>
              certification.volunteerUserId === assignment.volunteerUserId,
          ),
        );
      return {
        ...assignment,
        effectiveStatus:
          assignment.status === 'active' && !qualified
            ? 'inactive_unqualified'
            : assignment.status,
      };
    });
    res.json({ sponsors, sites, certifications, assignments, hours, volunteers });
  } catch (error) { next(error); }
});

router.post('/sponsors', async (req, res, next) => {
  try {
    const t = tenant(req), input = body(sponsorInput, req.body), id = nanoid();
    const rows = await db.insert(vitaSponsors).values({ id, tenantId: t, ...input }).returning();
    await audited(req, 'vita_sponsor.created', 'vita_sponsor', id, () => db.delete(vitaSponsors).where(and(eq(vitaSponsors.id, id), eq(vitaSponsors.tenantId, t))).then(() => undefined));
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});
router.patch('/sponsors/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), input = body(sponsorInput.partial(), req.body);
    const existing = await db.select().from(vitaSponsors).where(and(eq(vitaSponsors.id, id), eq(vitaSponsors.tenantId, t)));
    if (!existing[0]) return notFound(res);
    const rows = await db.update(vitaSponsors).set({ ...input, updatedAt: new Date() }).where(and(eq(vitaSponsors.id, id), eq(vitaSponsors.tenantId, t))).returning();
    await audited(req, 'vita_sponsor.updated', 'vita_sponsor', id, () => db.update(vitaSponsors).set(existing[0]).where(and(eq(vitaSponsors.id, id), eq(vitaSponsors.tenantId, t))).then(() => undefined));
    res.json(rows[0]);
  } catch (error) { next(error); }
});
router.delete('/sponsors/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id);
    const sites = await db.select({ id: vitaSites.id }).from(vitaSites).where(and(eq(vitaSites.tenantId, t), eq(vitaSites.sponsorId, id)));
    if (sites.length) fail(409, 'Sponsor still has sites');
    const rows = await db.delete(vitaSponsors).where(and(eq(vitaSponsors.id, id), eq(vitaSponsors.tenantId, t))).returning();
    if (!rows[0]) return notFound(res);
    await audited(req, 'vita_sponsor.deleted', 'vita_sponsor', id, () => db.insert(vitaSponsors).values(rows[0]).then(() => undefined));
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/sites', async (req, res, next) => {
  try {
    const t = tenant(req), input = body(siteInput, req.body), sponsor = await db.select({ id: vitaSponsors.id }).from(vitaSponsors).where(and(eq(vitaSponsors.id, input.sponsorId), eq(vitaSponsors.tenantId, t)));
    if (!sponsor[0]) return notFound(res);
    const id = nanoid(), rows = await db.insert(vitaSites).values({ id, tenantId: t, ...input }).returning();
    await audited(req, 'vita_site.created', 'vita_site', id, () => db.delete(vitaSites).where(and(eq(vitaSites.id, id), eq(vitaSites.tenantId, t))).then(() => undefined));
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});
router.patch('/sites/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), input = body(siteInput.partial(), req.body);
    const existing = await db.select().from(vitaSites).where(and(eq(vitaSites.id, id), eq(vitaSites.tenantId, t)));
    if (!existing[0]) return notFound(res);
    if (input.concurrentCapacity !== undefined) {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vita-site:${t}`}), hashtext(${id}))`);
      const activeAssignments = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments)
        .where(and(eq(volunteerSiteAssignments.siteId, id), eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.status, 'active')));
      if (input.concurrentCapacity > 0 && activeAssignments.length > input.concurrentCapacity) {
        fail(409, 'Site capacity cannot be lower than its active assignments');
      }
    }
    if (input.sponsorId) {
      const sponsor = await db.select({ id: vitaSponsors.id }).from(vitaSponsors).where(and(eq(vitaSponsors.id, input.sponsorId), eq(vitaSponsors.tenantId, t)));
      if (!sponsor[0]) return notFound(res);
    }
    const rows = await db.update(vitaSites).set({ ...input, updatedAt: new Date() }).where(and(eq(vitaSites.id, id), eq(vitaSites.tenantId, t))).returning();
    await audited(req, 'vita_site.updated', 'vita_site', id, () => db.update(vitaSites).set(existing[0]).where(and(eq(vitaSites.id, id), eq(vitaSites.tenantId, t))).then(() => undefined));
    res.json(rows[0]);
  } catch (error) { next(error); }
});
router.delete('/sites/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id);
    const assignments = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.siteId, id), eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.status, 'active')));
    const allAssignments = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.siteId, id), eq(volunteerSiteAssignments.tenantId, t)));
    const hours = await db.select({ id: vitaSiteHours.id }).from(vitaSiteHours).where(and(eq(vitaSiteHours.siteId, id), eq(vitaSiteHours.tenantId, t)));
    if (assignments.length) fail(409, 'Site has active volunteer assignments');
    if (allAssignments.length || hours.length) fail(409, 'Site still has assignment or hours records');
    const rows = await db.delete(vitaSites).where(and(eq(vitaSites.id, id), eq(vitaSites.tenantId, t))).returning();
    if (!rows[0]) return notFound(res);
    await audited(req, 'vita_site.deleted', 'vita_site', id, () => db.insert(vitaSites).values(rows[0]).then(() => undefined));
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/certifications', async (req, res, next) => {
  try {
    const t = tenant(req), input = body(certInput, req.body);
    const volunteer = await db.select({ id: users.id, role: users.role }).from(users).where(and(eq(users.id, input.volunteerUserId), eq(users.tenantId, t), inArray(users.role, ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'])));
    if (!volunteer[0]) return notFound(res);
    if (input.expiresAt <= input.issuedAt) fail(400, 'Certification expiry must be after issue date');
    const verification = input.verificationStatus === 'verified'
      ? { verifiedByUserId: req.user?.id, verifiedAt: new Date() }
      : {};
    const id = nanoid(), rows = await db.insert(volunteerCertifications).values({ id, tenantId: t, ...input, ...verification }).returning();
    await audited(req, 'volunteer_certification.created', 'volunteer_certification', id, () => db.delete(volunteerCertifications).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t))).then(() => undefined));
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});
router.patch('/certifications/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), input = body(certInput.partial(), req.body), existing = await db.select().from(volunteerCertifications).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t)));
    if (!existing[0]) return notFound(res);
    const merged = { ...existing[0], ...input };
    if (input.volunteerUserId) {
      const volunteer = await db.select({ id: users.id }).from(users).where(and(eq(users.id, input.volunteerUserId), eq(users.tenantId, t), inArray(users.role, ['vita_preparer', 'vita_quality_reviewer', 'vita_site_coordinator'])));
      if (!volunteer[0]) return notFound(res);
    }
    if (merged.expiresAt <= merged.issuedAt) fail(400, 'Certification expiry must be after issue date');
    if (input.verificationStatus === 'verified') Object.assign(input, { verifiedByUserId: req.user?.id, verifiedAt: new Date() });
    const replacement = { ...existing[0], ...input, updatedAt: new Date() };
    await ensureCertificationChangePreservesAssignments(t, existing[0], replacement);
    const rows = await db.update(volunteerCertifications).set({ ...input, updatedAt: new Date() }).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t))).returning();
    await audited(req, 'volunteer_certification.updated', 'volunteer_certification', id, () => db.update(volunteerCertifications).set(existing[0]).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t))).then(() => undefined));
    res.json(rows[0]);
  } catch (error) { next(error); }
});
router.delete('/certifications/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id);
    const existing = await db.select().from(volunteerCertifications).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t)));
    if (!existing[0]) return notFound(res);
    await ensureCertificationChangePreservesAssignments(t, existing[0], null);
    const rows = await db.delete(volunteerCertifications).where(and(eq(volunteerCertifications.id, id), eq(volunteerCertifications.tenantId, t))).returning();
    await audited(req, 'volunteer_certification.deleted', 'volunteer_certification', id, () => db.insert(volunteerCertifications).values(rows[0]).then(() => undefined));
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/assignments', async (req, res, next) => {
  try {
    const t = tenant(req), input = body(assignmentInput, req.body);
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vita-site:${t}`}), hashtext(${input.siteId}))`);
    await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vita-volunteer:${t}`}), hashtext(${input.volunteerUserId}))`);
    const volunteer = await db.select({ id: users.id, role: users.role, active: users.active }).from(users).where(and(eq(users.id, input.volunteerUserId), eq(users.tenantId, t)));
    const site = await db.select().from(vitaSites).where(and(eq(vitaSites.id, input.siteId), eq(vitaSites.tenantId, t)));
    const certification = await db.select().from(volunteerCertifications).where(and(eq(volunteerCertifications.volunteerUserId, input.volunteerUserId), eq(volunteerCertifications.tenantId, t), eq(volunteerCertifications.verificationStatus, 'verified')));
    if (!volunteer[0] || !site[0]) return notFound(res);
    requireAssignmentQualification(volunteer[0], input.role, certification);
    const activeAssignments = await db.select().from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.status, 'active'), eq(volunteerSiteAssignments.siteId, input.siteId)));
    if (site[0].concurrentCapacity > 0 && activeAssignments.length >= site[0].concurrentCapacity) fail(409, 'Site concurrent capacity is full');
    const volunteerAssignments = await db.select({ total: sql<number>`coalesce(sum(${volunteerSiteAssignments.weeklyCapacityHours}), 0)::int` }).from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.volunteerUserId, input.volunteerUserId), eq(volunteerSiteAssignments.status, 'active')));
    if (Number(volunteerAssignments[0]?.total ?? 0) + input.weeklyCapacityHours > 168) fail(409, 'Volunteer weekly capacity exceeded');
    const duplicate = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.volunteerUserId, input.volunteerUserId), eq(volunteerSiteAssignments.siteId, input.siteId), eq(volunteerSiteAssignments.status, 'active')));
    if (duplicate[0]) fail(409, 'Volunteer already has an active assignment at this site');
    const id = nanoid(), rows = await db.insert(volunteerSiteAssignments).values({ id, tenantId: t, status: 'active', ...input }).returning();
    await audited(req, 'volunteer_site_assignment.created', 'volunteer_site_assignment', id, () => db.delete(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.id, id), eq(volunteerSiteAssignments.tenantId, t))).then(() => undefined));
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});
router.patch('/assignments/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), input = body(assignmentInput.partial(), req.body);
    const existing = await db.select().from(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.id, id), eq(volunteerSiteAssignments.tenantId, t)));
    if (!existing[0]) return notFound(res);
    const merged = { ...existing[0], ...input };
    const mergedRole = assignmentRole.parse(merged.role);
    if (merged.endsAt && merged.endsAt <= merged.startsAt) fail(400, 'Assignment end must be after its start');
    if (merged.status === 'active') {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vita-site:${t}`}), hashtext(${merged.siteId}))`);
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`vita-volunteer:${t}`}), hashtext(${merged.volunteerUserId}))`);
      const volunteer = await db.select({ id: users.id, role: users.role, active: users.active }).from(users)
        .where(and(eq(users.id, merged.volunteerUserId), eq(users.tenantId, t)));
      const site = await db.select().from(vitaSites)
        .where(and(eq(vitaSites.id, merged.siteId), eq(vitaSites.tenantId, t)));
      const certifications = await db.select().from(volunteerCertifications)
        .where(and(eq(volunteerCertifications.volunteerUserId, merged.volunteerUserId), eq(volunteerCertifications.tenantId, t), eq(volunteerCertifications.verificationStatus, 'verified')));
      if (!volunteer[0] || !site[0]) return notFound(res);
      requireAssignmentQualification(volunteer[0], mergedRole, certifications);
      const otherSiteAssignments = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments)
        .where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.siteId, merged.siteId), eq(volunteerSiteAssignments.status, 'active'), ne(volunteerSiteAssignments.id, id)));
      if (site[0].concurrentCapacity > 0 && otherSiteAssignments.length >= site[0].concurrentCapacity) fail(409, 'Site concurrent capacity is full');
      const capacity = await db.select({ total: sql<number>`coalesce(sum(${volunteerSiteAssignments.weeklyCapacityHours}), 0)::int` }).from(volunteerSiteAssignments)
        .where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.volunteerUserId, merged.volunteerUserId), eq(volunteerSiteAssignments.status, 'active'), ne(volunteerSiteAssignments.id, id)));
      if (Number(capacity[0]?.total ?? 0) + merged.weeklyCapacityHours > 168) fail(409, 'Volunteer weekly capacity exceeded');
      const duplicate = await db.select({ id: volunteerSiteAssignments.id }).from(volunteerSiteAssignments)
        .where(and(eq(volunteerSiteAssignments.tenantId, t), eq(volunteerSiteAssignments.volunteerUserId, merged.volunteerUserId), eq(volunteerSiteAssignments.siteId, merged.siteId), eq(volunteerSiteAssignments.status, 'active'), ne(volunteerSiteAssignments.id, id)));
      if (duplicate[0]) fail(409, 'Volunteer already has an active assignment at this site');
    }
    const rows = await db.update(volunteerSiteAssignments).set({ ...input, updatedAt: new Date() }).where(and(eq(volunteerSiteAssignments.id, id), eq(volunteerSiteAssignments.tenantId, t))).returning();
    await audited(req, 'volunteer_site_assignment.updated', 'volunteer_site_assignment', id, () => db.update(volunteerSiteAssignments).set(existing[0]).where(and(eq(volunteerSiteAssignments.id, id), eq(volunteerSiteAssignments.tenantId, t))).then(() => undefined));
    res.json(rows[0]);
  } catch (error) { next(error); }
});
router.delete('/assignments/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), rows = await db.delete(volunteerSiteAssignments).where(and(eq(volunteerSiteAssignments.id, id), eq(volunteerSiteAssignments.tenantId, t))).returning();
    if (!rows[0]) return notFound(res);
    await audited(req, 'volunteer_site_assignment.deleted', 'volunteer_site_assignment', id, () => db.insert(volunteerSiteAssignments).values(rows[0]).then(() => undefined));
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/site-hours', async (req, res, next) => {
  try {
    const t = tenant(req), input = body(hoursInput, req.body), site = await db.select({ id: vitaSites.id }).from(vitaSites).where(and(eq(vitaSites.id, input.siteId), eq(vitaSites.tenantId, t)));
    if (!site[0]) return notFound(res);
    const id = nanoid(), rows = await db.insert(vitaSiteHours).values({ id, tenantId: t, ...input }).returning();
    await audited(req, 'vita_site_hours.created', 'vita_site_hours', id, () => db.delete(vitaSiteHours).where(and(eq(vitaSiteHours.id, id), eq(vitaSiteHours.tenantId, t))).then(() => undefined));
    res.status(201).json(rows[0]);
  } catch (error) { next(error); }
});
router.patch('/site-hours/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), input = body(hoursBase.partial(), req.body);
    const existing = await db.select().from(vitaSiteHours).where(and(eq(vitaSiteHours.id, id), eq(vitaSiteHours.tenantId, t)));
    if (!existing[0]) return notFound(res);
    if (input.siteId) {
      const site = await db.select({ id: vitaSites.id }).from(vitaSites).where(and(eq(vitaSites.id, input.siteId), eq(vitaSites.tenantId, t)));
      if (!site[0]) return notFound(res);
    }
    const merged = { ...existing[0], ...input };
    body(hoursInput, merged);
    const rows = await db.update(vitaSiteHours).set({ ...input, updatedAt: new Date() }).where(and(eq(vitaSiteHours.id, id), eq(vitaSiteHours.tenantId, t))).returning();
    await audited(req, 'vita_site_hours.updated', 'vita_site_hours', id, () => db.update(vitaSiteHours).set(existing[0]).where(and(eq(vitaSiteHours.id, id), eq(vitaSiteHours.tenantId, t))).then(() => undefined));
    res.json(rows[0]);
  } catch (error) { next(error); }
});
router.delete('/site-hours/:id', async (req, res, next) => {
  try {
    const t = tenant(req), id = idSchema.parse(req.params.id), rows = await db.delete(vitaSiteHours).where(and(eq(vitaSiteHours.id, id), eq(vitaSiteHours.tenantId, t))).returning();
    if (!rows[0]) return notFound(res);
    await audited(req, 'vita_site_hours.deleted', 'vita_site_hours', id, () => db.insert(vitaSiteHours).values(rows[0]).then(() => undefined));
    res.status(204).end();
  } catch (error) { next(error); }
});

router.post('/seasonal-purge', async (req, res, next) => {
  try {
    const t = tenant(req);
    const counts = await purgeExpiredSeasonalRecords(t, req.user?.id, new Date());
    res.json({ tenantId: t, purged: counts });
  } catch (error) { next(error); }
});

const auditOperationFailure: ErrorRequestHandler = async (
  error: Error & { status?: number; statusCode?: number; code?: string },
  req,
  _res,
  next,
) => {
  try {
    const status = error.status ?? error.statusCode ?? 500;
    const routeArea = req.path.split('/').filter(Boolean)[0] ?? 'operation';
    const resourceTypes: Record<string, string> = {
      sponsors: 'vita_sponsor',
      sites: 'vita_site',
      certifications: 'volunteer_certification',
      assignments: 'volunteer_site_assignment',
      'site-hours': 'vita_site_hours',
      'seasonal-purge': 'seasonal_retention',
    };
    await recordRequiredDenialAudit(req, {
      tenantId: tenant(req),
      userId: req.user?.id,
      action: 'vita_site_operation.failed',
      resourceType: resourceTypes[routeArea] ?? 'vita_site_operation',
      resourceId:
        (req.params.id as string | undefined) ??
        (req.body?.siteId as string | undefined) ??
        null,
      outcome: status < 500 ? 'denied' : 'failure',
      details: {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status,
        code: error.code ?? null,
      },
    });
    next(error);
  } catch (auditError) {
    next(auditError);
  }
};
router.use(auditOperationFailure);

export default router;