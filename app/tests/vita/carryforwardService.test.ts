import { describe, expect, it } from 'vitest';
import { createBlindIndexKeyring } from '../../server/vita/carryforward/blindIndexKeys';
import {
  CARRYFORWARD_ROLES,
  CarryforwardDeniedError,
  createCarryforwardService,
  type CarryforwardActor,
  type CarryforwardStore,
  type IndexRow,
  type LookupRow,
} from '../../server/vita/carryforward/carryforward.service';

const keyA = Buffer.alloc(32, 1);
const keyB = Buffer.alloc(32, 2);
const SSN = '900-70-1234';
const MINUTE = 60_000;

function memoryStore() {
  const indexes: IndexRow[] = [];
  const lookups: LookupRow[] = [];
  const store: CarryforwardStore = {
    async upsertIndex(row) {
      const at = indexes.findIndex((r) => r.sessionId === row.sessionId);
      if (at >= 0) indexes[at] = row;
      else indexes.push(row);
    },
    async findMatches({ tenantId, taxYear, candidates, now }) {
      return indexes
        .filter(
          (r) =>
            r.tenantId === tenantId &&
            r.taxYear === taxYear &&
            r.retainUntil > now &&
            candidates.some((c) => c.keyId === r.keyId && c.blindIndex === r.blindIndex),
        )
        .map((r) => r.sessionId);
    },
    async countLookups({ tenantId, actorId, since }) {
      return lookups.filter((l) => l.tenantId === tenantId && l.actorId === actorId && l.at > since).length;
    },
    async recordLookup(row) {
      lookups.push(row);
    },
    async hasRecentMatch({ tenantId, actorId, sessionId, since }) {
      return lookups.some(
        (l) => l.tenantId === tenantId && l.actorId === actorId && l.matchedSessionId === sessionId && l.at > since,
      );
    },
  };
  return { store, indexes, lookups };
}

function setup(options: { keys?: Map<string, Buffer>; current?: string; maxLookups?: number } = {}) {
  const mem = memoryStore();
  const clock = { now: new Date('2026-02-01T12:00:00Z') };
  let n = 0;
  const build = (keys = options.keys ?? new Map([['k1', keyA]]), current = options.current ?? 'k1') =>
    createCarryforwardService({
      store: mem.store,
      keys: createBlindIndexKeyring({ currentKeyId: current, keys }),
      now: () => clock.now,
      newId: () => `id${n++}`,
      retainUntil: () => new Date('2026-12-31T23:59:59Z'),
      maxLookups: options.maxLookups,
    });
  return { ...mem, clock, service: build(), build };
}

const staff = (patch: Partial<CarryforwardActor> = {}): CarryforwardActor => ({
  userId: 'prep-1',
  tenantId: 'site-a',
  role: 'vita_preparer',
  ...patch,
});

describe('access', () => {
  it.each([
    ['taxpayer'],
    ['vita_quality_reviewer'],
    [''],
    [undefined],
    [null],
  ])('denies role %j', async (role) => {
    const { service } = setup();
    await expect(service.lookup(staff({ role }), { taxYear: 2025, ssn: SSN })).rejects.toBeInstanceOf(CarryforwardDeniedError);
    await expect(service.recordIndex(staff({ role }), { sessionId: 's', taxYear: 2024, ssn: SSN })).rejects.toBeInstanceOf(
      CarryforwardDeniedError,
    );
    await expect(service.mayReadPriorYear(staff({ role }), 's')).rejects.toBeInstanceOf(CarryforwardDeniedError);
  });

  it.each(CARRYFORWARD_ROLES)('allows %s', async (role) => {
    const { service } = setup();
    await expect(service.lookup(staff({ role }), { taxYear: 2025, ssn: SSN })).resolves.toEqual({ status: 'no_match' });
  });

  it('denies a missing user or tenant', async () => {
    const { service } = setup();
    await expect(service.lookup(staff({ userId: ' ' }), { taxYear: 2025, ssn: SSN })).rejects.toBeInstanceOf(CarryforwardDeniedError);
    await expect(service.lookup(staff({ tenantId: '' }), { taxYear: 2025, ssn: SSN })).rejects.toBeInstanceOf(CarryforwardDeniedError);
  });
});

