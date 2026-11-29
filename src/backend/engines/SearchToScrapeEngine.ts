import crypto from 'node:crypto';
import type {
  DiscoveryRunRecord,
  IngestionResult,
  SearchExecutionPerSource,
  SearchQueryRecord,
  SearchQueryResultRecord,
} from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';
import { AdapterRegistry } from '../adapters/SourceAdapter.ts';
import { IngestionPipeline } from '../pipeline/IngestionPipeline.ts';
import { DiscoveryQueue } from '../queue/DiscoveryQueue.ts';
import { FetchMode, ResourceFetcher } from '../compliance/ResourceFetcher.ts';
import {
  computeQueryFingerprint,
  detectLanguage,
  normalizeBanglaUnicode,
  normalizeQueryText,
  toAsciiNumerals,
} from '../pipeline/TextNormalizer.ts';
import {
  computePercentile,
  createEmptyRunMetrics,
  validateExtractedArticleImages,
} from './HomepageDiscoveryEngine.ts';

export interface SearchDispatchInput {
  queries: Array<{
    queryText: string;
    parentArticleId?: string | null;
    parentStoryId?: string | null;
    contextQueryId?: string | null;
    engine?: 'search_discovery' | 'context_discovery';
    depth?: number;
    contextGenerationVersion?: string | null;
  }>;
  sourceIds?: string[];
  mode?: FetchMode;
  maxPagesPerSource?: number;
  relevanceThreshold?: number;
  forceRefresh?: boolean;
  validateImages?: boolean;
  useGemini?: boolean;
  runId?: string;
  concurrency?: number;
}

export interface SearchQueryExecutionSummary {
  searchQuery: SearchQueryRecord;
  perSource: SearchExecutionPerSource[];
  results: SearchQueryResultRecord[];
  ingestions: IngestionResult[];
}

export interface SearchToScrapeRunResult {
  run: DiscoveryRunRecord;
  executions: SearchQueryExecutionSummary[];
}

export class SearchToScrapeEngine {
  constructor(
    private readonly store: DiscoveryStore,
    private readonly adapters: AdapterRegistry,
    private readonly fetcher: ResourceFetcher,
    private readonly ingestion: IngestionPipeline,
    private readonly queue: DiscoveryQueue,
  ) {}

  evaluateRelevance(query: string, hitTitle: string, hitSnippet: string): {
    score: number;
    reason: string;
  } {
    const normQuery = toAsciiNumerals(normalizeQueryText(query)).toLowerCase();
    const normTitle = toAsciiNumerals(normalizeBanglaUnicode(hitTitle)).toLowerCase();
    const normSnippet = toAsciiNumerals(normalizeBanglaUnicode(hitSnippet)).toLowerCase();

    const queryTokens = normQuery.split(/\s+/).filter((t) => t.length >= 2);
    if (queryTokens.length === 0) {
      return { score: 0, reason: 'Empty normalized query' };
    }

    let titleHits = 0;
    let snippetHits = 0;
    for (const tok of queryTokens) {
      if (normTitle.includes(tok)) titleHits += 1;
      else if (normSnippet.includes(tok)) snippetHits += 1;
    }

    const weightedScore = (titleHits * 1.0 + snippetHits * 0.6) / queryTokens.length;
    const score = Math.min(1, Math.round(weightedScore * 100) / 100);

    return {
      score,
      reason: `Matched ${titleHits}/${queryTokens.length} tokens in headline and ${snippetHits} in snippet`,
    };
  }

