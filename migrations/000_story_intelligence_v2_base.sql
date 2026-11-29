-- ============================================================================
-- dekhi Story Intelligence Engine v2 — Authoritative Base Schema Reference
-- Matches Section 12 of "dekhi Story Intelligence Engine v2 — Full Architecture"
-- Do NOT duplicate these tables in the discovery subsystem.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS sources (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  domain text UNIQUE NOT NULL,
  language text NOT NULL,
  reliability_tier smallint NOT NULL,
  owner_group text,
  is_wire_agency boolean DEFAULT false
);

CREATE TABLE IF NOT EXISTS articles (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES sources(id),
  canonical_url text UNIQUE NOT NULL,
  content_hash bytea NOT NULL,
  simhash bigint NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  published_at timestamptz,
  updated_at timestamptz,
  category text,
  language text NOT NULL,
  quality text NOT NULL,
  independence_group_id uuid,
  origin_article_id uuid REFERENCES articles(id),
  ingest_version int NOT NULL DEFAULT 1,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS article_versions (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES articles(id),
  version int NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  content_hash bytea NOT NULL,
  captured_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stories (
  id uuid PRIMARY KEY,
  state text NOT NULL,
  category text,
  anchor_event jsonb,
  title text,
  summary text,
  cohesion real,
  article_count int DEFAULT 1,
  independence_count int DEFAULT 1,
  first_seen timestamptz,
  last_article_at timestamptz,
  last_meaningful_update_at timestamptz,
  merged_into uuid NULL REFERENCES stories(id),
  needs_review boolean DEFAULT false,
  version int DEFAULT 1
);

CREATE TABLE IF NOT EXISTS events (
  article_id uuid PRIMARY KEY REFERENCES articles(id),
  event_type text,
  event_phase text,
  subject jsonb,
  action jsonb,
  object jsonb,
  location jsonb,
  event_time timestamptz,
  event_time_precision text,
  numbers jsonb,
  evidence jsonb,
  extractor_version text,
  confidence real
);

CREATE TABLE IF NOT EXISTS claims (
  id uuid PRIMARY KEY,
  article_id uuid NOT NULL REFERENCES articles(id),
  text text NOT NULL,
  speaker_entity_id uuid,
  attribution_type text,
  attribute_key text,
  value jsonb,
  span int4range
);

CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz DEFAULT now(),
  published_at timestamptz
);
