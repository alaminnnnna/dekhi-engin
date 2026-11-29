import crypto from 'node:crypto';
import type {
  ArticleExtractionStatus,
  DiscoveryRunMetrics,
  DiscoveryRunRecord,
  FetchStatus,
  ImageExtractionStatus,
  IngestionResult,
  RawArticle,
  SourceRecord,
  DiscoverySourceConfig,
  UrlClassification,
} from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';
import { AdapterRegistry } from '../adapters/SourceAdapter.ts';
import { IngestionPipeline } from '../pipeline/IngestionPipeline.ts';
import { DiscoveryQueue } from '../queue/DiscoveryQueue.ts';
import { FetchMode, ResourceFetcher } from '../compliance/ResourceFetcher.ts';

export interface HomepageDiscoveryOptions {
  sourceIds?: string[];
  mode?: FetchMode;
  revisitExisting?: boolean;
  useGemini?: boolean;
  validateImages?: boolean;
  triggerType?: 'manual' | 'scheduled';
  runId?: string;
  concurrency?: number;
}

export interface HomepageDiscoveredUrlDetail {
  url: string;
  anchorText: string;
  classification: UrlClassification;
  rejectionReason: string | null;
  fetchStatus: FetchStatus | 'skipped_not_article' | 'cached_304' | 'skipped_existing';
  httpStatus: number | null;
  extractionStatus: ArticleExtractionStatus | null;
  imageExtractionStatus: ImageExtractionStatus | null;
  mainImageUrl: string | null;
  ingestionStatus: IngestionResult['status'] | null;
  articleId: string | null;
  title: string | null;
  error: string | null;
}

export interface HomepageSourceSummary {
  sourceId: string;
  sourceName: string;
  homepageUrl: string;
  adapterKey: string;
  adapterVersion: string;
  status: 'completed' | 'failed' | 'skipped_disabled' | 'stopped';
  homepageHttpStatus: number | null;
  cacheHit304: boolean;
  linksDiscovered: number;
  classificationBreakdown: Record<UrlClassification, number>;
  articlesFetched: number;
  articlesCreated: number;
  articlesUpdated: number;
  duplicatesSkipped: number;
  paywallSkipped: number;
  imagesExtracted: number;
  imagesMissing: number;
  discoveredUrlsDetail: HomepageDiscoveredUrlDetail[];
  rejectedUrls: HomepageDiscoveredUrlDetail[];
  errors: string[];
  durationMs: number;
}

export interface HomepageRunResult {
  run: DiscoveryRunRecord;
  sources: HomepageSourceSummary[];
  ingestions: IngestionResult[];
}

export function computePercentile(sortedValues: number[], percentile: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1),
  );
  return Math.round(sortedValues[idx]);
}

export function createEmptyRunMetrics(): DiscoveryRunMetrics {
  return {
    discoveredUrls: 0,
    classifiedArticles: 0,
    fetchedArticles: 0,
    validArticles: 0,
    duplicateDiscoveries: 0,
    updatedArticles: 0,
    failedRequests: 0,
    extractionFailures: 0,
    completeExtractions: 0,
    partialExtractions: 0,
    imagesExtracted: 0,
    missingImages: 0,
    cacheHits304: 0,
    queriesExecuted: 0,
    avgRelevanceScore: 0,
    contextExpansions: 0,
    newInformationYield: 0,
    maxDepthReached: 0,
    averageLatencyMs: 0,
    p50LatencyMs: 0,
    p95LatencyMs: 0,
    p99LatencyMs: 0,
  };
}

