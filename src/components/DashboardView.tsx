import { useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  Eye,
  Loader2,
  MousePointerClick,
  Percent,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  AnalyticsDashboardPayload,
  ScheduleStatePayload,
  VideoFormat,
  YouTubeSettings,
  YouTubeStatePayload,
} from '../../shared/types';

interface DashboardViewProps {
  analytics: AnalyticsDashboardPayload;
  schedule: ScheduleStatePayload;
  youtube: YouTubeStatePayload;
  onSyncAnalytics: () => Promise<void>;
  onApplyWindows: () => Promise<void>;
  onApplyAbStrategy: (strategy: YouTubeSettings['abTitleStrategy']) => Promise<void>;
  onNavigateToTab: (tab: 'studio' | 'youtube' | 'schedule' | 'optimize') => void;
}

const FORMAT_LABELS: Record<VideoFormat, string> = {
  news_roundup: 'News Roundup',
  whats_new_in: "What's New in X",
  quick_tip: 'Quick Tip',
};

type SortField = 'published' | 'views' | 'watch_time' | 'ctr' | 'retention';

export function DashboardView({
  analytics,
  schedule,
  youtube,
  onSyncAnalytics,
  onApplyWindows,
  onApplyAbStrategy,
  onNavigateToTab,
}: DashboardViewProps) {
  const [syncing, setSyncing] = useState(false);
  const [applyingWindows, setApplyingWindows] = useState(false);
  const [applyingStrategy, setApplyingStrategy] = useState(false);
  const [sortBy, setSortBy] = useState<SortField>('published');
  const [actionError, setActionError] = useState<string | null>(null);

  const uploadedCount = youtube.uploads.filter((u) => u.status === 'uploaded').length;
  const { summary, videos, abResults, formatBreakdown, postingRecommendation, suggestions } =
    analytics;

  const sortedVideos = [...videos].sort((a, b) => {
    if (sortBy === 'views') return b.views - a.views;
    if (sortBy === 'watch_time') return b.estimatedMinutesWatched - a.estimatedMinutesWatched;
    if (sortBy === 'retention') return b.averageViewPercentage - a.averageViewPercentage;
    if (sortBy === 'ctr') return (b.ctrPercent ?? -1) - (a.ctrPercent ?? -1);
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });

  const handleSync = async () => {
    setActionError(null);
    setSyncing(true);
    try {
      await onSyncAnalytics();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
    }
  };

  const handleApplyWindowsClick = async () => {
    setActionError(null);
    setApplyingWindows(true);
    try {
      await onApplyWindows();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingWindows(false);
    }
  };

  const handleAbStrategyClick = async (strategy: YouTubeSettings['abTitleStrategy']) => {
    setActionError(null);
    setApplyingStrategy(true);
    try {
      await onApplyAbStrategy(strategy);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingStrategy(false);
    }
  };

  const sampleProgressPct = Math.min(
    100,
    Math.round(
      (postingRecommendation.sampleCount / Math.max(1, postingRecommendation.minRequiredSamples)) *
        100
    )
  );

  const windowsNeedUpdate =
    postingRecommendation.mode === 'analytics_optimized' &&
    (postingRecommendation.recommendedSlot1 !== schedule.config.slot1Time ||
      postingRecommendation.recommendedSlot2 !== schedule.config.slot2Time);

  return (
    <div className="space-y-6">
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          {actionError}
        </div>
      )}

      {/* Header & Sync Bar */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-50">
            Channel Performance &amp; Optimization Insights
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Tracks views, watch time, click-through rate, retention, Title A/B results, and analytics-driven posting windows.
          </p>
          <div className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {analytics.lastSyncedAt
              ? `Last synced: ${analytics.lastSyncedAt.slice(0, 19).replace('T', ' ')} UTC`
              : 'Not synced yet'}
            <span className="mx-2">·</span>
            <span>{uploadedCount} published YouTube upload(s)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigateToTab('optimize')}
            className="rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Self-Optimization
          </button>
          {!youtube.auth.connected && (
            <button
              type="button"
              onClick={() => onNavigateToTab('youtube')}
              className="rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Connect YouTube
            </button>
          )}
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing || !youtube.auth.connected || uploadedCount === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {syncing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Sync YouTube Analytics</span>
          </button>
        </div>
      </section>

      {/* 4 KPI Cards */}
      <section aria-label="Key performance metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Views</span>
            <Eye className="h-4 w-4 text-blue-400" aria-hidden="true" />
          </div>
          <div className="font-mono text-2xl font-bold text-slate-50 tabular-nums">
            {summary.totalViews.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {summary.landscapeCount} 16:9 · {summary.shortsCount} 9:16 #Shorts
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Watch Time (min)</span>
            <Clock className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="font-mono text-2xl font-bold text-slate-50 tabular-nums">
            {summary.totalWatchTimeMinutes.toLocaleString()}
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {summary.totalVideos > 0
              ? `${(summary.totalWatchTimeMinutes / summary.totalVideos).toFixed(1)} min avg/video`
              : 'No synced videos yet'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Average CTR</span>
            <MousePointerClick className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="font-mono text-2xl font-bold text-slate-50 tabular-nums">
            {summary.avgCtrPercent !== null ? `${summary.avgCtrPercent}%` : '—'}
          </div>
          <div className="text-xs text-slate-500">
            {summary.avgCtrPercent !== null
              ? 'Thumbnail click-through rate'
              : 'Available once YouTube reports impressions'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Average Retention</span>
            <Percent className="h-4 w-4 text-blue-300" aria-hidden="true" />
          </div>
          <div className="font-mono text-2xl font-bold text-slate-50 tabular-nums">
            {summary.totalVideos > 0 ? `${summary.avgRetentionPercent}%` : '—'}
          </div>
          <div className="text-xs text-slate-500">
            Mean percentage of video watched
          </div>
        </div>
      </section>

      {/* Posting Windows & Title A/B Comparison */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <section className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50">
                Best Posting Windows &amp; Optimization Suggestions
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Current daily schedule: <span className="font-mono text-slate-200">{schedule.config.slot1Time}</span> &amp;{' '}
                <span className="font-mono text-slate-200">{schedule.config.slot2Time}</span> ({schedule.config.timezone})
              </p>
            </div>
            {windowsNeedUpdate && (
              <button
                type="button"
                onClick={handleApplyWindowsClick}
                disabled={applyingWindows}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {applyingWindows ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>Apply Suggested Windows</span>
              </button>
            )}
          </div>

          <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Analytics Calibration Samples</span>
              <span className="font-mono text-slate-200 tabular-nums">
                {postingRecommendation.sampleCount} / {postingRecommendation.minRequiredSamples} videos
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div className="h-full bg-blue-500 transition-all" style={{ width: `${sampleProgressPct}%` }} />
            </div>
            <p className="text-xs text-slate-400">{postingRecommendation.rationale}</p>
          </div>

          <ul className="space-y-2.5">
            {suggestions.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3.5 space-y-1"
              >
                <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                  <Sparkles className="h-3.5 w-3.5 text-blue-400 shrink-0" aria-hidden="true" />
                  <span>{item.title}</span>
                </div>
                <p className="text-xs text-slate-400 pl-5">{item.detail}</p>
              </li>
            ))}
          </ul>
        </section>

        {/* Title A/B Comparison */}
        <section className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50">
                Title A/B Test Results
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                {abResults.confidenceNote}
              </p>
            </div>
            <span className="text-xs font-mono text-slate-300 whitespace-nowrap shrink-0">
              Active strategy: {youtube.settings.abTitleStrategy}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[abResults.variantA, abResults.variantB].map((group) => {
              const isWinner = abResults.winner === group.variant;
              return (
                <div
                  key={group.variant}
                  className={`rounded-lg border p-4 space-y-3 ${
                    isWinner
                      ? 'border-emerald-600/60 bg-emerald-950/15'
                      : 'border-slate-800 bg-[#0B0F17]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm font-semibold text-slate-100">
                      Title Variant {group.variant}
                    </span>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {isWinner ? 'Leading · ' : ''}
                      {group.videoCount} video(s)
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt className="text-slate-500">Avg Views</dt>
                      <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                        {group.avgViews.toLocaleString()}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Avg Watch (min)</dt>
                      <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                        {group.avgWatchTimeMinutes}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Avg CTR</dt>
                      <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                        {group.avgCtrPercent !== null ? `${group.avgCtrPercent}%` : '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Avg Retention</dt>
                      <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                        {group.videoCount > 0 ? `${group.avgRetentionPercent}%` : '—'}
                      </dd>
                    </div>
                  </dl>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={applyingStrategy}
              onClick={() => handleAbStrategyClick('alternate')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                youtube.settings.abTitleStrategy === 'alternate'
                  ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Alternate A / B
            </button>
            <button
              type="button"
              disabled={applyingStrategy}
              onClick={() => handleAbStrategyClick('always_a')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                youtube.settings.abTitleStrategy === 'always_a'
                  ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Use Always A
            </button>
            <button
              type="button"
              disabled={applyingStrategy}
              onClick={() => handleAbStrategyClick('always_b')}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                youtube.settings.abTitleStrategy === 'always_b'
                  ? 'border-blue-500 bg-blue-600/20 text-blue-200'
                  : 'border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              Use Always B
            </button>
          </div>

          {/* Format Retention Breakdown */}
          <div className="pt-3 border-t border-slate-800 space-y-2.5">
            <div className="text-xs font-medium text-slate-400">
              Performance by Rotated Format
            </div>
            <div className="space-y-2">
              {formatBreakdown.map((item) => (
                <div key={item.format} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-200">{FORMAT_LABELS[item.format]}</span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {item.videoCount} vid · {item.avgViews.toLocaleString()} avg views ·{' '}
                      {item.videoCount > 0 ? `${item.avgRetentionPercent}% ret` : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-emerald-500"
                      style={{ width: `${Math.min(100, item.avgRetentionPercent)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Per-Video Performance Table */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50">
              Per-Video Performance ({videos.length})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Views, watch time, click-through rate, and audience retention per published 16:9 and 9:16 #Shorts upload.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="analytics-sort" className="text-xs text-slate-400">
              Sort by
            </label>
            <select
              id="analytics-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortField)}
              className="rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
            >
              <option value="published">Most Recent</option>
              <option value="views">Views</option>
              <option value="watch_time">Watch Time</option>
              <option value="ctr">CTR %</option>
              <option value="retention">Retention %</option>
            </select>
          </div>
        </div>

        {sortedVideos.length === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-sm text-slate-400">
              No synced YouTube video metrics yet. Connect your channel, publish rendered videos in YouTube &amp; Quota, then click Sync YouTube Analytics.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateToTab('youtube')}
                className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
              >
                Open YouTube &amp; Quota
              </button>
              <button
                type="button"
                onClick={() => onNavigateToTab('studio')}
                className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
              >
                Open Pipeline Studio
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-800">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 pr-4">Video</th>
                  <th className="py-3 px-3">Format / Title</th>
                  <th className="py-3 px-3 text-right">Views</th>
                  <th className="py-3 px-3 text-right">Watch Time</th>
                  <th className="py-3 px-3 text-right">CTR</th>
                  <th className="py-3 px-3">Retention</th>
                  <th className="py-3 pl-3 text-right">Published</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {sortedVideos.map((video) => (
                  <tr key={video.youtubeVideoId} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 pr-4 max-w-xs">
                      <a
                        href={video.youtubeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-slate-100 hover:text-blue-300 truncate max-w-full"
                      >
                        <span className="truncate">{video.title}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </a>
                      <div className="text-xs text-slate-500 font-mono">
                        {video.variant === 'shorts' ? '9:16 #Shorts' : '16:9'} · {video.youtubeVideoId}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 whitespace-nowrap">
                      <div>{FORMAT_LABELS[video.format]}</div>
                      <div className="font-mono text-slate-500">Title {video.titleVariantUsed}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-100 tabular-nums whitespace-nowrap">
                      {video.views.toLocaleString()}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {video.estimatedMinutesWatched.toLocaleString()}m
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {video.ctrPercent !== null ? `${video.ctrPercent}%` : '—'}
                    </td>
                    <td className="py-3 px-3 min-w-[130px]">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full bg-blue-500"
                            style={{ width: `${Math.min(100, video.averageViewPercentage)}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs text-slate-200 tabular-nums">
                          {video.averageViewPercentage}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {video.publishedAt.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
