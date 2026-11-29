import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { DiscoverySystem } from './src/backend/DiscoverySystem.ts';
import { createEmptyRunMetrics } from './src/backend/engines/HomepageDiscoveryEngine.ts';
import type { DiscoveryEngineType, ExecutionLogRecord, LiveTelemetryEvent } from './src/backend/types.ts';

const toggleSourceSchema = z.object({
  enabled: z.boolean().optional(),
  retentionPolicy: z.enum(['full_permitted', 'excerpt_only', 'metadata_only']).optional(),
  rateLimitRpm: z.number().int().min(1).max(240).optional(),
  concurrencyLimit: z.number().int().min(1).max(8).optional(),
});

const homepageRunSchema = z.object({
  sourceIds: z.array(z.string().min(1)).optional(),
  mode: z.enum(['fixture', 'live']).optional(),
  revisitExisting: z.boolean().optional(),
  validateImages: z.boolean().optional(),
  useGemini: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(12).optional(),
  async: z.boolean().optional(),
});

const searchRunSchema = z.object({
  queries: z.array(z.string().trim().min(1)).min(1, 'Provide at least one non-empty search query.'),
  sourceIds: z.array(z.string().min(1)).optional(),
  mode: z.enum(['fixture', 'live']).optional(),
  maxPagesPerSource: z.number().int().min(1).max(5).optional(),
  relevanceThreshold: z.number().min(0).max(1).optional(),
  forceRefresh: z.boolean().optional(),
  validateImages: z.boolean().optional(),
  useGemini: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(12).optional(),
  async: z.boolean().optional(),
});

const contextRunSchema = z
  .object({
    articleId: z.string().min(1).optional(),
    seedArticle: z
      .object({
        title: z.string().trim().min(3),
        body: z.string().trim().min(10),
        sourceId: z.string().optional(),
        url: z.string().url().optional(),
      })
      .optional(),
    sourceIds: z.array(z.string().min(1)).optional(),
    mode: z.enum(['fixture', 'live']).optional(),
    maxDepth: z.number().int().min(0).max(4).optional(),
    maxQueryBudget: z.number().int().min(1).max(25).optional(),
    maxPerSourceSearches: z.number().int().min(1).max(10).optional(),
    noveltyThreshold: z.number().min(0).max(1).optional(),
    relevanceThreshold: z.number().min(0).max(1).optional(),
    forceRefresh: z.boolean().optional(),
    validateImages: z.boolean().optional(),
    useGemini: z.boolean().optional(),
    async: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.articleId || data.seedArticle), {
    message: 'Provide either an existing articleId or a seedArticle with title and body.',
  });

function createApiKeyGuard() {
  const configuredKey = process.env.DISCOVERY_API_KEY?.trim();
  return (req: Request, res: Response, next: NextFunction) => {
    if (!configuredKey) {
      next();
      return;
    }
    const headerKey =
      (typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : null) ??
      (typeof req.headers.authorization === 'string' &&
      req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : null);

    if (!headerKey || headerKey !== configuredKey) {
      res.status(401).json({ error: 'Unauthorized: invalid or missing DISCOVERY_API_KEY.' });
      return;
    }
    next();
  };
}

