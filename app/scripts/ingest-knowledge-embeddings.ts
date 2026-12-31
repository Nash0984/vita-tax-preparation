/**
 * CLI script to ingest built-in IRS/PA/MD/citation/policy chunks and optional
 * rules-jawn entries into jawn_vita_efile_diy.vita_knowledge_chunks with
 * gemini-embedding-2 1536-dim vectors.
 *
 * Usage:
 *   TENANT_ID=demo-practice-site pnpm --filter ./app run ops:knowledge-ingest
 */

import { closeDatabase } from '../server/platform/db';
import { installIntegrationGuard } from '../server/platform/integrationGuard';
import { syncTenantKnowledgeCorpus } from '../server/vita/knowledge/ingest';

async function main(): Promise<void> {
  const tenantId = process.env.TENANT_ID?.trim() || process.argv[2]?.trim();
  if (!tenantId) {
    throw new Error(
      'Provide a tenant ID via TENANT_ID env var or first positional argument.',
    );
  }
  installIntegrationGuard();
  try {
    const summary = await syncTenantKnowledgeCorpus(tenantId, {
      embedWithGemini: true,
      syncRulesJawn: true,
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(
    '[ops:knowledge-ingest] FATAL:',
    error instanceof Error ? error.message : String(error),
  );
  process.exitCode = 1;
});
