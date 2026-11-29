-- ============================================================================
-- dekhi Discovery Subsystem — Migration 001
-- Integrates directly with existing sources, articles, stories, and outbox
-- tables defined in dekhi Story Intelligence Engine v2.
-- Does NOT create a second articles table.
-- ============================================================================

CREATE TABLE IF NOT EXISTS discovery_sources (
  source_id uuid PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  adapter_key text UNIQUE NOT NULL,
  homepage_url text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  search_capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  rate_limit_rpm int NOT NULL DEFAULT 20,
  concurrency_limit int NOT NULL DEFAULT 2,
  revisit_interval_minutes int NOT NULL DEFAULT 15,
  retention_policy text NOT NULL DEFAULT 'full_permitted'
    CHECK (retention_policy IN ('full_permitted', 'excerpt_only', 'metadata_only')),
  robots_allowed boolean NOT NULL DEFAULT true,
  robots_crawl_delay_sec int,
  robots_checked_at timestamptz,
  last_homepage_crawl_at timestamptz,
  health_status text NOT NULL DEFAULT 'healthy'
    CHECK (health_status IN ('healthy', 'degraded', 'failing', 'paused')),
  consecutive_failures int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discovered_urls (
  id uuid PRIMARY KEY,
  canonical_url text UNIQUE NOT NULL,
  raw_url text NOT NULL,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  url_classification text NOT NULL DEFAULT 'unknown'
    CHECK (url_classification IN ('article', 'navigation', 'category', 'tag', 'advertisement', 'unknown')),
  first_discovered_at timestamptz NOT NULL DEFAULT now(),
  last_discovered_at timestamptz NOT NULL DEFAULT now(),
  discovery_count int NOT NULL DEFAULT 1,
  fetch_status text NOT NULL DEFAULT 'pending'
    CHECK (fetch_status IN ('pending', 'fetching', 'fetched', 'failed', 'blocked_robots', 'paywall_skipped')),
  http_status int,
  etag text,
  last_modified text,
  article_id uuid REFERENCES articles(id) ON DELETE SET NULL,
  last_error text
);

CREATE INDEX IF NOT EXISTS idx_discovered_urls_source_status
  ON discovered_urls (source_id, fetch_status, last_discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovered_urls_article
  ON discovered_urls (article_id) WHERE article_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS discovery_runs (
  id uuid PRIMARY KEY,
  engine text NOT NULL
    CHECK (engine IN ('homepage_discovery', 'search_discovery', 'context_discovery')),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'partial', 'failed')),
  trigger_type text NOT NULL DEFAULT 'manual',
  config_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_summary text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_discovery_runs_engine_started
  ON discovery_runs (engine, started_at DESC);

CREATE TABLE IF NOT EXISTS discovery_jobs (
  id uuid PRIMARY KEY,
  run_id uuid REFERENCES discovery_runs(id) ON DELETE SET NULL,
  job_type text NOT NULL CHECK (job_type IN (
    'homepage_discovery',
    'article_fetch',
    'search_execution',
    'context_analysis',
    'keyword_generation',
    'recursive_expansion',
    'ingestion',
    'story_intelligence_handoff'
  )),
  idempotency_key text UNIQUE NOT NULL,
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'active', 'completed', 'failed', 'dlq')),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 3,
  next_run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_discovery_jobs_status_next
  ON discovery_jobs (status, next_run_at) WHERE status IN ('queued', 'failed');

