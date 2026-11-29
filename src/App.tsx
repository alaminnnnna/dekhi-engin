import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Clock,
  Database,
  FileText,
  GitBranch,
  Globe,
  Layers,
  Menu,
  Play,
  Search,
  X,
} from 'lucide-react';
import type {
  ArticleSummary,
  ContextSessionSummary,
  DiscoveryRun,
  ExecutionLogRecord,
  OverviewResponse,
  SourceEntry,
  SystemMetricsResponse,
} from './types/discovery.ts';
import { OverviewPanel } from './components/OverviewPanel.tsx';
import { EnginesWorkspace } from './components/EnginesWorkspace.tsx';
import { ProvenanceAndArticlesPanel } from './components/ProvenanceAndArticlesPanel.tsx';
import { QueueAndSchemaPanel } from './components/QueueAndSchemaPanel.tsx';
import { TimelineAndLogsPanel } from './components/TimelineAndLogsPanel.tsx';

type NavTab =
  | 'overview'
  | 'engine1'
  | 'engine2'
  | 'engine3'
  | 'articles'
  | 'timeline'
  | 'queues'
  | 'architecture';

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Studio Overview', icon: Activity },
  { id: 'engine1', label: 'Engine 1 · Homepage', icon: Globe },
  { id: 'engine2', label: 'Engine 2 · Search', icon: Search },
  { id: 'engine3', label: 'Engine 3 · Context', icon: GitBranch },
  { id: 'articles', label: 'Articles & Image QA', icon: FileText },
  { id: 'timeline', label: 'Timeline & Logs', icon: Clock },
  { id: 'queues', label: 'Queues & Sources', icon: Layers },
  { id: 'architecture', label: 'Schema & Integration', icon: Database },
];

