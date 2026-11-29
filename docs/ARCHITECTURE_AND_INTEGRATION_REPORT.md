# dekhi Three-Engine News Discovery Subsystem — Developer Documentation & Integration Report

## 1. Architectural Alignment with Story Intelligence Engine v2

This subsystem strictly respects the boundaries defined in `dekhi Story Intelligence Engine v2 — Full Architecture.md`:

- **Single Canonical `articles` Table**: Migrations `000_story_intelligence_v2_base.sql` and `001_discovery_subsystem.sql` ensure that all three discovery engines write into a single canonical `articles` + `article_versions` schema without creating a duplicate articles table.
- **No Duplicate Story Matching**: `StoryIntelligenceBridge` (`src/backend/integration/StoryIntelligenceBridge.ts`) handles the handoff contract (entities, structured event signatures with `event_type`, `event_phase`, `polarity`, `numbers`, and `evidence_spans`, plus atomic claims with `attribution_type`). Story relation classification (`SAME_EVENT`, `UPDATE_OF`, `CORRECTION`, `REACTION_TO`, `FOLLOW_UP`, `BACKGROUND`, `RELATED_TOPIC`, `DIFFERENT`) happens exclusively inside the Story Intelligence bridge.
- **Syndication & Independence Groups**: Wire-agency markers (`বাসস` / BSS, `UNB`, `Reuters`, `AFP`, `AP`) and 5-gram 64-bit SimHash near-duplicates assign a shared `independence_group_id` while retaining separate publisher article records.

## 2. Three Independent Discovery Engines

1. **Engine One — Homepage Discovery (`HomepageDiscoveryEngine.ts`)**
   - Iterates per-source in isolation so one failing publisher never halts others.
   - Extracts links, classifies URLs (`article`, `navigation`, `category`, `tag`, `advertisement`, `unknown`), tracks `first_discovered_at` / `last_discovered_at` in `discovered_urls`, detects updates into `article_versions`, and skips paywalls/login walls cleanly.
   - Configured outlets: **Prothom Alo**, **Jugantor**, **The Daily Ittefaq**, **Kaler Kantho**, **Bangladesh Pratidin**, and **Naya Diganta**.

2. **Engine Two — Search-to-Scrape (`SearchToScrapeEngine.ts`)**
   - Normalizes Bangla/English multi-queries, computes `query_fingerprint`, avoids repeating completed per-source searches, handles pagination, and evaluates hit relevance.
   - Reports source search capabilities honestly: `html_search` (Prothom Alo, Jugantor, Ittefaq), `rss_feed` fallback (Kaler Kantho), `sitemap_filter` fallback (Bangladesh Pratidin), and explicit `unsupported` reporting (Naya Diganta).

3. **Engine Three — Context-Aware Recursive Discovery (`ContextDiscoveryEngine.ts` + `KeywordExpansionEngine.ts`)**
   - Consumes Story Intelligence context (`entities`, `eventSignature`, `claims`, `storyId`, `title`, `lead`).
   - Generates 5 query types (`entity`, `event`, `claim`, `context`, `language_variant`) with supporting evidence and confidence/priority scores.
   - Reuses **Engine Two** (`SearchToScrapeEngine`) for search execution rather than duplicating search adapters.
   - Evaluates novelty (`newEntities`, `newClaims`, `newPhase`) and enforces `maxDepth`, `maxQueryBudget`, `maxPerSourceSearches`, `noveltyThreshold`, and `queryFingerprint` deduplication to prevent uncontrolled loops.

## 3. Running & Testing

- Start dev/full-stack server on port `3000`: `npm run dev`
- Run automated tests: `npm test`
- Type-check: `npm run lint`
- Production build: `npm run build`
