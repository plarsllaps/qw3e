import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScheduleConfig, VideoAnalyticsRecord } from '../../shared/types';
import {
  buildAnalyticsDashboardPayload,
  computeAbTestComparison,
  computeFormatBreakdown,
  toAnalyticsWindowSamples,
} from './analyticsLogic';

const BASE_SCHEDULE: ScheduleConfig = {
  enabled: true,
  slot1Time: '09:00',
  slot2Time: '17:30',
  timezone: 'UTC',
  autoAdjustFromAnalytics: true,
  maxRetries: 3,
  catchUpMinutes: 90,
};

function makeRecord(overrides: Partial<VideoAnalyticsRecord>): VideoAnalyticsRecord {
  return {
    youtubeVideoId: 'vid-1',
    uploadId: 'yt-1',
    runId: 'run-1',
    variant: 'landscape',
    format: 'news_roundup',
    title: 'Sample Video',
    titleVariantUsed: 'A',
    publishedAt: '2026-12-01T09:00:00Z',
    youtubeUrl: 'https://www.youtube.com/watch?v=vid-1',
    views: 500,
    estimatedMinutesWatched: 320,
    averageViewDurationSec: 38,
    averageViewPercentage: 76,
    ctrPercent: 5.2,
    likes: 30,
    comments: 4,
    lastSyncedAt: '2026-12-04T12:00:00Z',
    ...overrides,
  };
}

test('buildAnalyticsDashboardPayload handles empty records without fabricating numbers', () => {
  const payload = buildAnalyticsDashboardPayload({
    videos: [],
    scheduleConfig: BASE_SCHEDULE,
  });

  assert.equal(payload.summary.totalVideos, 0);
  assert.equal(payload.summary.totalViews, 0);
  assert.equal(payload.summary.avgCtrPercent, null);
  assert.equal(payload.abResults.winner, 'insufficient_data');
  assert.equal(payload.postingRecommendation.mode, 'using_defaults');
  assert.ok(payload.suggestions.length >= 2);
});

test('computeAbTestComparison detects winning title variant once >=2 samples per group exist', () => {
  const videos: VideoAnalyticsRecord[] = [
    makeRecord({ youtubeVideoId: 'v1', titleVariantUsed: 'A', views: 400, ctrPercent: 4.1, averageViewPercentage: 64 }),
    makeRecord({ youtubeVideoId: 'v2', titleVariantUsed: 'A', views: 450, ctrPercent: 4.3, averageViewPercentage: 66 }),
    makeRecord({ youtubeVideoId: 'v3', titleVariantUsed: 'B', views: 1900, ctrPercent: 8.6, averageViewPercentage: 82 }),
    makeRecord({ youtubeVideoId: 'v4', titleVariantUsed: 'B', views: 2100, ctrPercent: 9.0, averageViewPercentage: 84 }),
  ];

  const ab = computeAbTestComparison(videos);
  assert.equal(ab.winner, 'B');
  assert.equal(ab.variantA.videoCount, 2);
  assert.equal(ab.variantB.videoCount, 2);
  assert.equal(ab.variantB.avgViews, 2000);
  assert.equal(ab.variantB.avgCtrPercent, 8.8);
});

test('buildAnalyticsDashboardPayload optimizes posting windows and builds suggestions with >=6 videos', () => {
  const videos: VideoAnalyticsRecord[] = [
    makeRecord({ youtubeVideoId: '1', publishedAt: '2026-12-01T11:00:00Z', views: 3200, ctrPercent: 8.5, averageViewPercentage: 84, variant: 'shorts', format: 'quick_tip', titleVariantUsed: 'B' }),
    makeRecord({ youtubeVideoId: '2', publishedAt: '2026-12-01T19:00:00Z', views: 2800, ctrPercent: 7.9, averageViewPercentage: 81, variant: 'landscape', format: 'quick_tip', titleVariantUsed: 'B' }),
    makeRecord({ youtubeVideoId: '3', publishedAt: '2026-12-02T11:00:00Z', views: 3500, ctrPercent: 8.8, averageViewPercentage: 85, variant: 'shorts', format: 'whats_new_in', titleVariantUsed: 'A' }),
    makeRecord({ youtubeVideoId: '4', publishedAt: '2026-12-02T19:00:00Z', views: 2600, ctrPercent: 7.4, averageViewPercentage: 79, variant: 'landscape', format: 'whats_new_in', titleVariantUsed: 'A' }),
    makeRecord({ youtubeVideoId: '5', publishedAt: '2026-12-03T06:00:00Z', views: 180, ctrPercent: 2.1, averageViewPercentage: 45, variant: 'landscape', format: 'news_roundup', titleVariantUsed: 'A' }),
    makeRecord({ youtubeVideoId: '6', publishedAt: '2026-12-03T11:00:00Z', views: 3100, ctrPercent: 8.2, averageViewPercentage: 83, variant: 'shorts', format: 'quick_tip', titleVariantUsed: 'B' }),
  ];

  const payload = buildAnalyticsDashboardPayload({
    videos,
    scheduleConfig: BASE_SCHEDULE,
    lastSyncedAt: '2026-12-04T12:00:00Z',
  });

  assert.equal(payload.summary.totalVideos, 6);
  assert.equal(payload.summary.landscapeCount, 3);
  assert.equal(payload.summary.shortsCount, 3);
  assert.equal(payload.postingRecommendation.mode, 'analytics_optimized');
  assert.equal(payload.postingRecommendation.recommendedSlot1, '11:00');
  assert.equal(payload.postingRecommendation.recommendedSlot2, '19:00');

  const formats = computeFormatBreakdown(videos);
  const quickTip = formats.find((f) => f.format === 'quick_tip');
  assert.equal(quickTip?.videoCount, 3);

  const samples = toAnalyticsWindowSamples(videos);
  assert.equal(samples.length, 6);
  assert.ok(payload.suggestions.some((s) => s.category === 'posting_window' && s.actionable));
});
