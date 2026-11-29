import { DiscoveryStore } from './storage/DiscoveryStore.ts';
import { AdapterRegistry } from './adapters/SourceAdapter.ts';
import { PolitenessGuard } from './compliance/PolitenessGuard.ts';
import { ResourceFetcher } from './compliance/ResourceFetcher.ts';
import { StoryIntelligenceBridge } from './integration/StoryIntelligenceBridge.ts';
import { IngestionPipeline } from './pipeline/IngestionPipeline.ts';
import { DiscoveryQueue } from './queue/DiscoveryQueue.ts';
import {
  HomepageDiscoveryEngine,
  computePercentile,
} from './engines/HomepageDiscoveryEngine.ts';
import { SearchToScrapeEngine } from './engines/SearchToScrapeEngine.ts';
import { ContextDiscoveryEngine } from './engines/ContextDiscoveryEngine.ts';
import type { DiscoveryEngineType, DiscoveryRunRecord } from './types.ts';

export class DiscoverySystem {
  public readonly store: DiscoveryStore;
  public readonly adapters: AdapterRegistry;
  public readonly guard: PolitenessGuard;
  public readonly fetcher: ResourceFetcher;
  public readonly intelligenceBridge: StoryIntelligenceBridge;
  public readonly ingestion: IngestionPipeline;
  public readonly queue: DiscoveryQueue;
  public readonly engineOne: HomepageDiscoveryEngine;
  public readonly engineTwo: SearchToScrapeEngine;
  public readonly engineThree: ContextDiscoveryEngine;

  constructor(storagePath?: string | null) {
    this.store = new DiscoveryStore(storagePath);
    this.adapters = new AdapterRegistry();
    this.guard = new PolitenessGuard();
    this.fetcher = new ResourceFetcher(this.store, this.guard);
    this.intelligenceBridge = new StoryIntelligenceBridge(this.store);
    this.ingestion = new IngestionPipeline(this.store, this.intelligenceBridge);
    this.queue = new DiscoveryQueue(this.store);

    for (const { source, config } of this.store.getSources()) {
      this.adapters.register(source, config);
    }

    this.engineOne = new HomepageDiscoveryEngine(
      this.store,
      this.adapters,
      this.fetcher,
      this.ingestion,
      this.queue,
    );
    this.engineTwo = new SearchToScrapeEngine(
      this.store,
      this.adapters,
      this.fetcher,
      this.ingestion,
      this.queue,
    );
    this.engineThree = new ContextDiscoveryEngine(
      this.store,
      this.intelligenceBridge,
      this.ingestion,
      this.engineTwo,
      this.queue,
    );
  }

  private getEngineStatus(
    runs: DiscoveryRunRecord[],
    engine: DiscoveryEngineType,
  ): {
    status: string;
    activeRunId: string | null;
    lastRunAt: string | null;
    lastRunStatus: string | null;
  } {
    const engineRuns = runs.filter((r) => r.engine === engine);
    const active = engineRuns.find(
      (r) => r.status === 'running' || r.status === 'paused' || r.status === 'stopping',
    );
    const latest = active ?? engineRuns[0] ?? null;
    return {
      status: active ? active.status : latest ? 'idle' : 'ready',
      activeRunId: active?.id ?? null,
      lastRunAt: latest?.finishedAt ?? latest?.startedAt ?? null,
      lastRunStatus: latest?.status ?? null,
    };
  }

