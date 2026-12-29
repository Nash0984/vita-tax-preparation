/**
 * Authenticated tamper-evident audit logging + express middleware helper.
 *
 * New audit rows use an HMAC-SHA-256 chain whose key is held outside PostgreSQL.
 * Legacy unprefixed SHA-256 entries remain verifiable during forward migration.
 * The chain is scoped per tenant so histories can be verified independently.
 *
 * IMPORTANT: audit `detailsJson` NEVER contains FTI values. Callers pass keys /
 * metadata only, and everything is additionally run through the logger's redact
 * pass before persistence.
 */

import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { db, withTenantDatabaseContext } from '../platform/db';
import { auditLogs } from '@shared/schema';
import type { AuditLog } from '@shared/schema';
import { redact, createLogger } from '../platform/logger.service';
import { requireProductTenantId } from '../platform/tenantContext';
import {
  deferUntilAfterRollback,
  requestTransactionFailed,
} from '../platform/requestTransactionState';

const log = createLogger('audit');

/**
 * In-process per-tenant serialization. This guarantees that, within a single
 * process, the read-prev-hash + insert critical section for a given tenant runs
 * one-at-a-time so concurrent appends cannot fork the chain. When a real DB is
 * present we ALSO take a pg advisory lock inside the transaction so appends are
 * serialized across processes. The fakeDb path (tests) relies on this mutex.
 */
const tenantLocks = new Map<string, Promise<unknown>>();

async function withTenantLock<T>(
  tenantId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = tenantLocks.get(tenantId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => gate);
  tenantLocks.set(tenantId, chained);
  try {
    await prev.catch(() => undefined);
    return await fn();
  } finally {
    release();
    // If nothing else queued behind us, drop the entry so the map stays small.
    if (tenantLocks.get(tenantId) === chained) tenantLocks.delete(tenantId);
  }
}

export interface AuditInput {
  tenantId?: string;
  userId?: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  details?: Record<string, unknown>;
  useExistingTransaction?: boolean;
}

