export type DiscoveryEngineType =
  | 'homepage_discovery'
  | 'search_discovery'
  | 'context_discovery';

export type ContentCompleteness =
  | 'complete'
  | 'partial'
  | 'metadata_only'
  | 'failed'
  | 'restricted';

export type ArticleExtractionStatus =
  | 'complete'
  | 'partial'
  | 'metadata_only'
  | 'failed'
  | 'restricted'
  | 'image_missing';

export type ImageExtractionStatus = 'extracted' | 'missing' | 'filtered_only';

export type ImageValidationStatus =
  | 'valid'
  | 'unverified'
  | 'unreachable'
  | 'invalid_content_type'
  | 'not_applicable';

export interface ContentBlock {
  order: number;
  type: 'heading' | 'subheading' | 'paragraph' | 'blockquote' | 'list' | 'caption';
  text: string;
  items?: string[];
}

export interface BodyImageRecord {
  url: string;
  originalSrc: string;
  caption: string | null;
  alt: string | null;
  credit: string | null;
  sourceUrl: string;
  width: number | null;
  height: number | null;
  positionInBody: number;
  validationStatus: ImageValidationStatus;
  validationError?: string | null;
}

export interface ArticleExtractionDiagnostics {
  adapterKey: string;
  adapterVersion: string;
  extractionMethodUsed: string;
  metadataResults: {
    jsonLdFound: boolean;
    openGraphFound: boolean;
    twitterCardFound: boolean;
    canonicalLinkFound: boolean;
  };
  failedSelectors: string[];
  warnings: string[];
  filteredImageCandidates: Array<{
    url: string;
    originalSrc: string;
    reason: string;
  }>;
  processingDurationMs: number;
}

export interface RawExtractionSnapshot {
  rawTitle: string;
  rawLead: string;
  rawBodyExcerpt: string;
  rawParagraphCount: number;
  strippedBoilerplateLines: string[];
  rawHtmlHash: string;
  selectorUsed: string;
  extractedAt: string;
}

export interface EngineStatusSummary {
  status: string;
  activeRunId: string | null;
  lastRunAt: string | null;
  lastRunStatus: string | null;
}

export interface OverviewResponse {
  counts: {
    sourcesConfigured: number;
    sourcesEnabled: number;
    sourcesHealthy: number;
    sourcesDegraded: number;
    sourcesFailing: number;
    sourcesPaused: number;
    discoveredUrls: number;
    canonicalArticles: number;
    completeArticles: number;
    partialArticles: number;
    successfulExtractions: number;
    failedExtractions: number;
    imagesExtracted: number;
    missingImageUrls: number;
    duplicateArticles: number;
    provenanceRecords: number;
    searchQueriesExecuted: number;
    contextSessions: number;
    geminiEnabled: boolean;
    postgresConnected: boolean;
  };
  engineStatuses: Record<DiscoveryEngineType, EngineStatusSummary>;
  byEngine: Record<DiscoveryEngineType, number>;
  queueStats: {
    total: number;
    queued: number;
    active: number;
    completed: number;
    failed: number;
    dlq: number;
    byJobType: Record<string, number>;
    backpressureActive: boolean;
    globalActive?: number;
    maxGlobalConcurrency?: number;
  };
  activeRuns: DiscoveryRun[];
  recentRuns: DiscoveryRun[];
}

