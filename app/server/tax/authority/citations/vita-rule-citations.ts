/**
 * citationData/vita.citations.ts
 *
 * Canonical citation strings for VITA certification Z3 axiom rules.
 *
 * WHY THIS FILE EXISTS
 * ─────────────────────
 * VITA tax preparation rules are eligibility logic governed by IRS publication
 * authority. Their citations must have a single auditable home so drift is
 * detectable; keep this file and the seed that consumes it in sync.
 *
 * These citations correspond to the `statutory_citation` column in formal_rules,
 * which the VITA seed passes as the `cfr_citation` field on the data object
 * before mapping it to the SQL column name at insert time.
 *
 * USAGE
 * ─────
 *   import { VITA_RULE_CITATIONS } from './citationData/vita.citations';
 *   cfr_citation: VITA_RULE_CITATIONS['TAX_VITA_001']
 */

export const VITA_RULE_CITATIONS: Readonly<Record<string, string>> = {
  TAX_VITA_001: 'IRS Pub 1084 §4.1',
  TAX_VITA_002: 'IRS Pub 5101 §3',
  TAX_VITA_003: 'IRS Pub 969; IRS Pub 1084 §4.3',
  TAX_VITA_004: 'IRS Pub 570',
  TAX_VITA_005: 'IRS Pub 519',
} as const;
