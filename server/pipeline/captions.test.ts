import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeWavPcmBuffer,
  buildCanonicalCuePlan,
  buildSubtitleCues,
  buildTimedSlides,
  estimateWordWeight,
  generateAssSubtitles,
  generateSlideSvg,
  parseSpeechIntervalsFromSilenceDetect,
  scaleSpeechIntervals,
} from './captions';
import {
  buildVariantSlidesAndCues,
  validateAndRefineAlignedCues,
} from './audioAligner';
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

function makeTestPcmWav(segments: Array<{ durationSec: number; amplitude: number }>): Buffer {
  const sampleRate = 24000;
  const totalSamples = segments.reduce((sum, s) => sum + Math.round(s.durationSec * sampleRate), 0);
  const dataBytes = totalSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  let sampleIdx = 0;
  for (const seg of segments) {
    const count = Math.round(seg.durationSec * sampleRate);
    for (let i = 0; i < count; i++) {
      const val = seg.amplitude > 0
        ? Math.round(Math.sin((2 * Math.PI * 220 * sampleIdx) / sampleRate) * seg.amplitude * 32767)
        : 0;
      buf.writeInt16LE(val, 44 + sampleIdx * 2);
      sampleIdx++;
    }
  }
  return buf;
}

test('buildTimedSlides aligns exact total audio duration without gaps', () => {
  const slides = buildTimedSlides(sampleScript, 28.4);
  assert.equal(slides.length, 2);
  assert.equal(slides[0].startSec, 0);
  assert.equal(slides[1].endSec, 28.4);
  assert.equal(slides[0].endSec, slides[1].startSec);
});

test('parseSpeechIntervalsFromSilenceDetect extracts real speech segments and handles merged sentences without cascading drift', () => {
  // Simulate Gemini TTS where sentences 2 & 3 had no gap between them (1 merged interval 3.6->14.0),
  // while sentence 4 had an internal breath pause (14.5->16.2 and 16.5->18.0) -> total M = 4 == N = 4!
  const stderr = `
[silencedetect @ 0x1] silence_start: 3.10
[silencedetect @ 0x1] silence_end: 3.60 | silence_duration: 0.50
[silencedetect @ 0x1] silence_start: 14.00
[silencedetect @ 0x1] silence_end: 14.50 | silence_duration: 0.50
[silencedetect @ 0x1] silence_start: 16.20
[silencedetect @ 0x1] silence_end: 16.50 | silence_duration: 0.30
  `;
  const intervals = parseSpeechIntervalsFromSilenceDetect(stderr, 18.0);
  assert.equal(intervals.length, 4);

  const slides = buildTimedSlides(sampleScript, 18.0, intervals);
  // Slide 1 (sentences 0 & 1) must NOT absorb sentence 2; it transitions near the expected spoken proportion (~8.8s),
  // NOT pushed to 14.25s by 1-to-1 interval forcing.
  assert.ok(slides[0].endSec > 6.5 && slides[0].endSec < 11.5, `Expected ~8.8s split, got ${slides[0].endSec}s`);
  assert.equal(slides[0].endSec, slides[1].startSec);

  const cues = buildSubtitleCues(slides, 4, intervals);
  for (let i = 1; i < cues.length; i++) {
    assert.ok(cues[i].startSec >= cues[i - 1].endSec);
  }
});

test('analyzeWavPcmBuffer detects real pauses directly from PCM waveform even with brief breath click', () => {
  const wav = makeTestPcmWav([
    { durationSec: 2.0, amplitude: 0.35 }, // Speech 1
    { durationSec: 0.2, amplitude: 0.0 },  // Silence start
    { durationSec: 0.02, amplitude: 0.06 }, // 20ms breath click inside pause
    { durationSec: 0.25, amplitude: 0.0 }, // Silence end
    { durationSec: 4.0, amplitude: 0.35 }, // Speech 2
  ]);

  const analysis = analyzeWavPcmBuffer(wav);
  assert.ok(analysis !== null);
  assert.equal(analysis.speechIntervals.length, 2);
  assert.equal(analysis.pauses.length, 1);
  assert.ok(analysis.pauses[0].durationSec >= 0.4);
});

test('validateAndRefineAlignedCues rejects broken order and scales cleanly for Shorts tempo', () => {
  const plan = buildCanonicalCuePlan(sampleScript, 24, 4);
  const bad = plan.cues.map((c, idx) => ({
    index: c.index,
    startSec: idx === 2 ? 0.1 : idx * 2,
    endSec: idx * 2 + 1.5,
  }));
  const dummyAnalysis = {
    durationSec: 24,
    speechIntervals: [{ startSec: 0, endSec: 24 }],
    pauses: [],
  };
  assert.equal(validateAndRefineAlignedCues(bad, plan.cues, 24, dummyAnalysis), null);

  const good = plan.cues.map((c, idx) => ({
    index: c.index,
    startSec: idx * 3,
    endSec: idx * 3 + 2.8,
  }));
  const refined = validateAndRefineAlignedCues(good, plan.cues, plan.cues.length * 3, dummyAnalysis);
  assert.ok(refined !== null);
  assert.equal(refined.length, plan.cues.length);

  const master = {
    method: 'gemini_audio_pcm' as const,
    durationSec: plan.cues.length * 3,
    analysis: dummyAnalysis,
    cues: refined,
    cuePlan: plan,
  };
  const shorts = buildVariantSlidesAndCues(master, 'shorts', (plan.cues.length * 3) / 1.5, 1.5);
  assert.ok(shorts.cues[shorts.cues.length - 1].endSec <= (plan.cues.length * 3) / 1.5 + 0.01);
});

test('estimateWordWeight gives complex words/numbers longer durations than short filler words', () => {
  assert.ok(estimateWordWeight('$76,000') > estimateWordWeight('in') * 3);
  assert.ok(estimateWordWeight('aggregation.') > estimateWordWeight('a'));

  const cues = buildSubtitleCues(buildTimedSlides(sampleScript, 24), 5);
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
