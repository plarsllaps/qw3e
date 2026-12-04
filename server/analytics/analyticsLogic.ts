import type {
  AbVariantSummary,
  AnalyticsDashboardPayload,
  AnalyticsWindowSample,
  DashboardSuggestion,
  FormatPerformanceSummary,
  OptimalSlotsRecommendation,
  ScheduleConfig,
  VideoAnalyticsRecord,
  VideoFormat,
} from '../../shared/types';
import { computeOptimalPostingSlots } from '../scheduler/scheduleLogic';

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function avgCtr(videos: VideoAnalyticsRecord[]): number | null {
  const valid = videos
    .map((v) => v.ctrPercent)
    .filter((c): c is number => typeof c === 'number' && Number.isFinite(c));
  if (valid.length === 0) return null;
  return round2(valid.reduce((sum, v) => sum + v, 0) / valid.length);
}

export function buildDashboardSummary(
  videos: VideoAnalyticsRecord[]
): AnalyticsDashboardPayload['summary'] {
  if (videos.length === 0) {
    return {
      totalVideos: 0,
      totalViews: 0,
      totalWatchTimeMinutes: 0,
      avgCtrPercent: null,
      avgRetentionPercent: 0,
      landscapeCount: 0,
      shortsCount: 0,
    };
  }

  const totalViews = videos.reduce((sum, v) => sum + v.views, 0);
  const totalWatchTimeMinutes = round1(
    videos.reduce((sum, v) => sum + v.estimatedMinutesWatched, 0)
  );
  const avgRetentionPercent = round1(
    videos.reduce((sum, v) => sum + v.averageViewPercentage, 0) / videos.length
  );

  return {
    totalVideos: videos.length,
    totalViews,
    totalWatchTimeMinutes,
    avgCtrPercent: avgCtr(videos),
    avgRetentionPercent,
    landscapeCount: videos.filter((v) => v.variant === 'landscape').length,
    shortsCount: videos.filter((v) => v.variant === 'shorts').length,
  };
}

function summarizeVariant(
  variant: 'A' | 'B',
  items: VideoAnalyticsRecord[]
): AbVariantSummary {
  if (items.length === 0) {
    return {
      variant,
      videoCount: 0,
      totalViews: 0,
      avgViews: 0,
      avgWatchTimeMinutes: 0,
      avgCtrPercent: null,
      avgRetentionPercent: 0,
    };
  }
  const totalViews = items.reduce((s, v) => s + v.views, 0);
  const totalWatch = items.reduce((s, v) => s + v.estimatedMinutesWatched, 0);
  const totalRet = items.reduce((s, v) => s + v.averageViewPercentage, 0);

  return {
    variant,
    videoCount: items.length,
    totalViews,
    avgViews: Math.round(totalViews / items.length),
    avgWatchTimeMinutes: round1(totalWatch / items.length),
    avgCtrPercent: avgCtr(items),
    avgRetentionPercent: round1(totalRet / items.length),
  };
}

export function computeAbTestComparison(
  videos: VideoAnalyticsRecord[]
): AnalyticsDashboardPayload['abResults'] {
  const groupA = videos.filter((v) => v.titleVariantUsed === 'A');
  const groupB = videos.filter((v) => v.titleVariantUsed === 'B');
  const variantA = summarizeVariant('A', groupA);
  const variantB = summarizeVariant('B', groupB);

  if (variantA.videoCount < 2 || variantB.videoCount < 2) {
    return {
      variantA,
      variantB,
      winner: 'insufficient_data',
      confidenceNote: `Need at least 2 published videos per title variant (currently ${variantA.videoCount} A vs ${variantB.videoCount} B) to declare a winner.`,
    };
  }

  // Composite normalized score emphasizing CTR (when available), retention, and views
  const scoreFor = (v: AbVariantSummary): number => {
    const ctrComponent = (v.avgCtrPercent ?? 0) * 6;
    const retComponent = v.avgRetentionPercent * 0.6;
    const viewComponent = Math.log10(Math.max(10, v.avgViews)) * 12;
    return ctrComponent + retComponent + viewComponent;
  };

  const scoreA = scoreFor(variantA);
  const scoreB = scoreFor(variantB);
  const diff = Math.abs(scoreA - scoreB);

  if (diff < 1.2) {
    return {
      variantA,
      variantB,
      winner: 'tie',
      confidenceNote: 'Title Variants A and B are performing nearly identically; keep alternating.',
    };
  }

  const winner = scoreA > scoreB ? 'A' : 'B';
  const winSummary = winner === 'A' ? variantA : variantB;
  const loseSummary = winner === 'A' ? variantB : variantA;
  const viewLiftPct =
    loseSummary.avgViews > 0
      ? Math.round(((winSummary.avgViews - loseSummary.avgViews) / loseSummary.avgViews) * 100)
      : 0;

  const liftText =
    viewLiftPct > 0
      ? `+${viewLiftPct}% higher average views`
      : `${winSummary.avgRetentionPercent}% avg retention`;

  return {
    variantA,
    variantB,
    winner,
    confidenceNote: `Title Variant ${winner} leads across ${variantA.videoCount + variantB.videoCount} videos (${liftText}).`,
  };
}

export function computeFormatBreakdown(
  videos: VideoAnalyticsRecord[]
): FormatPerformanceSummary[] {
  const formats: VideoFormat[] = ['news_roundup', 'whats_new_in', 'quick_tip'];
  return formats.map((format) => {
    const items = videos.filter((v) => v.format === format);
    if (items.length === 0) {
      return {
        format,
        videoCount: 0,
        avgViews: 0,
        avgRetentionPercent: 0,
        avgCtrPercent: null,
      };
    }
    const totalViews = items.reduce((s, v) => s + v.views, 0);
    const totalRet = items.reduce((s, v) => s + v.averageViewPercentage, 0);
    return {
      format,
      videoCount: items.length,
      avgViews: Math.round(totalViews / items.length),
      avgRetentionPercent: round1(totalRet / items.length),
      avgCtrPercent: avgCtr(items),
    };
  });
}

