-- Knowledge base chunks with PostgreSQL full-text search and pgvector (1536-dim)
-- HNSW index for gemini-embedding-2 semantic retrieval with metadata filtering.
--
-- compat-ok: Add additive vita_knowledge_chunks table with pgvector HNSW index and metadata check constraints

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    CREATE SCHEMA IF NOT EXISTS pgvector_ext;
    CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA pgvector_ext;
    GRANT USAGE ON SCHEMA pgvector_ext TO PUBLIC;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS jawn_vita_efile_diy.vita_knowledge_chunks (
  id text PRIMARY KEY,
  tenant_id varchar(128) NOT NULL,
  source_key text NOT NULL,
  corpus_kind varchar(40) NOT NULL,
  jurisdiction varchar(16) NOT NULL,
  tax_year integer,
  approval_status varchar(40) NOT NULL,
  pub_code varchar(64) NOT NULL DEFAULT '',
  title text NOT NULL,
  section_heading text NOT NULL DEFAULT '',
  citation text NOT NULL,
  rule_id text,
  page_number integer,
  chunk_index integer NOT NULL DEFAULT 0,
  content text NOT NULL,
  content_sha256 varchar(64) NOT NULL,
  source_url text,
  effective_from varchar(10),
  verified_at varchar(10),
  embedding pgvector_ext.vector(1536),
  embedding_model text,
  embedded_at timestamptz,
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(pub_code, '') || ' ' ||
      coalesce(title, '') || ' ' ||
      coalesce(section_heading, '') || ' ' ||
      coalesce(citation, '') || ' ' ||
      content
    )
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vita_knowledge_chunks_tenant_source_unique UNIQUE (tenant_id, source_key),
  CONSTRAINT vita_knowledge_chunks_corpus_kind_check CHECK (
    corpus_kind IN ('irs_publication', 'state_booklet', 'vita_rule', 'policy_parameter', 'rules_jawn')
  ),
  CONSTRAINT vita_knowledge_chunks_jurisdiction_check CHECK (
    jurisdiction IN ('US', 'PA', 'MD')
  ),
  CONSTRAINT vita_knowledge_chunks_approval_status_check CHECK (
    approval_status IN ('approved', 'unapproved_reference_candidate')
  ),
  CONSTRAINT vita_knowledge_chunks_sha256_check CHECK (
    content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT vita_knowledge_chunks_url_check CHECK (
    source_url IS NULL OR source_url LIKE 'https://%'
  )
);

CREATE INDEX IF NOT EXISTS vita_knowledge_chunks_tenant_filters_idx
  ON jawn_vita_efile_diy.vita_knowledge_chunks (tenant_id, jurisdiction, approval_status, tax_year);

CREATE INDEX IF NOT EXISTS vita_knowledge_chunks_tsv_idx
  ON jawn_vita_efile_diy.vita_knowledge_chunks USING gin (content_tsv);

CREATE INDEX IF NOT EXISTS vita_knowledge_chunks_embedding_hnsw_idx
  ON jawn_vita_efile_diy.vita_knowledge_chunks
  USING hnsw (embedding pgvector_ext.vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS vita_knowledge_chunks_sha_model_idx
  ON jawn_vita_efile_diy.vita_knowledge_chunks (tenant_id, content_sha256, embedding_model)
  WHERE embedding IS NOT NULL;

ALTER TABLE jawn_vita_efile_diy.vita_knowledge_chunks OWNER TO jawn_vita_efile_diy_migrations;
ALTER TABLE jawn_vita_efile_diy.vita_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE jawn_vita_efile_diy.vita_knowledge_chunks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS vita_tenant_isolation ON jawn_vita_efile_diy.vita_knowledge_chunks;
CREATE POLICY vita_tenant_isolation ON jawn_vita_efile_diy.vita_knowledge_chunks
  USING (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')))
  WITH CHECK (tenant_id = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));

REVOKE ALL ON jawn_vita_efile_diy.vita_knowledge_chunks FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON jawn_vita_efile_diy.vita_knowledge_chunks TO jawn_vita_efile_diy_runtime;
