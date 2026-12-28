// Provenance: Nash0984/jawnarch/lib/domain-contracts/source/portfolioAuthorization.ts
import { z } from 'zod';

import {
  authorizationScopeSchema,
  localAuthorizationGrantSchema,
  scopeBoundsTarget,
  scopeCovers,
} from './authorizationScope';
export {
  authorizationScopeSchema,
  localAuthorizationGrantSchema,
  type AuthorizationScope,
  type LocalAuthorizationGrant,
} from './authorizationScope';

const isoTimestampSchema = z.string().datetime({ offset: true });
const boundedRefSchema = z.string().trim().min(1).max(256);
const permissionSchema = z.string().trim().min(1).max(256);
// Issuer/subject identifiers are opaque, exact bindings. Trimming or case
// normalization could bind a verified identity to a different local account.
const identityIdentifierSchema = z.string().min(1).max(256)
  .refine((value) => value.trim().length > 0);

/**
 * Channels are not independent authorization authorities. Portal and Mobile
 * authenticate to IEE; standalone products resolve their own local grants.
 */
export const authorizationProductSchema = z.enum([
  'jawn_iee',
  'jawn_qc',
  'jawn_vita_efile_diy',
  'jawn_policy_reference',
  'jawn_north_star',
]);

/**
 * The versioned, product-local authorization contract. A principal is never
 * authorized merely because it exists in a portfolio-wide identity provider:
 * it must also have a principal record and permissions in the requested
 * product.
 */
export const portfolioAuthorizationContractVersion =
  'portfolio-authorization.v2';

export const assuranceLevelSchema = z.enum(['aal1', 'aal2', 'aal3']);
export type AssuranceLevel = z.infer<typeof assuranceLevelSchema>;

export const subjectTypeSchema = z.enum(['human', 'service']);
export type SubjectType = z.infer<typeof subjectTypeSchema>;

export const localPrincipalSchema = z
  .object({
    principalId: boundedRefSchema,
    productId: authorizationProductSchema,
    subjectIssuer: identityIdentifierSchema,
    subjectId: identityIdentifierSchema,
    subjectType: subjectTypeSchema,
    active: z.boolean(),
    grants: z.array(localAuthorizationGrantSchema).max(5_000),
  })
  .strict()
  .superRefine((principal, ctx) => {
    if (new Set(principal.grants.map((grant) => grant.grantId)).size !==
        principal.grants.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grants'],
        message: 'Grant IDs must be unique within a principal projection',
      });
    }
  });
export type LocalPrincipal = z.infer<typeof localPrincipalSchema>;

export const portfolioSessionSchema = z
  .object({
    sessionId: boundedRefSchema,
    expiresAt: isoTimestampSchema,
    revoked: z.boolean(),
  })
  .strict();
export type PortfolioSession = z.infer<typeof portfolioSessionSchema>;

export const supportGrantSchema = z
  .object({
    grantId: boundedRefSchema,
    subjectIssuer: identityIdentifierSchema,
    subjectId: identityIdentifierSchema,
    productId: authorizationProductSchema,
    scope: authorizationScopeSchema,
    permissions: z.array(permissionSchema).min(1).max(500),
    expiresAt: isoTimestampSchema,
    revoked: z.boolean(),
  })
  .strict();
export type SupportGrant = z.infer<typeof supportGrantSchema>;

export const serviceAuthenticationMethodSchema = z.enum([
  'api_key',
  'oauth_client_credentials',
  'mtls',
]);

export const serviceCredentialContextSchema = z.object({
  credentialId: boundedRefSchema,
  productId: authorizationProductSchema,
  subjectId: identityIdentifierSchema,
  method: serviceAuthenticationMethodSchema,
  scope: authorizationScopeSchema,
  permissions: z.array(permissionSchema).min(1).max(500),
  expiresAt: isoTimestampSchema,
  revoked: z.boolean(),
}).strict();

