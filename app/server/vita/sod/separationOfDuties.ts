/**
 * Separation of duties for VITA returns. The preparer and the reviewer of one
 * return must be two different, known people (IRS Pub 5101 quality review;
 * 7 CFR 275.11(b) segregation of duties).
 *
 * The check fails closed. It allows a review only when both people are known
 * and different. A missing, blank or non-string ID on either side is a denial,
 * so a lookup that returns nothing cannot let a review through.
 */
export type SodDenialReason =
  | 'preparer_unknown'
  | 'reviewer_unknown'
  | 'reviewer_is_preparer';

export type SodDecision =
  | { allowed: true }
  | { allowed: false; reason: SodDenialReason };

function known(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0;
}

export function evaluateSeparationOfDuties(input: {
  preparerId: unknown;
  reviewerId: unknown;
}): SodDecision {
  if (!known(input.preparerId)) return { allowed: false, reason: 'preparer_unknown' };
  if (!known(input.reviewerId)) return { allowed: false, reason: 'reviewer_unknown' };
  if (input.preparerId.trim() === input.reviewerId.trim()) {
    return { allowed: false, reason: 'reviewer_is_preparer' };
  }
  return { allowed: true };
}

export class SeparationOfDutiesError extends Error {
  readonly code: 'SOD_VIOLATION' | 'SOD_PREPARER_UNKNOWN' | 'SOD_REVIEWER_UNKNOWN';
  readonly reason: SodDenialReason;
  constructor(reason: SodDenialReason) {
    super(
      reason === 'reviewer_is_preparer'
        ? 'Separation of duties: reviewer cannot be the preparer'
        : reason === 'preparer_unknown'
          ? 'Separation of duties cannot be verified: the preparer is not recorded for this return'
          : 'Separation of duties cannot be verified: the reviewer is not identified',
    );
    this.reason = reason;
    this.code =
      reason === 'reviewer_is_preparer'
        ? 'SOD_VIOLATION'
        : reason === 'preparer_unknown'
          ? 'SOD_PREPARER_UNKNOWN'
          : 'SOD_REVIEWER_UNKNOWN';
  }
}

export function assertSeparationOfDuties(input: {
  preparerId: unknown;
  reviewerId: unknown;
}): void {
  const decision = evaluateSeparationOfDuties(input);
  if (!decision.allowed) throw new SeparationOfDutiesError(decision.reason);
}

/** The denial reason, or null when the pair is allowed. */
export function sodDenialReason(input: {
  preparerId: unknown;
  reviewerId: unknown;
}): SodDenialReason | null {
  const decision = evaluateSeparationOfDuties(input);
  return decision.allowed ? null : decision.reason;
}
