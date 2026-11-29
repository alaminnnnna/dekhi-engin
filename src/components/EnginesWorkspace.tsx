import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
} from 'lucide-react';
import type {
  ArticleSummary,
  ContextSessionSummary,
  DiscoveryRun,
  SourceEntry,
} from '../types/discovery.ts';

interface EnginesWorkspaceProps {
  activeEngine: 'engine1' | 'engine2' | 'engine3';
  sources: SourceEntry[];
  articles: ArticleSummary[];
  contextSessions: ContextSessionSummary[];
  geminiEnabled: boolean;
  activeRuns: DiscoveryRun[];
  onRefresh: () => Promise<void>;
  onSelectArticle: (articleId: string) => void;
  onRunControl: (runId: string, action: 'pause' | 'resume' | 'stop') => Promise<void>;
}

interface HomepageDiscoveredUrlDetail {
  url: string;
  anchorText: string;
  classification: string;
  rejectionReason: string | null;
  fetchStatus: string;
  httpStatus: number | null;
  extractionStatus: string | null;
  imageExtractionStatus: string | null;
  mainImageUrl: string | null;
  ingestionStatus: string | null;
  articleId: string | null;
  title: string | null;
  error: string | null;
}

interface HomepageSourceResult {
  sourceId: string;
  sourceName: string;
  homepageUrl: string;
  adapterKey: string;
  adapterVersion: string;
  status: string;
  homepageHttpStatus: number | null;
  cacheHit304: boolean;
  linksDiscovered: number;
  classificationBreakdown: Record<string, number>;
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

export const EnginesWorkspace: React.FC<EnginesWorkspaceProps> = ({
  activeEngine,
  sources,
  articles,
  contextSessions,
  geminiEnabled,
  activeRuns,
  onRefresh,
  onSelectArticle,
  onRunControl,
}) => {
  const [mode, setMode] = useState<'fixture' | 'live'>('fixture');
  const [confirmLiveAction, setConfirmLiveAction] = useState<(() => void) | null>(null);
  const [scopeMode, setScopeMode] = useState<'single' | 'all' | 'bn' | 'en' | 'custom'>('all');
  const [singleSourceId, setSingleSourceId] = useState<string>(
    sources[0]?.source.id ?? '11111111-1111-4111-8111-111111111101',
  );
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [scopeSearch, setScopeSearch] = useState('');
  const [revisitExisting, setRevisitExisting] = useState(false);
  const [validateImages, setValidateImages] = useState(true);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Engine 1 result state
  const [engine1Result, setEngine1Result] = useState<{
    run: DiscoveryRun;
    sources: HomepageSourceResult[];
  } | null>(null);
  const [expandedHpSourceId, setExpandedHpSourceId] = useState<string | null>(null);
  const [hpUrlView, setHpUrlView] = useState<'articles' | 'rejected'>('articles');

  // Engine 2 state
  const [searchInput, setSearchInput] = useState(
    'নতুন জ্বালানি নীতি বাংলাদেশ\nমেট্রোরেল সময়সূচি',
  );
  const [relevanceThreshold, setRelevanceThreshold] = useState(0.25);
  const [forceRefreshSearch, setForceRefreshSearch] = useState(false);
  const [engine2Result, setEngine2Result] = useState<{
    run: DiscoveryRun;
    executions: Array<{
      searchQuery: { id: string; normalizedQuery: string; language: string; queryFingerprint: string };
      perSource: Array<{
        sourceId: string;
        sourceName: string;
        methodUsed: string;
        status: string;
        reason: string;
        resultsFound: number;
        acceptedResults: number;
        latencyMs: number;
      }>;
      results: Array<{
        id: string;
        sourceId: string;
        url: string;
        title: string;
        rankInResults: number;
        relevanceScore: number;
        evaluationReason: string;
        accepted: boolean;
        fetchStatus: string;
        extractionStatus: string | null;
        imageExtractionStatus: string | null;
        dedupOutcome: string | null;
        articleId: string | null;
      }>;
    }>;
  } | null>(null);

  // Engine 3 state
  const [seedMode, setSeedMode] = useState<'custom' | 'existing'>('custom');
  const [selectedArticleId, setSelectedArticleId] = useState<string>('');
  const [seedTitle, setSeedTitle] = useState(
    'বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য',
  );
  const [seedBody, setSeedBody] = useState(
    'বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয় আগামী ২০৩০ সালের মধ্যে মোট বিদ্যুৎ উৎপাদনের ৩০ শতাংশ নবায়নযোগ্য উৎস থেকে আনার লক্ষ্য নিয়ে নতুন জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা করেছে। ঢাকায় সংবাদ সম্মেলনে জ্বালানি উপদেষ্টা ড. মুহাম্মদ ফাওজুল কবির খান জানান, বিইআরসি প্রতি তিন মাস পরপর জ্বালানি মূল্য সমন্বয় করবে এবং ৪,৫০০ কোটি টাকার সবুজ তহবিল গঠন করা হবে।',
  );
  const [maxDepth, setMaxDepth] = useState(2);
  const [maxQueryBudget, setMaxQueryBudget] = useState(6);
  const [noveltyThreshold, setNoveltyThreshold] = useState(0.25);
  const [useGemini, setUseGemini] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const sourceNameById = new Map(sources.map((s) => [s.source.id, s.source.name]));

  const resolveEffectiveSourceIds = (): string[] | undefined => {
    if (scopeMode === 'single') return [singleSourceId];
    if (scopeMode === 'all') return undefined;
    if (scopeMode === 'bn') {
      return sources.filter((s) => s.source.language === 'bn').map((s) => s.source.id);
    }
    if (scopeMode === 'en') {
      return sources.filter((s) => s.source.language === 'en').map((s) => s.source.id);
    }
    return selectedSourceIds.length > 0 ? selectedSourceIds : undefined;
  };

  const singleSelectedEntry =
    scopeMode === 'single'
      ? sources.find((s) => s.source.id === singleSourceId) ?? sources[0]
      : null;

  const toggleSourceSelection = (id: string) => {
    setScopeMode('custom');
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const filteredScopeSources = sources.filter(({ source }) => {
    if (!scopeSearch.trim()) return true;
    const q = scopeSearch.toLowerCase();
    return (
      source.name.toLowerCase().includes(q) ||
      source.nameBn.toLowerCase().includes(q) ||
      source.domain.toLowerCase().includes(q)
    );
  });

  const guardLiveRun = (fn: () => void) => {
    if (mode === 'live') {
      setConfirmLiveAction(() => fn);
    } else {
      fn();
    }
  };

  const executeEngineOne = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/engines/homepage/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceIds: resolveEffectiveSourceIds(),
          mode,
          revisitExisting,
          validateImages,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Engine 1 failed');
      setEngine1Result(data);
      if (data.sources?.length === 1) {
        setExpandedHpSourceId(data.sources[0].sourceId);
      }
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution error');
    } finally {
      setRunning(false);
    }
  };