describe('recordIndex and lookup', () => {
  it('finds a client seen in the previous tax year at the same site', async () => {
    const { service } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess-2024', taxYear: 2024, ssn: SSN });
    expect(await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).toEqual({ status: 'match', priorSessionId: 'sess-2024' });
  });

  it('matches any common SSN format', async () => {
    const { service } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess-2024', taxYear: 2024, ssn: SSN });
    for (const ssn of ['900701234', '900 70 1234', '900-70-1234']) {
      expect((await service.lookup(staff(), { taxYear: 2025, ssn })).status).toBe('match');
    }
  });

  it('does not match a different SSN, a different year or a different site', async () => {
    const { service } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess-2024', taxYear: 2024, ssn: SSN });
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: '900-70-9999' })).status).toBe('no_match');
    expect((await service.lookup(staff(), { taxYear: 2026, ssn: SSN })).status).toBe('no_match');
    expect((await service.lookup(staff(), { taxYear: 2024, ssn: SSN })).status).toBe('no_match');
    expect((await service.lookup(staff({ tenantId: 'site-b' }), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
  });

  it('rejects a malformed SSN without storing or counting it', async () => {
    const { service, indexes, lookups } = setup();
    expect(await service.recordIndex(staff(), { sessionId: 's', taxYear: 2024, ssn: '12345' })).toEqual({ ok: false, reason: 'invalid_ssn' });
    expect(await service.lookup(staff(), { taxYear: 2025, ssn: 'abc' })).toEqual({ status: 'invalid_ssn' });
    expect(indexes).toHaveLength(0);
    expect(lookups).toHaveLength(0);
  });

  it('keeps one index per session and replaces it', async () => {
    const { service, indexes } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: '900-70-5555' });
    expect(indexes).toHaveLength(1);
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
  });

  it('ignores rows past their retention date', async () => {
    const { service, clock } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    clock.now = new Date('2027-01-02T00:00:00Z');
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
  });

  it('never stores the SSN or its digits', async () => {
    const { service, indexes, lookups } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    await service.lookup(staff(), { taxYear: 2025, ssn: SSN });
    const dump = JSON.stringify({ indexes, lookups });
    expect(dump).not.toContain('900701234');
    expect(dump).not.toContain('900-70-1234');
    expect(dump).not.toContain('70-1234');
  });
});

describe('rate limit', () => {
  it('stops after the limit and says when to retry', async () => {
    const { service } = setup({ maxLookups: 3 });
    for (let i = 0; i < 3; i += 1) {
      expect((await service.lookup(staff(), { taxYear: 2025, ssn: `900-70-000${i}` })).status).toBe('no_match');
    }
    expect(await service.lookup(staff(), { taxYear: 2025, ssn: '900-70-0009' })).toEqual({
      status: 'rate_limited',
      retryAfterSeconds: 3600,
    });
  });

  it('counts per person, not per site', async () => {
    const { service } = setup({ maxLookups: 1 });
    await service.lookup(staff(), { taxYear: 2025, ssn: SSN });
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('rate_limited');
    expect((await service.lookup(staff({ userId: 'prep-2' }), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
  });

  it('counts a match and a no match alike, and frees up after the window', async () => {
    const { service, clock } = setup({ maxLookups: 2 });
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    await service.lookup(staff(), { taxYear: 2025, ssn: SSN });
    await service.lookup(staff(), { taxYear: 2025, ssn: '900-70-0001' });
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('rate_limited');
    clock.now = new Date(clock.now.getTime() + 61 * MINUTE);
    expect((await service.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('match');
  });
});

describe('prior-year read gate', () => {
  it('opens only for the person who matched that session', async () => {
    const { service } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    expect(await service.mayReadPriorYear(staff(), 'sess')).toBe(false);
    await service.lookup(staff(), { taxYear: 2025, ssn: SSN });
    expect(await service.mayReadPriorYear(staff(), 'sess')).toBe(true);
    expect(await service.mayReadPriorYear(staff({ userId: 'prep-2' }), 'sess')).toBe(false);
    expect(await service.mayReadPriorYear(staff(), 'other-session')).toBe(false);
    expect(await service.mayReadPriorYear(staff({ tenantId: 'site-b' }), 'sess')).toBe(false);
  });

  it('closes 30 minutes after the match and after a no match', async () => {
    const { service, clock } = setup();
    await service.recordIndex(staff(), { sessionId: 'sess', taxYear: 2024, ssn: SSN });
    await service.lookup(staff(), { taxYear: 2025, ssn: SSN });
    clock.now = new Date(clock.now.getTime() + 31 * MINUTE);
    expect(await service.mayReadPriorYear(staff(), 'sess')).toBe(false);
    await service.lookup(staff(), { taxYear: 2025, ssn: '900-70-0001' });
    expect(await service.mayReadPriorYear(staff(), 'sess')).toBe(false);
  });
});

describe('key rotation', () => {
  it('still finds rows written under an earlier key while it is accepted', async () => {
    const { service, build } = setup();
    await service.recordIndex(staff(), { sessionId: 'old', taxYear: 2024, ssn: SSN });
    const rotated = build(new Map([['k2', keyB], ['k1', keyA]]), 'k2');
    expect(await rotated.lookup(staff(), { taxYear: 2025, ssn: SSN })).toEqual({ status: 'match', priorSessionId: 'old' });
  });

  it('writes new rows under the new key id', async () => {
    const { build, indexes } = setup();
    const rotated = build(new Map([['k2', keyB], ['k1', keyA]]), 'k2');
    expect(await rotated.recordIndex(staff(), { sessionId: 'new', taxYear: 2024, ssn: SSN })).toEqual({ ok: true, keyId: 'k2' });
    expect(indexes.find((r) => r.sessionId === 'new')?.keyId).toBe('k2');
  });

  it('does not find rows once the old key is dropped', async () => {
    const { service, build } = setup();
    await service.recordIndex(staff(), { sessionId: 'old', taxYear: 2024, ssn: SSN });
    const dropped = build(new Map([['k2', keyB]]), 'k2');
    expect((await dropped.lookup(staff(), { taxYear: 2025, ssn: SSN })).status).toBe('no_match');
  });
});
