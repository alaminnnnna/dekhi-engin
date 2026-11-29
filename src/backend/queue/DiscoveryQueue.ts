import crypto from 'node:crypto';
import type { DiscoveryJobRecord, JobType } from '../types.ts';
import { DiscoveryStore } from '../storage/DiscoveryStore.ts';

export type JobHandler = (job: DiscoveryJobRecord) => Promise<void>;

export interface QueueStats {
  total: number;
  queued: number;
  active: number;
  completed: number;
  failed: number;
  dlq: number;
  byJobType: Record<JobType, number>;
  backpressureActive: boolean;
  globalActive: number;
  maxGlobalConcurrency: number;
}

interface RunControlHandle {
  abortController: AbortController;
  paused: boolean;
  pauseWaiters: Array<() => void>;
}

export class DiscoveryQueue {
  private handlers = new Map<JobType, JobHandler>();
  private activePerSource = new Map<string, number>();
  private runControls = new Map<string, RunControlHandle>();
  private globalActive = 0;
  private globalWaiters: Array<() => void> = [];
  private isShuttingDown = false;
  private readonly maxQueueBacklog = 250;
  private readonly maxGlobalConcurrency: number;

  constructor(
    private readonly store: DiscoveryStore,
    maxGlobalConcurrency = 16,
  ) {
    this.maxGlobalConcurrency = Math.max(1, maxGlobalConcurrency);
  }

  registerHandler(jobType: JobType, handler: JobHandler): void {
    this.handlers.set(jobType, handler);
  }

  // Run lifecycle control (Start / Pause / Resume / Stop)
  initRunControl(runId: string): AbortSignal {
    const handle: RunControlHandle = {
      abortController: new AbortController(),
      paused: false,
      pauseWaiters: [],
    };
    this.runControls.set(runId, handle);
    return handle.abortController.signal;
  }

  getRunSignal(runId: string | null): AbortSignal | undefined {
    if (!runId) return undefined;
    return this.runControls.get(runId)?.abortController.signal;
  }

  isRunStopped(runId: string | null): boolean {
    if (!runId) return false;
    return this.runControls.get(runId)?.abortController.signal.aborted ?? false;
  }

  pauseRun(runId: string): boolean {
    const handle = this.runControls.get(runId);
    const run = this.store.getRunById(runId);
    if (!handle || !run || run.status !== 'running') return false;
    handle.paused = true;
    this.store.updateRun(runId, {
      status: 'paused',
      currentOperation: 'Paused by operator',
    });
    this.store.appendLog({
      level: 'info',
      runId,
      engine: run.engine,
      stage: 'lifecycle',
      message: 'Run paused by user from Testing Studio',
    });
    return true;
  }

  resumeRun(runId: string): boolean {
    const handle = this.runControls.get(runId);
    const run = this.store.getRunById(runId);
    if (!handle || !run || run.status !== 'paused') return false;
    handle.paused = false;
    while (handle.pauseWaiters.length > 0) {
      handle.pauseWaiters.shift()?.();
    }
    this.store.updateRun(runId, {
      status: 'running',
      currentOperation: 'Resumed execution',
    });
    this.store.appendLog({
      level: 'info',
      runId,
      engine: run.engine,
      stage: 'lifecycle',
      message: 'Run resumed by user',
    });
    return true;
  }

  stopRun(runId: string): boolean {
    const handle = this.runControls.get(runId);
    const run = this.store.getRunById(runId);
    if (!run) return false;
    if (handle) {
      handle.paused = false;
      while (handle.pauseWaiters.length > 0) {
        handle.pauseWaiters.shift()?.();
      }
      handle.abortController.abort();
    }
    if (run.status === 'running' || run.status === 'paused') {
      this.store.updateRun(runId, {
        status: 'stopping',
        currentOperation: 'Stopping run cleanly...',
      });
      this.store.appendLog({
        level: 'warn',
        runId,
        engine: run.engine,
        stage: 'lifecycle',
        message: 'Run stop requested by user',
      });
    }
    return true;
  }

