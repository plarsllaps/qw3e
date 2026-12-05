import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAdjustedTopicScore,
  DEFAULT_GUARDRAILS,
  DEFAULT_STRATEGY_GENOME,
  diffGenomes,
  sanitizeGenomePatch,
  selectAdaptiveFormat,
  shouldRunAutoOptimization,
} from './selfOptimizeLogic';

test('sanitizeGenomePatch enforces safety bounds and respects disabled guardrails', () => {
  const lockedGuardrails = {
    ...DEFAULT_GUARDRAILS,
    allowVisualEdits: false,
    allowYouTubeEdits: false,
  };

  const patched = sanitizeGenomePatch(
    DEFAULT_STRATEGY_GENOME,
    {
      targetWordCountMin: 40, // clamped to 70
      targetWordCountMax: 72, // pushed to min+15 = 90 min
      visualTheme: 'crimson_pulse', // blocked by allowVisualEdits=false
      captionSizeScale: 2.5, // blocked
      preferredAbTitleStrategy: 'always_b', // blocked by allowYouTubeEdits=false
      uploadLandscape: false,
      uploadShorts: false,
      keywordBoosts: ['Rust', 'rust', 'TypeScript'],
      keywordPenalties: ['typescript', 'crypto'], // typescript stripped since in boosts
    },
    lockedGuardrails
  );

  assert.equal(patched.targetWordCountMin, 70);
  assert.equal(patched.targetWordCountMax, 90);
  assert.equal(patched.visualTheme, 'midnight_blue');
  assert.equal(patched.captionSizeScale, 1.0);
  assert.equal(patched.preferredAbTitleStrategy, 'alternate');
  assert.deepEqual(patched.keywordBoosts, ['rust', 'typescript']);
  assert.deepEqual(patched.keywordPenalties, ['crypto']);
});

test('sanitizeGenomePatch never leaves both upload variants disabled', () => {
  const patched = sanitizeGenomePatch(
    DEFAULT_STRATEGY_GENOME,
    { uploadLandscape: false, uploadShorts: false },
    DEFAULT_GUARDRAILS
  );
  assert.equal(patched.uploadLandscape, true);
  assert.equal(patched.uploadShorts, true);
});

test('diffGenomes emits human-readable diffs for modified fields only', () => {
  const after = sanitizeGenomePatch(
    DEFAULT_STRATEGY_GENOME,
    {
      visualTheme: 'emerald_terminal',
      wordsPerCueShorts: 2,
      keywordBoosts: ['bun', 'zig'],
    },
    DEFAULT_GUARDRAILS
  );
  const diffs = diffGenomes(DEFAULT_STRATEGY_GENOME, after);
  assert.equal(diffs.length, 3);
  assert.equal(diffs[0].label, 'Visual Theme');
  assert.equal(diffs[0].after, 'Emerald Terminal');
  assert.equal(diffs[1].label, 'Shorts Caption Pace');
  assert.equal(diffs[1].after, '2 words/cue');
  assert.equal(diffs[2].label, 'Boosted Keywords');
});

test('computeAdjustedTopicScore prioritizes boosted keywords and weighted sources', () => {
  const genome = sanitizeGenomePatch(
    DEFAULT_STRATEGY_GENOME,
    {
      sourceWeights: { github_release: 1.5, hacker_news: 0.7 },
      keywordBoosts: ['rust'],
      keywordPenalties: ['php'],
    },
    DEFAULT_GUARDRAILS
  );

  const ghRustScore = computeAdjustedTopicScore(
    {
      title: 'Rust 1.88 release',
      summary: 'Faster compiler',
      source: 'github_release',
      score: 90,
      tags: ['rust'],
    },
    genome
  );

  const hnPhpScore = computeAdjustedTopicScore(
    {
      title: 'PHP discussion',
      summary: 'Legacy post',
      source: 'hacker_news',
      score: 90,
      tags: ['php'],
    },
    genome
  );

  assert.ok(ghRustScore > hnPhpScore + 80);
});

test('selectAdaptiveFormat biases toward heavily weighted formats while preventing total starvation', () => {
  const weights = {
    news_roundup: 0.5,
    whats_new_in: 3.0,
    quick_tip: 0.5,
  };
  const recent = ['news_roundup', 'quick_tip'] as const;
  assert.equal(selectAdaptiveFormat([...recent], weights), 'whats_new_in');
});

test('shouldRunAutoOptimization respects cooldown and run cadence', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0, 0);
  const state = {
    guardrails: DEFAULT_GUARDRAILS,
    lastOptimizedAt: new Date(now - 2 * 3600_000).toISOString(),
    runsSinceLastOptimization: 5,
  };
  // Cooldown 6h not elapsed yet
  assert.equal(shouldRunAutoOptimization(state, 'auto_worker', now), false);

  const elapsedState = {
    ...state,
    lastOptimizedAt: new Date(now - 7 * 3600_000).toISOString(),
  };
  assert.equal(shouldRunAutoOptimization(elapsedState, 'auto_worker', now), true);
  assert.equal(shouldRunAutoOptimization({ ...elapsedState, runsSinceLastOptimization: 1 }, 'auto_worker', now), false);
  assert.equal(shouldRunAutoOptimization({ ...elapsedState, runsSinceLastOptimization: 1 }, 'auto_analytics', now), true);
});

test('parseMutationsToPatch converts typed mutation entries into genome and schedule patches', async () => {
  const { parseMutationsToPatch } = await import('./selfOptimizeLogic');
  const { proposedGenome, proposedSchedule } = parseMutationsToPatch([
    { field: 'targetWordCountMin', value: '85' },
    { field: 'targetWordCountMax', value: '110' },
    { field: 'shortsTargetDurationSec', value: '46' },
    { field: 'captionSizeScale', value: '1.12' },
    { field: 'wordsPerCueShorts', value: '2' },
    { field: 'formatWeights.whats_new_in', value: '1.6' },
    { field: 'sourceWeights.dev_blog_rss', value: '1.4' },
    { field: 'keywordBoosts', value: '["rust", "typescript"]' },
    { field: 'showWaveform', value: 'false' },
    { field: 'slot1Time', value: '09:30' },
  ]);

  assert.equal(proposedGenome.targetWordCountMin, 85);
  assert.equal(proposedGenome.targetWordCountMax, 110);
  assert.equal(proposedGenome.shortsTargetDurationSec, 46);
  assert.equal(proposedGenome.captionSizeScale, 1.12);
  assert.equal(proposedGenome.wordsPerCueShorts, 2);
  assert.equal(proposedGenome.formatWeights?.whats_new_in, 1.6);
  assert.equal(proposedGenome.sourceWeights?.dev_blog_rss, 1.4);
  assert.deepEqual(proposedGenome.keywordBoosts, ['rust', 'typescript']);
  assert.equal(proposedGenome.showWaveform, false);
  assert.equal(proposedSchedule.slot1Time, '09:30');
});
