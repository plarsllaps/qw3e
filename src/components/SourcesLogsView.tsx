import { useState } from 'react';
import { Check, Save, Trash2 } from 'lucide-react';
import type { PipelineConfig, PipelineLogEntry } from '../../shared/types';

interface SourcesLogsViewProps {
  config: PipelineConfig;
  logs: PipelineLogEntry[];
  onSaveConfig: (next: PipelineConfig) => Promise<void>;
  onClearLogs: () => Promise<void>;
}

export function SourcesLogsView({
  config,
  logs,
  onSaveConfig,
  onClearLogs,
}: SourcesLogsViewProps) {
  const [reposText, setReposText] = useState(config.githubRepos.join('\n'));
  const [feedsText, setFeedsText] = useState(config.rssFeeds.join('\n'));
  const [hnMinScore, setHnMinScore] = useState(config.hnMinScore);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [logLevelFilter, setLogLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveConfig({
        ...config,
        githubRepos: reposText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        rssFeeds: feedsText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean),
        hnMinScore: Math.max(1, Number(hnMinScore) || 50),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const filteredLogs = logs.filter((l) => logLevelFilter === 'all' || l.level === logLevelFilter);

  return (
    <div className="space-y-6">
      <form onSubmit={handleSave} className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              Free Content Sources Configuration
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Customize tracked GitHub repositories, RSS/Atom dev blogs, and Hacker News score threshold.
            </p>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {saved ? <Check className="h-4 w-4" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            <span>{saved ? 'Saved' : 'Save Sources'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="github-repos" className="block text-xs font-medium text-slate-400">
              GitHub Repositories (owner/repo, one per line)
            </label>
            <textarea
              id="github-repos"
              rows={6}
              value={reposText}
              onChange={(e) => setReposText(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] p-3 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="rss-feeds" className="block text-xs font-medium text-slate-400">
                Dev Blog RSS / Atom Feeds (one URL per line)
              </label>
              <textarea
                id="rss-feeds"
                rows={4}
                value={feedsText}
                onChange={(e) => setFeedsText(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] p-3 font-mono text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5 max-w-xs">
              <label htmlFor="hn-score" className="block text-xs font-medium text-slate-400">
                Hacker News Minimum Score
              </label>
              <input
                id="hn-score"
                type="number"
                min={1}
                max={500}
                value={hnMinScore}
                onChange={(e) => setHnMinScore(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </form>

      {/* Pipeline & Error Logs */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50">
              Pipeline &amp; Error Logs ({filteredLogs.length})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Persisted to disk in data/pipeline-logs.json for auditing failures across sources, Gemini, TTS, and FFmpeg.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-slate-800">
              {(['all', 'info', 'warn', 'error'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLogLevelFilter(lvl)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                    logLevelFilter === lvl ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">
            No log entries matching the current filter.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0B0F17]">
            {filteredLogs.map((entry) => (
              <div key={entry.id} className="px-4 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-mono">
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-red-400 font-semibold'
                          : entry.level === 'warn'
                          ? 'text-amber-400 font-semibold'
                          : 'text-emerald-400'
                      }
                    >
                      [{entry.level.toUpperCase()}]
                    </span>
                    <span className="text-slate-400">{entry.stage}</span>
                  </div>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {entry.timestamp.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
                <div className="text-slate-200">{entry.message}</div>
                {entry.details && (
                  <div className="font-mono text-slate-400 break-all">{entry.details}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
