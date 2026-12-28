// Provenance: Nash0984/jawnarch/lib/domain-contracts/source/programIdentifier.ts
import { z } from 'zod';

const SEGMENT_PATTERN = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export const programJurisdictionSchema = z
  .string()
  .min(2)
  .max(16)
  .regex(/^[a-z][a-z0-9]*$/);

export const programFamilySchema = z
  .string()
  .min(2)
  .max(63)
  .regex(SEGMENT_PATTERN);

/**
 * Stable cross-product program identity.
 *
 * The first segment is the governing jurisdiction. `us` identifies a
 * nationwide/federal program identity; state, territory, county, and municipal
 * programs use their own lowercase jurisdiction code.
 */
export const programIdentifierSchema = z
  .string()
  .min(5)
  .max(80)
  .regex(/^[a-z][a-z0-9]*_[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);

export type ProgramIdentifier = z.infer<typeof programIdentifierSchema>;

export interface ProgramIdentifierParts {
  jurisdiction: string;
  program: string;
}

export function makeProgramIdentifier(
  jurisdiction: string,
  program: string,
): ProgramIdentifier {
  const normalizedJurisdiction = programJurisdictionSchema.parse(jurisdiction);
  const normalizedProgram = programFamilySchema.parse(program);
  return programIdentifierSchema.parse(
    `${normalizedJurisdiction}_${normalizedProgram}`,
  );
}

export function parseProgramIdentifier(
  value: string,
): ProgramIdentifierParts {
  const identifier = programIdentifierSchema.parse(value);
  const separator = identifier.indexOf('_');
  return {
    jurisdiction: identifier.slice(0, separator),
    program: identifier.slice(separator + 1),
  };
}

export function isProgramIdentifier(value: string): value is ProgramIdentifier {
  return programIdentifierSchema.safeParse(value).success;
}