  getOverview() {
    const sources = this.store.getSources();
    const urls = this.store.getDiscoveredUrls();
    const articles = this.store.getArticles();
    const provenance = this.store.getAllProvenance();
    const runs = this.store.getRuns();
    const sessions = this.store.getContextSessions();
    const searchQueries = this.store.getSearchQueries();
    const queueStats = this.queue.getStats();

    const completeArticles = articles.filter((a) => a.contentCompleteness === 'complete').length;
    const partialArticles = articles.filter((a) => a.contentCompleteness === 'partial').length;
    const failedExtractions =
      urls.filter((u) => u.fetchStatus === 'failed').length +
      runs.reduce((sum, r) => sum + (r.metrics.extractionFailures || 0), 0);
    const missingImageUrls = articles.filter(
      (a) => !a.mainImageUrl || a.imageExtractionStatus !== 'extracted',
    ).length;
    const imagesExtracted = articles.filter((a) => Boolean(a.mainImageUrl)).length;
    const duplicateArticles = runs.reduce(
      (sum, r) => sum + (r.metrics.duplicateDiscoveries || 0),
      0,
    );

    const byEngine = {
      homepage_discovery: provenance.filter((p) => p.engine === 'homepage_discovery').length,
      search_discovery: provenance.filter((p) => p.engine === 'search_discovery').length,
      context_discovery: provenance.filter((p) => p.engine === 'context_discovery').length,
    };

    const engineStatuses = {
      homepage_discovery: this.getEngineStatus(runs, 'homepage_discovery'),
      search_discovery: this.getEngineStatus(runs, 'search_discovery'),
      context_discovery: this.getEngineStatus(runs, 'context_discovery'),
    };

    return {
      counts: {
        sourcesConfigured: sources.length,
        sourcesEnabled: sources.filter((s) => s.config.enabled).length,
        sourcesHealthy: sources.filter((s) => s.config.healthStatus === 'healthy').length,
        sourcesDegraded: sources.filter((s) => s.config.healthStatus === 'degraded').length,
        sourcesFailing: sources.filter((s) => s.config.healthStatus === 'failing').length,
        sourcesPaused: sources.filter((s) => s.config.healthStatus === 'paused').length,
        discoveredUrls: urls.length,
        canonicalArticles: articles.length,
        completeArticles,
        partialArticles,
        successfulExtractions: articles.length,
        failedExtractions,
        imagesExtracted,
        missingImageUrls,
        duplicateArticles,
        provenanceRecords: provenance.length,
        searchQueriesExecuted: searchQueries.length,
        contextSessions: sessions.length,
        geminiEnabled: this.intelligenceBridge.hasGeminiConfigured(),
        postgresConnected: Boolean(this.store.postgres),
      },
      engineStatuses,
      byEngine,
      queueStats,
      activeRuns: runs.filter(
        (r) => r.status === 'running' || r.status === 'paused' || r.status === 'stopping',
      ),
      recentRuns: runs.slice(0, 15),
    };
  }

  getMetrics() {
    const runs = this.store.getRuns();
    const articles = this.store.getArticles();
    const urls = this.store.getDiscoveredUrls();
    const logs = this.store.queryLogs({ limit: 500 });
    const runLatencies = runs
      .map((r) => r.metrics.averageLatencyMs)
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);

    const imageProbes = articles.map((a) => a.imageValidationStatus);
    const cacheHits304 = runs.reduce((acc, r) => acc + (r.metrics.cacheHits304 || 0), 0);