export async function validateExtractedArticleImages(
  raw: RawArticle,
  source: SourceRecord,
  config: DiscoverySourceConfig,
  fetcher: ResourceFetcher,
  mode: FetchMode,
): Promise<RawArticle> {
  if (!raw.mainImageUrl && (!raw.bodyImages || raw.bodyImages.length === 0)) {
    return raw;
  }

  let mainValidationStatus = raw.imageValidationStatus ?? 'not_applicable';
  let mainValidationError: string | null = null;

  if (raw.mainImageUrl) {
    const probe = await fetcher.validateImageUrl(raw.mainImageUrl, source, config, mode);
    mainValidationStatus = probe.status;
    mainValidationError = probe.error;
  }

  const validatedBodyImages = raw.bodyImages
    ? await Promise.all(
        raw.bodyImages.slice(0, 6).map(async (img) => {
          const probe = await fetcher.validateImageUrl(img.url, source, config, mode);
          return {
            ...img,
            validationStatus: probe.status,
            validationError: probe.error,
          };
        }),
      )
    : [];

  const remaining = raw.bodyImages ? raw.bodyImages.slice(6) : [];

  return {
    ...raw,
    imageValidationStatus: mainValidationStatus,
    imageValidationError: mainValidationError,
    bodyImages: [...validatedBodyImages, ...remaining],
  };
}

export class HomepageDiscoveryEngine {
  constructor(
    private readonly store: DiscoveryStore,
    private readonly adapters: AdapterRegistry,
    private readonly fetcher: ResourceFetcher,
    private readonly ingestion: IngestionPipeline,
    private readonly queue: DiscoveryQueue,
  ) {}