  cleanupRunControl(runId: string): void {
    this.runControls.delete(runId);
  }

  async checkpointRun(runId: string | null): Promise<void> {
    if (!runId) return;
    const handle = this.runControls.get(runId);
    if (!handle) return;
    if (handle.abortController.signal.aborted) {
      throw new Error(`Run ${runId} stopped by user`);
    }
    while (handle.paused) {
      if (handle.abortController.signal.aborted) {
        throw new Error(`Run ${runId} stopped while paused`);
      }
      await new Promise<void>((resolve) => {
        handle.pauseWaiters.push(resolve);
      });
    }
    if (handle.abortController.signal.aborted) {
      throw new Error(`Run ${runId} stopped by user`);
    }
  }

  private async acquireGlobalSlot(signal?: AbortSignal): Promise<() => void> {
    while (this.globalActive >= this.maxGlobalConcurrency) {
      if (signal?.aborted) {
        throw new Error('Aborted while waiting for global queue worker slot');
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.globalWaiters.indexOf(onReady);
          if (idx >= 0) this.globalWaiters.splice(idx, 1);
          reject(new Error('Aborted while waiting for global queue worker slot'));
        };
        const onReady = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        this.globalWaiters.push(onReady);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }

    this.globalActive += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.globalActive = Math.max(0, this.globalActive - 1);
      const next = this.globalWaiters.shift();
      if (next) next();
    };
  }

  enqueue(input: {
    runId: string | null;
    jobType: JobType;
    idempotencyKey: string;
    sourceId: string | null;
    payload: Record<string, unknown>;
    maxAttempts?: number;
  }): { job: DiscoveryJobRecord; deduplicated: boolean } {
    if (this.isShuttingDown) {
      throw new Error('DiscoveryQueue is shutting down; refusing new jobs.');
    }
    const now = new Date().toISOString();
    const record: DiscoveryJobRecord = {
      id: crypto.randomUUID(),
      runId: input.runId,
      jobType: input.jobType,
      idempotencyKey: input.idempotencyKey,
      sourceId: input.sourceId,
      payload: input.payload,
      status: 'queued',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      nextRunAt: now,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    return this.store.upsertJob(record);
  }

  async executeTracked<T>(
    input: {
      runId: string | null;
      jobType: JobType;
      idempotencyKey: string;
      sourceId: string | null;
      payload: Record<string, unknown>;
      maxAttempts?: number;
    },
    fn: () => Promise<T>,
  ): Promise<T> {
    await this.checkpointRun(input.runId);
    const { job } = this.enqueue(input);
    const signal = this.getRunSignal(input.runId);
    const releaseGlobal = await this.acquireGlobalSlot(signal);

    const sourceKey = input.sourceId ?? '__global__';
    this.activePerSource.set(sourceKey, (this.activePerSource.get(sourceKey) ?? 0) + 1);
    this.store.updateJob(job.id, { status: 'active', attempts: job.attempts + 1 });

    try {
      const result = await fn();
      this.store.updateJob(job.id, { status: 'completed', lastError: null });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const nextAttempts = job.attempts + 1;
      if (nextAttempts >= job.maxAttempts) {
        this.store.updateJob(job.id, { status: 'dlq', lastError: message });
        this.store.appendOutboxEvent('discovery.job_dlq', {
          jobId: job.id,
          jobType: job.jobType,
          sourceId: job.sourceId,
          error: message,
        });
      } else {
        const jitterMs = Math.floor(Math.random() * 250);
        const backoffMs = Math.pow(2, nextAttempts) * 1000 + jitterMs;
        this.store.updateJob(job.id, {
          status: 'failed',
          lastError: message,
          nextRunAt: new Date(Date.now() + backoffMs).toISOString(),
        });
      }
      throw err;
    } finally {
      this.activePerSource.set(
        sourceKey,
        Math.max(0, (this.activePerSource.get(sourceKey) ?? 1) - 1),
      );
      releaseGlobal();
    }
  }

  /**
   * Bounded parallel pool helper so callers never invoke uncontrolled Promise.all.
   */
  async runBoundedPool<T, R>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>,
    runId: string | null = null,
  ): Promise<R[]> {
    if (items.length === 0) return [];
    const limit = Math.max(1, Math.min(concurrency, items.length));
    const results = new Array<R>(items.length);
    let cursor = 0;

    const runners = Array.from({ length: limit }, async () => {
      while (true) {
        await this.checkpointRun(runId);
        const idx = cursor++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx], idx);
      }
    });

    await Promise.all(runners);
    return results;
  }

  async processPendingJobs(): Promise<{ processed: number; succeeded: number; dlqMoved: number }> {
    if (this.isShuttingDown) {
      return { processed: 0, succeeded: 0, dlqMoved: 0 };
    }
    const now = Date.now();
    const pending = this.store
      .getJobs()
      .filter(
        (j) =>
          (j.status === 'queued' || j.status === 'failed') &&
          new Date(j.nextRunAt).getTime() <= now &&
          this.handlers.has(j.jobType),
      );

    let processed = 0;
    let succeeded = 0;
    let dlqMoved = 0;

    await this.runBoundedPool(pending, Math.min(4, this.maxGlobalConcurrency), async (job) => {
      const handler = this.handlers.get(job.jobType);
      if (!handler) return;

      processed += 1;
      const attempts = job.attempts + 1;
      this.store.updateJob(job.id, { status: 'active', attempts });

      try {
        await handler(job);
        this.store.updateJob(job.id, { status: 'completed', lastError: null });
        succeeded += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (attempts >= job.maxAttempts) {
          this.store.updateJob(job.id, { status: 'dlq', lastError: message });
          dlqMoved += 1;
        } else {
          const jitterMs = Math.floor(Math.random() * 250);
          const backoffMs = Math.pow(2, attempts) * 1000 + jitterMs;
          this.store.updateJob(job.id, {
            status: 'failed',
            lastError: message,
            nextRunAt: new Date(Date.now() + backoffMs).toISOString(),
          });
        }
      }
    });

    return { processed, succeeded, dlqMoved };
  }

  retryDlqJobs(): number {
    const dlqJobs = this.store.getJobs().filter((j) => j.status === 'dlq');
    const now = new Date().toISOString();
    for (const job of dlqJobs) {
      this.store.updateJob(job.id, {
        status: 'queued',
        attempts: 0,
        nextRunAt: now,
      });
    }
    return dlqJobs.length;
  }

  getStats(): QueueStats {
    const jobs = this.store.getJobs();
    const byJobType: Record<JobType, number> = {
      homepage_discovery: 0,
      article_fetch: 0,
      search_execution: 0,
      context_analysis: 0,
      keyword_generation: 0,
      recursive_expansion: 0,
      ingestion: 0,
      story_intelligence_handoff: 0,
    };

    let queued = 0;
    let active = 0;
    let completed = 0;
    let failed = 0;
    let dlq = 0;

    for (const j of jobs) {
      byJobType[j.jobType] = (byJobType[j.jobType] ?? 0) + 1;
      if (j.status === 'queued') queued += 1;
      else if (j.status === 'active') active += 1;
      else if (j.status === 'completed') completed += 1;
      else if (j.status === 'failed') failed += 1;
      else if (j.status === 'dlq') dlq += 1;
    }

    return {
      total: jobs.length,
      queued,
      active,
      completed,
      failed,
      dlq,
      byJobType,
      backpressureActive: queued + active >= this.maxQueueBacklog,
      globalActive: this.globalActive,
      maxGlobalConcurrency: this.maxGlobalConcurrency,
    };
  }

  shutdown(): void {
    this.isShuttingDown = true;
    for (const handle of this.runControls.values()) {
      handle.paused = false;
      while (handle.pauseWaiters.length > 0) {
        handle.pauseWaiters.shift()?.();
      }
      handle.abortController.abort();
    }
  }
}