    return {
      generatedAt: new Date().toISOString(),
      processMemoryRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((process.memoryUsage().heapUsed / (1024 * 1024)) * 10) / 10,
      runs: {
        total: runs.length,
        active: runs.filter((r) => r.status === 'running' || r.status === 'paused').length,
        completed: runs.filter((r) => r.status === 'completed').length,
        partial: runs.filter((r) => r.status === 'partial').length,
        stopped: runs.filter((r) => r.status === 'stopped').length,
        failed: runs.filter((r) => r.status === 'failed').length,
      },
      latencyMs: {
        p50: computePercentile(runLatencies, 50),
        p95: computePercentile(runLatencies, 95),
        p99: computePercentile(runLatencies, 99),
      },
      cache: {
        conditional304Hits: cacheHits304,
        etagsStored: urls.filter((u) => Boolean(u.etag)).length,
      },
      extraction: {
        totalArticles: articles.length,
        complete: articles.filter((a) => a.contentCompleteness === 'complete').length,
        partial: articles.filter((a) => a.contentCompleteness === 'partial').length,
        metadataOnly: articles.filter((a) => a.contentCompleteness === 'metadata_only').length,
        withMainImage: articles.filter((a) => Boolean(a.mainImageUrl)).length,
        missingMainImage: articles.filter((a) => !a.mainImageUrl).length,
        imageValidationValid: imageProbes.filter((s) => s === 'valid').length,
        imageValidationUnreachable: imageProbes.filter((s) => s === 'unreachable').length,
      },
      logs: {
        totalBuffered: logs.length,
        errors: logs.filter((l) => l.level === 'error').length,
        warnings: logs.filter((l) => l.level === 'warn').length,
      },
      queue: this.queue.getStats(),
    };
  }

  explainArticle(articleId: string) {
    const article = this.store.getArticleById(articleId);
    if (!article) return null;
    const source = this.store.getSourceById(article.sourceId);
    const provenance = this.store.getProvenanceByArticle(articleId);
    const versions = this.store.getArticleVersions(articleId);
    const storyIntelligence = this.store.getStoryIntelligence(articleId);

    const enrichedProvenance = provenance.map((p) => {
      const parentArticle = p.parentArticleId
        ? this.store.getArticleById(p.parentArticleId)
        : null;
      const searchQuery = p.searchQueryId
        ? this.store.findSearchQueryById(p.searchQueryId)
        : null;
      const contextQuery = p.contextQueryId
        ? this.store.getContextQueryById(p.contextQueryId)
        : null;
      return {
        ...p,
        parentArticleTitle: parentArticle?.title ?? null,
        searchQueryText: searchQuery?.normalizedQuery ?? null,
        contextQueryCandidate: contextQuery,
      };
    });

    return {
      article,
      source: source?.source ?? null,
      sourceConfig: source?.config ?? null,
      versions,
      storyIntelligence,
      provenance: enrichedProvenance,
    };
  }

  getIntegrationReport() {
    return {
      architectureVersion: 'dekhi Story Intelligence Engine v2 + Discovery Subsystem v2',
      strictBoundaries: [
        {
          area: 'Canonical Article Storage',
          status: 'aligned',
          detail:
            'Uses single canonical articles + article_versions schema extended via article_extractions, article_images, run_stage_events, and execution_logs; zero duplicate articles tables.',
        },
        {
          area: 'Three Independent Discovery Engines',
          status: 'aligned',
          detail:
            'Engine 1 (Homepage), Engine 2 (Search-to-Scrape), and Engine 3 (Context-Aware Recursive) operate independently and converge exclusively into IngestionPipeline.',
        },
        {
          area: 'Story Matching & Relations Delegation',
          status: 'aligned',
          detail:
            'Crawlers never compute cluster merges or relation types directly; StoryIntelligenceBridge assigns SAME_EVENT, UPDATE_OF, CORRECTION, REACTION_TO, FOLLOW_UP, BACKGROUND, RELATED_TOPIC.',
        },
        {
          area: 'Syndication & Independence Groups',
          status: 'aligned',
          detail:
            'Detects wire-agency markers (বাসস/BSS, UNB, Reuters, AFP, AP) and 4-band SimHash LSH near-duplicates while preserving separate publisher records under shared independence_group_id.',
        },
        {
          area: 'Full Extraction & Image URL Intelligence',
          status: 'aligned',
          detail:
            'Extracts ordered ContentBlocks without snippet truncation, resolves og:image/twitter:image/JSON-LD/srcset/lazy-load attributes, separates mainImageUrl vs bodyImages, filters logos/ads/avatars, and validates image URLs honestly.',
        },
        {
          area: 'Compliance & SSRF Hardening',
          status: 'aligned',
          detail:
            'Enforces public DNS IP verification, redirect hop re-validation, robots.txt parsing, event-driven Crawl-delay/Retry-After politeness, streaming byte caps, and retention policies.',
        },
      ],
      milestones: [
        { id: 'M1', name: 'Shared Source Registry, Provenance & URL Registry (50 Outlets)', state: 'implemented' },
        { id: 'M2', name: 'Homepage Discovery Engine + Rejection Reason Audit', state: 'implemented' },
        { id: 'M3', name: 'Search-to-Scrape Engine + Honest Capability Fallbacks', state: 'implemented' },
        { id: 'M4', name: 'Context Analyzer & Keyword Expansion', state: 'implemented' },
        { id: 'M5', name: 'Full ContentBlock Extraction & Image URL Intelligence', state: 'implemented' },
        { id: 'M6', name: 'Controlled Recursive Discovery, Budgets & Parent-Child Tree', state: 'implemented' },
        { id: 'M7', name: 'SSE Live Telemetry, Pause/Resume/Stop & Timeline/Logs', state: 'implemented' },
        { id: 'M8', name: 'Automated Tests (18 Acceptance Criteria) & Benchmark Harness', state: 'implemented' },
      ],
    };
  }

  async close(): Promise<void> {
    this.queue.shutdown();
    await this.store.flush();
    await this.fetcher.close();
    if (this.store.postgres) {
      await this.store.postgres.close();
    }
  }
}
