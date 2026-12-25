/**
 * MeF Resiliency State — GAP-TAX-002
 *
 * In-memory singleton tracking IRS Modernized e-File (MeF) system availability.
 * Written by the notificationScheduler heartbeat (every 5 minutes).
 * Read by GET /api/vita/mef-status.
 *
 * Resiliency mode activates when >= 3 consecutive heartbeat failures.
 * A supervisor alert is inserted once at the 4-hour mark.
 *
 * retryAfter uses exponential backoff once the system goes offline:
 *   failures=3 → 5 min, 4 → 10 min, 5 → 20 min, 6 → 40 min, 7+ → capped at 120 min.
 * This prevents the eligibility worker banner from showing an over-optimistic recovery estimate
 * during prolonged IRS outages and is reflected in the GET /api/vita/mef-status response.
 *
 * Persists only in memory — intentionally not DB-backed so the endpoint never
 * blocks on a DB call. If the process restarts, the next heartbeat re-evaluates.
 */

/**
 * Compute the exponential backoff delay (in milliseconds) for the retryAfter
 * field given the current number of consecutive failures.
 *
 *   failures < 3  → 5-minute window (next heartbeat)
 *   failures >= 3 → 5 × 2^(failures−3) minutes, capped at 120 minutes
 *
 * Exported for unit testing.
 */
export function computeRetryAfterMs(consecutiveFailures: number): number {
  if (consecutiveFailures < 3) {
    return 5 * 60 * 1000; // next heartbeat window
  }
  const backoffMinutes = Math.min(
    120,
    5 * Math.pow(2, consecutiveFailures - 3),
  );
  return backoffMinutes * 60 * 1000;
}

export interface MefStatus {
  status: 'online' | 'degraded' | 'offline';
  resiliencyActive: boolean;
  lastCheckedAt: Date;
  retryAfter?: Date;
  queuedCount: number;
  consecutiveFailures: number;
}

const DEFAULT_STATE: MefStatus = {
  status: 'online',
  resiliencyActive: false,
  lastCheckedAt: new Date(0),
  queuedCount: 0,
  consecutiveFailures: 0,
};

let _state: MefStatus = { ...DEFAULT_STATE };

/** Read current MeF status — safe to call on every request. */
export function getMefStatus(): Readonly<MefStatus> {
  return _state;
}

/**
 * Record the result of a heartbeat check.
 *
 * @param success      — true if MeF queue is healthy, false on fault
 * @param queuedCount  — number of returns currently in pending_mef_resiliency status
 */
export function recordHeartbeatResult(success: boolean, queuedCount = 0): void {
  const consecutiveFailures = success ? 0 : _state.consecutiveFailures + 1;

  let status: MefStatus['status'];
  let retryAfter: Date | undefined;

  if (success) {
    status = 'online';
    retryAfter = undefined;
  } else if (consecutiveFailures < 3) {
    status = 'degraded';
    retryAfter = new Date(
      Date.now() + computeRetryAfterMs(consecutiveFailures),
    );
  } else {
    status = 'offline';
    retryAfter = new Date(
      Date.now() + computeRetryAfterMs(consecutiveFailures),
    );
  }

  _state = {
    status,
    resiliencyActive: !success && consecutiveFailures >= 3,
    lastCheckedAt: new Date(),
    retryAfter,
    queuedCount,
    consecutiveFailures,
  };
}

/** Force-clear state (test helper and post-recovery). */
export function resetMefStatus(): void {
  _state = { ...DEFAULT_STATE, lastCheckedAt: new Date() };
}
