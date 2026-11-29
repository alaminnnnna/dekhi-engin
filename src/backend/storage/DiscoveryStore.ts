import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { BANGLADESH_NEWSPAPER_SEEDS } from '../sources/bangladeshNewspapers.ts';
import type {
  ArticleDiscoveryProvenance,
  ArticleVersionRecord,
  CanonicalArticleRecord,
  ContextDiscoverySession,
  ContextExpansionNode,
  ContextQueryCandidate,
  DiscoveredUrlRecord,
  DiscoveryEngineType,
  DiscoveryJobRecord,
  DiscoveryRunRecord,
  DiscoverySourceConfig,
  ExecutionLogRecord,
  LiveTelemetryEvent,
  OutboxEventRecord,
  RunStageEventRecord,
  SearchQueryRecord,
  SearchQueryResultRecord,
  SourceRecord,
  StoryIntelligenceContext,
} from '../types.ts';
import { simhashLshBands } from '../pipeline/TextNormalizer.ts';
import type { DedupLookupIndex } from '../pipeline/DedupService.ts';
import { PostgresRepository } from './PostgresRepository.ts';

export interface PersistedDiscoveryDatabase {
  sources: SourceRecord[];
  discoverySources: DiscoverySourceConfig[];
  discoveredUrls: DiscoveredUrlRecord[];
  articles: CanonicalArticleRecord[];
  articleVersions: ArticleVersionRecord[];
  storyIntelligence: Record<string, StoryIntelligenceContext>;
  runs: DiscoveryRunRecord[];
  jobs: DiscoveryJobRecord[];
  searchQueries: SearchQueryRecord[];
  searchQueryResults: SearchQueryResultRecord[];
  contextSessions: ContextDiscoverySession[];
  contextNodes: ContextExpansionNode[];
  contextQueries: ContextQueryCandidate[];
  provenance: ArticleDiscoveryProvenance[];
  stageEvents: RunStageEventRecord[];
  logs: ExecutionLogRecord[];
  outbox: OutboxEventRecord[];
  nextOutboxSeq: number;
}

const DEFAULT_SOURCES = BANGLADESH_NEWSPAPER_SEEDS;
const MAX_EXECUTION_LOGS = 2000;

export class DiscoveryStore implements DedupLookupIndex {
  private readonly filePath: string | null;
  private db: PersistedDiscoveryDatabase;
  public readonly telemetry = new EventEmitter();
  public readonly postgres: PostgresRepository | null;

  // O(1) Indexes
  private sourceByIdMap = new Map<string, { source: SourceRecord; config: DiscoverySourceConfig }>();
  private urlByIdMap = new Map<string, DiscoveredUrlRecord>();
  private urlByCanonicalMap = new Map<string, DiscoveredUrlRecord>();
  private articleByIdMap = new Map<string, CanonicalArticleRecord>();
  private articleByUrlMap = new Map<string, CanonicalArticleRecord>();
  private articleByHashMap = new Map<string, CanonicalArticleRecord>();
  private simhashBuckets = new Map<string, Set<string>>();
  private versionsByArticleMap = new Map<string, ArticleVersionRecord[]>();
  private provenanceByArticleMap = new Map<string, ArticleDiscoveryProvenance[]>();
  private jobByIdMap = new Map<string, DiscoveryJobRecord>();
  private jobByIdempotencyMap = new Map<string, DiscoveryJobRecord>();
  private runByIdMap = new Map<string, DiscoveryRunRecord>();
  private searchQueryByFingerprintMap = new Map<string, SearchQueryRecord>();
  private searchQueryByIdMap = new Map<string, SearchQueryRecord>();
  private stageEventsByRunMap = new Map<string, RunStageEventRecord[]>();
  private contextSessionByIdMap = new Map<string, ContextDiscoverySession>();
  private contextNodesBySessionMap = new Map<string, ContextExpansionNode[]>();
  private contextQueriesBySessionMap = new Map<string, ContextQueryCandidate[]>();
  private contextQueryByIdMap = new Map<string, ContextQueryCandidate>();

  private persistTimer: NodeJS.Timeout | null = null;
  private persistInFlight: Promise<void> | null = null;
  private persistDirty = false;

