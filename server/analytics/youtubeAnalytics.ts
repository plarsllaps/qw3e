import type {
  AnalyticsDashboardPayload,
  VideoAnalyticsRecord,
  YouTubeUploadRecord,
} from '../../shared/types';
import { logEvent, readState } from '../pipeline/storage';
import { readScheduleState, writeScheduleState } from '../scheduler/scheduleStore';
import { canAffordQuota, recordQuotaUsage } from '../youtube/quotaLogic';
import { getValidYouTubeAccessToken } from '../youtube/youtubeAuth';
import {
  readQuotaLedger,
  readYouTubeSettings,
  readYouTubeUploads,
  writeQuotaLedger,
} from '../youtube/youtubeStore';
import {
  buildAnalyticsDashboardPayload,
  toAnalyticsWindowSamples,
} from './analyticsLogic';
import { readAnalyticsStore, writeAnalyticsStore } from './analyticsStore';
import { recordCompletedRunAndMaybeOptimize } from '../optimizer/selfOptimizer';

interface YouTubeVideoStatsItem {
  id: string;
  publishedAt?: string;
  views: number;
  likes: number;
  comments: number;
}

interface AnalyticsMetricRow {
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSec: number;
  averageViewPercentage: number;
}

interface CtrMetricRow {
  impressions?: number;
  ctrPercent: number | null;
}

async function fetchVideoStatisticsBatch(
  accessToken: string,
  videoIds: string[]
): Promise<Map<string, YouTubeVideoStatsItem>> {
  const result = new Map<string, YouTubeVideoStatsItem>();
  if (videoIds.length === 0) return result;

  for (let i = 0; i < videoIds.length; i += 50) {
    const batch = videoIds.slice(i, i + 50);
    const [ledger, settings] = await Promise.all([readQuotaLedger(), readYouTubeSettings()]);
    const check = canAffordQuota(ledger, settings, 'videos.list');
    if (!check.allowed) {
      throw new Error(check.reason ?? 'YouTube API quota exceeded for videos.list');
    }

    const url = `https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=${encodeURIComponent(
      batch.join(',')
    )}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });

    await writeQuotaLedger(
      recordQuotaUsage(ledger, 'videos.list', `Fetched video stats for ${batch.length} videos`)
    );

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`YouTube videos.list failed (${res.status}): ${text.slice(0, 220)}`);
    }

    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        snippet?: { publishedAt?: string };
        statistics?: {
          viewCount?: string;
          likeCount?: string;
          commentCount?: string;
        };
      }>;
    };

    for (const item of data.items ?? []) {
      if (!item.id) continue;
      result.set(item.id, {
        id: item.id,
        publishedAt: item.snippet?.publishedAt,
        views: Number.parseInt(item.statistics?.viewCount ?? '0', 10) || 0,
        likes: Number.parseInt(item.statistics?.likeCount ?? '0', 10) || 0,
        comments: Number.parseInt(item.statistics?.commentCount ?? '0', 10) || 0,
      });
    }
  }

  return result;
}

async function fetchYouTubeAnalyticsMetrics(params: {
  accessToken: string;
  startDate: string;
  endDate: string;
  videoIds: string[];
}): Promise<{
  core: Map<string, AnalyticsMetricRow>;
  ctr: Map<string, CtrMetricRow>;
}> {
  const core = new Map<string, AnalyticsMetricRow>();
  const ctr = new Map<string, CtrMetricRow>();
  if (params.videoIds.length === 0) return { core, ctr };

  const [ledger, settings] = await Promise.all([readQuotaLedger(), readYouTubeSettings()]);
  const check = canAffordQuota(ledger, settings, 'analytics.query');
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Quota exceeded for YouTube Analytics query');
  }

  const filterIds = params.videoIds.slice(0, 200).join(',');
  const baseQuery = new URLSearchParams({
    ids: 'channel==MINE',
    startDate: params.startDate,
    endDate: params.endDate,
    metrics: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage',
    dimensions: 'video',
    filters: `video==${filterIds}`,
  });

  const coreRes = await fetch(
    `https://youtubeanalytics.googleapis.com/v2/reports?${baseQuery.toString()}`,
    {
      headers: { Authorization: `Bearer ${params.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    }
  );

  await writeQuotaLedger(
    recordQuotaUsage(
      ledger,
      'analytics.query',
      `Queried watch time and retention for ${params.videoIds.length} videos`
    )
  );

  if (coreRes.ok) {
    const json = (await coreRes.json()) as {
      rows?: Array<[string, number, number, number, number]>;
    };
    for (const row of json.rows ?? []) {
      const [videoId, views, mins, avgDur, avgPct] = row;
      if (!videoId) continue;
      core.set(videoId, {
        views: Number(views) || 0,
        estimatedMinutesWatched: Number(mins) || 0,
        averageViewDurationSec: Number(avgDur) || 0,
        averageViewPercentage: Number(avgPct) || 0,
      });
    }
  } else {
    const errText = await coreRes.text();
    await logEvent(
      'warn',
      'youtube',
      `YouTube Analytics core query returned ${coreRes.status}; using Data API statistics`,
      errText.slice(0, 200)
    );
  }

  // Optional impressions/CTR query (not supported on all channels/video types via API v2)
  try {
    const [nextLedger, latestSettings] = await Promise.all([
      readQuotaLedger(),
      readYouTubeSettings(),
    ]);
    if (canAffordQuota(nextLedger, latestSettings, 'analytics.query').allowed) {
      const ctrQuery = new URLSearchParams({
        ids: 'channel==MINE',
        startDate: params.startDate,
        endDate: params.endDate,
        metrics: 'videoThumbnailImpressions,videoThumbnailImpressionsClickRate',
        dimensions: 'video',
        filters: `video==${filterIds}`,
      });
      const ctrRes = await fetch(
        `https://youtubeanalytics.googleapis.com/v2/reports?${ctrQuery.toString()}`,
        {
          headers: { Authorization: `Bearer ${params.accessToken}` },
          signal: AbortSignal.timeout(12_000),
        }
      );

      await writeQuotaLedger(
        recordQuotaUsage(nextLedger, 'analytics.query', 'Queried thumbnail impressions & CTR')
      );

      if (ctrRes.ok) {
        const ctrJson = (await ctrRes.json()) as {
          rows?: Array<[string, number, number]>;
        };
        for (const row of ctrJson.rows ?? []) {
          const [videoId, impressions, clickRate] = row;
          if (!videoId) continue;
          const pct = Number.isFinite(clickRate)
            ? Math.round(Number(clickRate) * 10000) / 100
            : null;
          ctr.set(videoId, {
            impressions: Number(impressions) || undefined,
            ctrPercent: pct,
          });
        }
      }
    }
  } catch {
    // Gracefully keep ctrPercent as null if unavailable for this channel
  }

  return { core, ctr };
}

