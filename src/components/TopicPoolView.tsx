import { useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Search, Trash2, Loader2 } from 'lucide-react';
import type { CoveredTopicRecord, SourceFetchResult, SourceOrigin, TopicItem } from '../../shared/types';

interface TopicPoolViewProps {
  topics: TopicItem[];
  history: CoveredTopicRecord[];
  lastFetch?: SourceFetchResult;
  busy: boolean;
  onFetchSources: () => Promise<void>;
  onSelectTopicForPipeline: (topic: TopicItem) => void;
  onClearCooldown: (topicKey: string) => Promise<void>;
}

const SOURCE_LABELS: Record<'all' | SourceOrigin, string> = {
  all: 'All Sources',
  github_release: 'GitHub Releases',
  hacker_news: 'Hacker News',
  dev_blog_rss: 'Dev Blogs RSS',
};

export function TopicPoolView({
  topics,
  history,
  lastFetch,
  busy,
  onFetchSources,
  onSelectTopicForPipeline,
  onClearCooldown,
}: TopicPoolViewProps) {
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | SourceOrigin>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<'all' | 'fresh' | 'cooldown'>('all');

  const filteredTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    return topics.filter((t) => {
      if (sourceFilter !== 'all' && t.source !== sourceFilter) return false;
      if (availabilityFilter === 'fresh' && t.onCooldown) return false;
      if (availabilityFilter === 'cooldown' && !t.onCooldown) return false;
      if (q && !`${t.title} ${t.summary} ${t.sourceLabel}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [topics, query, sourceFilter, availabilityFilter]);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              Aggregated Topic Pool
            </h2>
            <p className="text-sm text-slate-400">
              Free-tier sources deduplicated against the 7-day coverage ledger.
            </p>
          </div>
          <button
            type="button"
            onClick={onFetchSources}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            <span>Refresh All Sources</span>
          </button>
        </div>

        {lastFetch && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-2 border-t border-slate-800">
            {lastFetch.sourceStatus.map((s) => (
              <div key={s.source} className="rounded-lg bg-[#0B0F17] border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-slate-200">{s.label}</div>
                  {s.error ? (
                    <div className="text-red-400 mt-0.5 truncate max-w-[200px]">{s.error}</div>
                  ) : (
                    <div className="text-slate-500 mt-0.5">Active free feed</div>
                  )}
                </div>
                <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {s.count}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between pt-2">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter topics"
              placeholder="Search topics or repositories..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] pl-9 pr-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-slate-800">
              {(['all', 'github_release', 'hacker_news', 'dev_blog_rss'] as const).map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setSourceFilter(src)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    sourceFilter === src ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {SOURCE_LABELS[src]}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-slate-800">
              {(['all', 'fresh', 'cooldown'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setAvailabilityFilter(mode)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize whitespace-nowrap transition-colors ${
                    availabilityFilter === mode ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Topic List */}
        {filteredTopics.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            {topics.length === 0
              ? 'No topics fetched yet. Click "Refresh All Sources" to pull GitHub releases, Hacker News, and RSS feeds.'
              : 'No topics match your active filters.'}
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-800">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 pr-4">Topic</th>
                  <th className="py-3 px-3">Source</th>
                  <th className="py-3 px-3 text-right">Score</th>
                  <th className="py-3 px-3">7-Day Status</th>
                  <th className="py-3 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredTopics.map((topic) => (
                  <tr key={topic.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 pr-4 max-w-md">
                      <div className="font-medium text-slate-100 truncate">{topic.title}</div>
                      <div className="text-xs text-slate-400 truncate mt-0.5">{topic.summary}</div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 whitespace-nowrap">
                      <a
                        href={topic.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 hover:text-blue-400"
                      >
                        <span>{topic.sourceLabel}</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-300 tabular-nums">
                      {topic.score}
                    </td>
                    <td className="py-3 px-3 text-xs whitespace-nowrap">
                      {topic.onCooldown ? (
                        <span className="text-amber-400" title={topic.cooldownReason}>
                          Cooldown until {topic.cooldownUntil?.slice(0, 10)}
                        </span>
                      ) : (
                        <span className="text-emerald-400">Eligible</span>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectTopicForPipeline(topic)}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-blue-600 transition-colors"
                      >
                        Use in Studio
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 7-Day Deduplication History */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-50">
            7-Day Topic Cooldown Ledger ({history.length})
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Topics rendered here are excluded for 7 days to prevent repeat coverage.
          </p>
        </div>

        {history.length === 0 ? (
          <div className="text-sm text-slate-500 py-4">
            No topics recorded yet. Rendering a video automatically adds its topic here for 7 days.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {history.map((rec) => (
              <div key={`${rec.topicKey}-${rec.coveredAt}`} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-200 truncate">{rec.title}</div>
                  <div className="text-xs text-slate-400 font-mono mt-0.5">
                    {rec.topicKey} · {rec.format} · covered {rec.coveredAt.slice(0, 16).replace('T', ' ')} UTC
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Clear cooldown for ${rec.title}`}
                  onClick={() => onClearCooldown(rec.topicKey)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-red-300 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
