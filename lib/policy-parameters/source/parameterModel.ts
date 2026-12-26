/** Focused parameterModel policy authority; public exports are preserved by index.ts. */
import {z} from 'zod';
import {
  findPolicyJurisdictionAliases,
  normalizePolicyIdentifier,
  type PolicyJurisdictionAliases,
} from './policyParameterIdentity';

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  }, 'must be a valid calendar date');

export const policyValueSchema = z.union([
  z.number().finite(),
  z.string().min(1),
  z.array(z.number().finite()),
  z.record(z.string(), z.unknown()),
]);

export const federalIncomeTaxFilingRequirementValueSchema = z
  .object({
    single_under65: z.number().int().nonnegative(),
    single_65plus: z.number().int().nonnegative(),
    hoh_under65: z.number().int().nonnegative(),
    hoh_65plus: z.number().int().nonnegative(),
    mfj_both_under65: z.number().int().nonnegative(),
    mfj_one_65plus: z.number().int().nonnegative(),
    mfj_both_65plus: z.number().int().nonnegative(),
    qss_under65: z.number().int().nonnegative(),
    qss_65plus: z.number().int().nonnegative(),
    mfs_spouse_itemizes: z.number().int().nonnegative(),
  })
  .strict();

export const federalIncomeTaxFilingRequirementParameterSchema = z
  .object({
    key: z.string().trim().min(1),
    jurisdictionCode: z.literal('US'),
    taxYear: z.number().int().positive(),
    value: federalIncomeTaxFilingRequirementValueSchema,
    unit: z.string().trim().min(1),
    status: z.enum(['approved', 'pending', 'rejected']),
    citation: z.string().trim().min(1),
    sourceUrl: z.string().url(),
  })
  .strict();

export const versionedPolicyParameterSchema = z
  .object({
    key: z.string().trim().min(1),
    jurisdictionCode: z.string().trim().min(1),
    value: policyValueSchema,
    unit: z.string().trim().min(1),
    effectiveFrom: isoDateSchema,
    effectiveThrough: isoDateSchema.nullable(),
    status: z.enum(['approved', 'pending', 'rejected']),
    citation: z.string().trim().min(1),
    sourceUrl: z.string().url(),
    /**
     * Date the cited source was published. null or absent means no person has read the
     * date from the source yet. It is never filled from the retrieval date.
     */
    publishedOn: isoDateSchema.nullable().optional(),
    /** 'unknown' says a person has not read the publication date from the source. Never set with a date. */
    publishedOnStatus: z.literal('unknown').optional(),
    sourceEvidence: z
      .object({
        /** SHA-256 of the document bytes. Absent only when documentHashStatus says why. */
        documentSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
        /** 'not_captured': the text was read from the official address, the bytes were not saved. */
        documentHashStatus: z.literal('not_captured').optional(),
        retrievedAt: z.string().datetime(),
        supportingQuotes: z.array(z.string().trim().min(1)).min(1),
        /** 'unverified' until a person has compared the quotes with the official page. */
        reviewStatus: z.enum(['unverified', 'verified']).optional(),
        /** Where in the official document the quotes sit. */
        sourceLocation: z.string().trim().min(1).optional(),
        corrections: z
          .array(
            z
              .object({
                fieldPath: z.string().trim().min(1),
                printedValue: z.number().finite(),
                correctedValue: z.number().finite(),
                approval: z.literal('owner_approved'),
                reason: z.string().trim().min(1),
              })
              .strict(),
          )
          .optional(),
      })
      .strict()
      .refine(
        evidence =>
          (evidence.documentSha256 === undefined) ===
          (evidence.documentHashStatus === 'not_captured'),
        {message: 'sourceEvidence needs a document hash, or documentHashStatus not_captured, and never both'},
      )
      .optional(),
  })
  .strict()
  .refine(parameter => !(parameter.publishedOn && parameter.publishedOnStatus === 'unknown'), {
    message: 'publishedOnStatus unknown cannot be set on a record that has a publication date',
  })
  .refine(
    parameter =>
      parameter.effectiveThrough === null ||
      parameter.effectiveThrough >= parameter.effectiveFrom,
    {message: 'effectiveThrough must be on or after effectiveFrom'},
  );

export const versionedPolicyParameterDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    ownerApprovedTier: z.literal(0),
    jurisdictionAliases: z.record(z.string(), z.record(z.string(), z.array(z.string()))).default({}),
    parameters: z.array(versionedPolicyParameterSchema).min(1),
    taxYearParameters: z
      .array(federalIncomeTaxFilingRequirementParameterSchema)
      .optional(),
  })
  .strict();