export interface DiscoveryRun {
  id: string;
  engine: DiscoveryEngineType;
  status: 'running' | 'paused' | 'stopping' | 'stopped' | 'completed' | 'partial' | 'failed';
  triggerType: string;
  currentOperation: string;
  currentUrl: string | null;
  currentSourceId: string | null;
  metrics: {
    discoveredUrls: number;
    classifiedArticles: number;
    fetchedArticles: number;
    validArticles: number;
    duplicateDiscoveries: number;
    updatedArticles: number;
    failedRequests: number;
    extractionFailures: number;
    completeExtractions: number;
    partialExtractions: number;
    imagesExtracted: number;
    missingImages: number;
    cacheHits304: number;
    queriesExecuted: number;
    avgRelevanceScore: number;
    contextExpansions: number;
    newInformationYield: number;
    maxDepthReached: number;
    averageLatencyMs: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    p99LatencyMs: number;
  };
  errorSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunStageEventRecord {
  id: string;
  runId: string;
  engine: DiscoveryEngineType;
  sourceId: string | null;
  stageName: string;
  status: 'started' | 'completed' | 'skipped' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  itemsIn: number;
  itemsOut: number;
  detail: Record<string, unknown>;
}

export interface ExecutionLogRecord {
  id: string;
  timestamp: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  runId: string | null;
  engine: DiscoveryEngineType | null;
  sourceId: string | null;
  stage: string;
  url: string | null;
  message: string;
  errorCode: string | null;
  context: Record<string, unknown>;
}

export interface SystemMetricsResponse {
  generatedAt: string;
  processMemoryRssMb: number;
  heapUsedMb: number;
  runs: {
    total: number;
    active: number;
    completed: number;
    partial: number;
    stopped: number;
    failed: number;
  };
  latencyMs: {
    p50: number;
    p95: number;
    p99: number;
  };
  cache: {
    conditional304Hits: number;
    etagsStored: number;
  };
  extraction: {
    totalArticles: number;
    complete: number;
    partial: number;
    metadataOnly: number;
    withMainImage: number;
    missingMainImage: number;
    imageValidationValid: number;
    imageValidationUnreachable: number;
  };
  logs: {
    totalBuffered: number;
    errors: number;
    warnings: number;
  };
}

export interface SourceEntry {
  source: {
    id: string;
    name: string;
    nameBn: string;
    domain: string;
    domainAliases?: string[];
    imageCdnDomains?: string[];
    language: string;
    reliabilityTier: number;
    ownerGroup: string;
    isWireAgency: boolean;
  };
  config: {
    sourceId: string;
    adapterKey: string;
    homepageUrl: string;
    enabled: boolean;
    searchCapabilities: {
      supportsPublicSearch: boolean;
      searchMethod?: string;
      searchUrlTemplate?: string;
      rssUrls: string[];
      sitemapUrls: string[];
      notes: string;
    };
    rateLimitRpm: number;
    concurrencyLimit: number;
    revisitIntervalMinutes: number;
    retentionPolicy: string;
    robotsAllowed: boolean;
    robotsCrawlDelaySec: number | null;
    lastHomepageCrawlAt: string | null;
    healthStatus: string;
    consecutiveFailures: number;
  };
  stats: {
    discoveredUrls: number;
    fetchedArticles: number;
    completeArticles?: number;
    missingImages?: number;
    paywallSkipped: number;
    failedUrls: number;
  };
}

export interface ArticleSummary {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceNameBn: string;
  canonicalUrl: string;
  originalUrl: string;
  title: string;
  alternativeTitle: string | null;
  lead: string;
  body: string;
  contentBlocks: ContentBlock[];
  paragraphCount: number;
  charCount: number;
  leadExtracted: boolean;
  byline: string | null;
  dateline: string | null;
  publishedAt: string | null;
  updatedAt: string | null;
  category: string | null;
  tags: string[];
  language: string;
  quality: string;
  wordCount: number;
  independenceGroupId: string;
  syndicationHint: string | null;
  ingestVersion: number;
  retentionApplied: string;
  storyId: string | null;
  storyRelation: string | null;
  enginesDiscoveredBy: DiscoveryEngineType[];
  provenanceCount: number;
  versionCount: number;
  createdAt: string;
  mainImageUrl: string | null;
  ogImageUrl: string | null;
  twitterImageUrl: string | null;
  featuredImageUrl: string | null;
  mainImageCaption: string | null;
  mainImageAlt: string | null;
  mainImageCredit: string | null;
  mainImageWidth: number | null;
  mainImageHeight: number | null;
  mainImageExtractionMethod: string;
  imageExtractionStatus: ImageExtractionStatus;
  imageValidationStatus: ImageValidationStatus;
  imageValidationError: string | null;
  imageExtractionMethodsAttempted: string[];
  bodyImages: BodyImageRecord[];
  contentCompleteness: ContentCompleteness;
  extractionStatus: ArticleExtractionStatus;
  extractionMethod: string;
  adapterKey: string;
  adapterVersion: string;
  extractionDiagnostics: ArticleExtractionDiagnostics;
  rawSnapshot: RawExtractionSnapshot | null;
  storyIntelligence: {
    entities: Array<{
      entityId: string | null;
      surface: string;
      canonicalBn: string;
      canonicalEn: string;
      type: string;
      linkConfidence: number;
      inLead: boolean;
    }>;
    eventSignature: {
      eventType: string;
      eventPhase: string;
      subject: { text: string };
      action: { verbLemma: string; polarity: string };
      location: { text: string | null };
      eventTime: { value: string | null; precision: string };
      numbers: Array<{ label: string; value: number; unit: string | null }>;
    };
    claims: Array<{
      id: string;
      text: string;
      attributionType: string;
      numbers: string[];
    }>;
    storyRelation: string;
    analysisMode: string;
  } | null;
}

export interface ContextSessionSummary {
  id: string;
  rootArticleId: string;
  rootStoryId: string | null;
  rootTitle: string;
  maxDepth: number;
  maxQueryBudget: number;
  queriesUsed: number;
  maxPerSourceSearches: number;
  noveltyThreshold: number;
  relevanceThreshold: number;
  status: string;
  stopReason: string | null;
  createdAt: string;
  nodes: Array<{
    id: string;
    articleId: string;
    articleTitle: string;
    sourceId: string;
    parentNodeId: string | null;
    parentQueryId: string | null;
    depth: number;
    noveltyScore: number;
    newEntities: string[];
    newClaims: string[];
    expansionDecision: string;
    decisionReason: string;
  }>;
  queries: Array<{
    id: string;
    nodeId: string;
    queryType: string;
    queryText: string;
    queryFingerprint: string;
    supportingEvidence: {
      entities: string[];
      claims: string[];
      eventType: string;
      eventPhase: string;
      rationale: string;
    };
    confidenceScore: number;
    priorityScore: number;
    generationVersion: string;
    dispatched: boolean;
  }>;
}
