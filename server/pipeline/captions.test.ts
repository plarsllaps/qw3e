import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubtitleCues,
  buildTimedSlides,
  estimateWordWeight,
  generateAssSubtitles,
  generateSlideSvg,
  parseSpeechIntervalsFromSilenceDetect,
  scaleSpeechIntervals,
} from './captions';
import type { GeneratedScript } from '../../shared/types';

const sampleScript: GeneratedScript = {
  title: 'Node 22 Native TypeScript',
  titleVariantB: 'Run TypeScript Directly in Node 22',
  description: 'Quick look at Node 22 TS execution.',
  tags: ['nodejs', 'typescript'],
  format: 'whats_new_in',
  topicKey: 'node-22-typescript',
  hook: 'Stop configuring build steps for scripts.',
  segments: [
    {
      index: 1,
      heading: 'Zero-Config Execution',
      narration: 'Node 22 now strips TypeScript types natively out of the box.',
      visualCue: 'Terminal command',
      codeSnippet: 'node --experimental-strip-types index.ts\nconst port: number = 3000;',
      codeLanguage: 'typescript',
      highlightLine: 2,
      durationHintSec: 12,
    },
    {
      index: 2,
      heading: 'Faster Dev Loop',
      narration: 'Your utilities start instantly with zero transpiler overhead.',
      visualCue: 'Benchmark output',
      codeSnippet: 'export function greet(name: string): string {\n  return `Hello ${name}`;\n}',
      codeLanguage: 'typescript',
      highlightLine: 1,
      durationHintSec: 12,
    },
  ],
  outro: 'Follow for daily developer updates.',
  fullNarration:
    'Stop configuring build steps for scripts. Node 22 now strips TypeScript types natively out of the box. Your utilities start instantly with zero transpiler overhead. Follow for daily developer updates.',
};

test('buildTimedSlides aligns exact total audio duration without gaps', () => {
  const slides = buildTimedSlides(sampleScript, 28.4);
  assert.equal(slides.length, 2);
  assert.equal(slides[0].startSec, 0);
  assert.equal(slides[1].endSec, 28.4);
  assert.equal(slides[0].endSec, slides[1].startSec);
});

test('parseSpeechIntervalsFromSilenceDetect extracts real speech segments and locks sentences to pauses', () => {
  const stderr = `
[silencedetect @ 0x1] silence_start: 3.10
[silencedetect @ 0x1] silence_end: 3.60 | silence_duration: 0.50
[silencedetect @ 0x1] silence_start: 8.80
[silencedetect @ 0x1] silence_end: 9.40 | silence_duration: 0.60
[silencedetect @ 0x1] silence_start: 14.20
[silencedetect @ 0x1] silence_end: 14.70 | silence_duration: 0.50
  `;
  const intervals = parseSpeechIntervalsFromSilenceDetect(stderr, 18.0);
  assert.deepEqual(intervals, [
    { startSec: 0, endSec: 3.1 },
    { startSec: 3.6, endSec: 8.8 },
    { startSec: 9.4, endSec: 14.2 },
    { startSec: 14.7, endSec: 18.0 },
  ]);

  const slides = buildTimedSlides(sampleScript, 18.0, intervals);
  // Slide 1 covers sentences 1 & 2 (ending at 8.8s) and transitions at midpoint before 9.4s
  assert.equal(slides[0].endSec, 9.1);
  assert.equal(slides[1].startSec, 9.1);

  const cues = buildSubtitleCues(slides, 4, intervals);
  // Cues must not cross breath pauses or start before sentence 2's interval
  assert.ok(cues.some((c) => c.startSec >= 3.6 && c.endSec <= 8.8));
  assert.ok(cues.some((c) => c.startSec >= 9.4 && c.endSec <= 14.2));
  // Strictly monotonic timestamps
  for (let i = 1; i < cues.length; i++) {
    assert.ok(cues[i].startSec >= cues[i - 1].endSec);
  }
});

test('estimateWordWeight gives complex words/numbers longer durations than short filler words', () => {
  assert.ok(estimateWordWeight('$76,000') > estimateWordWeight('in') * 3);
  assert.ok(estimateWordWeight('aggregation.') > estimateWordWeight('a'));

  const cues = buildSubtitleCues(buildTimedSlides(sampleScript, 24), 5);
  // Verify balanced chunks never produce 1-word orphan captions
  for (const cue of cues) {
    const wordCount = cue.text.split(/\s+/).length;
    assert.ok(wordCount >= 2, `Expected balanced caption >= 2 words, got "${cue.text}"`);
  }
});

test('scaleSpeechIntervals adjusts timings cleanly for Shorts atempo', () => {
  const scaled = scaleSpeechIntervals([{ startSec: 0, endSec: 10 }, { startSec: 11, endSec: 60 }], 1.2, 50);
  assert.equal(scaled[0].endSec, 8.333);
  assert.equal(scaled[1].endSec, 50);
});

test('generateAssSubtitles produces valid ASS dialogue events for Shorts', () => {
  const slides = buildTimedSlides(sampleScript, 24);
  const cues = buildSubtitleCues(slides, 4);
  assert.ok(cues.length >= 4);

  const ass = generateAssSubtitles(cues, 720, 1280, 'shorts');
  assert.ok(ass.includes('PlayResX: 720'));
  assert.ok(ass.includes('PlayResY: 1280'));
  assert.ok(ass.includes('Dialogue: 0,'));
});

test('generateSlideSvg escapes XML characters safely in code snippets', () => {
  const slides = buildTimedSlides(sampleScript, 24);
  const svg = generateSlideSvg(
    {
      ...slides[0],
      codeSnippet: 'const arr: Array<string> = ["a&b"];',
    },
    {
      videoTitle: sampleScript.title,
      format: 'whats_new_in',
      sourceLabel: 'GitHub Releases',
    },
    1280,
    720,
    'landscape'
  );
  assert.ok(svg.includes('&lt;string&gt;'));
  assert.ok(svg.includes('a&amp;b'));
  assert.ok(svg.includes('WHAT&#39;S NEW'));
});

test('buildTimedSlides honors fullNarration edits even when word count stays equal', () => {
  const editedScript: GeneratedScript = {
    ...sampleScript,
    fullNarration:
      'Skip configuring build pipelines for scripts. Node 22 now strips TypeScript annotations natively out of the box. Your utilities boot rapidly with zero transpiler overhead. Subscribe for daily engineering updates.',
  };
  const slides = buildTimedSlides(editedScript, 28.0);
  const combined = slides.map((s) => s.narration).join(' ');
  assert.ok(combined.includes('Skip configuring build pipelines'));
  assert.ok(combined.includes('Subscribe for daily engineering updates.'));
});
