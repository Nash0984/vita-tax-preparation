/**
 * Idempotent tenant-scoped ingestion for vita_knowledge_chunks:
 * - Upserts built-in IRS, PA, MD, citation, and policy-parameter chunks.
 * - Optionally pulls tax rules from the configured rules-jawn HTTP API.
 * - Reuses existing 1536-dim embeddings when content_sha256 and embedding_model
 *   match so Gemini is never billed twice for unchanged passages.
 */

import { nanoid } from 'nanoid';
import { sql } from 'drizzle-orm';
import { db, withTenantDatabaseContext } from '../../platform/db';
import {
  buildBuiltInKnowledgeCorpus,
  sha256Hex,
  type KnowledgeCorpusChunk,
} from './corpus';
import {
  KNOWLEDGE_EMBEDDING_MODEL,
  createGeminiKnowledgeProvider,
  formatPgVector,
  type GeminiKnowledgeProvider,
} from './geminiProvider';
import {
  resolveRulesJawnApprovalStatus,
  resolveRulesJawnConfig,
  searchRulesJawn,
  type RulesJawnConfig,
} from './rulesJawnClient';

export interface KnowledgeSyncOptions {
  embedWithGemini?: boolean;
  syncRulesJawn?: boolean;
  geminiProvider?: GeminiKnowledgeProvider | null;
  rulesJawnConfig?: RulesJawnConfig | null;
}

export interface KnowledgeSyncSummary {
  tenantId: string;
  upsertedChunks: number;
  rulesJawnChunksAdded: number;
  embeddingsReused: number;
  embeddingsGenerated: number;
  embeddingModel: string | null;
  totalChunks: number;
  embeddedChunks: number;
}

async function fetchRulesJawnChunks(
  config: RulesJawnConfig | null,
): Promise<KnowledgeCorpusChunk[]> {
  if (!config) return [];
  const targets: Array<{ jurisdiction: 'US' | 'PA' | 'MD'; q: string }> = [
    { jurisdiction: 'US', q: 'vita' },
    { jurisdiction: 'US', q: 'eitc' },
    { jurisdiction: 'US', q: 'ctc' },
    { jurisdiction: 'US', q: 'itin' },
    { jurisdiction: 'US', q: 'tax-residency' },
    { jurisdiction: 'PA', q: 'pa40' },
    { jurisdiction: 'MD', q: 'maryland income tax' },
  ];
  const seen = new Set<string>();
  const collected: KnowledgeCorpusChunk[] = [];
  for (const target of targets) {
    try {
      const hits = await searchRulesJawn(
        { q: target.q, jurisdiction: target.jurisdiction, limit: 5 },
        config,
      );
      for (const hit of hits) {
        const sourceKey = `rules-jawn:${hit.id}`;
        if (seen.has(sourceKey)) continue;
        seen.add(sourceKey);
        const citationsText =
          hit.citations.length > 0 ? ` Legal basis: ${hit.citations.join('; ')}.` : '';
        const quoteText =
          hit.attestedQuotes.length > 0
            ? ` Attested quote: "${hit.attestedQuotes[0]!.quote}"`
            : '';
        const content = `${hit.title} (${hit.id}, ${hit.jurisdiction}, program ${hit.program}): ${hit.summary}${citationsText}${quoteText}`.trim();
        collected.push({
          sourceKey,
          corpusKind: 'rules_jawn',
          jurisdiction: target.jurisdiction,
          taxYear: null,
          approvalStatus: resolveRulesJawnApprovalStatus(hit),
          pubCode: hit.releaseVersion ? `RJ-${hit.releaseVersion}` : 'RULES-JAWN',
          title: hit.title,
          sectionHeading: hit.program,
          citation: hit.citations[0] ?? `rules-jawn:${hit.id}`,
          ruleId: hit.id,
          pageNumber: null,
          chunkIndex: 0,
          content,
          contentSha256: sha256Hex(content),
          sourceUrl: hit.sourceUrl && hit.sourceUrl.startsWith('https://') ? hit.sourceUrl : null,
          effectiveFrom: hit.effectiveFrom,
          verifiedAt: new Date().toISOString().slice(0, 10),
        });
      }
    } catch {
      // Keep built-in corpus ingestion working if rules-jawn is temporarily unreachable.
    }
  }
  return collected;
}

