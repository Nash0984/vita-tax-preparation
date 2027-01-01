/**
 * Hybrid retrieval over vita_knowledge_chunks (PostgreSQL FTS tsvector +
 * pgvector 1536-dim cosine similarity fused with Reciprocal Rank Fusion K=60)
 * plus optional live federation against Nash0984/rules-jawn.
 *
 * All pgvector casts and distance operators are schema-qualified with
 * `pgvector_ext` because runtime search_path is `jawn_vita_efile_diy,pg_catalog`.
 *
 * A stored rules-jawn row always reads as 'unapproved_reference_candidate', even if an
 * older sync stored it as approved, so it never counts as approved evidence.
 */

import { sql } from 'drizzle-orm';
import { db, withTenantDatabaseContext } from '../../platform/db';
import type { CitationApprovalStatus, CitationJurisdiction } from '../rules/citations';
import {
  KNOWLEDGE_EMBEDDING_MODEL,
  createGeminiKnowledgeProvider,
  formatPgVector,
  type GeminiKnowledgeProvider,
} from './geminiProvider';
import { syncTenantKnowledgeCorpus } from './ingest';
import {
  resolveRulesJawnApprovalStatus,
  resolveRulesJawnConfig,
  searchRulesJawn,
  type RulesJawnConfig,
} from './rulesJawnClient';

export interface KnowledgeEvidenceItem {
  label: string;
  id: string;
  sourceKey: string;
  corpusKind: string;
  jurisdiction: string;
  taxYear: number | null;
  approvalStatus: CitationApprovalStatus;
  pubCode: string;
  title: string;
  sectionHeading: string;
  citation: string;
  ruleId: string | null;
  pageNumber: number | null;
  content: string;
  sourceUrl: string | null;
  effectiveFrom: string | null;
  verifiedAt: string | null;
  score: number;
  retrievalSources: Array<'pgvector' | 'fts' | 'rules-jawn'>;
}

export interface KnowledgeFilterParams {
  query: string;
  jurisdiction?: CitationJurisdiction;
  taxYear?: number;
  approvalStatus?: CitationApprovalStatus;
  limit?: number;
}

export interface KnowledgeRetrievalResult {
  evidence: KnowledgeEvidenceItem[];
  retrievalMode: 'hybrid_pgvector_fts' | 'fts_only';
  rulesJawnIncluded: boolean;
}

export interface KnowledgeCorpusStatus {
  totalChunks: number;
  embeddedChunks: number;
  byJurisdiction: Record<string, number>;
  byApprovalStatus: Record<string, number>;
  embeddingConfigured: boolean;
  embeddingModel: string;
  generationConfigured: boolean;
  generationModel: string;
  rulesJawnConfigured: boolean;
  rulesJawnSource: string | null;
}

const RRF_K = 60;
const MIN_COSINE_SIMILARITY = 0.35;
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for',
  'from', 'how', 'i', 'if', 'in', 'is', 'it', 'my', 'of', 'on', 'or', 'should',
  'the', 'to', 'what', 'when', 'where', 'which', 'with', 'you', 'your',
]);

interface ChunkDbRow extends Record<string, unknown> {
  id: string;
  source_key: string;
  corpus_kind: string;
  jurisdiction: string;
  tax_year: number | null;
  approval_status: CitationApprovalStatus;
  pub_code: string;
  title: string;
  section_heading: string;
  citation: string;
  rule_id: string | null;
  page_number: number | null;
  content: string;
  source_url: string | null;
  effective_from: string | null;
  verified_at: string | null;
  rank_score?: number;
  cosine_sim?: number;
}

function buildOrTsQuery(query: string): string {
  const terms = (query.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (w) => w.length >= 2 && !STOP_WORDS.has(w),
  );
  return [...new Set(terms)].slice(0, 12).join(' | ');
}