export const portfolioPrincipalContextSchema = z
  .object({
    subjectId: identityIdentifierSchema,
    subjectIssuer: identityIdentifierSchema,
    subjectType: subjectTypeSchema,
    assuranceLevel: assuranceLevelSchema.optional(),
    audiences: z.array(authorizationProductSchema).max(100),
    session: portfolioSessionSchema.optional(),
    serviceCredential: serviceCredentialContextSchema.optional(),
    reauthenticatedAt: isoTimestampSchema.optional(),
    localPrincipal: localPrincipalSchema.optional(),
    supportGrant: supportGrantSchema.optional(),
  })
  .strict()
  .superRefine((principal, ctx) => {
    const valid = principal.subjectType === 'human'
      ? principal.session !== undefined &&
        principal.assuranceLevel !== undefined &&
        principal.serviceCredential === undefined
      : principal.serviceCredential !== undefined &&
        principal.session === undefined &&
        principal.assuranceLevel === undefined &&
        principal.reauthenticatedAt === undefined;
    if (!valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Human sessions and service credentials are distinct authentication contexts',
      });
    }
  });
export type PortfolioPrincipalContext = z.infer<
  typeof portfolioPrincipalContextSchema
>;

export const portfolioAuthorizationRequestSchema = z
  .object({
    contractVersion: z.literal(portfolioAuthorizationContractVersion),
    requestId: z.string().uuid(),
    productId: authorizationProductSchema,
    scope: authorizationScopeSchema,
    requiredSubjectType: subjectTypeSchema,
    minimumAssuranceLevel: assuranceLevelSchema.optional(),
    allowedServiceMethods: z.array(serviceAuthenticationMethodSchema)
      .min(1).max(3).optional(),
    requiredPermissions: z.array(permissionSchema).min(1).max(500),
    recentReauthenticationWithinSeconds: z
      .number()
      .int()
      .positive()
      .max(86_400)
      .optional(),
    supportGrantRequired: z.boolean(),
    separationOfDutiesConflicts: z
      .array(z.array(boundedRefSchema).min(2).max(20))
      .max(100),
    prohibitedActorPrincipalIds: z.array(boundedRefSchema).max(100),
  })
  .strict()
  .superRefine((request, ctx) => {
    const valid = request.requiredSubjectType === 'human'
      ? request.minimumAssuranceLevel !== undefined &&
        request.allowedServiceMethods === undefined
      : request.allowedServiceMethods !== undefined &&
        request.minimumAssuranceLevel === undefined &&
        request.recentReauthenticationWithinSeconds === undefined &&
        !request.supportGrantRequired;
    if (!valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Human assurance policy and service authentication policy must not be mixed',
      });
    }
  });
export type PortfolioAuthorizationRequest = z.infer<
  typeof portfolioAuthorizationRequestSchema
>;

export const portfolioAuthorizationEvaluationInputSchema = z
  .object({
    request: portfolioAuthorizationRequestSchema,
    principal: portfolioPrincipalContextSchema,
    now: isoTimestampSchema,
  })
  .strict();
export type PortfolioAuthorizationEvaluationInput = z.infer<
  typeof portfolioAuthorizationEvaluationInputSchema
>;

export const portfolioAuthorizationFailureCodeSchema = z.enum([
  'wrong_product_audience',
  'session_revoked',
  'session_expired',
  'subject_type_mismatch',
  'insufficient_assurance',
  'service_credential_product_mismatch',
  'service_credential_subject_mismatch',
  'service_authentication_method_not_allowed',
  'service_credential_scope_missing',
  'service_credential_permission_missing',
  'service_credential_revoked',
  'service_credential_expired',
  'local_principal_missing',
  'local_principal_product_mismatch',
  'local_principal_subject_mismatch',
  'local_principal_inactive',
  'scope_missing',
  'permission_missing',
  'recent_reauthentication_missing',
  'support_grant_missing',
  'support_grant_subject_mismatch',
  'support_grant_product_mismatch',
  'support_grant_scope_missing',
  'support_grant_permission_missing',
  'support_grant_revoked',
  'support_grant_expired',
  'separation_of_duties_conflict',
  'actor_separation_of_duties_conflict',
]);
export type PortfolioAuthorizationFailureCode = z.infer<
  typeof portfolioAuthorizationFailureCodeSchema