export type VersionedPolicyParameter = z.infer<
  typeof versionedPolicyParameterSchema
>;

export type PolicyParameterValue = VersionedPolicyParameter['value'];

export interface PolicyParameterSourceDescription {
  key: string;
  jurisdictionCode: string;
  unit: string;
  citation: string;
  sourceUrl: string;
  publishedOn: string | null;
  /** 'recorded' when publishedOn holds a date, otherwise 'unknown'. */
  publishedOnStatus: 'recorded' | 'unknown';
  effectiveFrom: string;
  effectiveThrough: string | null;
  /** 'none' when the record carries no source evidence. */
  evidenceReview: 'none' | 'unverified' | 'verified';
}

/** Where a value came from and when it applies. Never includes the value itself. */
export function describePolicyParameterSource(
  parameter: VersionedPolicyParameter,
): PolicyParameterSourceDescription {
  return {
    key: parameter.key,
    jurisdictionCode: parameter.jurisdictionCode,
    unit: parameter.unit,
    citation: parameter.citation,
    sourceUrl: parameter.sourceUrl,
    publishedOn: parameter.publishedOn ?? null,
    publishedOnStatus: parameter.publishedOn ? 'recorded' : 'unknown',
    effectiveFrom: parameter.effectiveFrom,
    effectiveThrough: parameter.effectiveThrough,
    evidenceReview: parameter.sourceEvidence
      ? (parameter.sourceEvidence.reviewStatus ?? 'unverified')
      : 'none',
  };
}

export interface PolicyParameterLookup {
  key: string;
  jurisdictionCode: string;
  asOfDate: string;
}

export class ManualReviewRequiredError extends Error {
  readonly code = 'MANUAL_REVIEW_REQUIRED';
  readonly reason: 'missing' | 'ambiguous' | 'invalid' | 'unavailable';

  constructor(
    lookup: PolicyParameterLookup,
    reason: 'missing' | 'ambiguous' | 'invalid' | 'unavailable',
  ) {
    super(
      `MANUAL_REVIEW_REQUIRED: ${lookup.key} for ${lookup.jurisdictionCode} ` +
        `as of ${lookup.asOfDate} cannot be used because its approved effective policy data is ${reason}.`,
    );
    this.name = 'ManualReviewRequiredError';
    this.reason = reason;
  }
}

export function resolvePolicyParameter(
  records: readonly VersionedPolicyParameter[],
  lookup: PolicyParameterLookup,
  jurisdictionAliases: PolicyJurisdictionAliases = {},
): VersionedPolicyParameter {
  const checkedLookup = {
    ...lookup,
    key: normalizePolicyIdentifier(lookup.key),
    jurisdictionCode: lookup.jurisdictionCode.trim().toUpperCase(),
  };
  const parsedDate = isoDateSchema.safeParse(checkedLookup.asOfDate);
  if (!parsedDate.success) {
    throw new ManualReviewRequiredError(checkedLookup, 'invalid');
  }

  const keyedRecords = records.filter(
    record => normalizePolicyIdentifier(record.key) === checkedLookup.key,
  );
  const exactRecords = keyedRecords.filter(
    record =>
      normalizePolicyIdentifier(record.jurisdictionCode) ===
      normalizePolicyIdentifier(checkedLookup.jurisdictionCode),
  );
  const relevantRecords = exactRecords.length
    ? exactRecords
    : keyedRecords.filter(record => {
        const aliases = findPolicyJurisdictionAliases(
          jurisdictionAliases,
          checkedLookup.key,
          record.jurisdictionCode,
        );
        if (aliases.conflicting) {
          throw new ManualReviewRequiredError(checkedLookup, 'ambiguous');
        }
        return aliases.targets.includes(
          normalizePolicyIdentifier(checkedLookup.jurisdictionCode),
        );
      });
  const matches = relevantRecords.filter(
    record =>
      record.status === 'approved' &&
      record.effectiveFrom <= checkedLookup.asOfDate &&
      (record.effectiveThrough === null ||
        record.effectiveThrough >= checkedLookup.asOfDate),
  );

  if (matches.length !== 1) {
    throw new ManualReviewRequiredError(
      checkedLookup,
      matches.length === 0 ? 'missing' : 'ambiguous',
    );
  }

  return matches[0];
}