const TAB_TITLES: Record<NavTab, string> = {
  overview: 'Testing Studio Overview',
  engine1: 'Engine 01 · Homepage Discovery Testing',
  engine2: 'Engine 02 · Search-to-Scrape Testing',
  engine3: 'Engine 03 · Context Recursive Discovery Testing',
  articles: 'Article Quality, Completeness & Image URL Inspector',
  timeline: 'Execution Timeline & Structured Logs',
  queues: 'Queues & Source Policies',
  architecture: 'Story Intelligence v2 Schema & Integration',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [runningPipeline, setRunningPipeline] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [metrics, setMetrics] = useState<SystemMetricsResponse | null>(null);
  const [sources, setSources] = useState<SourceEntry[]>([]);
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [contextSessions, setContextSessions] = useState<ContextSessionSummary[]>([]);
  const [runs, setRuns] = useState<DiscoveryRun[]>([]);
  const [liveLogs, setLiveLogs] = useState<ExecutionLogRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);

  const [queuesData, setQueuesData] = useState<{
    stats: OverviewResponse['queueStats'];
    jobs: Array<{
      id: string;
      jobType: string;
      status: string;
      attempts: number;
      maxAttempts: number;
      lastError: string | null;
      createdAt: string;
    }>;
    outbox: Array<{
      id: number;
      topic: string;
      payload: Record<string, unknown>;
      createdAt: string;
    }>;
  } | null>(null);

  const [integrationDoc, setIntegrationDoc] = useState<{
    report: {
      architectureVersion: string;
      strictBoundaries: Array<{ area: string; status: string; detail: string }>;
      milestones: Array<{ id: string; name: string; state: string }>;
    };
    migrationSql: string;
  } | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [ovRes, metRes, srcRes, artRes, ctxRes, runsRes, qRes, docRes] = await Promise.all([
        fetch('/api/overview'),
        fetch('/api/metrics'),
        fetch('/api/sources'),
        fetch('/api/articles'),
        fetch('/api/context-sessions'),
        fetch('/api/runs'),
        fetch('/api/queues'),
        fetch('/api/docs/integration-report'),
      ]);

      if (ovRes.ok) setOverview(await ovRes.json());
      if (metRes.ok) setMetrics(await metRes.json());
      if (srcRes.ok) {
        const d = await srcRes.json();
        setSources(d.sources ?? []);
      }
      if (artRes.ok) {
        const d = await artRes.json();
        setArticles(d.articles ?? []);
      }
      if (ctxRes.ok) {
        const d = await ctxRes.json();
        setContextSessions(d.sessions ?? []);
      }
      if (runsRes.ok) {
        const d = await runsRes.json();
        setRuns(d.runs ?? []);
      }
      if (qRes.ok) setQueuesData(await qRes.json());
      if (docRes.ok) setIntegrationDoc(await docRes.json());
      setGlobalError(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load backend state');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Persistent SSE stream for live engine telemetry & logs
  useEffect(() => {
    const es = new EventSource('/api/events/stream');

    const handleRunUpdate = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { payload?: { run?: DiscoveryRun } };
        const run = parsed.payload?.run;
        if (!run) return;
        setRuns((prev) => {
          const idx = prev.findIndex((r) => r.id === run.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = run;
            return next;
          }
          return [run, ...prev];
        });
        setOverview((prev) => {
          if (!prev) return prev;
          const nextRecent = [run, ...prev.recentRuns.filter((r) => r.id !== run.id)].slice(0, 15);
          const nextActive = nextRecent.filter(
            (r) => r.status === 'running' || r.status === 'paused' || r.status === 'stopping',
          );
          return {
            ...prev,
            activeRuns: nextActive,
            recentRuns: nextRecent,
          };
        });
      } catch {
        // ignore malformed SSE chunk
      }
    };

    const handleRunFinished = (ev: MessageEvent) => {
      handleRunUpdate(ev);
      void refreshAll();
    };

    const handleLogEntry = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as { payload?: { log?: ExecutionLogRecord } };
        const log = parsed.payload?.log;
        if (!log) return;
        setLiveLogs((prev) => [log, ...prev].slice(0, 200));
      } catch {
        // ignore
      }
    };

    es.addEventListener('run.started', handleRunUpdate);
    es.addEventListener('run.progress', handleRunUpdate);
    es.addEventListener('run.paused', handleRunUpdate);
    es.addEventListener('run.stopped', handleRunFinished);
    es.addEventListener('run.finished', handleRunFinished);
    es.addEventListener('log.entry', handleLogEntry);

    return () => {
      es.close();
    };
  }, [refreshAll]);

  const handleRunFullCycle = async () => {
    setRunningPipeline(true);
    setGlobalError(null);
    try {
      const r1 = await fetch('/api/engines/homepage/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'fixture' }),
      });
      if (!r1.ok) throw new Error('Engine 1 execution failed');

      const r2 = await fetch('/api/engines/search/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queries: ['নতুন জ্বালানি নীতি বাংলাদেশ', 'মেট্রোরেল সময়সূচি'],
          mode: 'fixture',
        }),
      });
      if (!r2.ok) throw new Error('Engine 2 execution failed');

      const r3 = await fetch('/api/engines/context/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seedArticle: {
            title: 'বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য',
            body: 'বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয় আগামী ২০৩০ সালের মধ্যে মোট বিদ্যুৎ উৎপাদনের ৩০ শতাংশ নবায়নযোগ্য উৎস থেকে আনার লক্ষ্য নিয়ে নতুন জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা করেছে।',
          },
          mode: 'fixture',
          maxDepth: 2,
          maxQueryBudget: 6,
        }),
      });
      if (!r3.ok) throw new Error('Engine 3 execution failed');

      await refreshAll();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Test cycle failed');
    } finally {
      setRunningPipeline(false);
    }
  };

  const handleRunControl = async (runId: string, action: 'pause' | 'resume' | 'stop') => {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/${action}`, {
      method: 'POST',
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setGlobalError(d.error || `Failed to ${action} run`);
      return;
    }
    await refreshAll();
  };

  const handleSelectArticle = (articleId: string) => {
    setSelectedArticleId(articleId);
    setActiveTab('articles');
  };

  const handleInspectRun = (runId: string) => {
    setSelectedRunId(runId);
    setActiveTab('timeline');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Sidebar Navigation (Desktop) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            dekhi Testing Studio
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Internal Engine Console</div>
          <div>50 Bangladeshi outlets · SSE live telemetry</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900">dekhi Testing Studio</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md ${
                      active ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 truncate">
              <span>dekhi Testing Studio</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="font-semibold text-slate-900">{TAB_TITLES[activeTab]}</span>
            </div>
          </div>

          <div className="shrink-0">
            <button
              type="button"
              disabled={runningPipeline}
              onClick={() => void handleRunFullCycle()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {runningPipeline ? 'Running All 3 Engines...' : 'Run 3-Engine Test Cycle'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-4">
          {globalError && (
            <div className="bg-red-50 border border-red-200 rounded-md px-4 py-2.5 flex items-center justify-between text-xs text-red-800">
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="text-red-700 font-medium hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewPanel
              overview={overview}
              metrics={metrics}
              sources={sources}
              loading={loading}
              runningPipeline={runningPipeline}
              onRunDemo={handleRunFullCycle}
              onResetSystem={async () => {
                await fetch('/api/system/reset', { method: 'POST' });
                setSelectedArticleId(null);
                setLiveLogs([]);
                await refreshAll();
              }}
              onNavigate={(tab) => setActiveTab(tab)}
              onInspectRun={handleInspectRun}
              onRunControl={handleRunControl}
            />
          )}

          {(activeTab === 'engine1' || activeTab === 'engine2' || activeTab === 'engine3') && (
            <EnginesWorkspace
              activeEngine={activeTab}
              sources={sources}
              articles={articles}
              contextSessions={contextSessions}
              geminiEnabled={overview?.counts.geminiEnabled ?? false}
              activeRuns={overview?.activeRuns ?? []}
              onRefresh={refreshAll}
              onSelectArticle={handleSelectArticle}
              onRunControl={handleRunControl}
            />
          )}

          {activeTab === 'articles' && (
            <ProvenanceAndArticlesPanel
              articles={articles}
              selectedArticleId={selectedArticleId}
              onSelectArticle={setSelectedArticleId}
            />
          )}

          {activeTab === 'timeline' && (
            <TimelineAndLogsPanel
              runs={runs}
              sources={sources}
              selectedRunId={selectedRunId}
              onSelectRunId={setSelectedRunId}
              liveLogs={liveLogs}
            />
          )}

          {(activeTab === 'queues' || activeTab === 'architecture') && (
            <QueueAndSchemaPanel
              view={activeTab}
              sources={sources}
              queuesData={queuesData}
              integrationDoc={integrationDoc}
              onRefresh={refreshAll}
            />
          )}
        </main>
      </div>
    </div>
  );
}