export async function getKnowledgeCorpusStatus(
  tenantId: string,
  options?: {
    geminiProvider?: GeminiKnowledgeProvider | null;
    rulesJawnConfig?: RulesJawnConfig | null;
  },
): Promise<KnowledgeCorpusStatus> {
  const provider =
    options?.geminiProvider === undefined
      ? createGeminiKnowledgeProvider()
      : options.geminiProvider;
  const rulesJawn =
    options?.rulesJawnConfig === undefined
      ? (() => {
          try {
            return resolveRulesJawnConfig();
          } catch {
            return null;
          }
        })()
      : options.rulesJawnConfig;

  const counts = await withTenantDatabaseContext(tenantId, async () => {
    const totals = await db.execute<{ total: string; embedded: string }>(sql`
      SELECT count(*)::text AS total,
             count(*) FILTER (WHERE embedding IS NOT NULL AND embedding_model = ${KNOWLEDGE_EMBEDDING_MODEL})::text AS embedded
        FROM jawn_vita_efile_diy.vita_knowledge_chunks
       WHERE tenant_id = ${tenantId}
    `);
    const byJur = await db.execute<{ jurisdiction: string; count: string }>(sql`
      SELECT jurisdiction, count(*)::text AS count
        FROM jawn_vita_efile_diy.vita_knowledge_chunks
       WHERE tenant_id = ${tenantId}
       GROUP BY jurisdiction
    `);
    const byStatus = await db.execute<{ approval_status: string; count: string }>(sql`
      SELECT (CASE WHEN corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE approval_status END) AS approval_status,
             count(*)::text AS count
        FROM jawn_vita_efile_diy.vita_knowledge_chunks
       WHERE tenant_id = ${tenantId}
       GROUP BY 1
    `);
    return {
      totalChunks: Number(totals.rows[0]?.total ?? 0),
      embeddedChunks: Number(totals.rows[0]?.embedded ?? 0),
      byJurisdiction: Object.fromEntries(
        byJur.rows.map((r) => [r.jurisdiction, Number(r.count)]),
      ),
      byApprovalStatus: Object.fromEntries(
        byStatus.rows.map((r) => [r.approval_status, Number(r.count)]),
      ),
    };
  });

  return {
    ...counts,
    embeddingConfigured: Boolean(provider),
    embeddingModel: KNOWLEDGE_EMBEDDING_MODEL,
    generationConfigured: Boolean(provider),
    generationModel: provider?.generationModel ?? 'gemini-helium',
    rulesJawnConfigured: Boolean(rulesJawn),
    rulesJawnSource: rulesJawn?.baseUrl ?? null,
  };
}

