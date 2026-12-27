/**
 * Returning-client carryforward.
 *
 * Staff look up whether a taxpayer was seen earlier in the same tenant and the
 * same filing season. The answer is match or no match. Prior-year data is read
 * in a second step that is allowed only after a match by the same person.
 *
 * Controls:
 * - The SSN is never stored, logged or returned. Only a keyed blind index is.
 * - Lookups are limited per person per window and every lookup is recorded, so
 *   the index cannot be used as an oracle to test guessed SSNs.
 * - Unknown roles are denied (fail closed).
 * - Lookups cover one tenant and the previous tax year only.
 */
import { normalizeSsn } from '../privacy/ssnHash';
import type { BlindIndexKeyring } from './blindIndexKeys';

export const CARRYFORWARD_ROLES = ['vita_preparer', 'vita_site_coordinator', 'admin'] as const;

export interface CarryforwardActor {
  userId: string;
  tenantId: string;
  role: string | null | undefined;
}

export interface IndexRow {
  id: string;
  tenantId: string;
  sessionId: string;
  taxYear: number;
  keyId: string;
  blindIndex: string;
  retainUntil: Date;
}

export interface LookupRow {
  id: string;
  tenantId: string;
  actorId: string;
  taxYear: number;
  matchedSessionId: string | null;
  at: Date;
  retainUntil: Date;
}

/** Persistence. Every call runs inside one tenant's database context. */
export interface CarryforwardStore {
  upsertIndex(row: IndexRow): Promise<void>;
  /** Newest first. Rows past retain_until are not returned. */
  findMatches(query: {
    tenantId: string;
    taxYear: number;
    candidates: readonly { keyId: string; blindIndex: string }[];
    now: Date;
  }): Promise<string[]>;
  countLookups(query: { tenantId: string; actorId: string; since: Date }): Promise<number>;
  recordLookup(row: LookupRow): Promise<void>;
  hasRecentMatch(query: { tenantId: string; actorId: string; sessionId: string; since: Date }): Promise<boolean>;
}

export interface CarryforwardDeps {
  store: CarryforwardStore;
  keys: BlindIndexKeyring;
  now: () => Date;
  newId: () => string;
  retainUntil: (createdAt: Date) => Date | Promise<Date>;
  /** Lookups allowed per person per window. */
  maxLookups?: number;
  windowMs?: number;
  /** How long a match allows the prior-year read. */
  matchValidMs?: number;
}

export class CarryforwardDeniedError extends Error {
  readonly code = 'CARRYFORWARD_DENIED';
}

export type LookupResult =
  | { status: 'match'; priorSessionId: string }
  | { status: 'no_match' }
  | { status: 'invalid_ssn' }
  | { status: 'rate_limited'; retryAfterSeconds: number };

const DEFAULT_MAX_LOOKUPS = 20;
const DEFAULT_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_MATCH_VALID_MS = 30 * 60 * 1000;
const MS_PER_SECOND = 1000;

export function createCarryforwardService(deps: CarryforwardDeps) {
  const maxLookups = deps.maxLookups ?? DEFAULT_MAX_LOOKUPS;
  const windowMs = deps.windowMs ?? DEFAULT_WINDOW_MS;
  const matchValidMs = deps.matchValidMs ?? DEFAULT_MATCH_VALID_MS;

  function assertAllowed(actor: CarryforwardActor): void {
    const allowed = (CARRYFORWARD_ROLES as readonly string[]).includes(actor.role ?? '');
    if (!allowed || actor.userId.trim() === '' || actor.tenantId.trim() === '') {
      throw new CarryforwardDeniedError('This role cannot use returning-client lookup.');
    }
  }

  return {
    /** Store the blind index for an intake session. Returns false for a malformed SSN. */
    async recordIndex(
      actor: CarryforwardActor,
      input: { sessionId: string; taxYear: number; ssn: string },
    ): Promise<{ ok: true; keyId: string } | { ok: false; reason: 'invalid_ssn' }> {
      assertAllowed(actor);
      const digits = normalizeSsn(input.ssn);
      if (!digits) return { ok: false, reason: 'invalid_ssn' };
      const keyId = deps.keys.currentKeyId;
      const at = deps.now();
      await deps.store.upsertIndex({
        id: deps.newId(),
        tenantId: actor.tenantId,
        sessionId: input.sessionId,
        taxYear: input.taxYear,
        keyId,
        blindIndex: deps.keys.index(keyId, actor.tenantId, digits),
        retainUntil: await deps.retainUntil(at),
      });
      return { ok: true, keyId };
    },

    /** Was this taxpayer seen in the previous tax year at this site? */
    async lookup(actor: CarryforwardActor, input: { taxYear: number; ssn: string }): Promise<LookupResult> {
      assertAllowed(actor);
      const digits = normalizeSsn(input.ssn);
      if (!digits) return { status: 'invalid_ssn' };
      const at = deps.now();
      const used = await deps.store.countLookups({
        tenantId: actor.tenantId,
        actorId: actor.userId,
        since: new Date(at.getTime() - windowMs),
      });
      if (used >= maxLookups) {
        return { status: 'rate_limited', retryAfterSeconds: Math.ceil(windowMs / MS_PER_SECOND) };
      }
      const candidates = deps.keys.acceptedKeyIds().map((keyId) => ({
        keyId,
        blindIndex: deps.keys.index(keyId, actor.tenantId, digits),
      }));
      const matches = await deps.store.findMatches({
        tenantId: actor.tenantId,
        taxYear: input.taxYear - 1,
        candidates,
        now: at,
      });
      const matched = matches[0] ?? null;
      await deps.store.recordLookup({
        id: deps.newId(),
        tenantId: actor.tenantId,
        actorId: actor.userId,
        taxYear: input.taxYear,
        matchedSessionId: matched,
        at,
        retainUntil: await deps.retainUntil(at),
      });
      return matched ? { status: 'match', priorSessionId: matched } : { status: 'no_match' };
    },

    /** True only when this person matched this session recently. Gate for any prior-year read. */
    async mayReadPriorYear(actor: CarryforwardActor, sessionId: string): Promise<boolean> {
      assertAllowed(actor);
      return deps.store.hasRecentMatch({
        tenantId: actor.tenantId,
        actorId: actor.userId,
        sessionId,
        since: new Date(deps.now().getTime() - matchValidMs),
      });
    },
  };
}

export type CarryforwardService = ReturnType<typeof createCarryforwardService>;