CREATE TABLE IF NOT EXISTS context_discovery_sessions (
  id uuid PRIMARY KEY,
  root_article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  root_story_id uuid REFERENCES stories(id) ON DELETE SET NULL,
  max_depth int NOT NULL DEFAULT 2,
  max_query_budget int NOT NULL DEFAULT 12,
  queries_used int NOT NULL DEFAULT 0,
  max_per_source_searches int NOT NULL DEFAULT 4,
  novelty_threshold real NOT NULL DEFAULT 0.25,
  relevance_threshold real NOT NULL DEFAULT 0.35,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'stopped_budget', 'stopped_no_novelty', 'stopped_depth', 'failed')),
  stop_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS context_expansion_nodes (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES context_discovery_sessions(id) ON DELETE CASCADE,
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  parent_node_id uuid REFERENCES context_expansion_nodes(id) ON DELETE SET NULL,
  depth int NOT NULL DEFAULT 0,
  novelty_score real NOT NULL DEFAULT 1.0,
  context_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  expansion_decision text NOT NULL
    CHECK (expansion_decision IN ('expanded', 'skipped_low_novelty', 'skipped_max_depth', 'skipped_budget', 'skipped_duplicate_context')),
  decision_reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, article_id)
);

CREATE TABLE IF NOT EXISTS context_query_candidates (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES context_discovery_sessions(id) ON DELETE CASCADE,
  node_id uuid NOT NULL REFERENCES context_expansion_nodes(id) ON DELETE CASCADE,
  parent_article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  parent_story_id uuid REFERENCES stories(id) ON DELETE SET NULL,
  query_type text NOT NULL
    CHECK (query_type IN ('entity', 'event', 'claim', 'context', 'language_variant')),
  query_text text NOT NULL,
  query_fingerprint text NOT NULL,
  supporting_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  confidence_score real NOT NULL,
  priority_score real NOT NULL,
  generation_version text NOT NULL,
  dispatched boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_context_queries_session_fp
  ON context_query_candidates (session_id, query_fingerprint);

CREATE TABLE IF NOT EXISTS search_queries (
  id uuid PRIMARY KEY,
  query_fingerprint text NOT NULL,
  raw_query text NOT NULL,
  normalized_query text NOT NULL,
  language text NOT NULL CHECK (language IN ('bn', 'en', 'mixed')),
  engine text NOT NULL CHECK (engine IN ('search_discovery', 'context_discovery')),
  parent_article_id uuid REFERENCES articles(id) ON DELETE SET NULL,
  parent_story_id uuid REFERENCES stories(id) ON DELETE SET NULL,
  context_query_id uuid REFERENCES context_query_candidates(id) ON DELETE SET NULL,
  executed_sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_search_queries_fingerprint
  ON search_queries (query_fingerprint, created_at DESC);

CREATE TABLE IF NOT EXISTS search_query_results (
  id uuid PRIMARY KEY,
  search_query_id uuid NOT NULL REFERENCES search_queries(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  discovered_url_id uuid NOT NULL REFERENCES discovered_urls(id) ON DELETE CASCADE,
  rank_in_results int NOT NULL,
  snippet text,
  relevance_score real NOT NULL,
  evaluation_reason text,
  accepted boolean NOT NULL DEFAULT false,
  discovered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS article_discovery_provenance (
  id uuid PRIMARY KEY,
  article_id uuid REFERENCES articles(id) ON DELETE CASCADE,
  discovered_url_id uuid NOT NULL REFERENCES discovered_urls(id) ON DELETE CASCADE,
  engine text NOT NULL
    CHECK (engine IN ('homepage_discovery', 'search_discovery', 'context_discovery')),
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  run_id uuid REFERENCES discovery_runs(id) ON DELETE SET NULL,
  parent_article_id uuid REFERENCES articles(id) ON DELETE SET NULL,
  parent_story_id uuid REFERENCES stories(id) ON DELETE SET NULL,
  search_query_id uuid REFERENCES search_queries(id) ON DELETE SET NULL,
  context_query_id uuid REFERENCES context_query_candidates(id) ON DELETE SET NULL,
  discovery_depth int NOT NULL DEFAULT 0,
  context_generation_version text,
  relevance_score real,
  explanation text NOT NULL,
  discovered_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_provenance_idempotent
  ON article_discovery_provenance (
    discovered_url_id,
    engine,
    coalesce(search_query_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );
CREATE INDEX IF NOT EXISTS idx_provenance_article
  ON article_discovery_provenance (article_id, discovered_at DESC);