>;

export const portfolioAuthorizationCheckSchema = z
  .object({
    control: z.string().trim().min(1).max(128),
    result: z.enum(['passed', 'failed']),
    failureCode: portfolioAuthorizationFailureCodeSchema.optional(),
  })
  .strict();

export const portfolioAuthorizationDecisionSchema = z
  .object({
    contractVersion: z.literal('portfolio-authorization-decision.v2'),
    requestId: z.string().uuid(),
    productId: authorizationProductSchema,
    scope: authorizationScopeSchema,
    subjectId: identityIdentifierSchema,
    outcome: z.enum(['allow', 'deny']),
    evaluatedAt: isoTimestampSchema,
    failureCodes: z.array(portfolioAuthorizationFailureCodeSchema),
    checks: z.array(portfolioAuthorizationCheckSchema).min(1),
  })
  .strict()
  .superRefine((decision, ctx) => {
    if (decision.outcome === 'allow' && decision.failureCodes.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['failureCodes'],
        message: 'allow decisions cannot contain failures',
      });
    }
    if (decision.outcome === 'deny' && decision.failureCodes.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['failureCodes'],
        message: 'deny decisions require at least one failure',
      });
    }
  });
export type PortfolioAuthorizationDecision = z.infer<
  typeof portfolioAuthorizationDecisionSchema
>;

const assuranceRank: Record<AssuranceLevel, number> = {
  aal1: 1,
  aal2: 2,
  aal3: 3,
};

function hasExpired(timestamp: string, now: string): boolean {
  return Date.parse(timestamp) <= Date.parse(now);
}

/**
 * Evaluates every applicable control and returns an audit-ready decision.
 *
 * This evaluator has no role-based bypasses. In particular, a local role named
 * `platform_admin` is treated exactly like every other role. Product-wide
 * authority must be an explicit product-scoped permission grant. This shared
 * evaluator is a contract, not proof that a product has wired its request path
 * to it or that an identity provider has verified the supplied context.
 */