export function toAnalyticsWindowSamples(
  videos: VideoAnalyticsRecord[]
): AnalyticsWindowSample[] {
  return videos.map((v) => ({
    publishedAt: v.publishedAt,
    views: v.views,
    ctrPercent: v.ctrPercent ?? 0,
    avgViewPercentage: v.averageViewPercentage,
  }));
}

export function buildAnalyticsSuggestions(params: {
  videos: VideoAnalyticsRecord[];
  abResults: AnalyticsDashboardPayload['abResults'];
  postingRecommendation: OptimalSlotsRecommendation;
  scheduleConfig: ScheduleConfig;
}): DashboardSuggestion[] {
  const suggestions: DashboardSuggestion[] = [];
  const { videos, abResults, postingRecommendation, scheduleConfig } = params;

  const windowsChanged =
    postingRecommendation.mode === 'analytics_optimized' &&
    (postingRecommendation.recommendedSlot1 !== scheduleConfig.slot1Time ||
      postingRecommendation.recommendedSlot2 !== scheduleConfig.slot2Time);

  suggestions.push({
    id: 'posting-window',
    category: 'posting_window',
    title:
      postingRecommendation.mode === 'analytics_optimized'
        ? windowsChanged
          ? `Shift daily schedule to ${postingRecommendation.recommendedSlot1} & ${postingRecommendation.recommendedSlot2}`
          : `Schedule aligned with top windows (${postingRecommendation.recommendedSlot1} & ${postingRecommendation.recommendedSlot2})`
        : `Keep default windows (${scheduleConfig.slot1Time} & ${scheduleConfig.slot2Time}) while collecting data`,
    detail: postingRecommendation.rationale,
    actionable: windowsChanged,
  });

  if (abResults.winner === 'A' || abResults.winner === 'B') {
    suggestions.push({
      id: 'title-ab',
      category: 'title_ab',
      title: `Prioritize Title Variant ${abResults.winner} style`,
      detail: abResults.confidenceNote,
      actionable: true,
    });
  } else {
    suggestions.push({
      id: 'title-ab',
      category: 'title_ab',
      title: 'Keep alternating Title Variants A & B',
      detail: abResults.confidenceNote,
      actionable: false,
    });
  }

  const landscape = videos.filter((v) => v.variant === 'landscape');
  const shorts = videos.filter((v) => v.variant === 'shorts');
  if (landscape.length > 0 && shorts.length > 0) {
    const lViews = Math.round(landscape.reduce((s, v) => s + v.views, 0) / landscape.length);
    const sViews = Math.round(shorts.reduce((s, v) => s + v.views, 0) / shorts.length);
    const lRet = round1(
      landscape.reduce((s, v) => s + v.averageViewPercentage, 0) / landscape.length
    );
    const sRet = round1(
      shorts.reduce((s, v) => s + v.averageViewPercentage, 0) / shorts.length
    );
    const leader = sViews >= lViews ? '9:16 #Shorts' : '16:9 Landscape';
    suggestions.push({
      id: 'shorts-vs-landscape',
      category: 'shorts_vs_landscape',
      title: `${leader} is driving higher reach`,
      detail: `9:16 Shorts average ${sViews.toLocaleString()} views (${sRet}% retention) vs ${lViews.toLocaleString()} views (${lRet}% retention) for 16:9 Landscape.`,
      actionable: false,
    });
  }

  const populatedFormats = computeFormatBreakdown(videos).filter((f) => f.videoCount > 0);
  if (populatedFormats.length >= 2) {
    const bestFormat = [...populatedFormats].sort(
      (a, b) => b.avgRetentionPercent - a.avgRetentionPercent
    )[0];
    const formatNames: Record<VideoFormat, string> = {
      news_roundup: 'News Roundup',
      whats_new_in: "What's New in X",
      quick_tip: 'Quick Tip',
    };
    suggestions.push({
      id: 'format-mix',
      category: 'format_mix',
      title: `${formatNames[bestFormat.format]} leads audience retention (${bestFormat.avgRetentionPercent}%)`,
      detail: `Across ${bestFormat.videoCount} published videos, ${formatNames[bestFormat.format]} averages ${bestFormat.avgViews.toLocaleString()} views and ${bestFormat.avgRetentionPercent}% average view percentage.`,
      actionable: false,
    });
  }

  return suggestions;
}

export function buildAnalyticsDashboardPayload(params: {
  videos: VideoAnalyticsRecord[];
  scheduleConfig: ScheduleConfig;
  lastSyncedAt?: string;
}): AnalyticsDashboardPayload {
  const sortedVideos = [...params.videos].sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
  const summary = buildDashboardSummary(sortedVideos);
  const abResults = computeAbTestComparison(sortedVideos);
  const formatBreakdown = computeFormatBreakdown(sortedVideos);
  const windowSamples = toAnalyticsWindowSamples(sortedVideos);
  const postingRecommendation = computeOptimalPostingSlots(
    windowSamples,
    params.scheduleConfig
  );
  const suggestions = buildAnalyticsSuggestions({
    videos: sortedVideos,
    abResults,
    postingRecommendation,
    scheduleConfig: params.scheduleConfig,
  });

  return {
    lastSyncedAt: params.lastSyncedAt,
    summary,
    videos: sortedVideos,
    abResults,
    formatBreakdown,
    postingRecommendation,
    suggestions,
  };
}
