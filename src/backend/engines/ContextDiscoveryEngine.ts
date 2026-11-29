import crypto from 'node:crypto';
import type {
  CanonicalArticleRecord,
  ContextDiscoverySession,
  ContextExpansionNode,
  ContextQueryCandidate,
  DiscoveryRunRecord,
  IngestionResult,
  StoryIntelligenceContext,
} from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';
import { IngestionPipeline } from '../pipeline/IngestionPipeline.ts';
import { StoryIntelligenceBridge } from '../integration/StoryIntelligenceBridge.ts';
import { SearchToScrapeEngine } from './SearchToScrapeEngine.ts';
import { KeywordExpansionEngine } from './KeywordExpansionEngine.ts';
import { DiscoveryQueue } from '../queue/DiscoveryQueue.ts';
import type { FetchMode } from '../compliance/ResourceFetcher.ts';
import { normalizeUrl } from '../pipeline/TextNormalizer.ts';
import { computePercentile, createEmptyRunMetrics } from './HomepageDiscoveryEngine.ts';

export interface ContextDiscoveryInput {
  articleId?: string;
  seedArticle?: {
    title: string;
    body: string;
    sourceId?: string;
    url?: string;
  };
  sourceIds?: string[];
  mode?: FetchMode;
  maxDepth?: number;
  maxQueryBudget?: number;
  maxPerSourceSearches?: number;
  noveltyThreshold?: number;
  relevanceThreshold?: number;
  forceRefresh?: boolean;
  validateImages?: boolean;
  useGemini?: boolean;
  runId?: string;
}

export interface ContextDiscoveryRunResult {
  run: DiscoveryRunRecord;
  session: ContextDiscoverySession;
  nodes: ContextExpansionNode[];
  queries: ContextQueryCandidate[];
  discoveredArticles: IngestionResult[];
}

export class ContextDiscoveryEngine {
  private readonly keywordExpander = new KeywordExpansionEngine();

  constructor(
    private readonly store: DiscoveryStore,
    private readonly intelligenceBridge: StoryIntelligenceBridge,
    private readonly ingestion: IngestionPipeline,
    private readonly searchEngine: SearchToScrapeEngine,
    private readonly queue: DiscoveryQueue,
  ) {}

  private computeNovelty(
    context: StoryIntelligenceContext,
    seenEntityIds: Set<string>,
    seenClaimTexts: Set<string>,
    seenPhases: Set<string>,
  ): {
    noveltyScore: number;
    newEntities: string[];
    newClaims: string[];
    newPhase: boolean;
  } {
    const newEntities: string[] = [];
    for (const ent of context.entities) {
      const key = ent.entityId || ent.canonicalBn;
      if (!seenEntityIds.has(key)) {
        newEntities.push(ent.canonicalBn);
      }
    }

    const newClaims: string[] = [];
    for (const claim of context.claims) {
      const normalized = claim.text.slice(0, 60);
      if (!seenClaimTexts.has(normalized)) {
        newClaims.push(claim.text);
      }
    }

    const newPhase = !seenPhases.has(context.eventSignature.eventPhase);

    const entityGain = Math.min(1, newEntities.length / 3);
    const claimGain = Math.min(1, newClaims.length / 3);
    const phaseBonus = newPhase ? 0.2 : 0;

    const noveltyScore = Math.min(
      1,
      Math.round((entityGain * 0.45 + claimGain * 0.35 + phaseBonus) * 100) / 100,
    );

    return { noveltyScore, newEntities, newClaims, newPhase };
  }

