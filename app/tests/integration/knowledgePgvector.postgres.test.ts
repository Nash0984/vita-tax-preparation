/**
 * Disposable PostgreSQL 16 + pgvector integration test for the VITA knowledge
 * base and neurosymbolic RAG pipeline:
 * - Full migration ladder (0000..0018) via provisionRuntimeRole + migrate
 * - HNSW cosine index presence and tenant RLS coverage
 * - Tenant isolation (tenant-a vs tenant-b)
 * - SQL metadata filtering (jurisdiction, taxYear, approvalStatus) on both FTS & pgvector
 * - Vector cosine similarity ranking in hybrid_pgvector_fts mode
 * - SHA-256 embedding reuse on re-sync
 * - End-to-end POST /api/vita/knowledge/ask against a local rules-jawn mock server
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  KNOWLEDGE_EMBEDDING_MODEL,
  type GeminiKnowledgeProvider,
} from '../../server/vita/knowledge/geminiProvider';

const cwd = path.resolve(import.meta.dirname, '../..');
const pgBin = path.dirname(
  execFileSync('sh', ['-c', 'command -v initdb'], { encoding: 'utf8' }).trim(),
);

async function freePort(): Promise<number> {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  await new Promise<void>((resolve, reject) =>
    probe.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

function basisVector(axis: number): number[] {
  const v = new Array<number>(KNOWLEDGE_EMBEDDING_DIMENSIONS).fill(0);
  v[axis] = 1;
  return v;
}

function makeMockGemini(options?: {
  draft?: string;
  queryAxis?: number;
  embedCounter?: { count: number };
}): GeminiKnowledgeProvider {
  const embedCounter = options?.embedCounter ?? { count: 0 };
  return {
    embeddingModel: KNOWLEDGE_EMBEDDING_MODEL,
    dimensions: KNOWLEDGE_EMBEDDING_DIMENSIONS,
    generationModel: 'gemini-helium',
    async embedQuery() {
      return basisVector(options?.queryAxis ?? 1);
    },
    async embedDocuments(items) {
      embedCounter.count += items.length;
      return items.map((item) => {
        if (item.content.includes('3.07%')) return basisVector(1);
        if (item.title.includes('Maryland')) return basisVector(2);
        return basisVector(3);
      });
    },
    async generateGroundedDraft() {
      return (
        options?.draft ??
        'Pennsylvania applies a 3.07% flat income tax rate. [S1]'
      );
    },
  };
}

describe('pgvector knowledge store, RLS, hybrid retrieval, and rules-jawn ask', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'vita-pgvector-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  const ownerPassword = 'synthetic-owner-fixture-pw';
  const runtimePassword = 'synthetic-runtime-fixture-password-rag';
  let port = 0;
  let started = false;
  let rulesServer: http.Server | null = null;
  let rulesBaseUrl = '';
  let explanationAllowed = true;

  const psql = (user: string, database: string, sql: string) =>
    execFileSync(
      path.join(pgBin, 'psql'),
      [
        `postgresql://${user}@127.0.0.1:${port}/${database}`,
        '-X',
        '-A',
        '-t',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        sql,
      ],
      { encoding: 'utf8' },
    ).trim();

  const runScript = (script: string) =>
    execFileSync(path.join(cwd, 'node_modules/.bin/tsx'), [script], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 90_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        JAWN_VITA_EFILE_DIY_DB_PASSWORD: runtimePassword,
        JAWN_VITA_EFILE_DIY_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:${ownerPassword}@127.0.0.1:${port}/jawn_vita_efile_diy`,
      },
    });

  let dbMod: typeof import('../../server/platform/db');
  let ingestMod: typeof import('../../server/vita/knowledge/ingest');
  let retrievalMod: typeof import('../../server/vita/knowledge/retrieval');
  let routesMod: typeof import('../../server/vita/knowledge/knowledge.routes');

  beforeAll(async () => {
    mkdirSync(socket);
    execFileSync(
      path.join(pgBin, 'initdb'),
      ['-D', data, '-A', 'trust', '-U', 'postgres'],
      { stdio: 'ignore' },
    );
    port = await freePort();
    execFileSync(
      path.join(pgBin, 'pg_ctl'),
      [
        '-D',
        data,
        '-l',
        path.join(root, 'postgres.log'),
        '-o',
        `-F -p ${port} -k ${socket} -c listen_addresses=127.0.0.1`,
        '-w',
        'start',
      ],
      { stdio: 'ignore' },
    );
    started = true;

    psql(
      'postgres',
      'template1',
      'CREATE SCHEMA IF NOT EXISTS pgvector_ext; CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext; GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;',
    );
    psql(
      'postgres',
      'postgres',
      'CREATE ROLE neondb_owner LOGIN CREATEROLE CREATEDB NOSUPERUSER',
    );
    psql('neondb_owner', 'postgres', 'CREATE DATABASE jawn_vita_efile_diy');

    runScript('server/provisionRuntimeRole.ts');
    runScript('server/migrate.ts');

    process.env.JAWN_VITA_EFILE_DIY_DB_HOST = '127.0.0.1';
    process.env.JAWN_VITA_EFILE_DIY_DB_PORT = String(port);
    process.env.JAWN_VITA_EFILE_DIY_DB_NAME = 'jawn_vita_efile_diy';
    process.env.JAWN_VITA_EFILE_DIY_DB_USER = 'jawn_vita_efile_diy_runtime';
    process.env.JAWN_VITA_EFILE_DIY_DB_PASSWORD = runtimePassword;
    process.env.JAWN_VITA_EFILE_DIY_DB_SSL_MODE = 'disable';
    process.env.AUDIT_HMAC_KEY = 'synthetic-pgvector-audit-hmac-key';

    rulesServer = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('rules-release-version', '2026.12');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/v1/rules') {
        res.end(
          JSON.stringify({
            rules: [
              {
                id: 'pa.tax_pa40.flat_rate',
                program: 'tax-pa40',
                jurisdiction: 'PA',
                title: 'PA-40 flat tax rule',
                summary: 'Pennsylvania applies a 3.07% flat income tax rate.',
                firstEffective: '2025-01-01',
              },
            ],
          }),
        );
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/v1/rules/')) {
        res.end(
          JSON.stringify({
            inForceVersion: 0,
            rule: {
              versions: [
                {
                  effective_from: '2025-01-01',
                  legal_basis: [
                    {
                      citation: '72 P.S. § 7302',
                      quote: 'Tax imposed at 3.07% flat rate.',
                      quote_sha256: 'hash-pa-307',
                    },
                  ],
                },
              ],
            },
          }),
        );
        return;
      }
      if (req.method === 'POST' && url.pathname.endsWith('/evaluate')) {
        res.end(
          JSON.stringify({
            status: 'resolved',
            value: 0.0307,
            trace: [{ rule: 'pa.tax_pa40.flat_rate' }],
            verification: {
              jsAgreement: true,
              solver: { uniqueness: 'unsat', proofChecked: true },
            },
            rule: {
              quoteHashes: [{ quote: 'Tax imposed at 3.07% flat rate.' }],
            },
          }),
        );
        return;
      }
      if (req.method === 'POST' && url.pathname === '/v1/verify-explanation') {
        res.end(
          JSON.stringify({
            allowed: explanationAllowed,
            reasonCode: explanationAllowed ? undefined : 'QUOTE_UNATTESTED',
            checked: ['quoteHashes'],
            notChecked: [],
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((resolve) =>
      rulesServer!.listen(0, '127.0.0.1', resolve),
    );
    const addr = rulesServer.address();
    if (!addr || typeof addr === 'string') throw new Error('bad rules addr');
    rulesBaseUrl = `http://127.0.0.1:${addr.port}`;

    dbMod = await import('../../server/platform/db');
    ingestMod = await import('../../server/vita/knowledge/ingest');
    retrievalMod = await import('../../server/vita/knowledge/retrieval');
    routesMod = await import('../../server/vita/knowledge/knowledge.routes');
  }, 180_000);

  afterAll(async () => {
    await dbMod?.closeDatabase().catch(() => undefined);
    if (rulesServer) {
      await new Promise<void>((resolve) => rulesServer!.close(() => resolve()));
    }
    if (started) {
      try {
        execFileSync(
          path.join(pgBin, 'pg_ctl'),
          ['-D', data, '-m', 'fast', '-w', 'stop'],
          { stdio: 'ignore' },
        );
      } catch {
        // Removed below.
      }
    }
    rmSync(root, { recursive: true, force: true });
  });

  it('creates the HNSW index and passes tenant RLS coverage checks', async () => {
    await dbMod.assertRestrictedDatabaseRole();
    await dbMod.assertTenantRlsCoverage();
    const indexCheck = psql(
      'postgres',
      'jawn_vita_efile_diy',
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'jawn_vita_efile_diy' AND indexname = 'vita_knowledge_chunks_embedding_hnsw_idx'`,
    );
    expect(indexCheck).toContain('USING hnsw');
    expect(indexCheck).toContain('vector_cosine_ops');
  });

  it('reuses SHA-256 embeddings on re-sync and isolates tenants with RLS', async () => {
    const embedCounter = { count: 0 };
    const gemini = makeMockGemini({ embedCounter });
    const first = await ingestMod.syncTenantKnowledgeCorpus('tenant-a', {
      geminiProvider: gemini,
      syncRulesJawn: false,
    });
    expect(first.totalChunks).toBeGreaterThan(20);
    expect(first.embeddedChunks).toBe(first.totalChunks);
    expect(first.embeddingsGenerated).toBe(first.totalChunks);
    const firstGenerated = embedCounter.count;

    const second = await ingestMod.syncTenantKnowledgeCorpus('tenant-a', {
      geminiProvider: gemini,
      syncRulesJawn: false,
    });
    expect(second.embeddingsGenerated).toBe(0);
    expect(embedCounter.count).toBe(firstGenerated);

    // Tenant B has zero rows until synced separately.
    const statusB = await retrievalMod.getKnowledgeCorpusStatus('tenant-b', {
      geminiProvider: gemini,
      rulesJawnConfig: null,
    });
    expect(statusB.totalChunks).toBe(0);
  }, 60_000);

  it('ranks cosine matches in hybrid_pgvector_fts mode and enforces metadata filters', async () => {
    const gemini = makeMockGemini({ queryAxis: 1 });
    const filteredPa = await retrievalMod.retrieveKnowledgeEvidence(
      'tenant-a',
      {
        // Query terms intentionally miss PA text so vector axis 1 proves pgvector works.
        query: 'zzzxxyyqq',
        jurisdiction: 'PA',
        taxYear: 2025,
        approvalStatus: 'approved',
        limit: 5,
      },
      { geminiProvider: gemini, rulesJawnConfig: null },
    );
    expect(filteredPa.retrievalMode).toBe('hybrid_pgvector_fts');
    expect(filteredPa.evidence.length).toBeGreaterThan(0);
    for (const item of filteredPa.evidence) {
      expect(item.jurisdiction).toBe('PA');
      expect(item.approvalStatus).toBe('approved');
      expect(item.taxYear === 2025 || item.taxYear === null).toBe(true);
      expect(item.sourceKey).not.toContain('pa-26');
    }
    expect(filteredPa.evidence[0]!.retrievalSources).toContain('pgvector');
    expect(filteredPa.evidence[0]!.content).toContain('3.07%');

    // Verify pending federal citations remain unapproved_reference_candidate.
    const unapprovedUs = await retrievalMod.retrieveKnowledgeEvidence(
      'tenant-a',
      {
        query: 'earned income credit',
        jurisdiction: 'US',
        approvalStatus: 'unapproved_reference_candidate',
        limit: 10,
      },
      { geminiProvider: null, rulesJawnConfig: null },
    );
    expect(unapprovedUs.evidence.length).toBeGreaterThan(0);
    for (const item of unapprovedUs.evidence) {
      expect(item.jurisdiction).toBe('US');
      expect(item.approvalStatus).toBe('unapproved_reference_candidate');
    }
  });

  it('never reads a stored rules-jawn row as approved, even one an older sync stored that way', async () => {
    psql(
      'postgres',
      'jawn_vita_efile_diy',
      `INSERT INTO jawn_vita_efile_diy.vita_knowledge_chunks
         (id, tenant_id, source_key, corpus_kind, jurisdiction, approval_status, title, citation, content, content_sha256)
       VALUES ('legacy-rj-1', 'tenant-a', 'rules-jawn:legacy-approved', 'rules_jawn', 'US', 'approved',
               'Legacy rules-jawn zebrafinch row', 'rules-jawn:legacy', 'zebrafinch legacy guidance', repeat('a', 64))`,
    );
    const approved = await retrievalMod.retrieveKnowledgeEvidence(
      'tenant-a',
      { query: 'zebrafinch', approvalStatus: 'approved', limit: 10 },
      { geminiProvider: null, rulesJawnConfig: null },
    );
    expect(approved.evidence.map((item) => item.sourceKey)).not.toContain('rules-jawn:legacy-approved');

    const any = await retrievalMod.retrieveKnowledgeEvidence(
      'tenant-a',
      { query: 'zebrafinch', limit: 10 },
      { geminiProvider: null, rulesJawnConfig: null },
    );
    const legacy = any.evidence.find((item) => item.sourceKey === 'rules-jawn:legacy-approved');
    expect(legacy?.approvalStatus).toBe('unapproved_reference_candidate');

    const status = await retrievalMod.getKnowledgeCorpusStatus('tenant-a', {
      geminiProvider: null,
      rulesJawnConfig: null,
    });
    const before = status.byApprovalStatus.unapproved_reference_candidate ?? 0;
    psql('postgres', 'jawn_vita_efile_diy', `DELETE FROM jawn_vita_efile_diy.vita_knowledge_chunks WHERE id = 'legacy-rj-1'`);
    const after = await retrievalMod.getKnowledgeCorpusStatus('tenant-a', {
      geminiProvider: null,
      rulesJawnConfig: null,
    });
    expect(after.byApprovalStatus.unapproved_reference_candidate ?? 0).toBe(before - 1);
  });

  it('runs end-to-end POST /ask with rules-jawn Z3 check and explanation gate', async () => {
    const gemini = makeMockGemini({
      queryAxis: 1,
      draft: 'Pennsylvania applies a 3.07% flat income tax rate. [S1]',
    });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { user: { id: string; role: string; tenantId: string } }).user = {
        id: 'u-prep',
        role: 'vita_preparer',
        tenantId: 'tenant-a',
      };
      (req as unknown as { tenant: { tenantId: string } }).tenant = {
        tenantId: 'tenant-a',
      };
      next();
    });
    app.use(
      '/api/vita/knowledge',
      routesMod.createKnowledgeRouter({
        geminiProvider: gemini,
        rulesJawnConfig: { baseUrl: rulesBaseUrl, token: null },
      }),
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('bad test server addr');
    try {
      explanationAllowed = true;
      const okRes = await fetch(`http://127.0.0.1:${addr.port}/api/vita/knowledge/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'What is the PA-40 flat tax rate?',
          jurisdiction: 'PA',
          taxYear: 2025,
          approvalStatus: 'approved',
          ruleEvaluation: {
            mode: 'rules_jawn',
            ruleId: 'pa.tax_pa40.flat_rate',
            facts: { taxableIncome: 30000 },
            verifyWithZ3: true,
          },
        }),
      });
      const okJson = (await okRes.json()) as Record<string, unknown>;
      expect(okRes.status).toBe(200);
      expect(okJson.status).toBe('verified_answer');
      expect(okJson.rulesJawnIncluded).toBe(false);
      expect((okJson.symbolicVerification as { z3Status: string }).z3Status).toBe('verified');
      expect((okJson.explanationGate as { allowed: boolean }).allowed).toBe(true);

      // Fail closed when rules-jawn explanation gate denies the draft.
      explanationAllowed = false;
      const blockedRes = await fetch(`http://127.0.0.1:${addr.port}/api/vita/knowledge/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: 'What is the PA-40 flat tax rate?',
          jurisdiction: 'PA',
          taxYear: 2025,
          approvalStatus: 'approved',
          ruleEvaluation: {
            mode: 'rules_jawn',
            ruleId: 'pa.tax_pa40.flat_rate',
            facts: { taxableIncome: 30000 },
            verifyWithZ3: true,
          },
        }),
      });
      const blockedJson = (await blockedRes.json()) as Record<string, unknown>;
      expect(blockedRes.status).toBe(200);
      expect(blockedJson.status).toBe('verification_failed');
      expect(blockedJson.answer).toBeNull();
      expect((blockedJson.explanationGate as { allowed: boolean }).allowed).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