  async run(options: HomepageDiscoveryOptions = {}): Promise<HomepageRunResult> {
    const mode: FetchMode = options.mode ?? 'fixture';
    const revisitExisting = options.revisitExisting ?? false;
    const validateImages = options.validateImages ?? true;
    const runId = options.runId ?? crypto.randomUUID();
    const startMs = Date.now();
    const signal = this.queue.initRunControl(runId);

    const metrics = createEmptyRunMetrics();
    const existingRun = this.store.getRunById(runId);
    const run =
      existingRun ??
      this.store.createRun({
        id: runId,
        engine: 'homepage_discovery',
        status: 'running',
        triggerType: options.triggerType ?? 'manual',
        configSnapshot: {
          mode,
          revisitExisting,
          validateImages,
          sourceIds: options.sourceIds ?? 'all_enabled',
        },
        currentOperation: 'Initializing homepage discovery pool',
        currentUrl: null,
        currentSourceId: null,
        metrics,
        errorSummary: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      });

    const configuredSources = this.store.getSources().filter((entry) => {
      if (options.sourceIds && options.sourceIds.length > 0) {
        return options.sourceIds.includes(entry.source.id);
      }
      return entry.config.enabled;
    });

    this.store.appendLog({
      level: 'info',
      runId,
      engine: 'homepage_discovery',
      stage: 'init',
      message: `Starting Engine 1 Homepage Discovery for ${configuredSources.length} source(s) in ${mode} mode.`,
      context: { revisitExisting, validateImages },
    });

    const ingestions: IngestionResult[] = [];
    const latencies: number[] = [];
    const sourceConcurrency = Math.max(1, Math.min(options.concurrency ?? 6, 12));

    let sourceSummaries: HomepageSourceSummary[] = [];
    let stoppedByUser = false;

    try {
      sourceSummaries = await this.queue.runBoundedPool(
        configuredSources,
        sourceConcurrency,
        async ({ source, config }): Promise<HomepageSourceSummary> => {
          const sourceStartMs = Date.now();
          const breakdown: Record<UrlClassification, number> = {
            article: 0,
            navigation: 0,
            category: 0,
            tag: 0,
            advertisement: 0,
            unknown: 0,
          };
          const discoveredUrlsDetail: HomepageDiscoveredUrlDetail[] = [];
          const rejectedUrls: HomepageDiscoveredUrlDetail[] = [];
          const errors: string[] = [];

          if (!config.enabled) {
            return {
              sourceId: source.id,
              sourceName: source.name,
              homepageUrl: config.homepageUrl,
              adapterKey: config.adapterKey,
              adapterVersion: `${config.adapterKey}-v2.0`,
              status: 'skipped_disabled',
              homepageHttpStatus: null,
              cacheHit304: false,
              linksDiscovered: 0,
              classificationBreakdown: breakdown,
              articlesFetched: 0,
              articlesCreated: 0,
              articlesUpdated: 0,
              duplicatesSkipped: 0,
              paywallSkipped: 0,
              imagesExtracted: 0,
              imagesMissing: 0,
              discoveredUrlsDetail,
              rejectedUrls,
              errors,
              durationMs: 0,
            };
          }

          const adapter = this.adapters.getBySourceId(source.id);
          if (!adapter) {
            return {
              sourceId: source.id,
              sourceName: source.name,
              homepageUrl: config.homepageUrl,
              adapterKey: config.adapterKey,
              adapterVersion: 'missing',
              status: 'failed',
              homepageHttpStatus: null,
              cacheHit304: false,
              linksDiscovered: 0,
              classificationBreakdown: breakdown,
              articlesFetched: 0,
              articlesCreated: 0,
              articlesUpdated: 0,
              duplicatesSkipped: 0,
              paywallSkipped: 0,
              imagesExtracted: 0,
              imagesMissing: 0,
              discoveredUrlsDetail,
              rejectedUrls,
              errors: [`No adapter registered for ${config.adapterKey}`],
              durationMs: Date.now() - sourceStartMs,
            };
          }

          const adapterVersion = adapter.getAdapterVersion();
          let articlesFetched = 0;
          let articlesCreated = 0;
          let articlesUpdated = 0;
          let duplicatesSkipped = 0;
          let paywallSkipped = 0;
          let imagesExtracted = 0;
          let imagesMissing = 0;
          let homepageHttpStatus: number | null = null;
          let cacheHit304 = false;

          try {
            await this.queue.checkpointRun(runId);

            this.store.updateRun(runId, {
              currentOperation: `Fetching homepage for ${source.name}`,
              currentUrl: config.homepageUrl,
              currentSourceId: source.id,
              metrics: run.metrics,
            });

            const hpStageStart = Date.now();
            const existingHomepageUrl = this.store.getDiscoveredUrlByCanonical(config.homepageUrl);
            const homepageFetch = await this.queue.executeTracked(
              {
                runId,
                jobType: 'homepage_discovery',
                idempotencyKey: `hp:${runId}:${source.id}`,
                sourceId: source.id,
                payload: { homepageUrl: config.homepageUrl, mode },
              },
              () =>
                this.fetcher.fetch(config.homepageUrl, config, mode, {
                  etag: revisitExisting ? null : existingHomepageUrl?.etag ?? null,
                  lastModified: revisitExisting ? null : existingHomepageUrl?.lastModified ?? null,
                  signal,
                }),
            );
            homepageHttpStatus = homepageFetch.status;

            if (homepageFetch.notModified) {
              cacheHit304 = true;
              run.metrics.cacheHits304 += 1;
              this.store.recordStageEvent({
                runId,
                engine: 'homepage_discovery',
                sourceId: source.id,
                stageName: 'homepage_fetch',
                status: 'skipped',
                durationMs: Date.now() - hpStageStart,
                itemsIn: 1,
                itemsOut: 0,
                detail: { status: 304, reason: 'HTTP 304 Not Modified' },
              });
              return {
                sourceId: source.id,
                sourceName: source.name,
                homepageUrl: config.homepageUrl,
                adapterKey: config.adapterKey,
                adapterVersion,
                status: 'completed',
                homepageHttpStatus: 304,
                cacheHit304: true,
                linksDiscovered: 0,
                classificationBreakdown: breakdown,
                articlesFetched: 0,
                articlesCreated: 0,
                articlesUpdated: 0,
                duplicatesSkipped: 0,
                paywallSkipped: 0,
                imagesExtracted: 0,
                imagesMissing: 0,
                discoveredUrlsDetail,
                rejectedUrls,
                errors,
                durationMs: Date.now() - sourceStartMs,
              };
            }

            if (!homepageFetch.ok) {
              run.metrics.failedRequests += 1;
              const errMsg = homepageFetch.error || `Homepage HTTP ${homepageFetch.status}`;
              errors.push(errMsg);
              const failures = config.consecutiveFailures + 1;
              this.store.updateSourceConfig(source.id, {
                consecutiveFailures: failures,
                healthStatus: failures >= 3 ? 'failing' : 'degraded',
              });
              this.store.recordStageEvent({
                runId,
                engine: 'homepage_discovery',
                sourceId: source.id,
                stageName: 'homepage_fetch',
                status: 'failed',
                durationMs: Date.now() - hpStageStart,
                itemsIn: 1,
                itemsOut: 0,
                detail: { status: homepageFetch.status, error: errMsg },
              });
              this.store.appendLog({
                level: 'error',
                runId,
                engine: 'homepage_discovery',
                sourceId: source.id,
                stage: 'homepage_fetch',
                url: config.homepageUrl,
                message: errMsg,
                errorCode: `HTTP_${homepageFetch.status}`,
              });
              return {
                sourceId: source.id,
                sourceName: source.name,
                homepageUrl: config.homepageUrl,
                adapterKey: config.adapterKey,
                adapterVersion,
                status: 'failed',
                homepageHttpStatus,
                cacheHit304: false,
                linksDiscovered: 0,
                classificationBreakdown: breakdown,
                articlesFetched: 0,
                articlesCreated: 0,
                articlesUpdated: 0,
                duplicatesSkipped: 0,
                paywallSkipped: 0,
                imagesExtracted: 0,
                imagesMissing: 0,
                discoveredUrlsDetail,
                rejectedUrls,
                errors,
                durationMs: Date.now() - sourceStartMs,
              };
            }

            const { record: hpRec } = this.store.upsertDiscoveredUrl({
              canonicalUrl: config.homepageUrl,
              rawUrl: config.homepageUrl,
              sourceId: source.id,
              urlClassification: 'navigation',
              rejectionReason: 'Homepage entry root',
            });
            this.store.updateDiscoveredUrl(hpRec.id, {
              httpStatus: homepageFetch.status,
              etag: homepageFetch.etag ?? null,
              lastModified: homepageFetch.lastModified ?? null,
            });

            this.store.recordStageEvent({
              runId,
              engine: 'homepage_discovery',
              sourceId: source.id,
              stageName: 'homepage_fetch',
              status: 'completed',
              durationMs: Date.now() - hpStageStart,
              itemsIn: 1,
              itemsOut: 1,
              detail: { status: homepageFetch.status, bytesRead: homepageFetch.bytesRead ?? 0 },
            });

            // Classify links
            const classifyStart = Date.now();
            const discoveredLinks = adapter.discoverHomepageLinks(
              homepageFetch.body,
              config.homepageUrl,
            );

            const articleQueueItems: Array<{
              link: (typeof discoveredLinks)[number];
              urlRecord: ReturnType<DiscoveryStore['upsertDiscoveredUrl']>['record'];
            }> = [];

            for (const link of discoveredLinks) {
              breakdown[link.classification] += 1;
              run.metrics.discoveredUrls += 1;

              const { record: urlRecord } = this.store.upsertDiscoveredUrl({
                canonicalUrl: link.canonicalUrl,
                rawUrl: link.rawUrl,
                sourceId: source.id,
                urlClassification: link.classification,
                rejectionReason: link.rejectionReason,
              });

              if (link.classification !== 'article') {
                rejectedUrls.push({
                  url: link.canonicalUrl,
                  anchorText: link.anchorText,
                  classification: link.classification,
                  rejectionReason: link.rejectionReason,
                  fetchStatus: 'skipped_not_article',
                  httpStatus: null,
                  extractionStatus: null,
                  imageExtractionStatus: null,
                  mainImageUrl: null,
                  ingestionStatus: null,
                  articleId: null,
                  title: null,
                  error: null,
                });
                continue;
              }

              run.metrics.classifiedArticles += 1;

              if (
                !revisitExisting &&
                (urlRecord.fetchStatus === 'fetched' ||
                  urlRecord.fetchStatus === 'paywall_skipped' ||
                  urlRecord.fetchStatus === 'blocked_robots')
              ) {
                duplicatesSkipped += 1;
                run.metrics.duplicateDiscoveries += 1;
                this.store.recordProvenance({
                  articleId: urlRecord.articleId,
                  discoveredUrlId: urlRecord.id,
                  engine: 'homepage_discovery',
                  sourceId: source.id,
                  runId,
                  parentArticleId: null,
                  parentStoryId: null,
                  searchQueryId: null,
                  contextQueryId: null,
                  discoveryDepth: 0,
                  contextGenerationVersion: null,
                  relevanceScore: 1,
                  explanation: `Re-discovered on ${source.name} homepage (${config.homepageUrl}); already processed.`,
                });
                discoveredUrlsDetail.push({
                  url: link.canonicalUrl,
                  anchorText: link.anchorText,
                  classification: 'article',
                  rejectionReason: null,
                  fetchStatus: 'skipped_existing',
                  httpStatus: urlRecord.httpStatus,
                  extractionStatus: null,
                  imageExtractionStatus: null,
                  mainImageUrl: null,
                  ingestionStatus: 'duplicate_exact',
                  articleId: urlRecord.articleId,
                  title: link.anchorText || null,
                  error: null,
                });
                continue;
              }

              articleQueueItems.push({ link, urlRecord });
            }

            this.store.recordStageEvent({
              runId,
              engine: 'homepage_discovery',
              sourceId: source.id,
              stageName: 'link_classification',
              status: 'completed',
              durationMs: Date.now() - classifyStart,
              itemsIn: discoveredLinks.length,
              itemsOut: articleQueueItems.length,
              detail: {
                breakdown,
                rejectedNonArticles: rejectedUrls.length,
              },
            });

            // Fetch, extract, validate images, and ingest articles with bounded per-source concurrency
            const perSourceArticleConcurrency = Math.max(1, Math.min(config.concurrencyLimit || 2, 4));
            const fetchStageStart = Date.now();

            await this.queue.runBoundedPool(
              articleQueueItems,
              perSourceArticleConcurrency,
              async ({ link, urlRecord }) => {
                await this.queue.checkpointRun(runId);

                const fetchStart = Date.now();
                this.store.updateDiscoveredUrl(urlRecord.id, { fetchStatus: 'fetching' });
                this.store.updateRun(runId, {
                  currentOperation: `Fetching & extracting article (${source.name})`,
                  currentUrl: link.canonicalUrl,
                  currentSourceId: source.id,
                  metrics: run.metrics,
                });

                const articleRes = await this.queue.executeTracked(
                  {
                    runId,
                    jobType: 'article_fetch',
                    idempotencyKey: `fetch:${runId}:${urlRecord.id}`,
                    sourceId: source.id,
                    payload: { url: link.canonicalUrl, mode },
                  },
                  () =>
                    this.fetcher.fetch(link.canonicalUrl, config, mode, {
                      etag: revisitExisting ? null : urlRecord.etag,
                      lastModified: revisitExisting ? null : urlRecord.lastModified,
                      signal,
                    }),
                );
                latencies.push(Date.now() - fetchStart);

                if (articleRes.notModified) {
                  run.metrics.cacheHits304 += 1;
                  duplicatesSkipped += 1;
                  discoveredUrlsDetail.push({
                    url: link.canonicalUrl,
                    anchorText: link.anchorText,
                    classification: 'article',
                    rejectionReason: null,
                    fetchStatus: 'cached_304',
                    httpStatus: 304,
                    extractionStatus: null,
                    imageExtractionStatus: null,
                    mainImageUrl: null,
                    ingestionStatus: null,
                    articleId: urlRecord.articleId,
                    title: link.anchorText || null,
                    error: null,
                  });
                  return;
                }

                if (!articleRes.ok) {
                  if (articleRes.restrictedAccess) {
                    paywallSkipped += 1;
                    this.store.updateDiscoveredUrl(urlRecord.id, {
                      fetchStatus: 'paywall_skipped',
                      httpStatus: articleRes.status,
                      lastError: articleRes.error ?? 'Paywall/login restriction',
                    });
                    discoveredUrlsDetail.push({
                      url: link.canonicalUrl,
                      anchorText: link.anchorText,
                      classification: 'article',
                      rejectionReason: null,
                      fetchStatus: 'paywall_skipped',
                      httpStatus: articleRes.status,
                      extractionStatus: 'restricted',
                      imageExtractionStatus: null,
                      mainImageUrl: null,
                      ingestionStatus: null,
                      articleId: null,
                      title: link.anchorText || null,
                      error: articleRes.error ?? 'Paywall/login restriction',
                    });
                  } else if (articleRes.blockedByRobots) {
                    this.store.updateDiscoveredUrl(urlRecord.id, {
                      fetchStatus: 'blocked_robots',
                      httpStatus: articleRes.status,
                      lastError: articleRes.error ?? 'Blocked by robots.txt',
                    });
                    discoveredUrlsDetail.push({
                      url: link.canonicalUrl,
                      anchorText: link.anchorText,
                      classification: 'article',
                      rejectionReason: null,
                      fetchStatus: 'blocked_robots',
                      httpStatus: articleRes.status,
                      extractionStatus: 'restricted',
                      imageExtractionStatus: null,
                      mainImageUrl: null,
                      ingestionStatus: null,
                      articleId: null,
                      title: link.anchorText || null,
                      error: articleRes.error ?? 'Blocked by robots.txt',
                    });
                  } else {
                    run.metrics.failedRequests += 1;
                    const errMsg = articleRes.error ?? `HTTP ${articleRes.status}`;
                    errors.push(`${link.canonicalUrl}: ${errMsg}`);
                    this.store.updateDiscoveredUrl(urlRecord.id, {
                      fetchStatus: 'failed',
                      httpStatus: articleRes.status,
                      lastError: errMsg,
                    });
                    this.store.appendLog({
                      level: 'error',
                      runId,
                      engine: 'homepage_discovery',
                      sourceId: source.id,
                      stage: 'article_fetch',
                      url: link.canonicalUrl,
                      message: errMsg,
                      errorCode: `HTTP_${articleRes.status}`,
                    });
                    discoveredUrlsDetail.push({
                      url: link.canonicalUrl,
                      anchorText: link.anchorText,
                      classification: 'article',
                      rejectionReason: null,
                      fetchStatus: 'failed',
                      httpStatus: articleRes.status,
                      extractionStatus: 'failed',
                      imageExtractionStatus: null,
                      mainImageUrl: null,
                      ingestionStatus: null,
                      articleId: null,
                      title: link.anchorText || null,
                      error: errMsg,
                    });
                  }
                  return;
                }

                articlesFetched += 1;
                run.metrics.fetchedArticles += 1;
                this.store.updateDiscoveredUrl(urlRecord.id, {
                  httpStatus: articleRes.status,
                  etag: articleRes.etag ?? null,
                  lastModified: articleRes.lastModified ?? null,
                  lastError: null,
                });

                let rawArticle = adapter.extractArticle(articleRes.body, link.canonicalUrl);
                if (!rawArticle.title || !rawArticle.body) {
                  run.metrics.extractionFailures += 1;
                  errors.push(`${link.canonicalUrl}: Extraction yielded empty title/body`);
                  this.store.updateDiscoveredUrl(urlRecord.id, {
                    fetchStatus: 'failed',
                    lastError: 'Empty extraction output',
                  });
                  this.store.appendLog({
                    level: 'warn',
                    runId,
                    engine: 'homepage_discovery',
                    sourceId: source.id,
                    stage: 'article_extract',
                    url: link.canonicalUrl,
                    message: 'Extraction yielded empty title or body',
                    errorCode: 'EXTRACTION_EMPTY',
                  });
                  discoveredUrlsDetail.push({
                    url: link.canonicalUrl,
                    anchorText: link.anchorText,
                    classification: 'article',
                    rejectionReason: null,
                    fetchStatus: 'failed',
                    httpStatus: articleRes.status,
                    extractionStatus: 'failed',
                    imageExtractionStatus: rawArticle.imageExtractionStatus ?? 'missing',
                    mainImageUrl: null,
                    ingestionStatus: null,
                    articleId: null,
                    title: rawArticle.title || null,
                    error: 'Empty extraction output',
                  });
                  return;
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

                const ingestionResult = await this.queue.executeTracked(
                  {
                    runId,
                    jobType: 'ingestion',
                    idempotencyKey: `ingest:${runId}:${urlRecord.id}`,
                    sourceId: source.id,
                    payload: { url: link.canonicalUrl, engine: 'homepage_discovery' },
                  },
                  () =>
                    this.ingestion.ingest(
                      rawArticle,
                      {
                        engine: 'homepage_discovery',
                        discoveredUrlId: urlRecord.id,
                        sourceId: source.id,
                        runId,
                        discoveryDepth: 0,
                        relevanceScore: 1.0,
                        explanation: `Discovered on ${source.name} homepage (${config.homepageUrl})`,
                      },
                      { useGemini: options.useGemini },
                    ),
                );

                ingestions.push(ingestionResult);

                if (rawArticle.mainImageUrl) {
                  imagesExtracted += 1;
                  run.metrics.imagesExtracted += 1;
                } else {
                  imagesMissing += 1;
                  run.metrics.missingImages += 1;
                }

                if (ingestionResult.article?.contentCompleteness === 'complete') {
                  run.metrics.completeExtractions += 1;
                } else if (ingestionResult.article?.contentCompleteness === 'partial') {
                  run.metrics.partialExtractions += 1;
                }

                if (ingestionResult.status === 'created' || ingestionResult.status === 'duplicate_near') {
                  articlesCreated += 1;
                  run.metrics.validArticles += 1;
                } else if (ingestionResult.status === 'updated') {
                  articlesUpdated += 1;
                  run.metrics.updatedArticles += 1;
                  run.metrics.validArticles += 1;
                } else if (ingestionResult.status === 'duplicate_exact') {
                  duplicatesSkipped += 1;
                  run.metrics.duplicateDiscoveries += 1;
                }

                discoveredUrlsDetail.push({
                  url: link.canonicalUrl,
                  anchorText: link.anchorText,
                  classification: 'article',
                  rejectionReason: null,
                  fetchStatus: 'fetched',
                  httpStatus: articleRes.status,
                  extractionStatus: ingestionResult.article?.extractionStatus ?? rawArticle.extractionStatus ?? null,
                  imageExtractionStatus:
                    ingestionResult.article?.imageExtractionStatus ?? rawArticle.imageExtractionStatus ?? null,
                  mainImageUrl: ingestionResult.article?.mainImageUrl ?? rawArticle.mainImageUrl ?? null,
                  ingestionStatus: ingestionResult.status,
                  articleId: ingestionResult.article?.id ?? null,
                  title: ingestionResult.article?.title ?? rawArticle.title,
                  error: null,
                });
              },
              runId,
            );

            this.store.recordStageEvent({
              runId,
              engine: 'homepage_discovery',
              sourceId: source.id,
              stageName: 'article_fetch_and_ingest',
              status: 'completed',
              durationMs: Date.now() - fetchStageStart,
              itemsIn: articleQueueItems.length,
              itemsOut: articlesFetched,
              detail: {
                articlesCreated,
                articlesUpdated,
                duplicatesSkipped,
                paywallSkipped,
                imagesExtracted,
                imagesMissing,
              },
            });

            this.store.updateSourceConfig(source.id, {
              lastHomepageCrawlAt: new Date().toISOString(),
              consecutiveFailures: 0,
              healthStatus: errors.length > 0 ? 'degraded' : 'healthy',
            });

            return {
              sourceId: source.id,
              sourceName: source.name,
              homepageUrl: config.homepageUrl,
              adapterKey: config.adapterKey,
              adapterVersion,
              status: 'completed',
              homepageHttpStatus,
              cacheHit304,
              linksDiscovered: discoveredLinks.length,
              classificationBreakdown: breakdown,
              articlesFetched,
              articlesCreated,
              articlesUpdated,
              duplicatesSkipped,
              paywallSkipped,
              imagesExtracted,
              imagesMissing,
              discoveredUrlsDetail,
              rejectedUrls,
              errors,
              durationMs: Date.now() - sourceStartMs,
            };
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const isStop = this.queue.isRunStopped(runId) || /stopped/i.test(msg);
            if (isStop) {
              stoppedByUser = true;
              return {
                sourceId: source.id,
                sourceName: source.name,
                homepageUrl: config.homepageUrl,
                adapterKey: config.adapterKey,
                adapterVersion,
                status: 'stopped',
                homepageHttpStatus,
                cacheHit304,
                linksDiscovered: discoveredUrlsDetail.length + rejectedUrls.length,
                classificationBreakdown: breakdown,
                articlesFetched,
                articlesCreated,
                articlesUpdated,
                duplicatesSkipped,
                paywallSkipped,
                imagesExtracted,
                imagesMissing,
                discoveredUrlsDetail,
                rejectedUrls,
                errors,
                durationMs: Date.now() - sourceStartMs,
              };
            }
            errors.push(msg);
            run.metrics.failedRequests += 1;
            this.store.updateSourceConfig(source.id, {
              consecutiveFailures: config.consecutiveFailures + 1,
              healthStatus: 'degraded',
            });
            this.store.appendLog({
              level: 'error',
              runId,
              engine: 'homepage_discovery',
              sourceId: source.id,
              stage: 'source_crawl',
              url: config.homepageUrl,
              message: msg,
              errorCode: 'SOURCE_CRAWL_ERROR',
            });
            return {
              sourceId: source.id,
              sourceName: source.name,
              homepageUrl: config.homepageUrl,
              adapterKey: config.adapterKey,
              adapterVersion,
              status: 'failed',
              homepageHttpStatus,
              cacheHit304,
              linksDiscovered: discoveredUrlsDetail.length + rejectedUrls.length,
              classificationBreakdown: breakdown,
              articlesFetched,
              articlesCreated,
              articlesUpdated,
              duplicatesSkipped,
              paywallSkipped,
              imagesExtracted,
              imagesMissing,
              discoveredUrlsDetail,
              rejectedUrls,
              errors,
              durationMs: Date.now() - sourceStartMs,
            };
          }
        },
        runId,
      );
    } catch (err) {
      if (this.queue.isRunStopped(runId)) {
        stoppedByUser = true;
      } else {
        throw err;
      }
    } finally {
      this.queue.cleanupRunControl(runId);
    }

    const sortedLatencies = [...latencies].sort((a, b) => a - b);
    const totalLat = latencies.reduce((acc, v) => acc + v, 0);
    run.metrics.averageLatencyMs =
      latencies.length > 0 ? Math.round(totalLat / latencies.length) : Date.now() - startMs;
    run.metrics.p50LatencyMs = computePercentile(sortedLatencies, 50);
    run.metrics.p95LatencyMs = computePercentile(sortedLatencies, 95);
    run.metrics.p99LatencyMs = computePercentile(sortedLatencies, 99);

    const allFailed =
      sourceSummaries.length > 0 && sourceSummaries.every((s) => s.status === 'failed');
    const anyFailed = sourceSummaries.some((s) => s.status === 'failed' || s.errors.length > 0);
    const finalStatus = stoppedByUser
      ? 'stopped'
      : allFailed
        ? 'failed'
        : anyFailed
          ? 'partial'
          : 'completed';

    const finalRun = this.store.updateRun(runId, {
      status: finalStatus,
      currentOperation:
        finalStatus === 'stopped' ? 'Stopped by user' : `Finished (${finalStatus})`,
      currentUrl: null,
      currentSourceId: null,
      metrics: run.metrics,
      errorSummary: anyFailed
        ? sourceSummaries
            .flatMap((s) => s.errors)
            .slice(0, 5)
            .join(' | ')
        : null,
      finishedAt: new Date().toISOString(),
    })!;

    this.store.appendLog({
      level: anyFailed ? 'warn' : 'info',
      runId,
      engine: 'homepage_discovery',
      stage: 'complete',
      message: `Homepage Discovery finished (${finalStatus}): ${run.metrics.validArticles} ingested, ${run.metrics.imagesExtracted} images extracted, ${run.metrics.missingImages} missing.`,
      context: { metrics: run.metrics },
    });

    return {
      run: finalRun,
      sources: sourceSummaries,
      ingestions,
    };
  }
}