export async function syncTenantKnowledgeCorpus(
  tenantId: string,
  options: KnowledgeSyncOptions = {},
): Promise<KnowledgeSyncSummary> {
  const builtIn = buildBuiltInKnowledgeCorpus();
  const rulesJawnConfig =
    options.syncRulesJawn === false
      ? null
      : options.rulesJawnConfig === undefined
        ? (() => {
            try {
              return resolveRulesJawnConfig();
            } catch {
              return null;
            }
          })()
        : options.rulesJawnConfig;

  const rulesJawnChunks = await fetchRulesJawnChunks(rulesJawnConfig);
  const allChunks = [...builtIn, ...rulesJawnChunks];

  const geminiProvider =
    options.embedWithGemini === false
      ? null
      : options.geminiProvider === undefined
        ? createGeminiKnowledgeProvider()
        : options.geminiProvider;

  let embeddingsReused = 0;
  let embeddingsGenerated = 0;

  return withTenantDatabaseContext(tenantId, async () => {
    for (const chunk of allChunks) {
      await db.execute(sql`
        INSERT INTO jawn_vita_efile_diy.vita_knowledge_chunks (
          id, tenant_id, source_key, corpus_kind, jurisdiction, tax_year,
          approval_status, pub_code, title, section_heading, citation, rule_id,
          page_number, chunk_index, content, content_sha256, source_url,
          effective_from, verified_at, updated_at
        ) VALUES (
          ${`vkc_${nanoid(16)}`}, ${tenantId}, ${chunk.sourceKey}, ${chunk.corpusKind},
          ${chunk.jurisdiction}, ${chunk.taxYear}, ${chunk.approvalStatus},
          ${chunk.pubCode}, ${chunk.title}, ${chunk.sectionHeading}, ${chunk.citation},
          ${chunk.ruleId}, ${chunk.pageNumber}, ${chunk.chunkIndex}, ${chunk.content},
          ${chunk.contentSha256}, ${chunk.sourceUrl}, ${chunk.effectiveFrom},
          ${chunk.verifiedAt}, now()
        )
        ON CONFLICT (tenant_id, source_key) DO UPDATE SET
          corpus_kind = EXCLUDED.corpus_kind,
          jurisdiction = EXCLUDED.jurisdiction,
          tax_year = EXCLUDED.tax_year,
          approval_status = EXCLUDED.approval_status,
          pub_code = EXCLUDED.pub_code,
          title = EXCLUDED.title,
          section_heading = EXCLUDED.section_heading,
          citation = EXCLUDED.citation,
          rule_id = EXCLUDED.rule_id,
          page_number = EXCLUDED.page_number,
          chunk_index = EXCLUDED.chunk_index,
          content = EXCLUDED.content,
          content_sha256 = EXCLUDED.content_sha256,
          source_url = EXCLUDED.source_url,
          effective_from = EXCLUDED.effective_from,
          verified_at = EXCLUDED.verified_at,
          embedding = CASE
            WHEN jawn_vita_efile_diy.vita_knowledge_chunks.content_sha256 = EXCLUDED.content_sha256
              THEN jawn_vita_efile_diy.vita_knowledge_chunks.embedding
            ELSE NULL
          END,
          embedding_model = CASE
            WHEN jawn_vita_efile_diy.vita_knowledge_chunks.content_sha256 = EXCLUDED.content_sha256
              THEN jawn_vita_efile_diy.vita_knowledge_chunks.embedding_model
            ELSE NULL
          END,
          embedded_at = CASE
            WHEN jawn_vita_efile_diy.vita_knowledge_chunks.content_sha256 = EXCLUDED.content_sha256
              THEN jawn_vita_efile_diy.vita_knowledge_chunks.embedded_at
            ELSE NULL
          END,
          updated_at = now()
      `);
    }

    // Reuse any existing embedding vector with identical content_sha256 + model in this tenant.
    const reusedRows = await db.execute(sql`
      UPDATE jawn_vita_efile_diy.vita_knowledge_chunks target
         SET embedding = src.embedding,
             embedding_model = src.embedding_model,
             embedded_at = now()
        FROM (
          SELECT DISTINCT ON (content_sha256)
                 content_sha256, embedding, embedding_model
            FROM jawn_vita_efile_diy.vita_knowledge_chunks
           WHERE tenant_id = ${tenantId}
             AND embedding IS NOT NULL
             AND embedding_model = ${KNOWLEDGE_EMBEDDING_MODEL}
           ORDER BY content_sha256, embedded_at DESC NULLS LAST
        ) src
       WHERE target.tenant_id = ${tenantId}
         AND target.embedding IS NULL
         AND target.content_sha256 = src.content_sha256
       RETURNING target.id
    `);
    embeddingsReused = reusedRows.rows.length;

    if (geminiProvider) {
      const pending = await db.execute<{
        id: string;
        title: string;
        content: string;
      }>(sql`
        SELECT id, title, content
          FROM jawn_vita_efile_diy.vita_knowledge_chunks
         WHERE tenant_id = ${tenantId}
           AND (embedding IS NULL OR embedding_model IS DISTINCT FROM ${geminiProvider.embeddingModel})
         ORDER BY id
      `);
      if (pending.rows.length > 0) {
        const vectors = await geminiProvider.embedDocuments(
          pending.rows.map((row) => ({
            title: row.title,
            content: row.content,
          })),
        );
        for (let i = 0; i < pending.rows.length; i += 1) {
          const row = pending.rows[i]!;
          const vecLiteral = formatPgVector(vectors[i]!, geminiProvider.dimensions);
          await db.execute(sql`
            UPDATE jawn_vita_efile_diy.vita_knowledge_chunks
               SET embedding = ${vecLiteral}::pgvector_ext.vector,
                   embedding_model = ${geminiProvider.embeddingModel},
                   embedded_at = now(),
                   updated_at = now()
             WHERE tenant_id = ${tenantId}
               AND id = ${row.id}
          `);
        }
        embeddingsGenerated = pending.rows.length;
      }
    }

    const counts = await db.execute<{
      total: string;
      embedded: string;
    }>(sql`
      SELECT count(*)::text AS total,
             count(*) FILTER (WHERE embedding IS NOT NULL)::text AS embedded
        FROM jawn_vita_efile_diy.vita_knowledge_chunks
       WHERE tenant_id = ${tenantId}
    `);

    return {
      tenantId,
      upsertedChunks: allChunks.length,
      rulesJawnChunksAdded: rulesJawnChunks.length,
      embeddingsReused,
      embeddingsGenerated,
      embeddingModel: geminiProvider ? geminiProvider.embeddingModel : null,
      totalChunks: Number(counts.rows[0]?.total ?? 0),
      embeddedChunks: Number(counts.rows[0]?.embedded ?? 0),
    };
  });
}
