// Provenance: Nash0984/jawnarch/lib/domain-contracts/source/authorizationScope.ts
import {z} from 'zod';

const boundedRefSchema = z.string().trim().min(1).max(256);
const permissionSchema = z.string().trim().min(1).max(256);
const isoTimestampSchema = z.string().datetime({offset: true});

export const authorizationScopeSchema = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('product')}).strict(),
  z.object({
    kind: z.literal('tenant'),
    tenantId: boundedRefSchema,
  }).strict(),
  z.object({
    kind: z.literal('program'),
    tenantId: boundedRefSchema,
    programId: boundedRefSchema,
  }).strict(),
  z.object({
    kind: z.literal('resource'),
    tenantId: boundedRefSchema,
    resourceType: boundedRefSchema,
    resourceId: boundedRefSchema,
    programId: boundedRefSchema.optional(),
  }).strict(),
]);
export type AuthorizationScope = z.infer<typeof authorizationScopeSchema>;

export const localAuthorizationGrantSchema = z.object({
  grantId: boundedRefSchema,
  roleId: boundedRefSchema,
  scope: authorizationScopeSchema,
  permissions: z.array(permissionSchema).min(1).max(500),
  validFrom: isoTimestampSchema,
  expiresAt: isoTimestampSchema.nullable(),
  revoked: z.boolean(),
}).strict().superRefine((grant, ctx) => {
  if (grant.expiresAt !== null &&
      Date.parse(grant.expiresAt) <= Date.parse(grant.validFrom)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['expiresAt'],
      message: 'Grant expiry must follow its start',
    });
  }
});
export type LocalAuthorizationGrant = z.infer<
  typeof localAuthorizationGrantSchema
>;

/**
 * Product scope explicitly covers that product, not another product. Tenant
 * and program grants deliberately do not imply access to every case/return.
 * Resource projections must come from the owning domain's typed relationships,
 * not a client-supplied resource ID or a generic tenant membership.
 */
export function scopeCovers(
  grant: AuthorizationScope,
  requested: AuthorizationScope,
): boolean {
  if (grant.kind === 'product') return true;
  if (requested.kind === 'product' || grant.tenantId !== requested.tenantId) {
    return false;
  }
  if (grant.kind === 'tenant') {
    return requested.kind === 'tenant' || requested.kind === 'program';
  }
  if (grant.kind === 'program') {
    return requested.kind === 'program' &&
      grant.programId === requested.programId;
  }
  return requested.kind === 'resource' &&
    grant.resourceType === requested.resourceType &&
    grant.resourceId === requested.resourceId &&
    (grant.programId === undefined || grant.programId === requested.programId);
}

/**
 * A credential/support scope is an additional ceiling, not a membership or
 * resource relationship. A tenant-bound key can reach an assigned case in that
 * tenant only when the principal independently has the required resource grant.
 */
export function scopeBoundsTarget(
  ceiling: AuthorizationScope,
  requested: AuthorizationScope,
): boolean {
  if (ceiling.kind === 'tenant' && requested.kind === 'resource') {
    return ceiling.tenantId === requested.tenantId;
  }
  if (ceiling.kind === 'program' && requested.kind === 'resource') {
    return ceiling.tenantId === requested.tenantId &&
      ceiling.programId === requested.programId;
  }
  return scopeCovers(ceiling, requested);
}