export async function getAnalyticsDashboard(): Promise<AnalyticsDashboardPayload> {
  const [store, scheduleState] = await Promise.all([
    readAnalyticsStore(),
    readScheduleState(),
  ]);

  return buildAnalyticsDashboardPayload({
    videos: store.records,
    scheduleConfig: scheduleState.config,
    lastSyncedAt: store.lastSyncedAt,
  });
}

export async function syncYouTubeAnalytics(
  sessionToken?: string
): Promise<AnalyticsDashboardPayload> {
  const [uploads, pipelineState, existingStore, scheduleState] = await Promise.all([
    readYouTubeUploads(),
    readState(),
    readAnalyticsStore(),
    readScheduleState(),
  ]);

  const uploaded = uploads.filter(
    (u): u is YouTubeUploadRecord & { youtubeVideoId: string } =>
      u.status === 'uploaded' && Boolean(u.youtubeVideoId)
  );

  if (uploaded.length === 0) {
    return buildAnalyticsDashboardPayload({
      videos: existingStore.records,
      scheduleConfig: scheduleState.config,
      lastSyncedAt: existingStore.lastSyncedAt,
    });
  }

  const { accessToken } = await getValidYouTubeAccessToken(sessionToken);
  const videoIds = Array.from(new Set(uploaded.map((u) => u.youtubeVideoId)));
  const runMap = new Map(pipelineState.runs.map((r) => [r.id, r]));

  const earliestTs = uploaded.reduce((min, u) => {
    const t = Date.parse(u.uploadedAt ?? u.createdAt);
    return Number.isFinite(t) && t < min ? t : min;
  }, Date.now() - 30 * 86_400_000);
  const startDate = new Date(earliestTs - 86_400_000).toISOString().slice(0, 10);
  const endDate = new Date().toISOString().slice(0, 10);

  const [statsMap, analyticsMaps] = await Promise.all([
    fetchVideoStatisticsBatch(accessToken, videoIds),
    fetchYouTubeAnalyticsMetrics({
      accessToken,
      startDate,
      endDate,
      videoIds,
    }),
  ]);

  const syncedAt = new Date().toISOString();
  const records: VideoAnalyticsRecord[] = uploaded.map((u) => {
    const run = runMap.get(u.runId);
    const stat = statsMap.get(u.youtubeVideoId);
    const core = analyticsMaps.core.get(u.youtubeVideoId);
    const ctr = analyticsMaps.ctr.get(u.youtubeVideoId);

    return {
      youtubeVideoId: u.youtubeVideoId,
      uploadId: u.id,
      runId: u.runId,
      variant: u.variant,
      format: run?.format ?? 'news_roundup',
      title: u.title,
      titleVariantUsed: u.titleVariantUsed,
      publishedAt: stat?.publishedAt ?? u.uploadedAt ?? u.createdAt,
      youtubeUrl:
        u.youtubeUrl ??
        (u.variant === 'shorts'
          ? `https://youtube.com/shorts/${u.youtubeVideoId}`
          : `https://www.youtube.com/watch?v=${u.youtubeVideoId}`),
      views: Math.max(stat?.views ?? 0, core?.views ?? 0),
      estimatedMinutesWatched: core?.estimatedMinutesWatched ?? 0,
      averageViewDurationSec: core?.averageViewDurationSec ?? 0,
      averageViewPercentage: core?.averageViewPercentage ?? 0,
      impressions: ctr?.impressions,
      ctrPercent: ctr?.ctrPercent ?? null,
      likes: stat?.likes ?? 0,
      comments: stat?.comments ?? 0,
      lastSyncedAt: syncedAt,
    };
  });

  await writeAnalyticsStore({
    lastSyncedAt: syncedAt,
    records,
  });

  // Feed live analytics samples into the Phase 2 scheduler so optimal windows auto-adjust
  await writeScheduleState({
    ...scheduleState,
    analyticsSamples: toAnalyticsWindowSamples(records),
  });

  await logEvent(
    'info',
    'youtube',
    `Synced YouTube Analytics for ${records.length} published video(s)`
  );

  if (records.length >= 2) {
    void recordCompletedRunAndMaybeOptimize('auto_analytics');
  }

  return buildAnalyticsDashboardPayload({
    videos: records,
    scheduleConfig: scheduleState.config,
    lastSyncedAt: syncedAt,
  });
}