function canonicalize(obj: unknown): string {
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalize).join(',')}]`;
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  return `{${keys
    .map(
      (k) =>
        `${JSON.stringify(k)}:${canonicalize((obj as Record<string, unknown>)[k])}`,
    )
    .join(',')}}`;
}

function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function auditIntegrityKey(): string {
  const key =
    process.env.jawn_vita_efile_diy_audit_hmac_key ??
    process.env.AUDIT_HMAC_KEY;
  if (!key) {
    throw new Error(
      'jawn_vita_efile_diy_audit_hmac_key (or AUDIT_HMAC_KEY) is required for authenticated audit evidence',
    );
  }
  return key;
}

/**
 * A key for another purpose, derived from the audit integrity key with a
 * label, so two uses never share one key. HMAC-SHA-256 keyed with the audit
 * key over the label.
 */
export function deriveIntegrityKey(label: string): Buffer {
  return crypto
    .createHmac('sha256', auditIntegrityKey())
    .update(`vita-derived-key:${label}`, 'utf8')
    .digest();
}

/** Fail startup before serving requests when authenticated audit evidence cannot
 * be produced. */
export function assertAuditIntegrityConfigured(): void {
  auditIntegrityKey();
}

function authenticatedDigest(input: string): string {
  const digest = crypto
    .createHmac('sha256', auditIntegrityKey())
    .update(input, 'utf8')
    .digest('hex');
  return `hmac-sha256:v1:${digest}`;
}

function verifyDigest(stored: string, input: string): boolean {
  if (!stored.startsWith('hmac-sha256:v1:')) {
    return stored === sha256(input);
  }
  const expected = authenticatedDigest(input);
  const storedBytes = Buffer.from(stored, 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  return (
    storedBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(storedBytes, expectedBytes)
  );
}

function advisoryLockKey(tenantId: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`jawn_vita_efile_diy:audit:${tenantId}`, 'utf8')
    .digest();
  return digest.readBigInt64BE(0).toString();
}

async function getLastHash(
  tx: typeof db,
  tenantId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ entryHash: auditLogs.entryHash, seq: auditLogs.seq })
    .from(auditLogs)
    .where(eq(auditLogs.tenantId, tenantId))
    .orderBy(desc(auditLogs.seq))
    .limit(1);
  if (rows.length === 0) return null;
  return rows[0].entryHash;
}

/**
 * Record a tamper-evident audit entry. Returns the persisted row (or null if
 * persistence fails — auditing must never crash the request path, but failures
 * are surfaced to the error logger).
 */
export async function recordAudit(input: AuditInput): Promise<AuditLog | null> {
  const tenantId = input.tenantId?.trim();
  if (!tenantId) {
    log.error('Cannot persist tenant audit entry without tenant context', {
      action: input.action,
      resourceType: input.resourceType,
    });
    return null;
  }
  const timestamp = new Date();
  const outcome = input.outcome || 'success';

  // Redact details defensively (keys/metadata only should be passed anyway).
  const safeDetails = input.details
    ? (redact(input.details) as Record<string, unknown>)
    : null;

  // The read-prev-hash + insert must be atomic per tenant, otherwise concurrent
  // appends fork the chain. We serialize in-process with a per-tenant mutex AND,
  // when a real DB transaction is available, take a pg advisory lock inside the
  // transaction so ordering also holds across processes.
  const doAppend = async (
    tx: typeof db,
    useAdvisoryLock: boolean,
  ): Promise<AuditLog | null> => {
    if (useAdvisoryLock) {
      // A namespaced 64-bit digest avoids the collision-prone 32-bit hashtext
      // lock space while keeping the key stable across service instances.
      const lockKey = advisoryLockKey(tenantId);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${lockKey}::bigint)`);
    }
    const prevHash = await getLastHash(tx, tenantId);
    const payload = {
      tenantId,
      timestamp: timestamp.toISOString(),
      userId: input.userId ?? null,
      action: input.action,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      outcome,
      details: safeDetails,
    };
    const entryHash = authenticatedDigest(
      (prevHash ?? '') + canonicalize(payload),
    );

    const rows = await tx
      .insert(auditLogs)
      .values({
        timestamp,
        tenantId,
        userId: input.userId ?? null,
        action: input.action,
        resourceType: input.resourceType ?? null,
        resourceId: input.resourceId ?? null,
        outcome,
        detailsJson: safeDetails,
        prevHash,
        entryHash,
      })
      .returning();
    return rows[0];
  };

  try {
    const tenantTransactionActive =
      (db as unknown as Record<symbol, unknown>)[
        Symbol.for('jawn.vita.tenantDatabaseActive')
      ] === true;
    if (input.useExistingTransaction || tenantTransactionActive) {
      return await doAppend(db, true);
    }
    const canTransact =
      typeof (db as unknown as { transaction?: unknown }).transaction ===
      'function';
    if (canTransact) {
      return await (
        db as unknown as {
          transaction: (
            cb: (tx: typeof db) => Promise<AuditLog | null>,
          ) => Promise<AuditLog | null>;
        }
      ).transaction((tx) => doAppend(tx, true));
    }
    // No transaction support (e.g. in-memory fake in tests) — the per-tenant
    // mutex guarantees serialized appends within the process without risking
    // cross-lock deadlocks with PostgreSQL advisory locks.
    return await withTenantLock(tenantId, () => doAppend(db, false));
  } catch (err) {
    log.error('Failed to record audit entry', {
      action: input.action,
      resourceType: input.resourceType,
      // The logger redacts the Error from its own fields.
      error: err instanceof Error ? err : String(err),
    });
    return null;
  }
}

export async function recordRequiredAudit(
  input: AuditInput,
): Promise<AuditLog> {
  const event = await recordAudit(input);
  if (!event) {
    throw Object.assign(
      new Error('Required audit evidence could not be persisted'),
      { statusCode: 503, code: 'AUDIT_PERSISTENCE_FAILED', expose: false },
    );
  }
  return event;
}

/**
 * A denial that causes the request transaction to roll back cannot be recorded
 * inside that transaction. Queue it for a fresh tenant transaction after the
 * rollback completes. Callers without an Express request (unit/service use)
 * persist immediately and fail closed.
 */
export async function recordRequiredDenialAudit(
  req: Request | undefined,
  input: AuditInput,
): Promise<void> {
  if (!req) {
    await recordRequiredAudit(input);
    return;
  }
  const tenantId = requireProductTenantId(input.tenantId);
  deferUntilAfterRollback(req, async () => {
    await withTenantDatabaseContext(
      tenantId,
      async () => {
        await recordRequiredAudit({
          ...input,
          tenantId,
          useExistingTransaction: true,
        });
      },
      { isolated: true },
    );
  });
}

/**
 * Express middleware: audit a mutating route after it completes. Records the
 * response status as the outcome.
 */
