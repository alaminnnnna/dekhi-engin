import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { OverviewResponse, SourceEntry } from '../types/discovery.ts';

interface QueueAndSchemaPanelProps {
  view: 'queues' | 'architecture';
  sources: SourceEntry[];
  queuesData: {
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
  } | null;
  integrationDoc: {
    report: {
      architectureVersion: string;
      strictBoundaries: Array<{ area: string; status: string; detail: string }>;
      milestones: Array<{ id: string; name: string; state: string }>;
    };
    migrationSql: string;
  } | null;
  onRefresh: () => Promise<void>;
}

export const QueueAndSchemaPanel: React.FC<QueueAndSchemaPanelProps> = ({
  view,
  sources,
  queuesData,
  integrationDoc,
  onRefresh,
}) => {
  const [busy, setBusy] = useState(false);

  const patchSource = async (
    sourceId: string,
    patch: { enabled?: boolean; retentionPolicy?: string },
  ) => {
    setBusy(true);
    try {
      await fetch(`/api/sources/${encodeURIComponent(sourceId)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const retryDlq = async () => {
    setBusy(true);
    try {
      await fetch('/api/queues/retry-dlq', { method: 'POST' });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  if (view === 'architecture') {
    return (
      <div className="space-y-6">
        <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Integration Report: Story Intelligence Engine v2
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              {integrationDoc?.report.architectureVersion ?? 'Loading integration report...'}
            </p>
          </div>

          <div className="divide-y divide-slate-200">
            {integrationDoc?.report.strictBoundaries.map((item) => (
              <div
                key={item.area}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">{item.area}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{item.detail}</div>
                </div>
                <span className="text-xs font-mono text-emerald-700 font-medium shrink-0">
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              PostgreSQL + pgvector Migrations (000 + 001 + 002)
            </h3>
          </div>
          <pre className="p-6 text-xs font-mono text-slate-800 bg-slate-50 overflow-x-auto leading-relaxed max-h-[540px]">
            {integrationDoc?.migrationSql ?? '-- Loading SQL migration --'}
          </pre>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Source Policies, Rate Limits & Retention Controls ({sources.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Per-domain concurrency, robots.txt compliance, and content retention settings.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 bg-slate-50 z-10">
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6">Publisher</th>
                <th className="py-2.5 px-4">Homepage</th>
                <th className="py-2.5 px-4 text-right">RPM / Concurrency</th>
                <th className="py-2.5 px-4">Retention Policy</th>
                <th className="py-2.5 px-6 text-right">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {sources.map(({ source, config }) => (
                <tr key={source.id}>
                  <td className="py-2.5 px-6 font-medium text-slate-900">{source.name}</td>
                  <td className="py-2.5 px-4 text-xs font-mono text-slate-600">
                    {config.homepageUrl}
                  </td>
                  <td className="py-2.5 px-4 text-right text-xs font-mono tabular-nums text-slate-700">
                    {config.rateLimitRpm} rpm · {config.concurrencyLimit} max
                  </td>
                  <td className="py-2.5 px-4">
                    <select
                      value={config.retentionPolicy}
                      disabled={busy}
                      onChange={(e) =>
                        void patchSource(source.id, { retentionPolicy: e.target.value })
                      }
                      className="px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                    >
                      <option value="full_permitted">full_permitted</option>
                      <option value="excerpt_only">excerpt_only</option>
                      <option value="metadata_only">metadata_only</option>
                    </select>
                  </td>
                  <td className="py-2.5 px-6 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void patchSource(source.id, { enabled: !config.enabled })}
                      className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                        config.enabled
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {config.enabled ? 'Enabled' : 'Paused'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Discovery Job Queue & Dead-Letter Recovery
            </h2>
            <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
              Completed: {queuesData?.stats.completed ?? 0} · Active: {queuesData?.stats.active ?? 0} ·
              Queued: {queuesData?.stats.queued ?? 0} · Failed: {queuesData?.stats.failed ?? 0} · DLQ:{' '}
              {queuesData?.stats.dlq ?? 0}
            </div>
          </div>
          <button
            type="button"
            disabled={busy || (queuesData?.stats.dlq ?? 0) === 0}
            onClick={() => void retryDlq()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry DLQ Jobs
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6">Job Type</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Attempts</th>
                <th className="py-2.5 px-6 text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {(queuesData?.jobs ?? []).slice(0, 25).map((job) => (
                <tr key={job.id}>
                  <td className="py-2.5 px-6 font-mono text-slate-800">{job.jobType}</td>
                  <td className="py-2.5 px-4 font-medium">
                    <span
                      className={
                        job.status === 'completed'
                          ? 'text-emerald-700'
                          : job.status === 'dlq' || job.status === 'failed'
                            ? 'text-red-700'
                            : 'text-slate-700'
                      }
                    >
                      {job.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                    {job.attempts}/{job.maxAttempts}
                  </td>
                  <td className="py-2.5 px-6 text-right font-mono tabular-nums text-slate-500">
                    {new Date(job.createdAt).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Transactional Outbox Events (Story Intelligence Handoff Stream)
          </h3>
        </div>
        <div className="divide-y divide-slate-200 text-xs">
          {(queuesData?.outbox ?? []).slice(0, 12).map((evt) => (
            <div key={evt.id} className="px-6 py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="font-mono font-medium text-slate-900">{evt.topic}</span>
                <span className="ml-3 font-mono text-slate-500 truncate">
                  {JSON.stringify(evt.payload)}
                </span>
              </div>
              <span className="font-mono tabular-nums text-slate-400 shrink-0">#{evt.id}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