function attachSseStream(
  req: Request,
  res: Response,
  discovery: DiscoverySystem,
  filterRunId?: string,
) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (eventName: string, data: unknown) => {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('connected', {
    runId: filterRunId ?? null,
    timestamp: new Date().toISOString(),
  });

  if (filterRunId) {
    const currentRun = discovery.store.getRunById(filterRunId);
    if (currentRun) {
      sendEvent('run.snapshot', {
        run: currentRun,
        stageEvents: discovery.store.getStageEvents(filterRunId),
      });
    }
  }

  const onTelemetry = (event: LiveTelemetryEvent) => {
    if (filterRunId && event.runId !== filterRunId) return;
    sendEvent(event.type, event);
  };

  discovery.store.telemetry.on('event', onTelemetry);

  const heartbeat = setInterval(() => {
    res.write(`: heartbeat ${Date.now()}\n\n`);
  }, 15_000);
  heartbeat.unref();

  req.on('close', () => {
    clearInterval(heartbeat);
    discovery.store.telemetry.off('event', onTelemetry);
  });
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  const discovery = new DiscoverySystem();
  const requireMutatingAuth = createApiKeyGuard();

  app.use(express.json({ limit: '1mb' }));

  // Health, Overview & Metrics
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'dekhi-discovery-backend',
      geminiConfigured: discovery.intelligenceBridge.hasGeminiConfigured(),
      externalSidecarConfigured: discovery.intelligenceBridge.hasExternalServiceConfigured(),
      postgresConfigured: Boolean(discovery.store.postgres),
      queue: discovery.queue.getStats(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/overview', (_req, res) => {
    res.json(discovery.getOverview());
  });

  app.get('/api/metrics', (_req, res) => {
    res.json(discovery.getMetrics());
  });

  // Sources Registry
  app.get('/api/sources', (_req, res) => {
    const urls = discovery.store.getDiscoveredUrls();
    const articles = discovery.store.getArticles();
    const sources = discovery.store.getSources().map(({ source, config }) => {
      const sourceArticles = articles.filter((a) => a.sourceId === source.id);
      const sourceUrls = urls.filter((u) => u.sourceId === source.id);
      return {
        source,
        config,
        stats: {
          discoveredUrls: sourceUrls.length,
          fetchedArticles: sourceArticles.length,
          completeArticles: sourceArticles.filter((a) => a.contentCompleteness === 'complete').length,
          missingImages: sourceArticles.filter((a) => !a.mainImageUrl).length,
          paywallSkipped: sourceUrls.filter((u) => u.fetchStatus === 'paywall_skipped').length,
          failedUrls: sourceUrls.filter((u) => u.fetchStatus === 'failed').length,
        },
      };
    });
    res.json({ sources });
  });

  app.post('/api/sources/:id/toggle', requireMutatingAuth, (req, res) => {
    const sourceId = req.params.id;
    const entry = discovery.store.getSourceById(sourceId);
    if (!entry) {
      res.status(404).json({ error: 'Source not found' });
      return;
    }
    const parsed = toggleSourceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid source patch' });
      return;
    }

    const patch: Record<string, unknown> = {
      enabled:
        typeof parsed.data.enabled === 'boolean' ? parsed.data.enabled : !entry.config.enabled,
    };
    if (parsed.data.retentionPolicy) patch.retentionPolicy = parsed.data.retentionPolicy;
    if (parsed.data.rateLimitRpm !== undefined) patch.rateLimitRpm = parsed.data.rateLimitRpm;
    if (parsed.data.concurrencyLimit !== undefined) {
      patch.concurrencyLimit = parsed.data.concurrencyLimit;
    }

    const updated = discovery.store.updateSourceConfig(sourceId, patch);
    res.json({ source: entry.source, config: updated });
  });

  // Engine One — Homepage Discovery
  app.post('/api/engines/homepage/run', requireMutatingAuth, async (req, res) => {
    const parsed = homepageRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' });
      return;
    }
    const opts = parsed.data;

    try {
      if (opts.async) {
        const runId = crypto.randomUUID();
        discovery.store.createRun({
          id: runId,
          engine: 'homepage_discovery',
          status: 'running',
          triggerType: 'manual',
          configSnapshot: {
            mode: opts.mode ?? 'fixture',
            revisitExisting: Boolean(opts.revisitExisting),
            validateImages: opts.validateImages ?? true,
            sourceIds: opts.sourceIds ?? 'all_enabled',
          },
          currentOperation: 'Queued async homepage discovery run',
          currentUrl: null,
          currentSourceId: null,
          metrics: createEmptyRunMetrics(),
          errorSummary: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        });

        void discovery.engineOne
          .run({
            runId,
            sourceIds: opts.sourceIds,
            mode: opts.mode ?? 'fixture',
            revisitExisting: Boolean(opts.revisitExisting),
            validateImages: opts.validateImages ?? true,
            useGemini: Boolean(opts.useGemini),
            concurrency: opts.concurrency,
            triggerType: 'manual',
          })
          .catch((err) => {
            discovery.store.updateRun(runId, {
              status: 'failed',
              errorSummary: err instanceof Error ? err.message : String(err),
              finishedAt: new Date().toISOString(),
            });
          });

        res.status(202).json({ runId, status: 'running', engine: 'homepage_discovery' });
        return;
      }

      const result = await discovery.engineOne.run({
        sourceIds: opts.sourceIds,
        mode: opts.mode ?? 'fixture',
        revisitExisting: Boolean(opts.revisitExisting),
        validateImages: opts.validateImages ?? true,
        useGemini: Boolean(opts.useGemini),
        concurrency: opts.concurrency,
        triggerType: 'manual',
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Homepage discovery execution failed',
      });
    }
  });

  // Engine Two — Search-to-Scrape
  app.post('/api/engines/search/run', requireMutatingAuth, async (req, res) => {
    const parsed = searchRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid search payload' });
      return;
    }
    const opts = parsed.data;
    const cleanQueries = opts.queries.map((queryText) => ({ queryText }));

    try {
      if (opts.async) {
        const runId = crypto.randomUUID();
        discovery.store.createRun({
          id: runId,
          engine: 'search_discovery',
          status: 'running',
          triggerType: 'manual',
          configSnapshot: {
            mode: opts.mode ?? 'fixture',
            queryCount: cleanQueries.length,
            relevanceThreshold: opts.relevanceThreshold ?? 0.25,
            forceRefresh: Boolean(opts.forceRefresh),
          },
          currentOperation: 'Queued async search-to-scrape run',
          currentUrl: null,
          currentSourceId: null,
          metrics: createEmptyRunMetrics(),
          errorSummary: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        });

        void discovery.engineTwo
          .run({
            runId,
            queries: cleanQueries,
            sourceIds: opts.sourceIds,
            mode: opts.mode ?? 'fixture',
            maxPagesPerSource: opts.maxPagesPerSource ?? 1,
            relevanceThreshold: opts.relevanceThreshold ?? 0.25,
            forceRefresh: Boolean(opts.forceRefresh),
            validateImages: opts.validateImages ?? true,
            useGemini: Boolean(opts.useGemini),
            concurrency: opts.concurrency,
          })
          .catch((err) => {
            discovery.store.updateRun(runId, {
              status: 'failed',
              errorSummary: err instanceof Error ? err.message : String(err),
              finishedAt: new Date().toISOString(),
            });
          });

        res.status(202).json({ runId, status: 'running', engine: 'search_discovery' });
        return;
      }

      const result = await discovery.engineTwo.run({
        queries: cleanQueries,
        sourceIds: opts.sourceIds,
        mode: opts.mode ?? 'fixture',
        maxPagesPerSource: opts.maxPagesPerSource ?? 1,
        relevanceThreshold: opts.relevanceThreshold ?? 0.25,
        forceRefresh: Boolean(opts.forceRefresh),
        validateImages: opts.validateImages ?? true,
        useGemini: Boolean(opts.useGemini),
        concurrency: opts.concurrency,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Search-to-Scrape execution failed',
      });
    }
  });

  app.get('/api/search-queries', (_req, res) => {
    const queries = discovery.store.getSearchQueries();
    const results = discovery.store.getSearchResults();
    res.json({
      queries: queries.map((q) => ({
        ...q,
        results: results.filter((r) => r.searchQueryId === q.id),
      })),
    });
  });

  // Engine Three — Context-Aware Recursive Discovery
  app.post('/api/engines/context/run', requireMutatingAuth, async (req, res) => {
    const parsed = contextRunSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid context payload' });
      return;
    }
    const opts = parsed.data;

    try {
      if (opts.async) {
        const runId = crypto.randomUUID();
        discovery.store.createRun({
          id: runId,
          engine: 'context_discovery',
          status: 'running',
          triggerType: 'manual',
          configSnapshot: {
            mode: opts.mode ?? 'fixture',
            maxDepth: opts.maxDepth ?? 2,
            maxQueryBudget: opts.maxQueryBudget ?? 8,
            noveltyThreshold: opts.noveltyThreshold ?? 0.25,
          },
          currentOperation: 'Queued async context-aware recursive discovery run',
          currentUrl: null,
          currentSourceId: null,
          metrics: createEmptyRunMetrics(),
          errorSummary: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
        });

        void discovery.engineThree
          .run({
            runId,
            articleId: opts.articleId,
            seedArticle: opts.seedArticle,
            sourceIds: opts.sourceIds,
            mode: opts.mode ?? 'fixture',
            maxDepth: opts.maxDepth ?? 2,
            maxQueryBudget: opts.maxQueryBudget ?? 8,
            maxPerSourceSearches: opts.maxPerSourceSearches ?? 5,
            noveltyThreshold: opts.noveltyThreshold ?? 0.25,
            relevanceThreshold: opts.relevanceThreshold ?? 0.25,
            forceRefresh: Boolean(opts.forceRefresh),
            validateImages: opts.validateImages ?? true,
            useGemini: Boolean(opts.useGemini),
          })
          .catch((err) => {
            discovery.store.updateRun(runId, {
              status: 'failed',
              errorSummary: err instanceof Error ? err.message : String(err),
              finishedAt: new Date().toISOString(),
            });
          });

        res.status(202).json({ runId, status: 'running', engine: 'context_discovery' });
        return;
      }

      const result = await discovery.engineThree.run({
        articleId: opts.articleId,
        seedArticle: opts.seedArticle,
        sourceIds: opts.sourceIds,
        mode: opts.mode ?? 'fixture',
        maxDepth: opts.maxDepth ?? 2,
        maxQueryBudget: opts.maxQueryBudget ?? 8,
        maxPerSourceSearches: opts.maxPerSourceSearches ?? 5,
        noveltyThreshold: opts.noveltyThreshold ?? 0.25,
        relevanceThreshold: opts.relevanceThreshold ?? 0.25,
        forceRefresh: Boolean(opts.forceRefresh),
        validateImages: opts.validateImages ?? true,
        useGemini: Boolean(opts.useGemini),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Context recursive discovery failed',
      });
    }
  });

  app.get('/api/context-sessions', (_req, res) => {
    const sessions = discovery.store.getContextSessions();
    res.json({
      sessions: sessions.map((s) => ({
        ...s,
        nodes: discovery.store.getContextNodes(s.id),
        queries: discovery.store.getContextQueries(s.id),
      })),
    });
  });

  // Run Lifecycle Control & Live SSE Telemetry
  app.post('/api/runs/:runId/pause', requireMutatingAuth, (req, res) => {
    const ok = discovery.queue.pauseRun(req.params.runId);
    if (!ok) {
      res.status(409).json({ error: 'Run cannot be paused (not found or not currently running).' });
      return;
    }
    res.json({ run: discovery.store.getRunById(req.params.runId) });
  });

  app.post('/api/runs/:runId/resume', requireMutatingAuth, (req, res) => {
    const ok = discovery.queue.resumeRun(req.params.runId);
    if (!ok) {
      res.status(409).json({ error: 'Run cannot be resumed (not found or not currently paused).' });
      return;
    }
    res.json({ run: discovery.store.getRunById(req.params.runId) });
  });

  app.post('/api/runs/:runId/stop', requireMutatingAuth, (req, res) => {
    const ok = discovery.queue.stopRun(req.params.runId);
    if (!ok) {
      res.status(404).json({ error: 'Run not found.' });
      return;
    }
    res.json({ run: discovery.store.getRunById(req.params.runId) });
  });

  app.get('/api/runs/:runId', (req, res) => {
    const run = discovery.store.getRunById(req.params.runId);
    if (!run) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json({
      run,
      stageEvents: discovery.store.getStageEvents(run.id),
      logs: discovery.store.queryLogs({ runId: run.id, limit: 200 }),
    });
  });

  app.get('/api/runs/:runId/timeline', (req, res) => {
    const run = discovery.store.getRunById(req.params.runId);
    if (!run) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json({
      runId: run.id,
      engine: run.engine,
      status: run.status,
      stageEvents: discovery.store.getStageEvents(run.id),
    });
  });

  app.get('/api/runs/:runId/stream', (req, res) => {
    attachSseStream(req, res, discovery, req.params.runId);
  });

  app.get('/api/events/stream', (req, res) => {
    attachSseStream(req, res, discovery);
  });

  app.get('/api/logs', (req, res) => {
    const runId = typeof req.query.runId === 'string' && req.query.runId ? req.query.runId : undefined;
    const engine =
      typeof req.query.engine === 'string' &&
      ['homepage_discovery', 'search_discovery', 'context_discovery'].includes(req.query.engine)
        ? (req.query.engine as DiscoveryEngineType)
        : undefined;
    const sourceId =
      typeof req.query.sourceId === 'string' && req.query.sourceId ? req.query.sourceId : undefined;
    const level =
      typeof req.query.level === 'string' &&
      ['debug', 'info', 'warn', 'error'].includes(req.query.level)
        ? (req.query.level as ExecutionLogRecord['level'])
        : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;

    const logs = discovery.store.queryLogs({
      runId,
      engine,
      sourceId,
      level,
      q,
      limit: Number.isFinite(limit) ? limit : 200,
    });
    res.json({ logs });
  });

  // Canonical Articles & Provenance Explainability
  app.get('/api/articles', (_req, res) => {
    const articles = discovery.store.getArticles();
    const sources = discovery.store.getSources();
    const intelMap = discovery.store.getAllStoryIntelligence();
    const provenance = discovery.store.getAllProvenance();

    const enriched = articles.map((article) => {
      const src = sources.find((s) => s.source.id === article.sourceId)?.source;
      const artProv = provenance.filter((p) => p.articleId === article.id);
      const versions = discovery.store.getArticleVersions(article.id);
      return {
        ...article,
        sourceName: src?.name ?? article.sourceId,
        sourceNameBn: src?.nameBn ?? '',
        enginesDiscoveredBy: Array.from(new Set(artProv.map((p) => p.engine))),
        provenanceCount: artProv.length,
        versionCount: versions.length + 1,
        storyIntelligence: intelMap[article.id] ?? null,
      };
    });

    res.json({ articles: enriched });
  });

  app.get('/api/articles/:id/explain', (req, res) => {
    const explanation = discovery.explainArticle(req.params.id);
    if (!explanation) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }
    res.json(explanation);
  });

  app.get('/api/discovered-urls', (req, res) => {
    const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : undefined;
    res.json({ urls: discovery.store.getDiscoveredUrls(sourceId) });
  });

  // Queue, Runs, Outbox & Reset
  app.get('/api/queues', (_req, res) => {
    res.json({
      stats: discovery.queue.getStats(),
      jobs: discovery.store.getJobs(120),
      outbox: discovery.store.getOutboxEvents(50),
    });
  });

  app.post('/api/queues/retry-dlq', requireMutatingAuth, (_req, res) => {
    const requeued = discovery.queue.retryDlqJobs();
    res.json({ requeued });
  });

  app.get('/api/runs', (_req, res) => {
    res.json({ runs: discovery.store.getRuns() });
  });

  app.post('/api/system/reset', requireMutatingAuth, async (_req, res) => {
    discovery.store.resetAll();
    await discovery.store.flush();
    res.json({ status: 'reset_complete' });
  });

  // Architecture, Migrations & Integration Report
  app.get('/api/docs/integration-report', (_req, res) => {
    const readMig = (name: string) => {
      const p = path.resolve(process.cwd(), 'migrations', name);
      return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
    };
    const migration000 = readMig('000_story_intelligence_base.sql');
    const migration001 = readMig('001_discovery_subsystem.sql');
    const migration002 = readMig('002_discovery_testing_and_observability.sql');

    res.json({
      report: discovery.getIntegrationReport(),
      migrationSql: [migration000, migration001, migration002].filter(Boolean).join('\n\n'),
      migrations: {
        '000_story_intelligence_base.sql': migration000,
        '001_discovery_subsystem.sql': migration001,
        '002_discovery_testing_and_observability.sql': migration002,
      },
    });
  });

  // Vite / Static Frontend
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`dekhi Discovery Engine listening on http://0.0.0.0:${port}`);
  });

  const gracefulShutdown = async () => {
    await discovery.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => {
    void gracefulShutdown();
  });
  process.on('SIGINT', () => {
    void gracefulShutdown();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
