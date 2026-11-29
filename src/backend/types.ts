export type DiscoveryEngineType =
  | 'homepage_discovery'
  | 'search_discovery'
  | 'context_discovery';

export type UrlClassification =
  | 'article'
  | 'navigation'
  | 'category'
  | 'tag'
  | 'advertisement'
  | 'unknown';

export type FetchStatus =
  | 'pending'
  | 'fetching'
  | 'fetched'
  | 'failed'
  | 'blocked_robots'
  | 'paywall_skipped';

export type RetentionPolicy =
  | 'full_permitted'
  | 'excerpt_only'
  | 'metadata_only';

export type SourceHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'failing'
  | 'paused';

export type ArticleQuality = 'high' | 'medium' | 'low';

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

export type ImageExtractionStatus =
  | 'extracted'
  | 'missing'
  | 'filtered_only';

export type ImageValidationStatus =
  | 'valid'
  | 'unverified'
  | 'unreachable'
  | 'invalid_content_type'
  | 'not_applicable';

export type MainImageExtractionMethod =
  | 'source_selector'
  | 'json_ld'
  | 'og_image'
  | 'twitter_image'
  | 'lead_figure'
  | 'none';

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

export interface FilteredImageCandidate {
  url: string;
  originalSrc: string;
  reason: string;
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
  filteredImageCandidates: FilteredImageCandidate[];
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

export type StoryRelationType =
  | 'SAME_EVENT'
  | 'UPDATE_OF'
  | 'CORRECTION'
  | 'REACTION_TO'
  | 'FOLLOW_UP'
  | 'BACKGROUND'
  | 'RELATED_TOPIC'
  | 'DIFFERENT';

export type EventPhase =
  | 'announcement'
  | 'reaction'
  | 'implementation'
  | 'reversal'
  | 'investigation'
  | 'outcome'
  | 'other';

export type AttributionType =
  | 'official_statement'
  | 'eyewitness'
  | 'anonymous_source'
  | 'expert'
  | 'document'
  | 'outlet_own_reporting';

export type QueryCandidateType =
  | 'entity'
  | 'event'
  | 'claim'
  | 'context'
  | 'language_variant';

export type JobType =
  | 'homepage_discovery'
  | 'article_fetch'
  | 'search_execution'
  | 'context_analysis'
  | 'keyword_generation'
  | 'recursive_expansion'
  | 'ingestion'
  | 'story_intelligence_handoff';

export type JobStatus = 'queued' | 'active' | 'completed' | 'failed' | 'dlq';

export type RunLifecycleStatus =
  | 'running'
  | 'paused'
  | 'stopping'
  | 'stopped'
  | 'completed'
  | 'partial'
  | 'failed';

export interface SearchCapabilities {
  supportsPublicSearch: boolean;
  searchUrlTemplate?: string;
  searchMethod?: 'html_search' | 'json_api' | 'rss_feed' | 'sitemap_filter' | 'none';
  rssUrls: string[];
  sitemapUrls: string[];
  paginationParam?: string;
  maxPages: number;
  notes: string;
}

export interface SourceRecord {
  id: string;
  name: string;
  nameBn: string;
  domain: string;
  domainAliases?: string[];
  imageCdnDomains?: string[];
  language: 'bn' | 'en' | 'mixed';
  reliabilityTier: number;
  ownerGroup: string;
  isWireAgency: boolean;
}

export interface DiscoverySourceConfig {
  sourceId: string;
  adapterKey: string;
  homepageUrl: string;
  enabled: boolean;
  searchCapabilities: SearchCapabilities;
  rateLimitRpm: number;
  concurrencyLimit: number;
  revisitIntervalMinutes: number;
  retentionPolicy: RetentionPolicy;
  robotsAllowed: boolean;
  robotsCrawlDelaySec: number | null;
  robotsCheckedAt: string | null;
  lastHomepageCrawlAt: string | null;
  healthStatus: SourceHealthStatus;
  consecutiveFailures: number;
  updatedAt: string;
}

export interface RawArticle {
  sourceId: string;
  url: string;
  originalUrl?: string;
  canonicalUrl?: string;
  title: string;
  alternativeTitle?: string | null;
  lead?: string;
  body: string;
  contentBlocks?: ContentBlock[];
  paragraphCount?: number;
  charCount?: number;
  leadExtracted?: boolean;
  byline?: string;
  dateline?: string;
  category?: string;
  tags?: string[];
  language: 'bn' | 'en' | 'mixed';
  publishedAt?: string | null;
  updatedAt?: string | null;
  rawHtmlHash?: string;
  fetchedAt: string;
  // Image URL Intelligence
  mainImageUrl?: string | null;
  ogImageUrl?: string | null;
  twitterImageUrl?: string | null;
  featuredImageUrl?: string | null;
  mainImageCaption?: string | null;
  mainImageAlt?: string | null;
  mainImageCredit?: string | null;
  mainImageWidth?: number | null;
  mainImageHeight?: number | null;
  mainImageExtractionMethod?: MainImageExtractionMethod;
  imageExtractionStatus?: ImageExtractionStatus;
  imageValidationStatus?: ImageValidationStatus;
  imageValidationError?: string | null;
  imageExtractionMethodsAttempted?: string[];
  bodyImages?: BodyImageRecord[];
  // Extraction Diagnostics
  contentCompleteness?: ContentCompleteness;
  extractionStatus?: ArticleExtractionStatus;
  extractionMethod?: string;
  adapterKey?: string;
  adapterVersion?: string;
  extractionDiagnostics?: ArticleExtractionDiagnostics;
  rawSnapshot?: RawExtractionSnapshot;
}

export interface DiscoveredUrlRecord {
  id: string;
  canonicalUrl: string;
  rawUrl: string;
  sourceId: string;
  urlClassification: UrlClassification;
  rejectionReason: string | null;
  firstDiscoveredAt: string;
  lastDiscoveredAt: string;
  discoveryCount: number;
  fetchStatus: FetchStatus;
  httpStatus: number | null;
  etag: string | null;
  lastModified: string | null;
  articleId: string | null;
  lastError: string | null;
}

export interface CanonicalArticleRecord {
  id: string;
  sourceId: string;
  canonicalUrl: string;
  originalUrl: string;
  contentHash: string;
  simhash: string;
  title: string;
  alternativeTitle: string | null;
  lead: string;
  body: string;
  bodyDualNumerals: string;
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
  language: 'bn' | 'en' | 'mixed';
  quality: ArticleQuality;
  wordCount: number;
  independenceGroupId: string;
  originArticleId: string | null;
  syndicationHint: string | null;
  ingestVersion: number;
  retentionApplied: RetentionPolicy;
  storyId: string | null;
  storyRelation: StoryRelationType | null;
  createdAt: string;
  // Image URL Intelligence
  mainImageUrl: string | null;
  ogImageUrl: string | null;
  twitterImageUrl: string | null;
  featuredImageUrl: string | null;
  mainImageCaption: string | null;
  mainImageAlt: string | null;
  mainImageCredit: string | null;
  mainImageWidth: number | null;
  mainImageHeight: number | null;
  mainImageExtractionMethod: MainImageExtractionMethod;
  imageExtractionStatus: ImageExtractionStatus;
  imageValidationStatus: ImageValidationStatus;
  imageValidationError: string | null;
  imageExtractionMethodsAttempted: string[];
  bodyImages: BodyImageRecord[];
  // Extraction Completeness & Diagnostics
  contentCompleteness: ContentCompleteness;
  extractionStatus: ArticleExtractionStatus;
  extractionMethod: string;
  adapterKey: string;
  adapterVersion: string;
  extractionDiagnostics: ArticleExtractionDiagnostics;
  rawSnapshot: RawExtractionSnapshot | null;
}

export interface ArticleVersionRecord {
  id: string;
  articleId: string;
  version: number;
  title: string;
  body: string;
  contentHash: string;
  capturedAt: string;
}

export interface ExtractedEntity {
  entityId: string | null;
  surface: string;
  canonicalBn: string;
  canonicalEn: string;
  type: 'person' | 'organization' | 'location' | 'policy' | 'role' | 'other';
  linkConfidence: number;
  inLead: boolean;
  aliases: string[];
}

export interface StructuredEventSignature {
  articleId: string;
  eventType: string;
  eventPhase: EventPhase;
  subject: { entityId: string | null; text: string };
  action: { verbLemma: string; polarity: 'affirm' | 'negate' | 'reverse' };
  object: { text: string };
  location: { entityId: string | null; text: string | null };
  eventTime: { value: string | null; precision: string; source: 'explicit' | 'relative' | 'null' };
  numbers: Array<{ label: string; value: number; unit: string | null }>;
  evidenceSpans: Array<{ field: string; start: number; end: number; quote: string }>;
  extractorVersion: string;
  confidence: number;
}

export interface ExtractedClaim {
  id: string;
  articleId: string;
  text: string;
  speaker: string | null;
  attributionType: AttributionType;
  attributeKey: string;
  numbers: string[];
}

export interface StoryIntelligenceContext {
  articleId: string;
  storyId: string | null;
  title: string;
  lead: string;
  entities: ExtractedEntity[];
  eventSignature: StructuredEventSignature;
  claims: ExtractedClaim[];
  existingStoryContext?: {
    storyTitle: string;
    coreEntities: string[];
    knownClaims: string[];
  } | null;
  storyRelation: StoryRelationType;
  matchedStoryTitle: string | null;
  analysisMode: 'gemini_plus_structured' | 'structured_deterministic' | 'external_v2_sidecar';
}

export interface ContextQueryCandidate {
  id: string;
  sessionId: string;
  nodeId: string;
  parentArticleId: string;
  parentStoryId: string | null;
  queryType: QueryCandidateType;
  queryText: string;
  queryFingerprint: string;
  supportingEvidence: {
    entities: string[];
    claims: string[];
    eventType: string;
    eventPhase: EventPhase;
    rationale: string;
  };
  confidenceScore: number;
  priorityScore: number;
  generationVersion: string;
  dispatched: boolean;
  createdAt: string;
}

export interface SearchExecutionPerSource {
  sourceId: string;
  sourceName: string;
  methodUsed: 'html_search' | 'rss_feed' | 'sitemap_filter' | 'cached' | 'unsupported';
  status: 'success' | 'unsupported' | 'failed' | 'skipped_duplicate' | 'blocked_robots' | 'cached';
  reason: string;
  resultsFound: number;
  acceptedResults: number;
  latencyMs: number;
}

export interface SearchQueryRecord {
  id: string;
  queryFingerprint: string;
  rawQuery: string;
  normalizedQuery: string;
  language: 'bn' | 'en' | 'mixed';
  engine: 'search_discovery' | 'context_discovery';
  parentArticleId: string | null;
  parentStoryId: string | null;
  contextQueryId: string | null;
  executedSources: SearchExecutionPerSource[];
  createdAt: string;
}

export interface SearchQueryResultRecord {
  id: string;
  searchQueryId: string;
  sourceId: string;
  discoveredUrlId: string;
  url: string;
  title: string;
  rankInResults: number;
  snippet: string;
  relevanceScore: number;
  evaluationReason: string;
  accepted: boolean;
  fetchStatus: FetchStatus | 'skipped_threshold';
  extractionStatus: ArticleExtractionStatus | null;
  imageExtractionStatus: ImageExtractionStatus | null;
  dedupOutcome: IngestionResult['status'] | null;
  articleId: string | null;
  discoveredAt: string;
}

export interface ContextDiscoverySession {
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
  status:
    | 'active'
    | 'completed'
    | 'stopped_budget'
    | 'stopped_no_novelty'
    | 'stopped_depth'
    | 'stopped_by_user'
    | 'failed';
  stopReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContextExpansionNode {
  id: string;
  sessionId: string;
  articleId: string;
  articleTitle: string;
  sourceId: string;
  parentNodeId: string | null;
  parentQueryId: string | null;
  depth: number;
  noveltyScore: number;
  newEntities: string[];
  newClaims: string[];
  expansionDecision:
    | 'expanded'
    | 'skipped_low_novelty'
    | 'skipped_max_depth'
    | 'skipped_budget'
    | 'skipped_duplicate_context'
    | 'stopped_by_user';
  decisionReason: string;
  createdAt: string;
}

export interface ArticleDiscoveryProvenance {
  id: string;
  articleId: string | null;
  discoveredUrlId: string;
  engine: DiscoveryEngineType;
  sourceId: string;
  runId: string | null;
  parentArticleId: string | null;
  parentStoryId: string | null;
  searchQueryId: string | null;
  contextQueryId: string | null;
  discoveryDepth: number;
  contextGenerationVersion: string | null;
  relevanceScore: number | null;
  explanation: string;
  discoveredAt: string;
}

export interface DiscoveryRunMetrics {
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
}

export interface DiscoveryRunRecord {
  id: string;
  engine: DiscoveryEngineType;
  status: RunLifecycleStatus;
  triggerType: 'manual' | 'scheduled' | 'recursive';
  configSnapshot: Record<string, unknown>;
  currentOperation: string;
  currentUrl: string | null;
  currentSourceId: string | null;
  metrics: DiscoveryRunMetrics;
  errorSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface DiscoveryJobRecord {
  id: string;
  runId: string | null;
  jobType: JobType;
  idempotencyKey: string;
  sourceId: string | null;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OutboxEventRecord {
  id: number;
  topic: string;
  payload: Record<string, unknown>;
  createdAt: string;
  publishedAt: string | null;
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

export interface IngestionResult {
  status: 'created' | 'updated' | 'duplicate_exact' | 'duplicate_near' | 'rejected_quality' | 'rejected_retention';
  article: CanonicalArticleRecord | null;
  versionCreated: boolean;
  provenanceId: string;
  storyIntelligence: StoryIntelligenceContext | null;
  reason: string;
}

export interface LiveTelemetryEvent {
  type:
    | 'run.started'
    | 'run.progress'
    | 'run.paused'
    | 'run.resumed'
    | 'run.stopped'
    | 'run.finished'
    | 'stage.event'
    | 'article.ingested'
    | 'log.entry';
  runId: string | null;
  engine: DiscoveryEngineType | null;
  timestamp: string;
  payload: Record<string, unknown>;
}
