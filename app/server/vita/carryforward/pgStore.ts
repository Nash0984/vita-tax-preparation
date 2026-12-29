/**
 * PostgreSQL store for returning-client carryforward.
 *
 * Call inside `withTenantDatabaseContext`: row-level security then limits every
 * statement to that tenant. Tables: migration 0009_ssn_blind_index.sql.
 */
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../platform/db';
import type { CarryforwardStore } from './carryforward.service';

type Row = Record<string, unknown>;

function lookupLockKey(tenantId: string, actorId: string): string {
  return crypto
    .createHash('sha256')
    .update(`jawn_vita_efile_diy:carryforward:${tenantId}:${actorId}`, 'utf8')
    .digest()
    .readBigInt64BE(0)
    .toString();
}

async function rows(query: ReturnType<typeof sql>): Promise<Row[]> {
  const result = (await db.execute(query)) as unknown as { rows: Row[] };
  return result.rows;
}

export function createPgCarryforwardStore(): CarryforwardStore {
  return {
    async upsertIndex(row) {
      await rows(sql`
        INSERT INTO jawn_vita_efile_diy.vita_ssn_blind_index
          (id, tenant_id, intake_session_id, tax_year, key_id, blind_index, retain_until)
        VALUES (${row.id}, ${row.tenantId}, ${row.sessionId}, ${row.taxYear}, ${row.keyId}, ${row.blindIndex}, ${row.retainUntil})
        ON CONFLICT (intake_session_id) DO UPDATE
          SET tax_year = EXCLUDED.tax_year, key_id = EXCLUDED.key_id,
              blind_index = EXCLUDED.blind_index, retain_until = EXCLUDED.retain_until
        RETURNING id`);
    },

    async findMatches({ tenantId, taxYear, candidates, now }) {
      if (candidates.length === 0) return [];
      const pairs = sql.join(
        candidates.map((c) => sql`(key_id = ${c.keyId} AND blind_index = ${c.blindIndex})`),
        sql` OR `,
      );
      const found = await rows(sql`
        SELECT intake_session_id FROM jawn_vita_efile_diy.vita_ssn_blind_index
         WHERE tenant_id = ${tenantId} AND tax_year = ${taxYear} AND retain_until > ${now}
           AND (${pairs})
         ORDER BY created_at DESC`);
      return found.map((r) => String(r.intake_session_id));
    },

    async countLookups({ tenantId, actorId, since }) {
      const lockKey = lookupLockKey(tenantId, actorId);
      await db.execute(sql`SELECT pg_advisory_xact_lock(${lockKey}::bigint)`);
      const found = await rows(sql`
        SELECT count(*)::int AS n FROM jawn_vita_efile_diy.vita_carryforward_lookups
         WHERE tenant_id = ${tenantId} AND actor_user_id = ${actorId} AND looked_up_at > ${since}`);
      return Number(found[0]?.n ?? 0);
    },

    async recordLookup(row) {
      await rows(sql`
        INSERT INTO jawn_vita_efile_diy.vita_carryforward_lookups
          (id, tenant_id, actor_user_id, tax_year, matched_session_id, looked_up_at, retain_until)
        VALUES (${row.id}, ${row.tenantId}, ${row.actorId}, ${row.taxYear}, ${row.matchedSessionId}, ${row.at}, ${row.retainUntil})
        RETURNING id`);
    },

    async hasRecentMatch({ tenantId, actorId, sessionId, since }) {
      const found = await rows(sql`
        SELECT 1 AS hit FROM jawn_vita_efile_diy.vita_carryforward_lookups
         WHERE tenant_id = ${tenantId} AND actor_user_id = ${actorId}
           AND matched_session_id = ${sessionId} AND looked_up_at > ${since}
         LIMIT 1`);
      return found.length > 0;
    },
  };
}

/** Seasonal deletion: remove index rows and lookup rows past their retention date. Run per tenant context. */
export async function purgeExpiredCarryforward(now: Date): Promise<{ indexes: number; lookups: number }> {
  const indexes = await rows(sql`
    DELETE FROM jawn_vita_efile_diy.vita_ssn_blind_index WHERE retain_until <= ${now} RETURNING id`);
  const lookups = await rows(sql`
    DELETE FROM jawn_vita_efile_diy.vita_carryforward_lookups WHERE retain_until <= ${now} RETURNING id`);
  return { indexes: indexes.length, lookups: lookups.length };
}
