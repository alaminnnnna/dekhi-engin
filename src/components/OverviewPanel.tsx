import React, { useState } from 'react';
import { ArrowRight, Pause, Play, RotateCcw, Search, Square } from 'lucide-react';
import type {
  DiscoveryRun,
  OverviewResponse,
  SourceEntry,
  SystemMetricsResponse,
} from '../types/discovery.ts';

interface OverviewPanelProps {
  overview: OverviewResponse | null;
  metrics: SystemMetricsResponse | null;
  sources: SourceEntry[];
  loading: boolean;
  runningPipeline: boolean;
  onRunDemo: () => Promise<void>;
  onResetSystem: () => Promise<void>;
  onNavigate: (
    tab: 'engine1' | 'engine2' | 'engine3' | 'articles' | 'queues' | 'timeline',
  ) => void;
  onInspectRun: (runId: string) => void;
  onRunControl: (runId: string, action: 'pause' | 'resume' | 'stop') => Promise<void>;
}

const ENGINE_LABELS: Record<string, string> = {
  homepage_discovery: 'Engine 1 · Homepage Discovery',
  search_discovery: 'Engine 2 · Search-to-Scrape',
  context_discovery: 'Engine 3 · Context Recursive',
};

export const OverviewPanel: React.FC<OverviewPanelProps> = ({
  overview,
  metrics,
  sources,
  loading,
  runningPipeline,
  onRunDemo,
  onResetSystem,
  onNavigate,
  onInspectRun,
  onRunControl,
}) => {
  const [sourceSearch, setSourceSearch] = useState('');
  const [langFilter, setLangFilter] = useState<'all' | 'bn' | 'en' | 'searchable'>('all');
  const [confirmReset, setConfirmReset] = useState(false);

  if (loading && !overview) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  const counts = overview?.counts ?? {
    sourcesConfigured: sources.length,
    sourcesEnabled: sources.length,
    sourcesHealthy: sources.length,
    sourcesDegraded: 0,
    sourcesFailing: 0,
    sourcesPaused: 0,
    discoveredUrls: 0,
    canonicalArticles: 0,
    completeArticles: 0,
    partialArticles: 0,
    successfulExtractions: 0,
    failedExtractions: 0,
    imagesExtracted: 0,
    missingImageUrls: 0,
    duplicateArticles: 0,
    provenanceRecords: 0,
    searchQueriesExecuted: 0,
    contextSessions: 0,
    geminiEnabled: false,
    postgresConnected: false,
  };

  const activeRuns: DiscoveryRun[] = overview?.activeRuns ?? [];

  const totalProvenance = Math.max(
    1,
    (overview?.byEngine.homepage_discovery ?? 0) +
      (overview?.byEngine.search_discovery ?? 0) +
      (overview?.byEngine.context_discovery ?? 0),
  );

  const filteredSources = sources.filter(({ source, config }) => {
    if (langFilter === 'bn' && source.language !== 'bn') return false;
    if (langFilter === 'en' && source.language !== 'en') return false;
    if (langFilter === 'searchable' && config.searchCapabilities.searchMethod === 'none') {
      return false;
    }
    if (sourceSearch.trim()) {
      const q = sourceSearch.toLowerCase();
      return (
        source.name.toLowerCase().includes(q) ||
        source.nameBn.toLowerCase().includes(q) ||
        source.domain.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Live Active Run Controls Banner (if any run is currently running/paused) */}
      {activeRuns.length > 0 && (
        <section className="bg-blue-50/70 border border-blue-200 rounded-lg p-5 space-y-3">
          <div className="text-xs font-semibold text-blue-900">
            Active Engine Execution ({activeRuns.length})
          </div>
          {activeRuns.map((run) => (
            <div
              key={run.id}
              className="bg-white border border-blue-200 rounded-md p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    {ENGINE_LABELS[run.engine] ?? run.engine}
                  </span>
                  <span className="font-mono text-blue-700 font-medium">{run.status}</span>
                  <span className="font-mono text-slate-400">{run.id.slice(0, 8)}</span>
                </div>
                <div className="text-xs text-slate-700">{run.currentOperation}</div>
                {run.currentUrl && (
                  <div className="text-xs font-mono text-slate-500 truncate">
                    {run.currentUrl}
                  </div>
                )}
                <div className="text-xs font-mono tabular-nums text-slate-600 pt-1">
                  Discovered: {run.metrics.discoveredUrls} · Fetched: {run.metrics.fetchedArticles} ·
                  Saved: {run.metrics.validArticles} · Images: {run.metrics.imagesExtracted} ·
                  Failed: {run.metrics.failedRequests}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {run.status === 'running' ? (
                  <button
                    type="button"
                    onClick={() => void onRunControl(run.id, 'pause')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </button>
                ) : run.status === 'paused' ? (
                  <button
                    type="button"
                    onClick={() => void onRunControl(run.id, 'resume')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Resume
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void onRunControl(run.id, 'stop')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* System Guide & Engine Statuses */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              dekhi Engine Testing Studio Overview
            </h1>
            <p className="text-sm text-slate-600 mt-1 max-w-3xl">
              Internal engineering console monitoring <span className="font-semibold text-slate-900">{counts.sourcesConfigured} Bangladeshi newspapers</span> across three independent discovery engines. All metrics below come directly from live backend execution state.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={runningPipeline}
              onClick={onRunDemo}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {runningPipeline ? 'Running All 3 Engines...' : 'Run 3-Engine Test Cycle'}
            </button>
            {counts.canonicalArticles > 0 && !confirmReset && (
              <button
                type="button"
                disabled={runningPipeline}
                onClick={() => setConfirmReset(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Data
              </button>
            )}
            {confirmReset && (
              <div className="flex items-center gap-1.5 bg-red-50 border border-red-200 rounded-md px-2.5 py-1">
                <span className="text-xs text-red-800 font-medium">Clear all runs & articles?</span>
                <button
                  type="button"
                  onClick={async () => {
                    setConfirmReset(false);
                    await onResetSystem();
                  }}
                  className="px-2 py-0.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2 py-0.5 text-xs text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 3 Engine Status Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              key: 'homepage_discovery' as const,
              nav: 'engine1' as const,
              title: '01. Homepage Discovery Engine',
              desc: `Crawls newspaper homepages, separates real articles from menus/ads with explicit rejection reasons, and checks HTTP 304 conditional updates.`,
              count: overview?.byEngine.homepage_discovery ?? 0,
            },
            {
              key: 'search_discovery' as const,
              nav: 'engine2' as const,
              title: '02. Search-to-Scrape Engine',
              desc: `Dispatches Bangla/English queries via HTML search, RSS feeds, or sitemaps, scores relevance, and fetches full article content + images.`,
              count: overview?.byEngine.search_discovery ?? 0,
            },
            {
              key: 'context_discovery' as const,
              nav: 'engine3' as const,
              title: '03. Context Recursive Engine',
              desc: `Extracts entities, claims, and events from a seed story, expands follow-up queries via Engine 2, and builds a parent-child discovery tree.`,
              count: overview?.byEngine.context_discovery ?? 0,
            },
          ].map((eng) => {
            const st = overview?.engineStatuses?.[eng.key];
            return (
              <div key={eng.key} className="space-y-2 border border-slate-200 rounded-md p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{eng.title}</span>
                  <span
                    className={`text-xs font-mono font-medium ${
                      st?.status === 'running'
                        ? 'text-blue-700'
                        : st?.status === 'paused'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {st?.status ?? 'ready'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{eng.desc}</p>
                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                  <span className="font-mono tabular-nums text-slate-700">
                    {eng.count} discoveries
                    {st?.lastRunStatus ? ` · last: ${st.lastRunStatus}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate(eng.nav)}
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                  >
                    Open Page <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Complete Priority 1A Backend Counters */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">URLs Discovered</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {counts.discoveredUrls}
          </div>
          <div className="mt-1 text-xs text-slate-500 leading-snug">
            All URLs classified across {counts.sourcesEnabled} enabled outlets.
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Complete / Saved Articles</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {counts.completeArticles} <span className="text-sm font-normal text-slate-500">/ {counts.canonicalArticles}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 leading-snug">
            Full body extracted ({counts.partialArticles} partial · {counts.duplicateArticles} duplicates skipped).
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Images Extracted / Missing</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {counts.imagesExtracted} <span className="text-sm font-normal text-slate-500">/ {counts.missingImageUrls}</span>
          </div>
          <div className="mt-1 text-xs text-slate-500 leading-snug">
            Main image URLs captured vs missing/filtered · {counts.failedExtractions} failed fetches.
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Jobs & Source Health</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {overview?.queueStats.active ?? 0} active · {overview?.queueStats.queued ?? 0} pending
          </div>
          <div className="mt-1 text-xs text-slate-500 leading-snug">
            {overview?.queueStats.dlq ?? 0} DLQ failed · Sources: {counts.sourcesHealthy} healthy, {counts.sourcesDegraded} degraded, {counts.sourcesPaused} paused.
          </div>
        </div>
      </section>

      {/* Latency, Cache & Provenance Strip */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 lg:col-span-2">
          <div className="flex items-center justify-between gap-4 pb-2 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">
              Provenance Breakdown Across Shared Ingestion Pipeline
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('articles')}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Inspect Articles & Quality
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            {[
              { label: 'Engine 1 · Homepage', val: overview?.byEngine.homepage_discovery ?? 0 },
              { label: 'Engine 2 · Search', val: overview?.byEngine.search_discovery ?? 0 },
              { label: 'Engine 3 · Context', val: overview?.byEngine.context_discovery ?? 0 },
            ].map((row) => {
              const pct = Math.round((row.val / totalProvenance) * 100);
              return (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-slate-700">{row.label}</span>
                    <span className="font-mono tabular-nums text-slate-900 font-semibold">
                      {row.val} ({overview?.counts.provenanceRecords ? pct : 0}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all duration-300"
                      style={{ width: `${row.val === 0 ? 0 : Math.max(pct, 4)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-900">Runtime Performance</h2>
            <button
              type="button"
              onClick={() => onNavigate('timeline')}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              Timeline & Logs
            </button>
          </div>
          <div className="grid grid-cols-2 gap-y-2 text-xs font-mono tabular-nums pt-1">
            <div className="text-slate-500">P50 / P95 Latency</div>
            <div className="text-right text-slate-900">
              {metrics?.latencyMs.p50 ?? 0} / {metrics?.latencyMs.p95 ?? 0} ms
            </div>
            <div className="text-slate-500">304 Cache Hits</div>
            <div className="text-right text-slate-900">{metrics?.cache.conditional304Hits ?? 0}</div>
            <div className="text-slate-500">Process RSS</div>
            <div className="text-right text-slate-900">{metrics?.processMemoryRssMb ?? 0} MB</div>
            <div className="text-slate-500">PostgreSQL</div>
            <div className="text-right text-slate-900">
              {counts.postgresConnected ? 'connected' : 'json store'}
            </div>
          </div>
        </div>
      </section>

      {/* Recent Runs History */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recent Execution History</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any run to view its stage-by-stage timeline and execution logs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('timeline')}
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            View All Logs
          </button>
        </div>
        {!overview?.recentRuns.length ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">
              No runs yet. Launch Engine 1, 2, or 3 or click <span className="font-semibold text-slate-900">Run 3-Engine Test Cycle</span> above.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-6">Engine</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Discovered</th>
                  <th className="py-2.5 px-4 text-right">Saved</th>
                  <th className="py-2.5 px-4 text-right">Images</th>
                  <th className="py-2.5 px-4 text-right">P95 Latency</th>
                  <th className="py-2.5 px-6 text-right">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {overview.recentRuns.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => onInspectRun(run.id)}
                    className="hover:bg-slate-50/80 cursor-pointer"
                  >
                    <td className="py-2.5 px-6 font-medium text-slate-900">
                      {ENGINE_LABELS[run.engine] ?? run.engine}
                      <span className="ml-2 text-xs font-mono text-slate-400">
                        {run.id.slice(0, 8)}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium">
                      <span
                        className={
                          run.status === 'completed'
                            ? 'text-emerald-700'
                            : run.status === 'partial' || run.status === 'paused'
                              ? 'text-amber-700'
                              : run.status === 'failed' || run.status === 'stopped'
                                ? 'text-red-700'
                                : 'text-blue-700'
                        }
                      >
                        {run.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {run.metrics.discoveredUrls}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {run.metrics.validArticles}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {run.metrics.imagesExtracted} / {run.metrics.missingImages} miss
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {run.metrics.p95LatencyMs || run.metrics.averageLatencyMs} ms
                    </td>
                    <td className="py-2.5 px-6 text-right font-mono tabular-nums text-xs text-slate-500">
                      {new Date(run.startedAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* All 50 Bangladeshi Newspapers Directory */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Configured Bangladeshi Newspapers ({filteredSources.length} of {sources.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bangla and English outlets with search methods, retention policies, and extraction counts.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'all', label: `All (${sources.length})` },
                { id: 'bn', label: 'Bangla' },
                { id: 'en', label: 'English' },
                { id: 'searchable', label: 'Searchable' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLangFilter(tab.id as typeof langFilter)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    langFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder="Find newspaper..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-slate-50 z-10">
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6">Newspaper</th>
                <th className="py-2.5 px-4">Language</th>
                <th className="py-2.5 px-4">Search Support</th>
                <th className="py-2.5 px-4">Retention</th>
                <th className="py-2.5 px-4 text-right">Links</th>
                <th className="py-2.5 px-4 text-right">Articles</th>
                <th className="py-2.5 px-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredSources.map(({ source, config, stats }) => (
                <tr key={source.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-2.5 px-6">
                    <div className="font-medium text-slate-900">
                      {source.name}{' '}
                      <span className="text-slate-500 font-normal">· {source.nameBn}</span>
                    </div>
                    <div className="text-xs text-slate-500 font-mono">{source.domain}</div>
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">
                    {source.language === 'en' ? 'English' : 'Bangla'}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-700">
                    {config.searchCapabilities.searchMethod === 'html_search'
                      ? 'Public Search + RSS'
                      : config.searchCapabilities.searchMethod === 'rss_feed'
                        ? 'RSS Feed Filter'
                        : config.searchCapabilities.searchMethod === 'sitemap_filter'
                          ? 'News Sitemap Filter'
                          : 'Homepage Only'}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600 font-mono">
                    {config.retentionPolicy}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                    {stats.discoveredUrls}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 font-medium">
                    {stats.fetchedArticles}
                  </td>
                  <td className="py-2.5 px-6 text-right text-xs font-medium">
                    <span
                      className={
                        !config.enabled
                          ? 'text-slate-500'
                          : config.healthStatus === 'healthy'
                            ? 'text-emerald-700'
                            : config.healthStatus === 'degraded'
                              ? 'text-amber-700'
                              : 'text-red-700'
                      }
                    >
                      {config.enabled ? config.healthStatus : 'paused'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