  async run(input: ContextDiscoveryInput): Promise<ContextDiscoveryRunResult> {
    const mode: FetchMode = input.mode ?? 'fixture';
    const maxDepth = Math.max(0, Math.min(input.maxDepth ?? 2, 4));
    const maxQueryBudget = Math.max(1, Math.min(input.maxQueryBudget ?? 8, 25));
    const maxPerSourceSearches = Math.max(1, input.maxPerSourceSearches ?? 5);
    const noveltyThreshold = input.noveltyThreshold ?? 0.25;
    const relevanceThreshold = input.relevanceThreshold ?? 0.25;
    const forceRefresh = input.forceRefresh ?? false;
    const validateImages = input.validateImages ?? true;
    const useGemini = input.useGemini ?? false;

    const runId = input.runId ?? crypto.randomUUID();
    const startMs = Date.now();
    this.queue.initRunControl(runId);

    const existingRun = this.store.getRunById(runId);
    const run =
      existingRun ??
      this.store.createRun({
        id: runId,
        engine: 'context_discovery',
        status: 'running',
        triggerType: 'manual',
        configSnapshot: {
          mode,
          maxDepth,
          maxQueryBudget,
          maxPerSourceSearches,
          noveltyThreshold,
          relevanceThreshold,
          forceRefresh,
          validateImages,
          useGemini,
        },
        currentOperation: 'Resolving root seed article',
        currentUrl: null,
        currentSourceId: null,
        metrics: createEmptyRunMetrics(),
        errorSummary: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      });

    // 1. Resolve or ingest root seed article
    const seedStageStart = Date.now();
    let rootArticle: CanonicalArticleRecord | null = input.articleId
      ? this.store.getArticleById(input.articleId)
      : null;

    if (!rootArticle && input.seedArticle) {
      const defaultSource =
        (input.seedArticle.sourceId
          ? this.store.getSourceById(input.seedArticle.sourceId)
          : null) ?? this.store.getSources()[0];
      const seedUrl = normalizeUrl(
        input.seedArticle.url ||
          `${defaultSource.config.homepageUrl}/bangladesh/seed-${Date.now()}`,
      );
      const { record: urlRec } = this.store.upsertDiscoveredUrl({
        canonicalUrl: seedUrl,
        rawUrl: seedUrl,
        sourceId: defaultSource.source.id,
        urlClassification: 'article',
      });
      const seedIng = await this.ingestion.ingest(
        {
          sourceId: defaultSource.source.id,
          url: seedUrl,
          canonicalUrl: seedUrl,
          title: input.seedArticle.title,
          body: input.seedArticle.body,
          language: 'bn',
          publishedAt: new Date().toISOString(),
          fetchedAt: new Date().toISOString(),
        },
        {
          engine: 'context_discovery',
          discoveredUrlId: urlRec.id,
          sourceId: defaultSource.source.id,
          runId,
          discoveryDepth: 0,
          relevanceScore: 1,
          explanation: 'Seed article submitted directly to Engine 3 Context-Aware Discovery',
        },
        { useGemini },
      );
      rootArticle = seedIng.article;
    }

    if (!rootArticle) {
      this.queue.cleanupRunControl(runId);
      this.store.updateRun(runId, {
        status: 'failed',
        errorSummary: 'No valid root articleId or seedArticle provided.',
        finishedAt: new Date().toISOString(),
      });
      throw new Error('ContextDiscoveryEngine requires a valid articleId or seedArticle.');
    }

    this.store.recordStageEvent({
      runId,
      engine: 'context_discovery',
      sourceId: rootArticle.sourceId,
      stageName: 'seed_selection',
      status: 'completed',
      durationMs: Date.now() - seedStageStart,
      itemsIn: 1,
      itemsOut: 1,
      detail: { rootArticleId: rootArticle.id, rootTitle: rootArticle.title },
    });

    const ctxStart = Date.now();
    const rootContext =
      this.store.getStoryIntelligence(rootArticle.id) ??
      (await this.intelligenceBridge.handoffArticle(rootArticle, { useGemini }));
    this.store.recordStageEvent({
      runId,
      engine: 'context_discovery',
      sourceId: rootArticle.sourceId,
      stageName: 'context_analysis',
      status: 'completed',
      durationMs: Date.now() - ctxStart,
      itemsIn: 1,
      itemsOut: rootContext.entities.length,
      detail: {
        entities: rootContext.entities.length,
        claims: rootContext.claims.length,
        eventPhase: rootContext.eventSignature.eventPhase,
      },
    });

    const session = this.store.createContextSession({
      id: crypto.randomUUID(),
      rootArticleId: rootArticle.id,
      rootStoryId: rootContext.storyId,
      rootTitle: rootArticle.title,
      maxDepth,
      maxQueryBudget,
      queriesUsed: 0,
      maxPerSourceSearches,
      noveltyThreshold,
      relevanceThreshold,
      status: 'active',
      stopReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const seenEntityIds = new Set<string>();
    const seenClaimTexts = new Set<string>();
    const seenPhases = new Set<string>();
    const seenQueryFingerprints = new Set<string>();
    const perSourceSearchCount = new Map<string, number>();
    const discoveredArticles: IngestionResult[] = [];
    const allGeneratedQueries: ContextQueryCandidate[] = [];
    const createdNodes: ContextExpansionNode[] = [];
    const stepLatencies: number[] = [];

    const frontier: Array<{
      article: CanonicalArticleRecord;
      context: StoryIntelligenceContext;
      parentNodeId: string | null;
      parentQueryId: string | null;
      depth: number;
    }> = [
      {
        article: rootArticle,
        context: rootContext,
        parentNodeId: null,
        parentQueryId: null,
        depth: 0,
      },
    ];

    let queriesUsed = 0;
    let stopStatus: ContextDiscoverySession['status'] = 'completed';
    let stopReason = 'Exhausted expansion frontier cleanly.';
    let stoppedByUser = false;

    try {
      while (frontier.length > 0) {
        await this.queue.checkpointRun(runId);

        const current = frontier.shift()!;
        const stepStart = Date.now();
        run.metrics.maxDepthReached = Math.max(run.metrics.maxDepthReached, current.depth);

        const novelty =
          current.depth === 0
            ? {
                noveltyScore: 1.0,
                newEntities: current.context.entities.map((e) => e.canonicalBn),
                newClaims: current.context.claims.map((c) => c.text),
                newPhase: true,
              }
            : this.computeNovelty(current.context, seenEntityIds, seenClaimTexts, seenPhases);

        for (const e of current.context.entities) {
          seenEntityIds.add(e.entityId || e.canonicalBn);
        }
        for (const c of current.context.claims) {
          seenClaimTexts.add(c.text.slice(0, 60));
        }
        seenPhases.add(current.context.eventSignature.eventPhase);

        let decision: ContextExpansionNode['expansionDecision'] = 'expanded';
        let decisionReason = '';

        if (current.depth >= maxDepth) {
          decision = 'skipped_max_depth';
          decisionReason = `Reached configured maxDepth (${maxDepth}); halting deeper recursion.`;
          stopStatus = 'stopped_depth';
          stopReason = decisionReason;
        } else if (queriesUsed >= maxQueryBudget) {
          decision = 'skipped_budget';
          decisionReason = `Query budget exhausted (${queriesUsed}/${maxQueryBudget}).`;
          stopStatus = 'stopped_budget';
          stopReason = decisionReason;
        } else if (current.depth > 0 && novelty.noveltyScore < noveltyThreshold) {
          decision = 'skipped_low_novelty';
          decisionReason = `Novelty score ${novelty.noveltyScore} below threshold ${noveltyThreshold}; stopping branch.`;
        } else {
          decision = 'expanded';
          decisionReason =
            current.depth === 0
              ? `Root context analyzed (${current.context.entities.length} entities, ${current.context.claims.length} claims, phase: ${current.context.eventSignature.eventPhase}).`
              : `Contributed ${novelty.newEntities.length} new entities and ${novelty.newClaims.length} new claims (novelty ${novelty.noveltyScore} >= ${noveltyThreshold}).`;
        }

        const node = this.store.addContextNode({
          id: crypto.randomUUID(),
          sessionId: session.id,
          articleId: current.article.id,
          articleTitle: current.article.title,
          sourceId: current.article.sourceId,
          parentNodeId: current.parentNodeId,
          parentQueryId: current.parentQueryId,
          depth: current.depth,
          noveltyScore: novelty.noveltyScore,
          newEntities: novelty.newEntities,
          newClaims: novelty.newClaims,
          expansionDecision: decision,
          decisionReason,
          createdAt: new Date().toISOString(),
        });
        createdNodes.push(node);

        this.store.recordStageEvent({
          runId,
          engine: 'context_discovery',
          sourceId: current.article.sourceId,
          stageName: 'novelty_evaluation',
          status: decision === 'expanded' ? 'completed' : 'skipped',
          durationMs: Date.now() - stepStart,
          itemsIn: 1,
          itemsOut: decision === 'expanded' ? 1 : 0,
          detail: {
            depth: current.depth,
            noveltyScore: novelty.noveltyScore,
            decision,
            decisionReason,
          },
        });

        if (decision !== 'expanded') {
          continue;
        }

        run.metrics.contextExpansions += 1;
        this.store.updateRun(runId, {
          currentOperation: `Expanding context queries at depth ${current.depth} for "${current.article.title.slice(0, 48)}"`,
          currentUrl: current.article.canonicalUrl,
          currentSourceId: current.article.sourceId,
          metrics: run.metrics,
        });

        const kwStart = Date.now();
        const candidates = await this.queue.executeTracked(
          {
            runId,
            jobType: 'keyword_generation',
            idempotencyKey: `kwgen:${session.id}:${node.id}`,
            sourceId: current.article.sourceId,
            payload: { articleId: current.article.id, depth: current.depth },
          },
          () =>
            this.keywordExpander.generateCandidates({
              sessionId: session.id,
              nodeId: node.id,
              context: current.context,
              alreadySeenFingerprints: seenQueryFingerprints,
              useGemini,
            }),
        );

        this.store.recordStageEvent({
          runId,
          engine: 'context_discovery',
          sourceId: current.article.sourceId,
          stageName: 'keyword_generation',
          status: 'completed',
          durationMs: Date.now() - kwStart,
          itemsIn: 1,
          itemsOut: candidates.length,
          detail: { depth: current.depth, generated: candidates.length },
        });

        const remainingBudget = maxQueryBudget - queriesUsed;
        const toDispatch = candidates.slice(0, remainingBudget);
        this.store.addContextQueries(candidates);
        allGeneratedQueries.push(...candidates);

        if (toDispatch.length === 0) {
          continue;
        }

        const eligibleSources = this.store
          .getSources()
          .filter((s) => {
            if (
              input.sourceIds &&
              input.sourceIds.length > 0 &&
              !input.sourceIds.includes(s.source.id)
            ) {
              return false;
            }
            const count = perSourceSearchCount.get(s.source.id) ?? 0;
            return s.config.enabled && count < maxPerSourceSearches;
          })
          .map((s) => s.source.id);

        if (eligibleSources.length === 0) {
          stopStatus = 'stopped_budget';
          stopReason = `Per-source search budget (${maxPerSourceSearches}) reached across all configured outlets.`;
          break;
        }

        for (const candidate of toDispatch) {
          await this.queue.checkpointRun(runId);

          if (queriesUsed >= maxQueryBudget) {
            stopStatus = 'stopped_budget';
            stopReason = `Reached maxQueryBudget (${maxQueryBudget}).`;
            break;
          }

          queriesUsed += 1;
          this.store.markContextQueryDispatched(candidate.id);

          for (const sid of eligibleSources) {
            perSourceSearchCount.set(sid, (perSourceSearchCount.get(sid) ?? 0) + 1);
          }

          const dispatchStart = Date.now();
          // Reuse Engine Two (SearchToScrapeEngine) — respects query dedup cache unless forceRefresh requested
          const dispatchRes = await this.searchEngine.run({
            runId,
            mode,
            sourceIds: eligibleSources,
            relevanceThreshold,
            forceRefresh,
            validateImages,
            useGemini,
            queries: [
              {
                queryText: candidate.queryText,
                parentArticleId: current.article.id,
                parentStoryId: current.context.storyId,
                contextQueryId: candidate.id,
                engine: 'context_discovery',
                depth: current.depth + 1,
                contextGenerationVersion: candidate.generationVersion,
              },
            ],
          });
          stepLatencies.push(Date.now() - dispatchStart);

          for (const exec of dispatchRes.executions) {
            for (const ing of exec.ingestions) {
              discoveredArticles.push(ing);
              if (!ing.article) continue;

              if (ing.status === 'created' || ing.status === 'duplicate_near') {
                run.metrics.newInformationYield += 1;
              }

              const childCtx =
                ing.storyIntelligence ??
                this.store.getStoryIntelligence(ing.article.id) ??
                (await this.intelligenceBridge.handoffArticle(ing.article, { useGemini }));

              const alreadyQueuedOrVisited =
                createdNodes.some((n) => n.articleId === ing.article!.id) ||
                frontier.some((f) => f.article.id === ing.article!.id);

              if (!alreadyQueuedOrVisited) {
                frontier.push({
                  article: ing.article,
                  context: childCtx,
                  parentNodeId: node.id,
                  parentQueryId: candidate.id,
                  depth: current.depth + 1,
                });
              }
            }
          }
        }
      }
    } catch (err) {
      if (this.queue.isRunStopped(runId)) {
        stoppedByUser = true;
        stopStatus = 'stopped_by_user';
        stopReason = 'Stopped by user from Testing Studio.';
      } else {
        throw err;
      }
    } finally {
      this.queue.cleanupRunControl(runId);
    }

    if (
      !stoppedByUser &&
      stopStatus === 'completed' &&
      createdNodes.some((n) => n.expansionDecision === 'skipped_low_novelty') &&
      discoveredArticles.length === 0
    ) {
      stopStatus = 'stopped_no_novelty';
      stopReason = 'Stopped because newly analyzed articles did not cross novelty threshold.';
    }

    this.store.recordStageEvent({
      runId,
      engine: 'context_discovery',
      sourceId: null,
      stageName: 'stopping_decision',
      status: stoppedByUser ? 'skipped' : 'completed',
      durationMs: Date.now() - startMs,
      itemsIn: createdNodes.length,
      itemsOut: discoveredArticles.length,
      detail: { stopStatus, stopReason, queriesUsed, maxQueryBudget },
    });

    const updatedSession = this.store.updateContextSession(session.id, {
      queriesUsed,
      status: stopStatus,
      stopReason,
    })!;

    const sortedLat = [...stepLatencies].sort((a, b) => a - b);
    run.metrics.averageLatencyMs = Date.now() - startMs;
    run.metrics.p50LatencyMs = computePercentile(sortedLat, 50);
    run.metrics.p95LatencyMs = computePercentile(sortedLat, 95);
    run.metrics.p99LatencyMs = computePercentile(sortedLat, 99);

    const finalRun = this.store.updateRun(runId, {
      status: stoppedByUser ? 'stopped' : 'completed',
      currentOperation: stoppedByUser ? 'Stopped by user' : `Context discovery finished (${stopStatus})`,
      currentUrl: null,
      currentSourceId: null,
      metrics: run.metrics,
      finishedAt: new Date().toISOString(),
    })!;

    this.store.appendLog({
      level: stoppedByUser ? 'warn' : 'info',
      runId,
      engine: 'context_discovery',
      stage: 'complete',
      message: `Context Discovery finished (${stopStatus}): ${createdNodes.length} nodes, ${allGeneratedQueries.length} queries generated, ${run.metrics.newInformationYield} new articles.`,
      context: { stopReason },
    });

    return {
      run: finalRun,
      session: updatedSession,
      nodes: createdNodes,
      queries: allGeneratedQueries,
      discoveredArticles,
    };
  }
}