export function audit(action: string, resourceType?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const originalEnd = res.end.bind(res);
    const callOriginalEnd = originalEnd as (...args: unknown[]) => Response;
    let ending = false;
    const failAuditResponse = () => {
      (
        res as Response & {
          [requestTransactionFailed]?: boolean;
        }
      )[requestTransactionFailed] = true;
      if (!res.headersSent) {
        res.statusCode = 503;
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        callOriginalEnd(
          JSON.stringify({
            error: {
              code: 'AUDIT_PERSISTENCE_FAILED',
              message: 'The request could not be audited',
              requestId: req.requestId,
            },
          }),
        );
        return;
      }
      res.destroy();
    };
    const requiredAuditEnd = function (...args: unknown[]): Response {
      if (ending) return res;
      ending = true;
      void (async () => {
        try {
          const outcome: AuditInput['outcome'] =
            res.statusCode >= 500
              ? 'failure'
              : res.statusCode >= 400
                ? 'denied'
                : 'success';
          const auditInput: AuditInput = {
            tenantId: req.tenant?.tenantId,
            userId: req.user?.id ?? null,
            action,
            resourceType,
            resourceId:
              (req.params?.id as string | undefined) ??
              (req.params?.returnId as string | undefined) ??
              (req.body?.returnId as string | undefined) ??
              null,
            outcome,
            details: {
              requestId: req.requestId,
              method: req.method,
              path: req.path,
              status: res.statusCode,
              actorRole: req.user?.role ?? null,
            },
          };
          const transactionFailed =
            (
              res as Response & {
                [requestTransactionFailed]?: boolean;
              }
            )[requestTransactionFailed] === true;
          let persisted = true;
          if (outcome !== 'success' || transactionFailed) {
            (
              res as Response & {
                [requestTransactionFailed]?: boolean;
              }
            )[requestTransactionFailed] = true;
            await recordRequiredDenialAudit(req, auditInput);
          } else {
            persisted = Boolean(await recordAudit(auditInput));
          }
          if (!persisted) {
            failAuditResponse();
            return;
          }
          callOriginalEnd(...args);
        } catch (err) {
          log.error('Audit middleware failed closed', {
            action,
            resourceType,
            error: err instanceof Error ? err : String(err),
          });
          failAuditResponse();
        }
      })();
      return res;
    };
    res.end = requiredAuditEnd as Response['end'];
    next();
  };
}

export interface ReconstructedEvent {
  id: string;
  timestamp: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  userId: string | null;
  outcome: string;
  details: unknown;
  prevHash: string | null;
  entryHash: string;
  chainValid: boolean;
}

export interface ReconstructionResult {
  returnId: string;
  events: ReconstructedEvent[];
  chainVerified: boolean;
  firstBrokenAt: string | null;
}

/**
 * Reconstruct the ordered event history for a return and verify the tenant hash
 * chain integrity around those events.
 */
export async function auditReconstruction(
  returnId: string,
  tenantId: string,
): Promise<ReconstructionResult> {
  const tenant = requireProductTenantId(tenantId);

  // Verify the full tenant chain incrementally via keyset pagination so memory
  // stays bounded even for large tenants.
  const PAGE_SIZE = 1000;
  let lastSeq = 0;
  let prev: string | null = null;
  let firstBrokenAt: string | null = null;
  const events: ReconstructedEvent[] = [];

  while (true) {
    const page = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant), gt(auditLogs.seq, lastSeq)))
      .orderBy(asc(auditLogs.seq))
      .limit(PAGE_SIZE);
    if (page.length === 0) break;

    for (const row of page) {
      const timestampIso = (row.timestamp as Date).toISOString();
      const payload = {
        tenantId: row.tenantId,
        timestamp: timestampIso,
        userId: row.userId ?? null,
        action: row.action,
        resourceType: row.resourceType ?? null,
        resourceId: row.resourceId ?? null,
        outcome: row.outcome,
        details: row.detailsJson ?? null,
      };
      const digestInput = (prev ?? '') + canonicalize(payload);
      const linkOk = row.prevHash === prev;
      const hashOk = verifyDigest(row.entryHash, digestInput);
      const ok = linkOk && hashOk;
      if (!ok && !firstBrokenAt) {
        firstBrokenAt = timestampIso;
      }
      prev = row.entryHash;
      if (row.resourceId === returnId) {
        events.push({
          id: row.id,
          timestamp: timestampIso,
          action: row.action,
          resourceType: row.resourceType ?? null,
          resourceId: row.resourceId ?? null,
          userId: row.userId ?? null,
          outcome: row.outcome,
          details: row.detailsJson ?? null,
          prevHash: row.prevHash ?? null,
          entryHash: row.entryHash,
          chainValid: ok,
        });
      }
      lastSeq = Number(row.seq);
    }

    if (page.length < PAGE_SIZE) break;
  }

  return {
    returnId,
    events,
    chainVerified: events.every((e) => e.chainValid) && firstBrokenAt === null,
    firstBrokenAt,
  };
}
