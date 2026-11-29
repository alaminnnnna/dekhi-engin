import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type {
  DiscoveryEngineType,
  DiscoveryRun,
  ExecutionLogRecord,
  RunStageEventRecord,
  SourceEntry,
} from '../types/discovery.ts';

interface TimelineAndLogsPanelProps {
  runs: DiscoveryRun[];
  sources: SourceEntry[];
  selectedRunId: string | null;
  onSelectRunId: (id: string | null) => void;
  liveLogs: ExecutionLogRecord[];
}

export const TimelineAndLogsPanel: React.FC<TimelineAndLogsPanelProps> = ({
  runs,
  sources,
  selectedRunId,
  onSelectRunId,
  liveLogs,
}) => {
  const effectiveRunId = selectedRunId ?? runs[0]?.id ?? null;
  const [stageEvents, setStageEvents] = useState<RunStageEventRecord[]>([]);
  const [logs, setLogs] = useState<ExecutionLogRecord[]>([]);
  const [levelFilter, setLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [engineFilter, setEngineFilter] = useState<'all' | DiscoveryEngineType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [scopeToRun, setScopeToRun] = useState(false);
  const [loading, setLoading] = useState(false);

  const sourceNameById = new Map(sources.map((s) => [s.source.id, s.source.name]));

  const loadTimelineAndLogs = useCallback(async () => {
    setLoading(true);
    try {
      const promises: Promise<void>[] = [];
      if (effectiveRunId) {
        promises.push(
          fetch(`/api/runs/${encodeURIComponent(effectiveRunId)}/timeline`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => setStageEvents(data?.stageEvents ?? [])),
        );
      } else {
        setStageEvents([]);
      }

      const params = new URLSearchParams();
      if (scopeToRun && effectiveRunId) params.set('runId', effectiveRunId);
      if (levelFilter !== 'all') params.set('level', levelFilter);
      if (engineFilter !== 'all') params.set('engine', engineFilter);
      if (searchQuery.trim()) params.set('q', searchQuery.trim());
      params.set('limit', '200');

      promises.push(
        fetch(`/api/logs?${params.toString()}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => setLogs(data?.logs ?? [])),
      );

      await Promise.all(promises);
    } finally {
      setLoading(false);
    }
  }, [effectiveRunId, scopeToRun, levelFilter, engineFilter, searchQuery]);

  useEffect(() => {
    void loadTimelineAndLogs();
  }, [loadTimelineAndLogs]);

  // Merge incoming live SSE logs seamlessly
  const mergedLogs = React.useMemo(() => {
    const map = new Map<string, ExecutionLogRecord>();
    for (const l of liveLogs) {
      if (scopeToRun && effectiveRunId && l.runId !== effectiveRunId) continue;
      if (levelFilter !== 'all' && l.level !== levelFilter) continue;
      if (engineFilter !== 'all' && l.engine !== engineFilter) continue;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${l.message} ${l.stage} ${l.url ?? ''} ${l.errorCode ?? ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      map.set(l.id, l);
    }
    for (const l of logs) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values()).slice(0, 200);
  }, [liveLogs, logs, scopeToRun, effectiveRunId, levelFilter, engineFilter, searchQuery]);

  const maxStageDuration = Math.max(1, ...stageEvents.map((e) => e.durationMs || 1));

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Execution Stage Timeline
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Chronological trace of every discovery stage, duration in milliseconds, and item counts for the selected engine run.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={effectiveRunId ?? ''}
              onChange={(e) => onSelectRunId(e.target.value || null)}
              className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white max-w-xs"
            >
              {runs.length === 0 ? (
                <option value="">No runs recorded yet</option>
              ) : (
                runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.engine} · {r.status} · {new Date(r.startedAt).toLocaleTimeString()} ({r.id.slice(0, 8)})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => void loadTimelineAndLogs()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {stageEvents.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No stage timeline events recorded for the selected run yet. Run any engine to capture granular stage timings.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 z-10">
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 px-4">Stage</th>
                  <th className="py-2 px-4">Source</th>
                  <th className="py-2 px-4">Status</th>
                  <th className="py-2 px-4 text-right">Items In / Out</th>
                  <th className="py-2 px-4 w-48">Duration</th>
                  <th className="py-2 px-4">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {stageEvents.map((ev) => {
                  const pct = Math.max(4, Math.round(((ev.durationMs || 1) / maxStageDuration) * 100));
                  return (
                    <tr key={ev.id} className="hover:bg-slate-50/80">
                      <td className="py-2 px-4 font-mono font-medium text-slate-900">
                        {ev.stageName}
                      </td>
                      <td className="py-2 px-4 text-slate-600">
                        {ev.sourceId ? sourceNameById.get(ev.sourceId) ?? ev.sourceId : 'Pipeline'}
                      </td>
                      <td className="py-2 px-4 font-medium">
                        <span
                          className={
                            ev.status === 'completed'
                              ? 'text-emerald-700'
                              : ev.status === 'failed'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }
                        >
                          {ev.status}
                        </span>
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                        {ev.itemsIn} → {ev.itemsOut}
                      </td>
                      <td className="py-2 px-4">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-700"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-700 w-14 text-right">
                            {ev.durationMs} ms
                          </span>
                        </div>
                      </td>
                      <td className="py-2 px-4 font-mono text-slate-500 max-w-xs truncate">
                        {JSON.stringify(ev.detail)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Searchable Structured Execution Logs */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Structured Execution Logs ({mergedLogs.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time backend log records emitted during HTTP fetches, extraction, deduplication, and run lifecycle transitions.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 mr-2">
              <input
                type="checkbox"
                checked={scopeToRun}
                onChange={(e) => setScopeToRun(e.target.checked)}
                className="rounded border-slate-300"
              />
              Selected Run Only
            </label>

            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="all">All Levels</option>
              <option value="info">Info</option>
              <option value="warn">Warn</option>
              <option value="error">Error</option>
            </select>

            <select
              value={engineFilter}
              onChange={(e) => setEngineFilter(e.target.value as typeof engineFilter)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="all">All Engines</option>
              <option value="homepage_discovery">Engine 1 · Homepage</option>
              <option value="search_discovery">Engine 2 · Search</option>
              <option value="context_discovery">Engine 3 · Context</option>
            </select>

            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search message, URL, error..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>
        </div>

        {mergedLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No log entries match the current filters.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto text-xs">
            {mergedLogs.map((log) => (
              <div key={log.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-mono font-semibold uppercase ${
                        log.level === 'error'
                          ? 'text-red-700'
                          : log.level === 'warn'
                            ? 'text-amber-700'
                            : 'text-blue-700'
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="font-mono text-slate-500">{log.stage}</span>
                    {log.engine && (
                      <span className="font-mono text-slate-500">· {log.engine}</span>
                    )}
                    {log.sourceId && (
                      <span className="text-slate-700 font-medium">
                        · {sourceNameById.get(log.sourceId) ?? log.sourceId}
                      </span>
                    )}
                    {log.errorCode && (
                      <span className="font-mono text-red-700">· {log.errorCode}</span>
                    )}
                  </div>
                  <div className="text-slate-900">{log.message}</div>
                  {log.url && (
                    <div className="font-mono text-slate-500 break-all">{log.url}</div>
                  )}
                </div>
                <div className="font-mono tabular-nums text-slate-400 shrink-0">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
