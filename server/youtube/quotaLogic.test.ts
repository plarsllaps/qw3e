import assert from 'node:assert/strict';
import test from 'node:test';
import type { GeneratedScript } from '../../shared/types';
import {
  DEFAULT_YOUTUBE_SETTINGS,
  buildQuotaState,
  buildYouTubeVideoMetadata,
  canAffordQuota,
  computeUploadRetryBackoffMs,
  getPacificDateString,
  normalizeQuotaLedger,
  pickTitleVariant,
  recordQuotaUsage,
  type PersistedQuotaLedger,
} from './quotaLogic';

test('normalizeQuotaLedger resets daily usage on Pacific Time midnight rollover', () => {
  // 2026-12-04T23:59:00-08:00 == 2026-12-05T07:59:00Z (still Dec 4 PT)
  const beforeMidnightPt = new Date('2026-12-05T07:59:00Z');
  // 2026-12-05T00:01:00-08:00 == 2026-12-05T08:01:00Z (Dec 5 PT)
  const afterMidnightPt = new Date('2026-12-05T08:01:00Z');

  assert.equal(getPacificDateString(beforeMidnightPt), '2026-12-04');
  assert.equal(getPacificDateString(afterMidnightPt), '2026-12-05');

  const ledger = recordQuotaUsage(
    { datePt: '2026-12-04', uploadsUsed: 4, usedUnits: 25, entries: [] },
    'videos.insert',
    'Uploaded landscape video',
    beforeMidnightPt
  );
  assert.equal(ledger.uploadsUsed, 5);
  // videos.insert uses the dedicated upload allocation, not the 10,000 general quota pool
  assert.equal(ledger.usedUnits, 25);

  const rolled = normalizeQuotaLedger(ledger, afterMidnightPt);
  assert.equal(rolled.datePt, '2026-12-05');
  assert.equal(rolled.uploadsUsed, 0);
  assert.equal(rolled.usedUnits, 0);
  assert.equal(rolled.entries.length, 0);
});

test('canAffordQuota enforces dedicated daily videos.insert allocation separately from general pool', () => {
  const now = new Date('2026-12-04T18:00:00Z'); // 10:00 PT
  const settings = {
    ...DEFAULT_YOUTUBE_SETTINGS,
    dailyUploadLimit: 100,
    dailyQuotaLimit: 10_000,
    safetyReserveUnits: 400,
  };

  let ledger: PersistedQuotaLedger = { datePt: '2026-12-04', uploadsUsed: 0, usedUnits: 0, entries: [] };
  for (let i = 0; i < 100; i++) {
    const check = canAffordQuota(ledger, settings, 'videos.insert', now);
    assert.equal(check.allowed, true);
    ledger = recordQuotaUsage(ledger, 'videos.insert', `Upload ${i + 1}`, now);
  }

  assert.equal(ledger.uploadsUsed, 100);
  assert.equal(ledger.usedUnits, 0);

  const upload101 = canAffordQuota(ledger, settings, 'videos.insert', now);
  assert.equal(upload101.allowed, false);
  assert.match(upload101.reason ?? '', /videos\.insert upload cap reached/i);

  // General 10,000-unit metadata/analytics pool remains completely untouched
  const readCheck = canAffordQuota(ledger, settings, 'channels.list', now);
  assert.equal(readCheck.allowed, true);

  const state = buildQuotaState(ledger, settings, now);
  assert.equal(state.uploadsUsedToday, 100);
  assert.equal(state.uploadsRemainingToday, 0);
  assert.equal(state.remainingUnits, 10_000);
});

test('computeUploadRetryBackoffMs grows exponentially and caps at 60m', () => {
  assert.equal(computeUploadRetryBackoffMs(1), 3 * 60_000);
  assert.equal(computeUploadRetryBackoffMs(2), 6 * 60_000);
  assert.equal(computeUploadRetryBackoffMs(3), 12 * 60_000);
  assert.equal(computeUploadRetryBackoffMs(10), 60 * 60_000);
});

test('pickTitleVariant and buildYouTubeVideoMetadata format Shorts titles safely', () => {
  assert.equal(pickTitleVariant('alternate', 0), 'A');
  assert.equal(pickTitleVariant('alternate', 1), 'B');
  assert.equal(pickTitleVariant('always_b', 0), 'B');

  const script: GeneratedScript = {
    title: 'Node 22 Ships Native TypeScript Stripping Without Transpilers',
    titleVariantB: 'Stop Compiling TypeScript? Node 22 Just Changed Everything',
    description: 'Quick developer breakdown of native TypeScript execution in Node 22.',
    tags: ['nodejs', 'typescript'],
    format: 'whats_new_in',
    topicKey: 'node-ts',
    hook: 'Hook',
    segments: [],
    outro: 'Outro',
    fullNarration: 'Narration',
  };

  const shortsMeta = buildYouTubeVideoMetadata({
    script,
    sourceUrl: 'https://nodejs.org/en/blog',
    variant: 'shorts',
    titleVariant: 'B',
  });
  assert.ok(shortsMeta.title.includes('#Shorts'));
  assert.ok(shortsMeta.title.length <= 100);
  assert.ok(shortsMeta.description.includes('Title Variant: B'));
  assert.ok(shortsMeta.tags.includes('Shorts'));
});