  constructor(
    storagePath: string | null = path.resolve(process.cwd(), 'data', 'dekhi-discovery-db.json'),
    postgresUrl: string | undefined = process.env.DATABASE_URL,
  ) {
    this.filePath = storagePath;
    this.db = this.createEmptyDb();
    this.postgres = postgresUrl?.trim() ? new PostgresRepository(postgresUrl.trim()) : null;
    this.load();
    this.ensureSeedSources();
    this.rebuildIndexes();

    if (this.postgres) {
      void this.postgres.ensureMigrated().catch((err) => {
        console.error('Postgres migration bootstrap failed:', err);
      });
    }
  }

  private createEmptyDb(): PersistedDiscoveryDatabase {
    return {
      sources: [],
      discoverySources: [],
      discoveredUrls: [],
      articles: [],
      articleVersions: [],
      storyIntelligence: {},
      runs: [],
      jobs: [],
      searchQueries: [],
      searchQueryResults: [],
      contextSessions: [],
      contextNodes: [],
      contextQueries: [],
      provenance: [],
      stageEvents: [],
      logs: [],
      outbox: [],
      nextOutboxSeq: 1,
    };
  }

  private load(): void {
    if (!this.filePath) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedDiscoveryDatabase>;
        this.db = {
          ...this.createEmptyDb(),
          ...parsed,
        };
      }
    } catch {
      this.db = this.createEmptyDb();
    }
  }

  private rebuildIndexes(): void {
    this.sourceByIdMap.clear();
    this.urlByIdMap.clear();
    this.urlByCanonicalMap.clear();
    this.articleByIdMap.clear();
    this.articleByUrlMap.clear();
    this.articleByHashMap.clear();
    this.simhashBuckets.clear();
    this.versionsByArticleMap.clear();
    this.provenanceByArticleMap.clear();
    this.jobByIdMap.clear();
    this.jobByIdempotencyMap.clear();
    this.runByIdMap.clear();
    this.searchQueryByFingerprintMap.clear();
    this.searchQueryByIdMap.clear();
    this.stageEventsByRunMap.clear();
    this.contextSessionByIdMap.clear();
    this.contextNodesBySessionMap.clear();
    this.contextQueriesBySessionMap.clear();
    this.contextQueryByIdMap.clear();

    const configById = new Map(this.db.discoverySources.map((c) => [c.sourceId, c]));
    for (const s of this.db.sources) {
      const c = configById.get(s.id);
      if (c) this.sourceByIdMap.set(s.id, { source: s, config: c });
    }

    for (const u of this.db.discoveredUrls) {
      this.urlByIdMap.set(u.id, u);
      this.urlByCanonicalMap.set(u.canonicalUrl, u);
    }

    for (const a of this.db.articles) {
      this.indexArticle(a);
    }

    for (const v of this.db.articleVersions) {
      const list = this.versionsByArticleMap.get(v.articleId) ?? [];
      list.push(v);
      this.versionsByArticleMap.set(v.articleId, list);
    }

    for (const p of this.db.provenance) {
      if (!p.articleId) continue;
      const list = this.provenanceByArticleMap.get(p.articleId) ?? [];
      list.push(p);
      this.provenanceByArticleMap.set(p.articleId, list);
    }

    for (const j of this.db.jobs) {
      this.jobByIdMap.set(j.id, j);
      this.jobByIdempotencyMap.set(j.idempotencyKey, j);
    }

    for (const r of this.db.runs) {
      this.runByIdMap.set(r.id, r);
    }

    for (const sq of this.db.searchQueries) {
      this.searchQueryByIdMap.set(sq.id, sq);
      this.searchQueryByFingerprintMap.set(sq.queryFingerprint, sq);
    }

    for (const se of this.db.stageEvents) {
      const list = this.stageEventsByRunMap.get(se.runId) ?? [];
      list.push(se);
      this.stageEventsByRunMap.set(se.runId, list);
    }

    for (const cs of this.db.contextSessions) {
      this.contextSessionByIdMap.set(cs.id, cs);
    }
    for (const cn of this.db.contextNodes) {
      const list = this.contextNodesBySessionMap.get(cn.sessionId) ?? [];
      list.push(cn);
      this.contextNodesBySessionMap.set(cn.sessionId, list);
    }
    for (const cq of this.db.contextQueries) {
      this.contextQueryByIdMap.set(cq.id, cq);
      const list = this.contextQueriesBySessionMap.get(cq.sessionId) ?? [];
      list.push(cq);
      this.contextQueriesBySessionMap.set(cq.sessionId, list);
    }
  }

  private indexArticle(article: CanonicalArticleRecord): void {
    this.articleByIdMap.set(article.id, article);
    this.articleByUrlMap.set(article.canonicalUrl, article);
    this.articleByHashMap.set(article.contentHash, article);
    for (const band of simhashLshBands(article.simhash)) {
      let bucket = this.simhashBuckets.get(band);
      if (!bucket) {
        bucket = new Set();
        this.simhashBuckets.set(band, bucket);
      }
      bucket.add(article.id);
    }
  }

  // DedupLookupIndex methods (O(1) + LSH band candidates)
  findByCanonicalUrl(url: string): CanonicalArticleRecord | null {
    return this.articleByUrlMap.get(url) ?? null;
  }

  findByContentHash(hash: string): CanonicalArticleRecord | null {
    return this.articleByHashMap.get(hash) ?? null;
  }

  findNearSimhashCandidates(simhash: string): CanonicalArticleRecord[] {
    const candidateIds = new Set<string>();
    for (const band of simhashLshBands(simhash)) {
      const bucket = this.simhashBuckets.get(band);
      if (!bucket) continue;
      for (const id of bucket) candidateIds.add(id);
    }
    const out: CanonicalArticleRecord[] = [];
    for (const id of candidateIds) {
      const art = this.articleByIdMap.get(id);
      if (art) out.push(art);
    }
    return out;
  }

  /**
   * Non-blocking debounced async persistence — eliminates the synchronous full-JSON rewrite bottleneck.
   */
  schedulePersist(): void {
    if (!this.filePath) return;
    this.persistDirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flush();
    }, 150);
    this.persistTimer.unref();
  }

  async flush(): Promise<void> {
    if (!this.filePath || !this.persistDirty) return;
    if (this.persistInFlight) {
      await this.persistInFlight;
      if (!this.persistDirty) return;
    }
    this.persistDirty = false;
    const target = this.filePath;
    const payload = JSON.stringify(this.db);

    this.persistInFlight = (async () => {
      const dir = path.dirname(target);
      await fsPromises.mkdir(dir, { recursive: true });
      const tmp = `${target}.tmp`;
      await fsPromises.writeFile(tmp, payload, 'utf8');
      await fsPromises.rename(tmp, target);
    })();

    try {
      await this.persistInFlight;
    } finally {
      this.persistInFlight = null;
    }
  }

  persist(): void {
    this.schedulePersist();
  }

  resetAll(): void {
    this.db = this.createEmptyDb();
    this.ensureSeedSources();
    this.rebuildIndexes();
    this.schedulePersist();
  }

  private ensureSeedSources(): void {
    for (const item of DEFAULT_SOURCES) {
      if (!this.db.sources.some((s) => s.id === item.source.id)) {
        this.db.sources.push({ ...item.source });
      }
      if (!this.db.discoverySources.some((c) => c.sourceId === item.config.sourceId)) {
        this.db.discoverySources.push({
          ...item.config,
          searchCapabilities: { ...item.config.searchCapabilities },
        });
      }
    }
  }

  emitTelemetry(event: Omit<LiveTelemetryEvent, 'timestamp'>): void {
    const full: LiveTelemetryEvent = {
      ...event,
      timestamp: new Date().toISOString(),
    };
    this.telemetry.emit('event', full);
  }

  // Sources
  getSources(): Array<{ source: SourceRecord; config: DiscoverySourceConfig }> {
    return Array.from(this.sourceByIdMap.values());
  }

  getSourceById(sourceId: string): { source: SourceRecord; config: DiscoverySourceConfig } | null {
    return this.sourceByIdMap.get(sourceId) ?? null;
  }

  updateSourceConfig(sourceId: string, patch: Partial<DiscoverySourceConfig>): DiscoverySourceConfig | null {
    const entry = this.sourceByIdMap.get(sourceId);
    if (!entry) return null;
    Object.assign(entry.config, patch, { updatedAt: new Date().toISOString() });
    this.schedulePersist();
    return entry.config;
  }

  // Discovered URLs
  getDiscoveredUrls(sourceId?: string): DiscoveredUrlRecord[] {
    if (!sourceId) return this.db.discoveredUrls;
    return this.db.discoveredUrls.filter((u) => u.sourceId === sourceId);
  }

  getDiscoveredUrlByCanonical(canonicalUrl: string): DiscoveredUrlRecord | null {
    return this.urlByCanonicalMap.get(canonicalUrl) ?? null;
  }

  upsertDiscoveredUrl(input: {
    canonicalUrl: string;
    rawUrl: string;
    sourceId: string;
    urlClassification: DiscoveredUrlRecord['urlClassification'];
    rejectionReason?: string | null;
  }): { record: DiscoveredUrlRecord; isNew: boolean } {
    const now = new Date().toISOString();
    const existing = this.urlByCanonicalMap.get(input.canonicalUrl);
    if (existing) {
      existing.lastDiscoveredAt = now;
      existing.discoveryCount += 1;
      if (existing.urlClassification === 'unknown' && input.urlClassification !== 'unknown') {
        existing.urlClassification = input.urlClassification;
      }
      if (input.rejectionReason !== undefined) {
        existing.rejectionReason = input.rejectionReason;
      }
      this.schedulePersist();
      return { record: existing, isNew: false };
    }

    const record: DiscoveredUrlRecord = {
      id: crypto.randomUUID(),
      canonicalUrl: input.canonicalUrl,
      rawUrl: input.rawUrl,
      sourceId: input.sourceId,
      urlClassification: input.urlClassification,
      rejectionReason: input.rejectionReason ?? null,
      firstDiscoveredAt: now,
      lastDiscoveredAt: now,
      discoveryCount: 1,
      fetchStatus: 'pending',
      httpStatus: null,
      etag: null,
      lastModified: null,
      articleId: null,
      lastError: null,
    };
    this.db.discoveredUrls.push(record);
    this.urlByIdMap.set(record.id, record);
    this.urlByCanonicalMap.set(record.canonicalUrl, record);
    this.schedulePersist();
    return { record, isNew: true };
  }

  updateDiscoveredUrl(id: string, patch: Partial<DiscoveredUrlRecord>): DiscoveredUrlRecord | null {
    const rec = this.urlByIdMap.get(id);
    if (!rec) return null;
    Object.assign(rec, patch);
    this.schedulePersist();
    return rec;
  }

  // Articles & Versions
  getArticles(): CanonicalArticleRecord[] {
    return this.db.articles;
  }

  getArticleById(id: string): CanonicalArticleRecord | null {
    return this.articleByIdMap.get(id) ?? null;
  }

  getArticleByCanonicalUrl(canonicalUrl: string): CanonicalArticleRecord | null {
    return this.articleByUrlMap.get(canonicalUrl) ?? null;
  }

  getArticleByContentHash(contentHash: string): CanonicalArticleRecord | null {
    return this.articleByHashMap.get(contentHash) ?? null;
  }

  insertArticle(article: CanonicalArticleRecord): CanonicalArticleRecord {
    this.db.articles.unshift(article);
    this.indexArticle(article);
    this.schedulePersist();
    if (this.postgres) {
      void this.postgres.upsertArticleBundle(article).catch((err) => {
        console.error('Postgres upsertArticleBundle error:', err);
      });
    }
    return article;
  }

  updateArticleVersion(
    articleId: string,
    next: Partial<CanonicalArticleRecord> & {
      title: string;
      body: string;
      bodyDualNumerals: string;
      contentHash: string;
      simhash: string;
      updatedAt: string;
      wordCount: number;
    },
  ): { article: CanonicalArticleRecord; versionRecord: ArticleVersionRecord } | null {
    const current = this.articleByIdMap.get(articleId);
    if (!current) return null;

    const versionRecord: ArticleVersionRecord = {
      id: crypto.randomUUID(),
      articleId: current.id,
      version: current.ingestVersion,
      title: current.title,
      body: current.body,
      contentHash: current.contentHash,
      capturedAt: new Date().toISOString(),
    };
    this.db.articleVersions.push(versionRecord);
    const verList = this.versionsByArticleMap.get(current.id) ?? [];
    verList.push(versionRecord);
    this.versionsByArticleMap.set(current.id, verList);

    Object.assign(current, next, { ingestVersion: current.ingestVersion + 1 });
    this.indexArticle(current);
    this.schedulePersist();
    if (this.postgres) {
      void this.postgres.upsertArticleBundle(current, versionRecord).catch((err) => {
        console.error('Postgres updateArticleVersion error:', err);
      });
    }
    return { article: current, versionRecord };
  }

  getArticleVersions(articleId: string): ArticleVersionRecord[] {
    return this.versionsByArticleMap.get(articleId) ?? [];
  }

  // Story Intelligence Bridge Persistence
  saveStoryIntelligence(context: StoryIntelligenceContext): void {
    this.db.storyIntelligence[context.articleId] = context;
    const article = this.articleByIdMap.get(context.articleId);
    if (article) {
      article.storyId = context.storyId;
      article.storyRelation = context.storyRelation;
    }
    this.schedulePersist();
  }

  getStoryIntelligence(articleId: string): StoryIntelligenceContext | null {
    return this.db.storyIntelligence[articleId] ?? null;
  }

  getAllStoryIntelligence(): Record<string, StoryIntelligenceContext> {
    return this.db.storyIntelligence;
  }

  // Provenance
  recordProvenance(
    input: Omit<ArticleDiscoveryProvenance, 'id' | 'discoveredAt'>,
  ): ArticleDiscoveryProvenance {
    const existing = this.db.provenance.find(
      (p) =>
        p.discoveredUrlId === input.discoveredUrlId &&
        p.engine === input.engine &&
        p.searchQueryId === input.searchQueryId,
    );
    if (existing) {
      if (input.articleId && !existing.articleId) {
        existing.articleId = input.articleId;
        const list = this.provenanceByArticleMap.get(input.articleId) ?? [];
        if (!list.includes(existing)) {
          list.push(existing);
          this.provenanceByArticleMap.set(input.articleId, list);
        }
        this.schedulePersist();
      }
      return existing;
    }
    const rec: ArticleDiscoveryProvenance = {
      ...input,
      id: crypto.randomUUID(),
      discoveredAt: new Date().toISOString(),
    };
    this.db.provenance.push(rec);
    if (rec.articleId) {
      const list = this.provenanceByArticleMap.get(rec.articleId) ?? [];
      list.push(rec);
      this.provenanceByArticleMap.set(rec.articleId, list);
    }
    this.schedulePersist();
    return rec;
  }

  linkProvenanceToArticle(discoveredUrlId: string, articleId: string): void {
    let changed = false;
    for (const p of this.db.provenance) {
      if (p.discoveredUrlId === discoveredUrlId && !p.articleId) {
        p.articleId = articleId;
        const list = this.provenanceByArticleMap.get(articleId) ?? [];
        if (!list.includes(p)) {
          list.push(p);
          this.provenanceByArticleMap.set(articleId, list);
        }
        changed = true;
      }
    }
    if (changed) this.schedulePersist();
  }

  getProvenanceByArticle(articleId: string): ArticleDiscoveryProvenance[] {
    return this.provenanceByArticleMap.get(articleId) ?? [];
  }

  getAllProvenance(): ArticleDiscoveryProvenance[] {
    return this.db.provenance;
  }

  // Search Queries & Results
  findSearchQueryByFingerprint(fingerprint: string): SearchQueryRecord | null {
    return this.searchQueryByFingerprintMap.get(fingerprint) ?? null;
  }

  findSearchQueryById(id: string): SearchQueryRecord | null {
    return this.searchQueryByIdMap.get(id) ?? null;
  }

  saveSearchQuery(record: SearchQueryRecord): SearchQueryRecord {
    this.db.searchQueries.unshift(record);
    this.searchQueryByIdMap.set(record.id, record);
    this.searchQueryByFingerprintMap.set(record.queryFingerprint, record);
    this.schedulePersist();
    return record;
  }

  updateSearchQuery(id: string, patch: Partial<SearchQueryRecord>): SearchQueryRecord | null {
    const rec = this.searchQueryByIdMap.get(id);
    if (!rec) return null;
    Object.assign(rec, patch);
    this.schedulePersist();
    return rec;
  }

  saveSearchResults(results: SearchQueryResultRecord[]): void {
    if (results.length === 0) return;
    this.db.searchQueryResults.push(...results);
    this.schedulePersist();
  }

  getSearchQueries(): SearchQueryRecord[] {
    return this.db.searchQueries;
  }

  getSearchResults(searchQueryId?: string): SearchQueryResultRecord[] {
    if (!searchQueryId) return this.db.searchQueryResults;
    return this.db.searchQueryResults.filter((r) => r.searchQueryId === searchQueryId);
  }

  // Context Sessions, Nodes & Query Candidates
  createContextSession(session: ContextDiscoverySession): ContextDiscoverySession {
    this.db.contextSessions.unshift(session);
    this.contextSessionByIdMap.set(session.id, session);
    this.schedulePersist();
    return session;
  }

  updateContextSession(
    id: string,
    patch: Partial<ContextDiscoverySession>,
  ): ContextDiscoverySession | null {
    const s = this.contextSessionByIdMap.get(id);
    if (!s) return null;
    Object.assign(s, patch, { updatedAt: new Date().toISOString() });
    this.schedulePersist();
    return s;
  }

  getContextSessions(): ContextDiscoverySession[] {
    return this.db.contextSessions;
  }

  addContextNode(node: ContextExpansionNode): ContextExpansionNode {
    const existing = (this.contextNodesBySessionMap.get(node.sessionId) ?? []).find(
      (n) => n.articleId === node.articleId,
    );
    if (existing) return existing;
    this.db.contextNodes.push(node);
    const list = this.contextNodesBySessionMap.get(node.sessionId) ?? [];
    list.push(node);
    this.contextNodesBySessionMap.set(node.sessionId, list);
    this.schedulePersist();
    return node;
  }

  getContextNodes(sessionId: string): ContextExpansionNode[] {
    return this.contextNodesBySessionMap.get(sessionId) ?? [];
  }

  addContextQueries(candidates: ContextQueryCandidate[]): void {
    if (candidates.length === 0) return;
    this.db.contextQueries.push(...candidates);
    for (const cq of candidates) {
      this.contextQueryByIdMap.set(cq.id, cq);
      const list = this.contextQueriesBySessionMap.get(cq.sessionId) ?? [];
      list.push(cq);
      this.contextQueriesBySessionMap.set(cq.sessionId, list);
    }
    this.schedulePersist();
  }

  markContextQueryDispatched(id: string): void {
    const q = this.contextQueryByIdMap.get(id);
    if (q) {
      q.dispatched = true;
      this.schedulePersist();
    }
  }

  getContextQueryById(id: string): ContextQueryCandidate | null {
    return this.contextQueryByIdMap.get(id) ?? null;
  }

  getContextQueries(sessionId?: string): ContextQueryCandidate[] {
    if (!sessionId) return this.db.contextQueries;
    return this.contextQueriesBySessionMap.get(sessionId) ?? [];
  }

  // Runs, Jobs & Outbox (no arbitrary 200/500 truncation)
  createRun(run: DiscoveryRunRecord): DiscoveryRunRecord {
    this.db.runs.unshift(run);
    this.runByIdMap.set(run.id, run);
    this.schedulePersist();
    this.emitTelemetry({
      type: 'run.started',
      runId: run.id,
      engine: run.engine,
      payload: { run },
    });
    return run;
  }

  getRunById(runId: string): DiscoveryRunRecord | null {
    return this.runByIdMap.get(runId) ?? null;
  }

  updateRun(id: string, patch: Partial<DiscoveryRunRecord>): DiscoveryRunRecord | null {
    const r = this.runByIdMap.get(id);
    if (!r) return null;
    Object.assign(r, patch);
    this.schedulePersist();
    this.emitTelemetry({
      type:
        r.status === 'paused'
          ? 'run.paused'
          : r.status === 'stopped'
            ? 'run.stopped'
            : r.status === 'completed' || r.status === 'partial' || r.status === 'failed'
              ? 'run.finished'
              : 'run.progress',
      runId: r.id,
      engine: r.engine,
      payload: { run: r },
    });
    return r;
  }

  getRuns(limit?: number): DiscoveryRunRecord[] {
    return typeof limit === 'number' ? this.db.runs.slice(0, limit) : this.db.runs;
  }

  upsertJob(job: DiscoveryJobRecord): { job: DiscoveryJobRecord; deduplicated: boolean } {
    const existing = this.jobByIdempotencyMap.get(job.idempotencyKey);
    if (existing) {
      return { job: existing, deduplicated: true };
    }
    this.db.jobs.unshift(job);
    this.jobByIdMap.set(job.id, job);
    this.jobByIdempotencyMap.set(job.idempotencyKey, job);
    this.schedulePersist();
    return { job, deduplicated: false };
  }

  updateJob(id: string, patch: Partial<DiscoveryJobRecord>): DiscoveryJobRecord | null {
    const j = this.jobByIdMap.get(id);
    if (!j) return null;
    Object.assign(j, patch, { updatedAt: new Date().toISOString() });
    this.schedulePersist();
    return j;
  }

  getJobs(limit?: number): DiscoveryJobRecord[] {
    return typeof limit === 'number' ? this.db.jobs.slice(0, limit) : this.db.jobs;
  }

  appendOutboxEvent(topic: string, payload: Record<string, unknown>): OutboxEventRecord {
    const evt: OutboxEventRecord = {
      id: this.db.nextOutboxSeq++,
      topic,
      payload,
      createdAt: new Date().toISOString(),
      publishedAt: null,
    };
    this.db.outbox.unshift(evt);
    this.schedulePersist();
    return evt;
  }

  getOutboxEvents(limit?: number): OutboxEventRecord[] {
    return typeof limit === 'number' ? this.db.outbox.slice(0, limit) : this.db.outbox;
  }

  // Chronological Stage Events
  recordStageEvent(input: {
    runId: string;
    engine: DiscoveryEngineType;
    sourceId: string | null;
    stageName: string;
    status: RunStageEventRecord['status'];
    startedAt?: string;
    finishedAt?: string | null;
    durationMs?: number;
    itemsIn?: number;
    itemsOut?: number;
    detail?: Record<string, unknown>;
  }): RunStageEventRecord {
    const now = new Date().toISOString();
    const record: RunStageEventRecord = {
      id: crypto.randomUUID(),
      runId: input.runId,
      engine: input.engine,
      sourceId: input.sourceId,
      stageName: input.stageName,
      status: input.status,
      startedAt: input.startedAt ?? now,
      finishedAt: input.finishedAt ?? (input.status === 'started' ? null : now),
      durationMs: input.durationMs ?? 0,
      itemsIn: input.itemsIn ?? 0,
      itemsOut: input.itemsOut ?? 0,
      detail: input.detail ?? {},
    };
    this.db.stageEvents.push(record);
    const list = this.stageEventsByRunMap.get(record.runId) ?? [];
    list.push(record);
    this.stageEventsByRunMap.set(record.runId, list);
    this.schedulePersist();
    this.emitTelemetry({
      type: 'stage.event',
      runId: record.runId,
      engine: record.engine,
      payload: { stageEvent: record },
    });
    return record;
  }

  getStageEvents(runId: string): RunStageEventRecord[] {
    return this.stageEventsByRunMap.get(runId) ?? [];
  }

  // Searchable Structured Execution Logs
  appendLog(input: {
    level: ExecutionLogRecord['level'];
    runId?: string | null;
    engine?: DiscoveryEngineType | null;
    sourceId?: string | null;
    stage: string;
    url?: string | null;
    message: string;
    errorCode?: string | null;
    context?: Record<string, unknown>;
  }): ExecutionLogRecord {
    const entry: ExecutionLogRecord = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: input.level,
      runId: input.runId ?? null,
      engine: input.engine ?? null,
      sourceId: input.sourceId ?? null,
      stage: input.stage,
      url: input.url ?? null,
      message: input.message,
      errorCode: input.errorCode ?? null,
      context: input.context ?? {},
    };
    this.db.logs.unshift(entry);
    if (this.db.logs.length > MAX_EXECUTION_LOGS) {
      this.db.logs.length = MAX_EXECUTION_LOGS;
    }
    this.schedulePersist();
    this.emitTelemetry({
      type: 'log.entry',
      runId: entry.runId,
      engine: entry.engine,
      payload: { log: entry },
    });
    return entry;
  }

  queryLogs(filters?: {
    runId?: string;
    engine?: DiscoveryEngineType;
    sourceId?: string;
    level?: ExecutionLogRecord['level'];
    q?: string;
    limit?: number;
  }): ExecutionLogRecord[] {
    const q = filters?.q?.trim().toLowerCase();
    const filtered = this.db.logs.filter((log) => {
      if (filters?.runId && log.runId !== filters.runId) return false;
      if (filters?.engine && log.engine !== filters.engine) return false;
      if (filters?.sourceId && log.sourceId !== filters.sourceId) return false;
      if (filters?.level && log.level !== filters.level) return false;
      if (q) {
        const hay = `${log.message} ${log.stage} ${log.url ?? ''} ${log.errorCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 500);
    return filtered.slice(0, limit);
  }
}