export function evaluatePortfolioAuthorization(
  input: PortfolioAuthorizationEvaluationInput,
): PortfolioAuthorizationDecision {
  const { request, principal, now } =
    portfolioAuthorizationEvaluationInputSchema.parse(input);
  const failures: PortfolioAuthorizationFailureCode[] = [];
  const checks: z.infer<typeof portfolioAuthorizationCheckSchema>[] = [];
  const check = (
    control: string,
    passed: boolean,
    failureCode: PortfolioAuthorizationFailureCode,
  ): void => {
    checks.push({
      control,
      result: passed ? 'passed' : 'failed',
      ...(passed ? {} : { failureCode }),
    });
    if (!passed) failures.push(failureCode);
  };

  check(
    'product_audience',
    principal.audiences.includes(request.productId),
    'wrong_product_audience',
  );
  if (principal.session) {
    check('session_not_revoked', !principal.session.revoked, 'session_revoked');
    check(
      'session_not_expired',
      !hasExpired(principal.session.expiresAt, now),
      'session_expired',
    );
  }
  check(
    'subject_type',
    principal.subjectType === request.requiredSubjectType,
    'subject_type_mismatch',
  );
  if (request.minimumAssuranceLevel !== undefined) {
    check(
      'assurance_level',
      principal.assuranceLevel !== undefined &&
        assuranceRank[principal.assuranceLevel] >=
          assuranceRank[request.minimumAssuranceLevel],
      'insufficient_assurance',
    );
  }
  const credential = principal.serviceCredential;
  if (credential) {
    check(
      'service_credential_product',
      credential.productId === request.productId,
      'service_credential_product_mismatch',
    );
    check(
      'service_credential_subject',
      credential.subjectId === principal.subjectId,
      'service_credential_subject_mismatch',
    );
    check(
      'service_authentication_method',
      request.allowedServiceMethods?.includes(credential.method) === true,
      'service_authentication_method_not_allowed',
    );
    check(
      'service_credential_scope',
      scopeBoundsTarget(credential.scope, request.scope),
      'service_credential_scope_missing',
    );
    check(
      'service_credential_permission',
      request.requiredPermissions.every((permission) =>
        credential.permissions.includes(permission)),
      'service_credential_permission_missing',
    );
    check(
      'service_credential_not_revoked',
      !credential.revoked,
      'service_credential_revoked',
    );
    check(
      'service_credential_not_expired',
      !hasExpired(credential.expiresAt, now),
      'service_credential_expired',
    );
  }

  const localPrincipal = principal.localPrincipal;
  check(
    'local_principal_exists',
    Boolean(localPrincipal),
    'local_principal_missing',
  );
  if (localPrincipal) {
    check(
      'local_principal_product',
      localPrincipal.productId === request.productId,
      'local_principal_product_mismatch',
    );
    check(
      'local_principal_subject',
      localPrincipal.subjectIssuer === principal.subjectIssuer &&
        localPrincipal.subjectId === principal.subjectId &&
        localPrincipal.subjectType === principal.subjectType,
      'local_principal_subject_mismatch',
    );
    check(
      'local_principal_active',
      localPrincipal.active,
      'local_principal_inactive',
    );
    const applicableGrants = localPrincipal.grants.filter((grant) =>
      !grant.revoked &&
      Date.parse(grant.validFrom) <= Date.parse(now) &&
      (grant.expiresAt === null || !hasExpired(grant.expiresAt, now)) &&
      scopeCovers(grant.scope, request.scope),
    );
    check(
      'scope',
      applicableGrants.length > 0,
      'scope_missing',
    );
    check(
      'local_permission',
      request.requiredPermissions.every((permission) =>
        applicableGrants.some((grant) =>
          grant.permissions.includes(permission),
        ),
      ),
      'permission_missing',
    );
    check(
      'separation_of_duties',
      !request.separationOfDutiesConflicts.some((conflict) =>
        conflict.every((role) =>
          applicableGrants.some((grant) => grant.roleId === role),
        ),
      ),
      'separation_of_duties_conflict',
    );
    check(
      'actor_separation_of_duties',
      !request.prohibitedActorPrincipalIds.includes(localPrincipal.principalId),
      'actor_separation_of_duties_conflict',
    );
  }

  if (request.recentReauthenticationWithinSeconds !== undefined) {
    const reauthenticatedAt = principal.reauthenticatedAt;
    const recent =
      reauthenticatedAt !== undefined &&
      Date.parse(reauthenticatedAt) <= Date.parse(now) &&
      Date.parse(now) - Date.parse(reauthenticatedAt) <=
        request.recentReauthenticationWithinSeconds * 1_000;
    check('recent_reauthentication', recent, 'recent_reauthentication_missing');
  }

  if (request.supportGrantRequired) {
    const grant = principal.supportGrant;
    check('support_grant_exists', Boolean(grant), 'support_grant_missing');
    if (grant) {
      check(
        'support_grant_subject',
        grant.subjectId === principal.subjectId &&
          grant.subjectIssuer === principal.subjectIssuer,
        'support_grant_subject_mismatch',
      );
      check(
        'support_grant_product',
        grant.productId === request.productId,
        'support_grant_product_mismatch',
      );
      check(
        'support_grant_scope',
        scopeBoundsTarget(grant.scope, request.scope),
        'support_grant_scope_missing',
      );
      check(
        'support_grant_permission',
        request.requiredPermissions.every((permission) =>
          grant.permissions.includes(permission),
        ),
        'support_grant_permission_missing',
      );
      check(
        'support_grant_not_revoked',
        !grant.revoked,
        'support_grant_revoked',
      );
      check(
        'support_grant_not_expired',
        !hasExpired(grant.expiresAt, now),
        'support_grant_expired',
      );
    }
  }

  return portfolioAuthorizationDecisionSchema.parse({
    contractVersion: 'portfolio-authorization-decision.v2',
    requestId: request.requestId,
    productId: request.productId,
    scope: request.scope,
    subjectId: principal.subjectId,
    outcome: failures.length === 0 ? 'allow' : 'deny',
    evaluatedAt: now,
    failureCodes: failures,
    checks,
  });
}