  const executeEngineTwo = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const queries = searchInput
        .split('\n')
        .map((q) => q.trim())
        .filter(Boolean);
      const res = await fetch('/api/engines/search/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries,
          sourceIds: resolveEffectiveSourceIds(),
          mode,
          relevanceThreshold,
          forceRefresh: forceRefreshSearch,
          validateImages,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Engine 2 failed');
      setEngine2Result(data);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution error');
    } finally {
      setRunning(false);
    }
  };

  const executeEngineThree = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const payload =
        seedMode === 'existing' && selectedArticleId
          ? {
              articleId: selectedArticleId,
              sourceIds: resolveEffectiveSourceIds(),
              mode,
              maxDepth,
              maxQueryBudget,
              noveltyThreshold,
              relevanceThreshold,
              validateImages,
              useGemini,
            }
          : {
              seedArticle: {
                title: seedTitle,
                body: seedBody,
              },
              sourceIds: resolveEffectiveSourceIds(),
              mode,
              maxDepth,
              maxQueryBudget,
              noveltyThreshold,
              relevanceThreshold,
              validateImages,
              useGemini,
            };

      const res = await fetch('/api/engines/context/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Engine 3 failed');
      if (data.session?.id) setSelectedSessionId(data.session.id);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Execution error');
    } finally {
      setRunning(false);
    }
  };

  const bnCount = sources.filter((s) => s.source.language === 'bn').length;
  const enCount = sources.filter((s) => s.source.language === 'en').length;

  const activeEngineType =
    activeEngine === 'engine1'
      ? 'homepage_discovery'
      : activeEngine === 'engine2'
        ? 'search_discovery'
        : 'context_discovery';
  const currentEngineActiveRun = activeRuns.find((r) => r.engine === activeEngineType) ?? null;

  const activeSession =
    contextSessions.find((s) => s.id === selectedSessionId) ?? contextSessions[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Live Mode Confirmation Modal */}
      {confirmLiveAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Confirm Live Public Web Crawl
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Live Web mode makes outbound HTTP requests to external Bangladeshi newspaper servers while enforcing robots.txt, DNS SSRF checks, and per-domain rate limits. Continue?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmLiveAction(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmLiveAction;
                  setConfirmLiveAction(null);
                  fn();
                }}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
              >
                Start Live Crawl
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live SSE Telemetry Strip for active engine */}
      {currentEngineActiveRun && (
        <section className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-blue-900">Live Execution Telemetry</span>
              <span className="font-mono text-blue-700">{currentEngineActiveRun.status}</span>
              <span className="font-mono text-slate-500">
                {currentEngineActiveRun.id.slice(0, 8)}
              </span>
            </div>
            <div className="text-xs text-slate-800">{currentEngineActiveRun.currentOperation}</div>
            {currentEngineActiveRun.currentUrl && (
              <div className="text-xs font-mono text-slate-500 truncate">
                {currentEngineActiveRun.currentUrl}
              </div>
            )}
            <div className="text-xs font-mono tabular-nums text-slate-700">
              Discovered: {currentEngineActiveRun.metrics.discoveredUrls} · Fetched:{' '}
              {currentEngineActiveRun.metrics.fetchedArticles} · Saved:{' '}
              {currentEngineActiveRun.metrics.validArticles} · Images:{' '}
              {currentEngineActiveRun.metrics.imagesExtracted} · Failed:{' '}
              {currentEngineActiveRun.metrics.failedRequests}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {currentEngineActiveRun.status === 'running' ? (
              <button
                type="button"
                onClick={() => void onRunControl(currentEngineActiveRun.id, 'pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-white border border-amber-200 hover:bg-amber-50 rounded-md"
              >
                <Pause className="w-3.5 h-3.5" />
                Pause
              </button>
            ) : currentEngineActiveRun.status === 'paused' ? (
              <button
                type="button"
                onClick={() => void onRunControl(currentEngineActiveRun.id, 'resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-md"
              >
                <Play className="w-3.5 h-3.5" />
                Resume
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void onRunControl(currentEngineActiveRun.id, 'stop')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-200 hover:bg-red-50 rounded-md"
            >
              <Square className="w-3.5 h-3.5" />
              Stop
            </button>
          </div>
        </section>
      )}

      {/* Step 1: Shared Scope & Transport Bar */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-600">
              Step 1 · Target Newspaper Scope ({sources.length} configured)
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {[
                { id: 'single', label: 'Single Outlet' },
                { id: 'all', label: `All ${sources.length} Outlets` },
                { id: 'bn', label: `Bangla (${bnCount})` },
                { id: 'en', label: `English (${enCount})` },
                {
                  id: 'custom',
                  label:
                    selectedSourceIds.length > 0
                      ? `Custom (${selectedSourceIds.length})`
                      : 'Multi-Select',
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScopeMode(opt.id as typeof scopeMode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    scopeMode === opt.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={validateImages}
                onChange={(e) => setValidateImages(e.target.checked)}
                className="rounded border-slate-300"
              />
              Probe & validate image URLs
            </label>
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-600">Fetch Mode</div>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'fixture' | 'live')}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
              >
                <option value="fixture">Verified Test Fixtures (Fast & Deterministic)</option>
                <option value="live">Live Public Web (Strict Politeness & Robots)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Single Outlet Picker + Homepage Configuration Inspector */}
        {scopeMode === 'single' && (
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-4 space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Select Newspaper
              </label>
              <select
                value={singleSourceId}
                onChange={(e) => setSingleSourceId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                {sources.map(({ source }) => (
                  <option key={source.id} value={source.id}>
                    {source.name} ({source.domain})
                  </option>
                ))}
              </select>
            </div>

            {singleSelectedEntry && (
              <div className="lg:col-span-8 bg-slate-50 border border-slate-200 rounded-md p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Homepage URL</div>
                  <div className="font-mono text-slate-900 truncate">
                    {singleSelectedEntry.config.homepageUrl}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Adapter</div>
                  <div className="font-mono text-slate-900">
                    {singleSelectedEntry.config.adapterKey}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Rate / Concurrency</div>
                  <div className="font-mono tabular-nums text-slate-900">
                    {singleSelectedEntry.config.rateLimitRpm} rpm ·{' '}
                    {singleSelectedEntry.config.concurrencyLimit} max
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Retention / Search</div>
                  <div className="font-mono text-slate-900">
                    {singleSelectedEntry.config.retentionPolicy} ·{' '}
                    {singleSelectedEntry.config.searchCapabilities.searchMethod ?? 'none'}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Custom Multi-Select Grid */}
        {scopeMode === 'custom' && (
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={scopeSearch}
                  onChange={(e) => setScopeSearch(e.target.value)}
                  placeholder="Search outlets..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <button
                type="button"
                onClick={() => setSelectedSourceIds([])}
                className="text-xs text-slate-500 hover:text-slate-800 self-start sm:self-auto"
              >
                Clear custom selection
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 max-h-48 overflow-y-auto p-1">
              {filteredScopeSources.map(({ source }) => {
                const active = selectedSourceIds.includes(source.id);
                return (
                  <button
                    key={source.id}
                    type="button"
                    onClick={() => toggleSourceSelection(source.id)}
                    className={`px-2.5 py-1.5 text-left text-xs rounded-md border transition-colors truncate ${
                      active
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                    title={`${source.name} (${source.domain})`}
                  >
                    {source.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            {errorMsg}
          </div>
        )}
      </section>

      {/* ENGINE 1: HOMEPAGE DISCOVERY */}
      {activeEngine === 'engine1' && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Engine 01 · Homepage Discovery Testing Page
              </h2>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                Crawls target newspaper homepages, rejects navigation/category/ad links with explicit reasons, checks HTTP 304 conditional cache, extracts full ordered article blocks + images, and hands off to Ingestion.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={revisitExisting}
                  onChange={(e) => setRevisitExisting(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Re-check already fetched URLs
              </label>
              <button
                type="button"
                disabled={running}
                onClick={() => guardLiveRun(() => void executeEngineOne())}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                {running ? 'Scanning Homepages...' : 'Run Homepage Crawl'}
              </button>
            </div>
          </div>

          {!engine1Result ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Click <span className="font-semibold text-slate-800">Run Homepage Crawl</span> to inspect discovered article URLs, rejected non-article links, image extraction status, and ingestion outcomes.
            </div>
          ) : (
            <div className="space-y-5">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
                <div>
                  <div className="text-slate-500">Run Status</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.status}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">URLs Discovered</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.metrics.discoveredUrls}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Saved / Updated</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.metrics.validArticles}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Images Extracted / Miss</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.metrics.imagesExtracted} /{' '}
                    {engine1Result.run.metrics.missingImages}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">304 Cache Hits</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.metrics.cacheHits304}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">P50 / P95 Latency</div>
                  <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                    {engine1Result.run.metrics.p50LatencyMs} /{' '}
                    {engine1Result.run.metrics.p95LatencyMs} ms
                  </div>
                </div>
              </div>

              {/* Per-Source Table with Expandable URL & Rejection Audit */}
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Newspaper</th>
                      <th className="py-2.5 px-3 text-right">HTTP</th>
                      <th className="py-2.5 px-3 text-right">Links</th>
                      <th className="py-2.5 px-3 text-right">Articles</th>
                      <th className="py-2.5 px-3 text-right">Rejected</th>
                      <th className="py-2.5 px-3 text-right">Images</th>
                      <th className="py-2.5 px-4 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {engine1Result.sources.map((src) => {
                      const isExpanded = expandedHpSourceId === src.sourceId;
                      return (
                        <React.Fragment key={src.sourceId}>
                          <tr
                            onClick={() =>
                              setExpandedHpSourceId(isExpanded ? null : src.sourceId)
                            }
                            className="hover:bg-slate-50 cursor-pointer"
                          >
                            <td className="py-2.5 px-4 font-medium text-slate-900">
                              <span className="inline-flex items-center gap-1.5">
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                                )}
                                {src.sourceName}
                              </span>
                              <span className="ml-2 font-mono text-slate-400">
                                {src.adapterVersion}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {src.homepageHttpStatus ?? '-'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {src.linksDiscovered}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                              {src.articlesCreated} new · {src.duplicatesSkipped} dup
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {src.rejectedUrls.length}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {src.imagesExtracted} ok · {src.imagesMissing} miss
                            </td>
                            <td className="py-2.5 px-4 text-right font-medium">
                              <span
                                className={
                                  src.status === 'completed'
                                    ? 'text-emerald-700'
                                    : src.status === 'failed'
                                      ? 'text-red-700'
                                      : 'text-slate-600'
                                }
                              >
                                {src.status} ({src.durationMs}ms)
                              </span>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr>
                              <td colSpan={7} className="bg-slate-50/60 p-4 space-y-3">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-md">
                                    <button
                                      type="button"
                                      onClick={() => setHpUrlView('articles')}
                                      className={`px-2.5 py-1 text-xs font-medium rounded ${
                                        hpUrlView === 'articles'
                                          ? 'bg-blue-700 text-white'
                                          : 'text-slate-600'
                                      }`}
                                    >
                                      Article Candidates ({src.discoveredUrlsDetail.length})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setHpUrlView('rejected')}
                                      className={`px-2.5 py-1 text-xs font-medium rounded ${
                                        hpUrlView === 'rejected'
                                          ? 'bg-blue-700 text-white'
                                          : 'text-slate-600'
                                      }`}
                                    >
                                      Rejected Non-Article URLs ({src.rejectedUrls.length})
                                    </button>
                                  </div>
                                  {src.errors.length > 0 && (
                                    <div className="text-xs text-red-700 font-mono">
                                      Errors: {src.errors.join('; ')}
                                    </div>
                                  )}
                                </div>

                                {hpUrlView === 'articles' ? (
                                  src.discoveredUrlsDetail.length === 0 ? (
                                    <div className="text-xs text-slate-500">
                                      No article links discovered ({src.cacheHit304 ? 'HTTP 304 unchanged' : 'empty'}).
                                    </div>
                                  ) : (
                                    <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded">
                                      {src.discoveredUrlsDetail.map((item) => (
                                        <div
                                          key={item.url}
                                          className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                        >
                                          <div className="min-w-0 space-y-0.5">
                                            <div className="font-medium text-slate-900">
                                              {item.title || item.anchorText || item.url}
                                            </div>
                                            <div className="font-mono text-slate-500 truncate">
                                              {item.url}
                                            </div>
                                            <div className="text-slate-600 font-mono">
                                              fetch: {item.fetchStatus} ({item.httpStatus ?? '-'}) ·
                                              extract: {item.extractionStatus ?? '-'} · image:{' '}
                                              {item.imageExtractionStatus ?? '-'} · ingestion:{' '}
                                              {item.ingestionStatus ?? '-'}
                                            </div>
                                            {item.error && (
                                              <div className="text-red-700 font-mono">
                                                Error: {item.error}
                                              </div>
                                            )}
                                          </div>
                                          {item.articleId && (
                                            <button
                                              type="button"
                                              onClick={() => onSelectArticle(item.articleId!)}
                                              className="px-2.5 py-1 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded shrink-0"
                                            >
                                              Inspect Quality & Image
                                            </button>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )
                                ) : src.rejectedUrls.length === 0 ? (
                                  <div className="text-xs text-slate-500">
                                    No rejected non-article URLs on this homepage.
                                  </div>
                                ) : (
                                  <div className="divide-y divide-slate-200 bg-white border border-slate-200 rounded">
                                    {src.rejectedUrls.map((rej) => (
                                      <div
                                        key={rej.url}
                                        className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                      >
                                        <div className="min-w-0">
                                          <span className="font-mono font-medium text-amber-800 mr-2">
                                            [{rej.classification}]
                                          </span>
                                          <span className="font-mono text-slate-700 break-all">
                                            {rej.url}
                                          </span>
                                        </div>
                                        <span className="text-slate-600 shrink-0">
                                          {rej.rejectionReason ?? 'Non-article link'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ENGINE 2: SEARCH-TO-SCRAPE */}
      {activeEngine === 'engine2' && (
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          <div className="pb-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              Engine 02 · Search-to-Scrape Testing Page
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-3xl">
              Searches Bangla or English keywords across target newspapers using HTML search, RSS feed filtering, or sitemap filtering. Displays normalized query fingerprints, per-source method/status, hit scoring, fetch/extraction/image/dedup outcomes, and article inspection links.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Search Queries (one query per line)
              </label>
              <textarea
                rows={3}
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Minimum Relevance Threshold ({relevanceThreshold.toFixed(2)})
                </label>
                <input
                  type="range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  value={relevanceThreshold}
                  onChange={(e) => setRelevanceThreshold(Number(e.target.value))}
                  className="w-full accent-blue-700"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={forceRefreshSearch}
                  onChange={(e) => setForceRefreshSearch(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Force re-run cached queries
              </label>

              <button
                type="button"
                disabled={running}
                onClick={() => guardLiveRun(() => void executeEngineTwo())}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors"
              >
                <Search className="w-3.5 h-3.5" />
                {running ? 'Searching & Scraping...' : 'Run Search-to-Scrape'}
              </button>
            </div>
          </div>

          {engine2Result && (
            <div className="space-y-6 pt-4 border-t border-slate-200">
              {engine2Result.executions.map((exec) => (
                <div key={exec.searchQuery.id} className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5">
                    <div className="text-sm font-semibold text-slate-900">
                      Normalized Query: “{exec.searchQuery.normalizedQuery}”
                    </div>
                    <div className="text-xs font-mono text-slate-500">
                      lang: {exec.searchQuery.language} · fp:{' '}
                      {exec.searchQuery.queryFingerprint.slice(0, 12)}
                    </div>
                  </div>

                  {/* Per-Source Status Matrix */}
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <th className="py-2 px-4">Newspaper</th>
                          <th className="py-2 px-3">Method</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3 text-right">Hits / Accepted</th>
                          <th className="py-2 px-4">Explanation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {exec.perSource.map((src) => (
                          <tr key={src.sourceId}>
                            <td className="py-2 px-4 font-medium text-slate-900">
                              {src.sourceName}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-600">{src.methodUsed}</td>
                            <td className="py-2 px-3 font-medium">
                              <span
                                className={
                                  src.status === 'success'
                                    ? 'text-emerald-700'
                                    : src.status === 'unsupported' ||
                                        src.status === 'skipped_duplicate'
                                      ? 'text-amber-700'
                                      : 'text-red-700'
                                }
                              >
                                {src.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                              {src.resultsFound} / {src.acceptedResults}
                            </td>
                            <td className="py-2 px-4 text-slate-600">{src.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Hit-by-Hit Fetch, Extraction, Image & Dedup Outcomes */}
                  {exec.results.length > 0 && (
                    <div className="border border-slate-200 rounded-md overflow-hidden">
                      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                        Discovered Search Hits & Ingestion Outcomes ({exec.results.length})
                      </div>
                      <div className="divide-y divide-slate-200 text-xs">
                        {exec.results.map((hit) => (
                          <div
                            key={hit.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="font-semibold text-slate-900">
                                #{hit.rankInResults} · {hit.title}
                              </div>
                              <div className="text-slate-600">
                                {sourceNameById.get(hit.sourceId) ?? hit.sourceId} ·{' '}
                                <span className="font-mono">
                                  score {hit.relevanceScore.toFixed(2)}
                                </span>{' '}
                                ({hit.evaluationReason})
                              </div>
                              <div className="font-mono text-slate-500">
                                fetch: {hit.fetchStatus} · extract: {hit.extractionStatus ?? '-'} ·
                                image: {hit.imageExtractionStatus ?? '-'} · dedup:{' '}
                                {hit.dedupOutcome ?? '-'}
                              </div>
                            </div>
                            {hit.articleId && (
                              <button
                                type="button"
                                onClick={() => onSelectArticle(hit.articleId!)}
                                className="px-2.5 py-1 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 rounded shrink-0"
                              >
                                Inspect Article
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ENGINE 3: CONTEXT-AWARE RECURSIVE DISCOVERY */}
      {activeEngine === 'engine3' && (
        <div className="space-y-6">
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="pb-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                Engine 03 · Context-Aware Recursive Discovery Testing Page
              </h2>
              <p className="text-xs text-slate-600 mt-1 max-w-3xl">
                Extracts entities, event signatures, and claims from an initial article, generates follow-up queries, searches newspapers through Engine 2, evaluates novelty gain, and constructs a traceable Parent-Child Discovery Tree.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSeedMode('custom')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
                      seedMode === 'custom'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Custom Seed Article
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeedMode('existing')}
                    disabled={articles.length === 0}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border disabled:opacity-40 ${
                      seedMode === 'existing'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    Pick Discovered Article ({articles.length})
                  </button>
                </div>

                {seedMode === 'existing' && articles.length > 0 ? (
                  <select
                    value={selectedArticleId || articles[0].id}
                    onChange={(e) => setSelectedArticleId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {articles.map((art) => (
                      <option key={art.id} value={art.id}>
                        [{art.sourceName}] {art.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="space-y-3">
                    <input
                      type="text"
                      value={seedTitle}
                      onChange={(e) => setSeedTitle(e.target.value)}
                      placeholder="Seed article headline..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                    <textarea
                      rows={4}
                      value={seedBody}
                      onChange={(e) => setSeedBody(e.target.value)}
                      placeholder="Seed article full body text..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Max Depth
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={4}
                      value={maxDepth}
                      onChange={(e) => setMaxDepth(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Query Budget
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={maxQueryBudget}
                      onChange={(e) => setMaxQueryBudget(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Novelty Threshold ({noveltyThreshold.toFixed(2)})
                  </label>
                  <input
                    type="range"
                    min={0.1}
                    max={0.8}
                    step={0.05}
                    value={noveltyThreshold}
                    onChange={(e) => setNoveltyThreshold(Number(e.target.value))}
                    className="w-full accent-blue-700"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={useGemini}
                    disabled={!geminiEnabled}
                    onChange={(e) => setUseGemini(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Enable Gemini query enrichment ({geminiEnabled ? 'key ready' : 'no key'})
                </label>

                <button
                  type="button"
                  disabled={running}
                  onClick={() => guardLiveRun(() => void executeEngineThree())}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors"
                >
                  {running ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <GitBranch className="w-3.5 h-3.5" />
                  )}
                  {running ? 'Expanding Context...' : 'Run Recursive Context Discovery'}
                </button>
              </div>
            </div>
          </section>

          {/* Interactive Parent-Child Context Discovery Tree */}
          {activeSession && (
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Parent-Child Context Discovery Tree
                  </h3>
                  <div className="text-xs text-slate-500 mt-0.5">
                    Status: <span className="font-mono text-slate-800">{activeSession.status}</span> ·
                    Queries Used:{' '}
                    <span className="font-mono tabular-nums">
                      {activeSession.queriesUsed}/{activeSession.maxQueryBudget}
                    </span>{' '}
                    · {activeSession.stopReason}
                  </div>
                </div>
                {contextSessions.length > 1 && (
                  <select
                    value={activeSession.id}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white max-w-xs"
                  >
                    {contextSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.rootTitle.slice(0, 48)} ({s.status})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Recursive Tree Rendering (Initial Article -> Generated Query -> Discovered Article -> ...) */}
              <ContextDiscoveryTree
                session={activeSession}
                sourceNameById={sourceNameById}
                onSelectArticle={onSelectArticle}
              />

              {/* Generated Queries & Evidence Table */}
              <div className="pt-4 border-t border-slate-200 space-y-2">
                <h4 className="text-xs font-semibold text-slate-700">
                  Generated Follow-up Queries ({activeSession.queries.length})
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeSession.queries.map((q) => (
                    <div
                      key={q.id}
                      className="border border-slate-200 rounded-md p-3 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-blue-700 font-medium">{q.queryType}</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          priority {q.priorityScore.toFixed(2)} ·{' '}
                          {q.dispatched ? 'dispatched' : 'queued/budgeted'}
                        </span>
                      </div>
                      <div className="font-semibold text-slate-900">“{q.queryText}”</div>
                      <div className="text-slate-600">{q.supportingEvidence.rationale}</div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

const ContextDiscoveryTree: React.FC<{
  session: ContextSessionSummary;
  sourceNameById: Map<string, string>;
  onSelectArticle: (id: string) => void;
}> = ({ session, sourceNameById, onSelectArticle }) => {
  const roots = session.nodes.filter((n) => n.parentNodeId === null);

  const renderNode = (node: ContextSessionSummary['nodes'][number]) => {
    const queriesFromNode = session.queries.filter((q) => q.nodeId === node.id);
    const directChildNodes = session.nodes.filter((n) => n.parentNodeId === node.id);

    // Group child nodes by parentQueryId
    const childrenByQueryId = new Map<string, typeof directChildNodes>();
    const unlinkedChildren: typeof directChildNodes = [];

    for (const child of directChildNodes) {
      if (child.parentQueryId) {
        const list = childrenByQueryId.get(child.parentQueryId) ?? [];
        list.push(child);
        childrenByQueryId.set(child.parentQueryId, list);
      } else {
        unlinkedChildren.push(child);
      }
    }

    return (
      <div key={node.id} className="space-y-3">
        <div className="border border-slate-200 rounded-md p-4 bg-white space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-mono font-semibold text-blue-700">
                Depth {node.depth} · {node.depth === 0 ? 'Root Seed Article' : 'Discovered Article'}
              </span>
              <span className="text-slate-600">
                ({sourceNameById.get(node.sourceId) ?? node.sourceId})
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className="text-slate-600">novelty {node.noveltyScore.toFixed(2)}</span>
              <span
                className={
                  node.expansionDecision === 'expanded' ? 'text-emerald-700' : 'text-amber-700'
                }
              >
                {node.expansionDecision}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onSelectArticle(node.articleId)}
            className="text-left text-sm font-semibold text-slate-900 hover:text-blue-700 hover:underline block"
          >
            {node.articleTitle}
          </button>

          <div className="text-xs text-slate-600">{node.decisionReason}</div>

          {node.newEntities.length > 0 && (
            <div className="text-xs text-slate-500">
              New Entities: <span className="text-slate-800">{node.newEntities.join(', ')}</span>
            </div>
          )}
        </div>

        {/* Child Query -> Child Discovered Article branches */}
        {(queriesFromNode.some((q) => q.dispatched || (childrenByQueryId.get(q.id)?.length ?? 0) > 0) ||
          unlinkedChildren.length > 0) && (
          <div className="ml-6 pl-4 border-l-2 border-slate-200 space-y-3">
            {queriesFromNode
              .filter((q) => q.dispatched || (childrenByQueryId.get(q.id)?.length ?? 0) > 0)
              .map((q) => {
                const discoveredChildren = childrenByQueryId.get(q.id) ?? [];
                return (
                  <div key={q.id} className="space-y-2">
                    <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs">
                      <span className="font-mono text-blue-700 font-medium mr-2">
                        Generated Query [{q.queryType}]:
                      </span>
                      <span className="font-semibold text-slate-900">“{q.queryText}”</span>
                      <span className="text-slate-500 ml-2">— {q.supportingEvidence.rationale}</span>
                    </div>
                    {discoveredChildren.length > 0 && (
                      <div className="ml-5 pl-4 border-l-2 border-blue-200 space-y-3">
                        {discoveredChildren.map((child) => renderNode(child))}
                      </div>
                    )}
                  </div>
                );
              })}

            {unlinkedChildren.map((child) => renderNode(child))}
          </div>
        )}
      </div>
    );
  };

  if (roots.length === 0) {
    return (
      <div className="text-xs text-slate-500 py-4 text-center">
        No expansion nodes recorded in this session.
      </div>
    );
  }

  return <div className="space-y-4">{roots.map((r) => renderNode(r))}</div>;
};