export async function retrieveKnowledgeEvidence(
  tenantId: string,
  params: KnowledgeFilterParams,
  options?: {
    geminiProvider?: GeminiKnowledgeProvider | null;
    rulesJawnConfig?: RulesJawnConfig | null;
    minCosineSimilarity?: number;
  },
): Promise<KnowledgeRetrievalResult> {
  const limit = Math.min(Math.max(params.limit ?? 8, 1), 20);
  const jurisdiction = params.jurisdiction ?? null;
  const taxYear = params.taxYear ?? null;
  const approvalStatus = params.approvalStatus ?? null;
  const minCosine = options?.minCosineSimilarity ?? MIN_COSINE_SIMILARITY;

  // Ensure built-in chunks exist for this tenant on first query, and revoke any
  // previously approved rules_jawn rows for already-initialized tenants.
  const existingCount = await withTenantDatabaseContext(tenantId, async () => {
    await db.execute(sql`
      UPDATE jawn_vita_efile_diy.vita_knowledge_chunks
         SET approval_status = 'unapproved_reference_candidate'
       WHERE tenant_id = ${tenantId}
         AND corpus_kind = 'rules_jawn'
         AND approval_status = 'approved'
    `);
    const res = await db.execute<{ count: string }>(sql`
      SELECT count(*)::text AS count
        FROM jawn_vita_efile_diy.vita_knowledge_chunks
       WHERE tenant_id = ${tenantId}
    `);
    return Number(res.rows[0]?.count ?? 0);
  });
  if (existingCount === 0) {
    await syncTenantKnowledgeCorpus(tenantId, {
      embedWithGemini: false,
      syncRulesJawn: false,
    });
  }

  const geminiProvider =
    options?.geminiProvider === undefined
      ? createGeminiKnowledgeProvider()
      : options.geminiProvider;
  const rulesJawnConfig =
    options?.rulesJawnConfig === undefined
      ? (() => {
          try {
            return resolveRulesJawnConfig();
          } catch {
            return null;
          }
        })()
      : options.rulesJawnConfig;

  const orTsQuery = buildOrTsQuery(params.query);

  const [ftsRows, vectorRows, rulesJawnHits] = await Promise.all([
    withTenantDatabaseContext(tenantId, async () => {
      if (!orTsQuery) return [] as ChunkDbRow[];
      const res = await db.execute<ChunkDbRow>(sql`
        WITH strict_q AS (SELECT websearch_to_tsquery('english', ${params.query}) AS q),
             broad_q  AS (SELECT to_tsquery('english', ${orTsQuery}) AS q)
        SELECT c.id, c.source_key, c.corpus_kind, c.jurisdiction, c.tax_year,
               (CASE WHEN c.corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE c.approval_status END) AS approval_status, c.pub_code, c.title, c.section_heading,
               c.citation, c.rule_id, c.page_number, c.content, c.source_url,
               c.effective_from, c.verified_at,
               (
                 COALESCE(ts_rank_cd(c.content_tsv, strict_q.q, 32), 0) * 2.5 +
                 COALESCE(ts_rank_cd(c.content_tsv, broad_q.q, 32), 0)
               ) * CASE
                     WHEN ${taxYear}::integer IS NOT NULL AND c.tax_year = ${taxYear}::integer THEN 1.2
                     ELSE 1.0
                   END AS rank_score
          FROM jawn_vita_efile_diy.vita_knowledge_chunks c, strict_q, broad_q
         WHERE c.tenant_id = ${tenantId}
           AND (${jurisdiction}::varchar IS NULL OR c.jurisdiction = ${jurisdiction}::varchar)
           AND (${taxYear}::integer IS NULL OR c.tax_year = ${taxYear}::integer OR c.tax_year IS NULL)
           AND (${approvalStatus}::varchar IS NULL OR (CASE WHEN c.corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE c.approval_status END) = ${approvalStatus}::varchar)
           AND (
             (strict_q.q <> ''::tsquery AND c.content_tsv @@ strict_q.q)
             OR c.content_tsv @@ broad_q.q
           )
         ORDER BY rank_score DESC
         LIMIT 12
      `);
      return res.rows;
    }),
    (async (): Promise<{ rows: ChunkDbRow[]; usedVector: boolean }> => {
      if (!geminiProvider) return { rows: [], usedVector: false };
      const hasEmbedded = await withTenantDatabaseContext(tenantId, async () => {
        const res = await db.execute<{ count: string }>(sql`
          SELECT count(*)::text AS count
            FROM jawn_vita_efile_diy.vita_knowledge_chunks
           WHERE tenant_id = ${tenantId}
             AND embedding IS NOT NULL
             AND embedding_model = ${geminiProvider.embeddingModel}
             AND (${jurisdiction}::varchar IS NULL OR jurisdiction = ${jurisdiction}::varchar)
             AND (${taxYear}::integer IS NULL OR tax_year = ${taxYear}::integer OR tax_year IS NULL)
             AND (${approvalStatus}::varchar IS NULL OR (CASE WHEN corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE approval_status END) = ${approvalStatus}::varchar)
        `);
        return Number(res.rows[0]?.count ?? 0) > 0;
      });
      if (!hasEmbedded) return { rows: [], usedVector: false };
      try {
        const queryVector = await geminiProvider.embedQuery(params.query);
        const vecLiteral = formatPgVector(queryVector, geminiProvider.dimensions);
        const rows = await withTenantDatabaseContext(tenantId, async () => {
          const res = await db.execute<ChunkDbRow>(sql`
            SELECT c.id, c.source_key, c.corpus_kind, c.jurisdiction, c.tax_year,
                   (CASE WHEN c.corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE c.approval_status END) AS approval_status, c.pub_code, c.title, c.section_heading,
                   c.citation, c.rule_id, c.page_number, c.content, c.source_url,
                   c.effective_from, c.verified_at,
                   1 - (c.embedding OPERATOR(pgvector_ext.<=>) ${vecLiteral}::pgvector_ext.vector) AS cosine_sim
              FROM jawn_vita_efile_diy.vita_knowledge_chunks c
             WHERE c.tenant_id = ${tenantId}
               AND c.embedding IS NOT NULL
               AND c.embedding_model = ${geminiProvider.embeddingModel}
               AND (${jurisdiction}::varchar IS NULL OR c.jurisdiction = ${jurisdiction}::varchar)
               AND (${taxYear}::integer IS NULL OR c.tax_year = ${taxYear}::integer OR c.tax_year IS NULL)
               AND (${approvalStatus}::varchar IS NULL OR (CASE WHEN c.corpus_kind = 'rules_jawn' THEN 'unapproved_reference_candidate' ELSE c.approval_status END) = ${approvalStatus}::varchar)
             ORDER BY c.embedding OPERATOR(pgvector_ext.<=>) ${vecLiteral}::pgvector_ext.vector ASC
             LIMIT 12
          `);
          return res.rows.filter((r) => Number(r.cosine_sim ?? 0) >= minCosine);
        });
        return { rows, usedVector: true };
      } catch {
        return { rows: [], usedVector: false };
      }
    })(),
    (async () => {
      if (!rulesJawnConfig) return [];
      try {
        return await searchRulesJawn(
          {
            q: params.query,
            ...(jurisdiction ? { jurisdiction } : {}),
            limit: 4,
          },
          rulesJawnConfig,
        );
      } catch {
        return [];
      }
    })(),
  ]);

  const fused = new Map<
    string,
    {
      row: ChunkDbRow;
      score: number;
      sources: Set<'pgvector' | 'fts' | 'rules-jawn'>;
    }
  >();

  ftsRows.forEach((row, index) => {
    const entry = fused.get(row.source_key) ?? {
      row,
      score: 0,
      sources: new Set<'pgvector' | 'fts' | 'rules-jawn'>(),
    };
    entry.score += 1 / (RRF_K + index + 1);
    entry.sources.add('fts');
    fused.set(row.source_key, entry);
  });

  vectorRows.rows.forEach((row, index) => {
    const entry = fused.get(row.source_key) ?? {
      row,
      score: 0,
      sources: new Set<'pgvector' | 'fts' | 'rules-jawn'>(),
    };
    const yearBoost =
      taxYear !== null && row.tax_year === taxYear ? 1.2 : 1.0;
    entry.score += (1 / (RRF_K + index + 1)) * yearBoost;
    entry.sources.add('pgvector');
    fused.set(row.source_key, entry);
  });

  let rulesJawnIncluded = false;
  rulesJawnHits.forEach((hit, index) => {
    const hitApprovalStatus = resolveRulesJawnApprovalStatus(hit);
    if (approvalStatus && hitApprovalStatus !== approvalStatus) return;
    if (jurisdiction && hit.jurisdiction !== jurisdiction) return;
    const sourceKey = `rules-jawn:${hit.id}`;
    const citationsText =
      hit.citations.length > 0 ? ` Legal basis: ${hit.citations.join('; ')}.` : '';
    const quoteText =
      hit.attestedQuotes.length > 0
        ? ` Attested quote: "${hit.attestedQuotes[0]!.quote}"`
        : '';
    const synthRow: ChunkDbRow = {
      id: sourceKey,
      source_key: sourceKey,
      corpus_kind: 'rules_jawn',
      jurisdiction: hit.jurisdiction,
      tax_year: null,
      approval_status: hitApprovalStatus,
      pub_code: hit.releaseVersion ? `RJ-${hit.releaseVersion}` : 'RULES-JAWN',
      title: hit.title,
      section_heading: hit.program,
      citation: hit.citations[0] ?? `rules-jawn:${hit.id}`,
      rule_id: hit.id,
      page_number: null,
      content: `${hit.title} (${hit.id}): ${hit.summary}${citationsText}${quoteText}`.trim(),
      source_url: hit.sourceUrl,
      effective_from: hit.effectiveFrom,
      verified_at: new Date().toISOString().slice(0, 10),
    };
    const entry = fused.get(sourceKey) ?? {
      row: synthRow,
      score: 0,
      sources: new Set<'pgvector' | 'fts' | 'rules-jawn'>(),
    };
    entry.score += 1 / (RRF_K + index + 1);
    entry.sources.add('rules-jawn');
    fused.set(sourceKey, entry);
    rulesJawnIncluded = true;
  });

  const ranked = [...fused.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const evidence: KnowledgeEvidenceItem[] = ranked.map((item, idx) => ({
    label: `S${idx + 1}`,
    id: item.row.id,
    sourceKey: item.row.source_key,
    corpusKind: item.row.corpus_kind,
    jurisdiction: item.row.jurisdiction,
    taxYear: item.row.tax_year,
    approvalStatus: item.row.approval_status,
    pubCode: item.row.pub_code,
    title: item.row.title,
    sectionHeading: item.row.section_heading,
    citation: item.row.citation,
    ruleId: item.row.rule_id,
    pageNumber: item.row.page_number,
    content: item.row.content,
    sourceUrl: item.row.source_url,
    effectiveFrom: item.row.effective_from,
    verifiedAt: item.row.verified_at,
    score: Math.round(item.score * 10_000) / 10_000,
    retrievalSources: [...item.sources],
  }));

  return {
    evidence,
    retrievalMode: vectorRows.usedVector ? 'hybrid_pgvector_fts' : 'fts_only',
    rulesJawnIncluded,
  };
}