  async run(input: SearchDispatchInput): Promise<SearchToScrapeRunResult> {
    const mode: FetchMode = input.mode ?? 'fixture';
    const maxPages = input.maxPagesPerSource ?? 1;
    const relevanceThreshold = input.relevanceThreshold ?? 0.25;
    const forceRefresh = input.forceRefresh ?? false;
    const validateImages = input.validateImages ?? true;
    const ownRun = !input.runId || !this.queue.getRunSignal(input.runId);
    const runId = input.runId ?? crypto.randomUUID();
    const startMs = Date.now();
    const signal = ownRun ? this.queue.initRunControl(runId) : this.queue.getRunSignal(runId);

    const existingRun = this.store.getRunById(runId);
    const run =
      existingRun ??
      this.store.createRun({
        id: runId,
        engine: 'search_discovery',
        status: 'running',
        triggerType: 'manual',
        configSnapshot: {
          mode,
          queryCount: input.queries.length,
          relevanceThreshold,
          forceRefresh,
          validateImages,
        },
        currentOperation: 'Preparing search queries',
        currentUrl: null,
        currentSourceId: null,
        metrics: createEmptyRunMetrics(),
        errorSummary: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      });

    const targetSources = this.store.getSources().filter((entry) => {
      if (input.sourceIds && input.sourceIds.length > 0) {
        return input.sourceIds.includes(entry.source.id);
      }
      return entry.config.enabled;
    });

    const executions: SearchQueryExecutionSummary[] = [];
    const relevanceScores: number[] = [];
    const latencies: number[] = [];
    const sourceConcurrency = Math.max(1, Math.min(input.concurrency ?? 6, 12));
    let stoppedByUser = false;

    try {
      for (const qItem of input.queries) {
        await this.queue.checkpointRun(runId);

        const normalizedQuery = normalizeQueryText(qItem.queryText);
        if (!normalizedQuery) continue;

        const queryFingerprint = computeQueryFingerprint(normalizedQuery);
        const existingQuery = this.store.findSearchQueryByFingerprint(queryFingerprint);
        const alreadyExecutedSourceIds = new Set(
          existingQuery && !forceRefresh
            ? existingQuery.executedSources
                .filter((s) => s.status === 'success' || s.status === 'unsupported')
                .map((s) => s.sourceId)
            : [],
        );

        const searchQueryRecord: SearchQueryRecord =
          existingQuery && !forceRefresh
            ? existingQuery
            : this.store.saveSearchQuery({
                id: crypto.randomUUID(),
                queryFingerprint,
                rawQuery: qItem.queryText,
                normalizedQuery,
                language: detectLanguage(normalizedQuery),
                engine: qItem.engine ?? 'search_discovery',
                parentArticleId: qItem.parentArticleId ?? null,
                parentStoryId: qItem.parentStoryId ?? null,
                contextQueryId: qItem.contextQueryId ?? null,
                executedSources: [],
                createdAt: new Date().toISOString(),
              });

        this.store.updateRun(runId, {
          currentOperation: `Searching "${normalizedQuery}" across ${targetSources.length} source(s)`,
          currentUrl: null,
          currentSourceId: null,
          metrics: run.metrics,
        });

        const queryResults: SearchQueryResultRecord[] = [];
        const queryIngestions: IngestionResult[] = [];

        const perSourceSummaries = await this.queue.runBoundedPool(
          targetSources,
          sourceConcurrency,
          async ({ source, config }): Promise<SearchExecutionPerSource> => {
            await this.queue.checkpointRun(runId);

            if (alreadyExecutedSourceIds.has(source.id)) {
              return {
                sourceId: source.id,
                sourceName: source.name,
                methodUsed:
                  config.searchCapabilities.searchMethod === 'none'
                    ? 'unsupported'
                    : (config.searchCapabilities.searchMethod as SearchExecutionPerSource['methodUsed']) ??
                      'html_search',
                status: 'skipped_duplicate',
                reason: 'Identical normalized query already executed against this source.',
                resultsFound: 0,
                acceptedResults: 0,
                latencyMs: 0,
              };
            }

            const adapter = this.adapters.getBySourceId(source.id);
            if (!adapter) {
              return {
                sourceId: source.id,
                sourceName: source.name,
                methodUsed: 'unsupported',
                status: 'failed',
                reason: `Missing adapter for ${source.name}`,
                resultsFound: 0,
                acceptedResults: 0,
                latencyMs: 0,
              };
            }

            const sourceStart = Date.now();
            const allHits: Array<{
              url: string;
              canonicalUrl: string;
              title: string;
              snippet: string;
              publishedAt: string | null;
              rank: number;
            }> = [];
            let lastMethod: SearchExecutionPerSource['methodUsed'] = 'unsupported';
            let sourceStatus: SearchExecutionPerSource['status'] = 'success';
            let sourceReason = '';

            const pagesToFetch = Math.min(
              maxPages,
              Math.max(1, config.searchCapabilities.maxPages || 1),
            );

            for (let page = 1; page <= pagesToFetch; page++) {
              await this.queue.checkpointRun(runId);
              const searchOutcome = await this.queue.executeTracked(
                {
                  runId,
                  jobType: 'search_execution',
                  idempotencyKey: `search:${runId}:${searchQueryRecord.id}:${source.id}:p${page}`,
                  sourceId: source.id,
                  payload: { query: normalizedQuery, page, mode },
                },
                () =>
                  adapter.executeSearch(normalizedQuery, page, (url, cfg) =>
                    this.fetcher.fetch(url, cfg, mode, { signal }),
                  ),
              );

              lastMethod = searchOutcome.methodUsed;
              sourceReason = searchOutcome.reason;

              if (!searchOutcome.supported) {
                sourceStatus = 'unsupported';
                break;
              }
              if (searchOutcome.status === 'failed') {
                sourceStatus = 'failed';
                run.metrics.failedRequests += 1;
                break;
              }

              allHits.push(...searchOutcome.hits);
              if (
                searchOutcome.hits.length === 0 ||
                config.searchCapabilities.searchMethod !== 'html_search'
              ) {
                break;
              }
            }

            let acceptedCount = 0;
            if (sourceStatus === 'success') {
              run.metrics.queriesExecuted += 1;

              for (const hit of allHits) {
                await this.queue.checkpointRun(runId);
                run.metrics.discoveredUrls += 1;
                const { record: urlRecord } = this.store.upsertDiscoveredUrl({
                  canonicalUrl: hit.canonicalUrl,
                  rawUrl: hit.url,
                  sourceId: source.id,
                  urlClassification: 'article',
                });

                const evaluation = this.evaluateRelevance(
                  normalizedQuery,
                  hit.title,
                  hit.snippet,
                );
                relevanceScores.push(evaluation.score);
                const accepted = evaluation.score >= relevanceThreshold;

                const resultRow: SearchQueryResultRecord = {
                  id: crypto.randomUUID(),
                  searchQueryId: searchQueryRecord.id,
                  sourceId: source.id,
                  discoveredUrlId: urlRecord.id,
                  url: hit.canonicalUrl,
                  title: hit.title,
                  rankInResults: hit.rank,
                  snippet: hit.snippet,
                  relevanceScore: evaluation.score,
                  evaluationReason: evaluation.reason,
                  accepted,
                  fetchStatus: accepted ? 'pending' : 'skipped_threshold',
                  extractionStatus: null,
                  imageExtractionStatus: null,
                  dedupOutcome: null,
                  articleId: null,
                  discoveredAt: new Date().toISOString(),
                };
                queryResults.push(resultRow);

                if (!accepted) continue;
                acceptedCount += 1;
                run.metrics.classifiedArticles += 1;

                this.store.updateRun(runId, {
                  currentOperation: `Fetching search hit from ${source.name}`,
                  currentUrl: hit.canonicalUrl,
                  currentSourceId: source.id,
                  metrics: run.metrics,
                });

                const fetchStart = Date.now();
                const articleRes = await this.queue.executeTracked(
                  {
                    runId,
                    jobType: 'article_fetch',
                    idempotencyKey: `search_fetch:${runId}:${urlRecord.id}`,
                    sourceId: source.id,
                    payload: { url: hit.canonicalUrl, mode },
                  },
                  () =>
                    this.fetcher.fetch(hit.canonicalUrl, config, mode, {
                      etag: urlRecord.etag,
                      lastModified: urlRecord.lastModified,
                      signal,
                    }),
                );
                latencies.push(Date.now() - fetchStart);

                if (articleRes.notModified) {
                  run.metrics.cacheHits304 += 1;
                  resultRow.fetchStatus = 'fetched';
                  resultRow.articleId = urlRecord.articleId;
                  continue;
                }

                if (!articleRes.ok) {
                  const status: SearchQueryResultRecord['fetchStatus'] = articleRes.restrictedAccess
                    ? 'paywall_skipped'
                    : articleRes.blockedByRobots
                      ? 'blocked_robots'
                      : 'failed';
                  if (status === 'failed') run.metrics.failedRequests += 1;
                  resultRow.fetchStatus = status;
                  this.store.updateDiscoveredUrl(urlRecord.id, {
                    fetchStatus: status,
                    httpStatus: articleRes.status,
                    lastError: articleRes.error ?? 'Fetch failed',
                  });
                  this.store.appendLog({
                    level: 'warn',
                    runId,
                    engine: qItem.engine ?? 'search_discovery',
                    sourceId: source.id,
                    stage: 'search_article_fetch',
                    url: hit.canonicalUrl,
                    message: articleRes.error ?? `HTTP ${articleRes.status}`,
                    errorCode: `HTTP_${articleRes.status}`,
                  });
                  continue;
                }

                resultRow.fetchStatus = 'fetched';
                run.metrics.fetchedArticles += 1;
                this.store.updateDiscoveredUrl(urlRecord.id, {
                  httpStatus: articleRes.status,
                  etag: articleRes.etag ?? null,
                  lastModified: articleRes.lastModified ?? null,
                  lastError: null,
                });

                let rawArticle = adapter.extractArticle(articleRes.body, hit.canonicalUrl);
                if (!rawArticle.title || !rawArticle.body) {
                  run.metrics.extractionFailures += 1;
                  resultRow.extractionStatus = 'failed';
                  continue;
                }

                if (validateImages) {
                  rawArticle = await validateExtractedArticleImages(
                    rawArticle,
                    source,
                    config,
                    this.fetcher,
                    mode,
                  );
                }

                const ingestionEngine = qItem.engine ?? 'search_discovery';
                const ing = await this.ingestion.ingest(
                  rawArticle,
                  {
                    engine: ingestionEngine,
                    discoveredUrlId: urlRecord.id,
                    sourceId: source.id,
                    runId,
                    parentArticleId: qItem.parentArticleId ?? null,
                    parentStoryId: qItem.parentStoryId ?? null,
                    searchQueryId: searchQueryRecord.id,
                    contextQueryId: qItem.contextQueryId ?? null,
                    discoveryDepth: qItem.depth ?? 0,
                    contextGenerationVersion: qItem.contextGenerationVersion ?? null,
                    relevanceScore: evaluation.score,
                    explanation:
                      ingestionEngine === 'context_discovery'
                        ? `Discovered via Engine 3 context query "${normalizedQuery}" on ${source.name} (relevance ${evaluation.score})`
                        : `Discovered via Engine 2 search query "${normalizedQuery}" on ${source.name} (rank #${hit.rank}, relevance ${evaluation.score})`,
                  },
                  { useGemini: input.useGemini },
                );

                queryIngestions.push(ing);
                resultRow.dedupOutcome = ing.status;
                resultRow.articleId = ing.article?.id ?? null;
                resultRow.extractionStatus =
                  ing.article?.extractionStatus ?? rawArticle.extractionStatus ?? null;
                resultRow.imageExtractionStatus =
                  ing.article?.imageExtractionStatus ?? rawArticle.imageExtractionStatus ?? null;

                if (rawArticle.mainImageUrl) {
                  run.metrics.imagesExtracted += 1;
                } else {
                  run.metrics.missingImages += 1;
                }
                if (ing.article?.contentCompleteness === 'complete') {
                  run.metrics.completeExtractions += 1;
                } else if (ing.article?.contentCompleteness === 'partial') {
                  run.metrics.partialExtractions += 1;
                }

                if (ing.status === 'created' || ing.status === 'duplicate_near') {
                  run.metrics.validArticles += 1;
                } else if (ing.status === 'updated') {
                  run.metrics.validArticles += 1;
                  run.metrics.updatedArticles += 1;
                } else if (ing.status === 'duplicate_exact') {
                  run.metrics.duplicateDiscoveries += 1;
                }
              }
            }

            const latencyMs = Date.now() - sourceStart;
            latencies.push(latencyMs);

            this.store.recordStageEvent({
              runId,
              engine: qItem.engine ?? 'search_discovery',
              sourceId: source.id,
              stageName: 'search_source_execution',
              status: sourceStatus === 'failed' ? 'failed' : sourceStatus === 'unsupported' ? 'skipped' : 'completed',
              durationMs: latencyMs,
              itemsIn: 1,
              itemsOut: acceptedCount,
              detail: {
                query: normalizedQuery,
                methodUsed: lastMethod,
                resultsFound: allHits.length,
                acceptedResults: acceptedCount,
              },
            });

            return {
              sourceId: source.id,
              sourceName: source.name,
              methodUsed: lastMethod,
              status: sourceStatus,
              reason: sourceReason,
              resultsFound: allHits.length,
              acceptedResults: acceptedCount,
              latencyMs,
            };
          },
          runId,
        );

        const mergedExecutedSources = [
          ...searchQueryRecord.executedSources.filter(
            (prev) => !perSourceSummaries.some((curr) => curr.sourceId === prev.sourceId),
          ),
          ...perSourceSummaries,
        ];
        this.store.updateSearchQuery(searchQueryRecord.id, {
          executedSources: mergedExecutedSources,
        });
        this.store.saveSearchResults(queryResults);

        executions.push({
          searchQuery: {
            ...searchQueryRecord,
            executedSources: mergedExecutedSources,
          },
          perSource: perSourceSummaries,
          results: queryResults,
          ingestions: queryIngestions,
        });
      }
    } catch (err) {
      if (this.queue.isRunStopped(runId)) {
        stoppedByUser = true;
      } else {
        throw err;
      }
    } finally {
      if (ownRun) {
        this.queue.cleanupRunControl(runId);
      }
    }

    if (ownRun) {
      const sortedLatencies = [...latencies].sort((a, b) => a - b);
      run.metrics.avgRelevanceScore =
        relevanceScores.length > 0
          ? Math.round((relevanceScores.reduce((a, b) => a + b, 0) / relevanceScores.length) * 100) /
            100
          : 0;
      run.metrics.averageLatencyMs =
        latencies.length > 0
          ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
          : Date.now() - startMs;
      run.metrics.p50LatencyMs = computePercentile(sortedLatencies, 50);
      run.metrics.p95LatencyMs = computePercentile(sortedLatencies, 95);
      run.metrics.p99LatencyMs = computePercentile(sortedLatencies, 99);

      const hasFailure = executions.some((e) =>
        e.perSource.some((s) => s.status === 'failed'),
      );
      const finalStatus = stoppedByUser ? 'stopped' : hasFailure ? 'partial' : 'completed';

      this.store.updateRun(runId, {
        status: finalStatus,
        currentOperation: stoppedByUser ? 'Stopped by user' : `Search finished (${finalStatus})`,
        currentUrl: null,
        currentSourceId: null,
        metrics: run.metrics,
        finishedAt: new Date().toISOString(),
      });

      this.store.appendLog({
        level: hasFailure ? 'warn' : 'info',
        runId,
        engine: 'search_discovery',
        stage: 'complete',
        message: `Search-to-Scrape finished (${finalStatus}): ${run.metrics.queriesExecuted} source query executions, ${run.metrics.validArticles} articles ingested.`,
      });
    }

    return {
      run: this.store.getRunById(runId) ?? run,
      executions,
    };
  }
}
