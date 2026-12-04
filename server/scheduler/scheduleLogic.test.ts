import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOptimalPostingSlots,
  computeRetryBackoffMs,
  findDueSlot,
  getNextScheduledSlot,
  zonedWallTimeToUtc,
} from './scheduleLogic';
import type { AnalyticsWindowSample, ScheduleConfig } from '../../shared/types';

const baseConfig: ScheduleConfig = {
  enabled: true,
  slot1Time: '09:00',
  slot2Time: '17:30',
  timezone: 'UTC',
  autoAdjustFromAnalytics: true,
  maxRetries: 3,
  catchUpMinutes: 90,
};

test('findDueSlot detects due slot within catchUp window and prevents duplicates', () => {
  const now = new Date('2026-12-04T09:15:00Z');
  const due = findDueSlot(now, baseConfig, []);
  assert.ok(due);
  assert.equal(due.slotKey, '2026-12-04#slot-1');

  // Already executed -> returns null until slot-2
  const dup = findDueSlot(now, baseConfig, ['2026-12-04#slot-1']);
  assert.equal(dup, null);

  // Past catchUpMinutes -> returns null
  const late = findDueSlot(new Date('2026-12-04T11:30:00Z'), baseConfig, []);
  assert.equal(late, null);
});

test('getNextScheduledSlot rolls over to next day after slot-2 executes', () => {
  const now = new Date('2026-12-04T18:00:00Z');
  const next = getNextScheduledSlot(now, baseConfig, [
    '2026-12-04#slot-1',
    '2026-12-04#slot-2',
  ]);
  assert.equal(next.slotKey, '2026-12-05#slot-1');
});

test('zonedWallTimeToUtc converts America/New_York winter wall time accurately', () => {
  const utc = zonedWallTimeToUtc(2026, 12, 4, 9, 0, 'America/New_York');
  // EST is UTC-5 in December -> 09:00 EST = 14:00 UTC
  assert.equal(utc.toISOString(), '2026-12-04T14:00:00.000Z');
});

test('computeRetryBackoffMs scales exponentially', () => {
  assert.equal(computeRetryBackoffMs(1), 120_000);
  assert.equal(computeRetryBackoffMs(2), 240_000);
  assert.equal(computeRetryBackoffMs(3), 480_000);
});

test('computeOptimalPostingSlots uses defaults below threshold and optimizes with analytics', () => {
  const fewSamples: AnalyticsWindowSample[] = [
    { publishedAt: '2026-12-01T14:00:00Z', views: 500, ctrPercent: 6.2, avgViewPercentage: 65 },
  ];
  const fallback = computeOptimalPostingSlots(fewSamples, baseConfig, 6);
  assert.equal(fallback.mode, 'using_defaults');
  assert.equal(fallback.recommendedSlot1, '09:00');
  assert.equal(fallback.recommendedSlot2, '17:30');

  const richSamples: AnalyticsWindowSample[] = [
    { publishedAt: '2026-12-01T11:00:00Z', views: 4200, ctrPercent: 9.5, avgViewPercentage: 78 },
    { publishedAt: '2026-12-02T11:00:00Z', views: 3900, ctrPercent: 8.8, avgViewPercentage: 74 },
    { publishedAt: '2026-12-01T19:00:00Z', views: 3600, ctrPercent: 8.2, avgViewPercentage: 71 },
    { publishedAt: '2026-12-02T19:00:00Z', views: 3100, ctrPercent: 7.9, avgViewPercentage: 69 },
    { publishedAt: '2026-12-03T12:00:00Z', views: 800, ctrPercent: 3.1, avgViewPercentage: 45 },
    { publishedAt: '2026-12-03T15:00:00Z', views: 900, ctrPercent: 3.4, avgViewPercentage: 48 },
  ];
  const optimized = computeOptimalPostingSlots(richSamples, baseConfig, 6);
  assert.equal(optimized.mode, 'analytics_optimized');
  assert.equal(optimized.recommendedSlot1, '11:00');
  assert.equal(optimized.recommendedSlot2, '19:00');
});
