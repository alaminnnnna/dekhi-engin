-- ============================================================================
-- dekhi Discovery Subsystem — Migration 002
-- Extends canonical articles (never creates a second articles table) with:
--   1. Full extraction blocks, completeness, and diagnostics (article_extractions)
--   2. Main & body image URL intelligence + validation metadata (article_images)
--   3. Chronological per-stage run telemetry (run_stage_events)
--   4. Searchable structured execution logs (execution_logs)
--   5. Rejection reason tracking on discovered_urls
-- ============================================================================

ALTER TABLE discovered_urls
  ADD COLUMN IF NOT EXISTS rejection_reason text;

CREATE TABLE IF NOT EXISTS article_extractions (
  article_id uuid PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
  original_url text NOT NULL,
  alternative_title text,
  lead text NOT NULL DEFAULT '',
  content_blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
  paragraph_count int NOT NULL DEFAULT 0,
  char_count int NOT NULL DEFAULT 0,
  lead_extracted boolean NOT NULL DEFAULT false,
  content_completeness text NOT NULL DEFAULT 'complete'
    CHECK (content_completeness IN ('complete', 'partial', 'metadata_only', 'failed', 'restricted')),
  extraction_status text NOT NULL DEFAULT 'complete'
    CHECK (extraction_status IN ('complete', 'partial', 'metadata_only', 'failed', 'restricted', 'image_missing')),
  extraction_method text NOT NULL DEFAULT 'source_selector',
  adapter_key text NOT NULL,
  adapter_version text NOT NULL,
  extraction_diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  extracted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_article_extractions_status
  ON article_extractions (extraction_status, content_completeness, extracted_at DESC);

CREATE TABLE IF NOT EXISTS article_images (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('main', 'body')),
  position_in_body int NOT NULL DEFAULT 0,
  image_url text NOT NULL,
  original_src text NOT NULL,
  caption text,
  alt_text text,
  credit text,
  source_url text NOT NULL,
  width int,
  height int,
  extraction_method text NOT NULL,
  validation_status text NOT NULL DEFAULT 'unverified'
    CHECK (validation_status IN ('valid', 'unverified', 'unreachable', 'invalid_content_type', 'not_applicable')),
  validation_error text,
  validated_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_article_images_article_role
  ON article_images (article_id, role, position_in_body);

CREATE TABLE IF NOT EXISTS run_stage_events (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES discovery_runs(id) ON DELETE CASCADE,
  engine text NOT NULL CHECK (engine IN ('homepage_discovery', 'search_discovery', 'context_discovery')),
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  stage_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('started', 'completed', 'skipped', 'failed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  duration_ms int NOT NULL DEFAULT 0,
  items_in int NOT NULL DEFAULT 0,
  items_out int NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_run_stage_events_run_started
  ON run_stage_events (run_id, started_at ASC);

CREATE TABLE IF NOT EXISTS execution_logs (
  id uuid PRIMARY KEY,
  timestamp timestamptz NOT NULL DEFAULT now(),
  level text NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
  run_id uuid REFERENCES discovery_runs(id) ON DELETE SET NULL,
  engine text CHECK (engine IN ('homepage_discovery', 'search_discovery', 'context_discovery')),
  source_id uuid REFERENCES sources(id) ON DELETE SET NULL,
  stage text NOT NULL,
  url text,
  message text NOT NULL,
  error_code text,
  context jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_execution_logs_run_level_ts
  ON execution_logs (run_id, level, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_execution_logs_ts
  ON execution_logs (timestamp DESC);
