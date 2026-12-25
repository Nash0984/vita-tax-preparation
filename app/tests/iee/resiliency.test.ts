import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeRetryAfterMs,
  getMefStatus,
  recordHeartbeatResult,
  resetMefStatus,
} from '../../server/iee/vita/modernizedEFileResiliency.state';

const MINUTE = 60_000;

describe('computeRetryAfterMs', () => {
  it.each([
    [0, 5],
    [1, 5],
    [2, 5],
    [3, 5],
    [4, 10],
    [5, 20],
    [6, 40],
    [7, 80],
    [8, 120],
    [20, 120],
  ])('failures=%i waits %i minutes', (failures, minutes) => {
    expect(computeRetryAfterMs(failures)).toBe(minutes * MINUTE);
  });
});

describe('MeF resiliency state', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T12:00:00Z'));
    resetMefStatus();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts online with no retry time', () => {
    const status = getMefStatus();
    expect(status.status).toBe('online');
    expect(status.resiliencyActive).toBe(false);
    expect(status.consecutiveFailures).toBe(0);
    expect(status.retryAfter).toBeUndefined();
  });

  it('is degraded after 1 and 2 failures and does not yet activate resiliency', () => {
    recordHeartbeatResult(false, 2);
    expect(getMefStatus().status).toBe('degraded');
    expect(getMefStatus().resiliencyActive).toBe(false);
    recordHeartbeatResult(false, 2);
    expect(getMefStatus().status).toBe('degraded');
    expect(getMefStatus().consecutiveFailures).toBe(2);
    expect(getMefStatus().resiliencyActive).toBe(false);
  });

  it('goes offline with resiliency active on the 3rd consecutive failure', () => {
    for (let i = 0; i < 3; i++) recordHeartbeatResult(false, 7);
    const status = getMefStatus();
    expect(status.status).toBe('offline');
    expect(status.resiliencyActive).toBe(true);
    expect(status.queuedCount).toBe(7);
    expect(status.retryAfter?.getTime()).toBe(Date.now() + 5 * MINUTE);
  });

  it('backs off the retry time as failures continue', () => {
    for (let i = 0; i < 5; i++) recordHeartbeatResult(false);
    expect(getMefStatus().consecutiveFailures).toBe(5);
    expect(getMefStatus().retryAfter?.getTime()).toBe(Date.now() + 20 * MINUTE);
  });

  it('recovers to online and clears the retry time on one success', () => {
    for (let i = 0; i < 4; i++) recordHeartbeatResult(false, 3);
    recordHeartbeatResult(true, 0);
    const status = getMefStatus();
    expect(status.status).toBe('online');
    expect(status.resiliencyActive).toBe(false);
    expect(status.consecutiveFailures).toBe(0);
    expect(status.retryAfter).toBeUndefined();
  });

  it('records when the last check ran', () => {
    recordHeartbeatResult(true);
    expect(getMefStatus().lastCheckedAt.toISOString()).toBe('2026-01-15T12:00:00.000Z');
  });
});
