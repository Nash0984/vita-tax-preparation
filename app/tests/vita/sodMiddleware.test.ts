import { beforeEach, describe, expect, it, vi } from 'vitest';

const audits: Array<Record<string, unknown>> = [];
let lookup: () => Promise<unknown[]>;

vi.mock('../../server/platform/db', () => {
  const chain = {
    from: () => chain,
    where: () => chain,
    limit: () => lookup(),
  };
  return { db: { select: () => chain } };
});
vi.mock('../../server/compliance/audit', () => ({
  recordAudit: async (entry: Record<string, unknown>) => {
    audits.push(entry);
  },
  recordRequiredDenialAudit: async (
    _req: unknown,
    entry: Record<string, unknown>,
  ) => {
    audits.push(entry);
  },
}));

import { enforceSeparationOfDuties } from '../../server/compliance/sod';

function run(reviewerId: string | undefined, returnId = 'ret-1') {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  let nexted = false;
  const req = {
    params: { returnId },
    body: {},
    user: reviewerId ? { id: reviewerId } : undefined,
    tenant: { tenantId: 't1' },
  };
  return enforceSeparationOfDuties()(req as never, res as never, () => {
    nexted = true;
  }).then(() => ({ res, nexted }));
}

describe('enforceSeparationOfDuties middleware', () => {
  beforeEach(() => {
    audits.length = 0;
  });

  it('passes when the recorded preparer is someone else', async () => {
    lookup = async () => [{ preparerUserId: 'preparer-1' }];
    const { nexted, res } = await run('reviewer-1');
    expect(nexted).toBe(true);
    expect(res.statusCode).toBe(0);
  });

  it('denies 422 SOD_VIOLATION when the reviewer prepared the return', async () => {
    lookup = async () => [{ preparerUserId: 'u1' }];
    const { nexted, res } = await run('u1');
    expect(nexted).toBe(false);
    expect(res.statusCode).toBe(422);
    expect((res.body as { error: { code: string } }).error.code).toBe('SOD_VIOLATION');
    expect(audits.at(-1)?.action).toBe('VITA_SOD_VIOLATION');
  });

  it('uses the preparer on the quality review record when no attestation names one', async () => {
    const fromReview = (review: unknown) => {
      let calls = 0;
      lookup = async () => (calls++ === 0 ? [] : [{ taxpayerUserId: 'x', review }]);
    };
    fromReview({ preparerUserId: 'preparer-1' });
    expect((await run('reviewer-1')).nexted).toBe(true);
    fromReview({ preparerUserId: 'u1' });
    expect((await run('u1')).res.statusCode).toBe(422);
    // Anything that is not a user id counts as no preparer.
    fromReview({ preparerUserId: 7 });
    expect(((await run('reviewer-1')).res.body as { error: { code: string } }).error.code).toBe('SOD_PREPARER_UNKNOWN');
  });

  it('denies when no preparer is recorded (fail closed, was fail open)', async () => {
    let calls = 0;
    lookup = async () => (calls++ === 0 ? [] : [{ taxpayerUserId: 'x', review: null }]);
    const { nexted, res } = await run('reviewer-1');
    expect(nexted).toBe(false);
    expect(res.statusCode).toBe(422);
    expect((res.body as { error: { code: string } }).error.code).toBe('SOD_PREPARER_UNKNOWN');
    expect(audits.at(-1)?.action).toBe('VITA_SOD_PREPARER_UNKNOWN');
  });

  it('denies 503 when the lookup throws', async () => {
    lookup = async () => {
      throw new Error('db down');
    };
    const { nexted, res } = await run('reviewer-1');
    expect(nexted).toBe(false);
    expect(res.statusCode).toBe(503);
    expect((res.body as { error: { code: string } }).error.code).toBe('SOD_LOOKUP_UNAVAILABLE');
  });

  it('401 without an authenticated reviewer, 400 without a return id', async () => {
    lookup = async () => [{ preparerUserId: 'p' }];
    expect((await run(undefined)).res.statusCode).toBe(401);
    expect((await run('r', '')).res.statusCode).toBe(400);
  });
});
