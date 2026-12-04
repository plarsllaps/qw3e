import type { GeneratedScript, ScriptSegment, VideoFormat } from '../../shared/types';

export interface TimedSlide {
  id: string;
  heading: string;
  narration: string;
  visualCue: string;
  codeSnippet: string;
  codeLanguage: string;
  highlightLine: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  slideIndex: number;
  totalSlides: number;
}

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface SpeechInterval {
  startSec: number;
  endSec: number;
}

interface SlidePhraseGroup {
  seg: ScriptSegment;
  text: string;
  sentences: string[];
}

interface AlignedSentence {
  slideIdx: number;
  text: string;
  startSec: number;
  endSec: number;
  activeIntervals: SpeechInterval[];
}

const FORMAT_BADGE_TEXT: Record<VideoFormat, string> = {
  news_roundup: 'DEV NEWS ROUNDUP',
  whats_new_in: "WHAT'S NEW",
  quick_tip: 'QUICK DEV TIP',
};

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxChars) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Estimates spoken duration weight of a single word token, accounting for
 * syllable density, numeric/currency expansion, acronyms, and punctuation pauses.
 */
export function estimateWordWeight(rawWord: string): number {
  const clean = rawWord.trim();
  if (!clean) return 0;

  let weight = 0;

  // Currency/numbers like "$76,000" or "2026" take multiple spoken words
  const digitsOnly = clean.replace(/[^0-9]/g, '');
  if (digitsOnly.length >= 4) {
    weight += 3.2 + Math.min(3.0, digitsOnly.length * 0.4);
  } else if (digitsOnly.length > 0) {
    weight += 1.4 + digitsOnly.length * 0.35;
  }

  const alpha = clean.replace(/[^a-zA-Z]/g, '');
  if (alpha.length > 0) {
    // Uppercase acronyms like "API", "GCP", "SSN" are pronounced letter-by-letter
    if (alpha.length >= 2 && alpha.length <= 5 && alpha === alpha.toUpperCase()) {
      weight += alpha.length * 0.95;
    } else {
      const vowelGroups = (alpha.toLowerCase().match(/[aeiouy]+/g) ?? []).length;
      const syllables = Math.max(1, vowelGroups);
      weight += 0.65 + syllables * 0.55;
    }
  } else if (digitsOnly.length === 0) {
    weight += 0.8;
  }

  // Punctuation pauses in natural speech
  if (/[.!?]["')\]]*$/.test(clean)) {
    weight += 1.45;
  } else if (/[;:]["')\]]*$/.test(clean)) {
    weight += 0.95;
  } else if (/[,—–-]["')\]]*$/.test(clean)) {
    weight += 0.55;
  }

  return Math.max(0.6, weight);
}

export function estimateTextWeight(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  return words.reduce((sum, w) => sum + estimateWordWeight(w), 0);
}

export function splitIntoSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const matches = clean.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g);
  return (matches ?? [clean]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Parses FFmpeg silencedetect stderr logs into monotonic speech intervals.
 */
export function parseSpeechIntervalsFromSilenceDetect(
  ffmpegStderr: string,
  totalAudioDurationSec: number
): SpeechInterval[] {
  const safeTotal = Math.max(0.5, totalAudioDurationSec);
  const silences: { start: number; end: number }[] = [];

  const lines = ffmpegStderr.split(/\r?\n/);
  let pendingStart: number | null = null;

  for (const line of lines) {
    const startMatch = line.match(/silence_start:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (startMatch) {
      pendingStart = Number.parseFloat(startMatch[1]);
    }
    const endMatch = line.match(/silence_end:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (endMatch) {
      const endVal = Number.parseFloat(endMatch[1]);
      const startVal = pendingStart !== null ? pendingStart : Math.max(0, endVal - 0.2);
      if (Number.isFinite(startVal) && Number.isFinite(endVal) && endVal > startVal) {
        silences.push({
          start: Math.max(0, startVal),
          end: Math.min(safeTotal, endVal),
        });
      }
      pendingStart = null;
    }
  }

  if (pendingStart !== null && pendingStart < safeTotal) {
    silences.push({ start: Math.max(0, pendingStart), end: safeTotal });
  }

  const speech: SpeechInterval[] = [];
  let cursor = 0;
  for (const gap of silences) {
    if (gap.start - cursor > 0.12) {
      speech.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(gap.start.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, gap.end);
  }
  if (safeTotal - cursor > 0.12) {
    speech.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(safeTotal.toFixed(3)),
    });
  }

  return speech;
}

export function scaleSpeechIntervals(
  intervals: SpeechInterval[],
  tempoFactor: number,
  targetDurationSec: number
): SpeechInterval[] {
  if (tempoFactor <= 1.001) return intervals;
  return intervals
    .map((iv) => ({
      startSec: Number(Math.max(0, iv.startSec / tempoFactor).toFixed(3)),
      endSec: Number(Math.min(targetDurationSec, iv.endSec / tempoFactor).toFixed(3)),
    }))
    .filter((iv) => iv.endSec - iv.startSec > 0.08);
}

/**
 * Aligns N sentences monotonically onto M detected acoustic speech intervals.
 * - When M >= N: dynamic programming assigns contiguous clusters of speech intervals to each sentence
 *   matching relative speaking weights so sentence transitions lock to real breath pauses.
 * - When M < N or empty: distributes sentences by speaking weight over active speech or total duration.
 */
function alignSentencesToSpeech(
  sentences: { slideIdx: number; text: string }[],
  totalDurationSec: number,
  speechIntervals?: SpeechInterval[]
): AlignedSentence[] {
  const N = sentences.length;
  if (N === 0) return [];

  const validIntervals = (speechIntervals ?? []).filter(
    (iv) => iv.endSec > iv.startSec && iv.startSec < totalDurationSec
  );

  const weights = sentences.map((s) => estimateTextWeight(s.text));
  const totalWeight = Math.max(1, weights.reduce((a, b) => a + b, 0));

  // Fallback / continuous speech path: distribute across [0, totalDurationSec] by speaking weight
  if (validIntervals.length < 2) {
    let cursor = 0;
    return sentences.map((s, idx) => {
      const isLast = idx === N - 1;
      const dur = isLast
        ? Math.max(0.4, totalDurationSec - cursor)
        : (weights[idx] / totalWeight) * totalDurationSec;
      const startSec = Number(cursor.toFixed(2));
      const endSec = Number((isLast ? totalDurationSec : cursor + dur).toFixed(2));
      cursor = endSec;
      return {
        slideIdx: s.slideIdx,
        text: s.text,
        startSec,
        endSec,
        activeIntervals: [{ startSec, endSec }],
      };
    });
  }

  const M = validIntervals.length;

  if (M >= N) {
    // DP: partition M intervals into N contiguous non-empty groups minimizing relative weight error
    const ivDur = validIntervals.map((iv) => iv.endSec - iv.startSec);
    const totalSpeechDur = Math.max(0.5, ivDur.reduce((a, b) => a + b, 0));

    const prefixIv = [0];
    for (let j = 0; j < M; j++) prefixIv.push(prefixIv[j] + ivDur[j]);

    const targetFrac = weights.map((w) => w / totalWeight);
    const INF = 1e9;
    const dp: number[][] = Array.from({ length: N + 1 }, () => Array(M + 1).fill(INF));
    const prevSplit: number[][] = Array.from({ length: N + 1 }, () => Array(M + 1).fill(0));
    dp[0][0] = 0;

    for (let i = 1; i <= N; i++) {
      for (let j = i; j <= M - (N - i); j++) {
        for (let k = i - 1; k < j; k++) {
          const groupFrac = (prefixIv[j] - prefixIv[k]) / totalSpeechDur;
          const cost = Math.pow(groupFrac - targetFrac[i - 1], 2) + dp[i - 1][k];
          if (cost < dp[i][j]) {
            dp[i][j] = cost;
            prevSplit[i][j] = k;
          }
        }
      }
    }

    const groups: SpeechInterval[][] = Array(N);
    let endIdx = M;
    for (let i = N; i >= 1; i--) {
      const startIdx = prevSplit[i][endIdx];
      groups[i - 1] = validIntervals.slice(startIdx, endIdx);
      endIdx = startIdx;
    }

    return sentences.map((s, idx) => {
      const ivs = groups[idx];
      const startSec = Number(ivs[0].startSec.toFixed(2));
      const endSec = Number(ivs[ivs.length - 1].endSec.toFixed(2));
      return {
        slideIdx: s.slideIdx,
        text: s.text,
        startSec,
        endSec,
        activeIntervals: ivs,
      };
    });
  }

  // When fewer acoustic intervals than sentences (0 < M < N): map cumulative sentence weights onto active speech time
  const totalSpeechDur = validIntervals.reduce((sum, iv) => sum + (iv.endSec - iv.startSec), 0);
  const mapSpeechOffsetToWall = (speechOffset: number): number => {
    let rem = Math.max(0, speechOffset);
    for (const iv of validIntervals) {
      const len = iv.endSec - iv.startSec;
      if (rem <= len + 1e-6) {
        return iv.startSec + rem;
      }
      rem -= len;
    }
    return validIntervals[validIntervals.length - 1].endSec;
  };

  let cumWeight = 0;
  return sentences.map((s, idx) => {
    const startSpeech = (cumWeight / totalWeight) * totalSpeechDur;
    cumWeight += weights[idx];
    const endSpeech = (cumWeight / totalWeight) * totalSpeechDur;
    const startSec = Number(mapSpeechOffsetToWall(startSpeech).toFixed(2));
    const endSec = Number(
      (idx === N - 1 ? validIntervals[validIntervals.length - 1].endSec : mapSpeechOffsetToWall(endSpeech)).toFixed(2)
    );

    const active = validIntervals
      .map((iv) => ({
        startSec: Math.max(startSec, iv.startSec),
        endSec: Math.min(endSec, iv.endSec),
      }))
      .filter((iv) => iv.endSec > iv.startSec + 0.05);

    return {
      slideIdx: s.slideIdx,
      text: s.text,
      startSec,
      endSec: Math.max(startSec + 0.3, endSec),
      activeIntervals: active.length > 0 ? active : [{ startSec, endSec: Math.max(startSec + 0.3, endSec) }],
    };
  });
}

function buildSlidePhraseGroups(script: GeneratedScript, safeDuration: number): SlidePhraseGroup[] {
  const segments = script.segments.length > 0
    ? script.segments
    : [
        {
          index: 1,
          heading: script.title,
          narration: script.fullNarration,
          visualCue: 'Code overview',
          codeSnippet: '// No code snippet provided',
          codeLanguage: 'typescript',
          highlightLine: 1,
          durationHintSec: safeDuration,
        } satisfies ScriptSegment,
      ];

  const defaultCombined = [
    script.hook,
    ...segments.map((s) => s.narration),
    script.outro,
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const normalizedDefault = defaultCombined.toLowerCase();
  const fullClean = (script.fullNarration || '').replace(/\s+/g, ' ').trim();
  const normalizedFull = fullClean.toLowerCase();

  // If the user edited fullNarration in Studio, honor fullNarration sentences directly
  if (fullClean && normalizedFull !== normalizedDefault) {
    const sentences = splitIntoSentences(fullClean);
    const groups: SlidePhraseGroup[] = segments.map((seg) => ({
      seg,
      text: '',
      sentences: [],
    }));
    sentences.forEach((sentence, idx) => {
      const targetIdx = Math.min(
        groups.length - 1,
        Math.floor((idx / Math.max(1, sentences.length)) * groups.length)
      );
      groups[targetIdx].sentences.push(sentence);
    });
    for (const g of groups) {
      if (g.sentences.length === 0) {
        g.sentences = splitIntoSentences(g.seg.narration);
      }
      g.text = g.sentences.join(' ').trim();
    }
    return groups;
  }

  return segments.map((seg, i) => {
    const text = i === 0
      ? `${script.hook} ${seg.narration}`.trim()
      : i === segments.length - 1
      ? `${seg.narration} ${script.outro}`.trim()
      : seg.narration.trim();
    const sentences = splitIntoSentences(text);
    return {
      seg,
      text,
      sentences: sentences.length > 0 ? sentences : [text],
    };
  });
}

/**
 * Distributes actual audio duration across slides using speaking-time weights
 * and optional FFmpeg silence-detected speech intervals so slides & captions stay locked to voiceover.
 */
export function buildTimedSlides(
  script: GeneratedScript,
  totalAudioDurationSec: number,
  speechIntervals?: SpeechInterval[]
): TimedSlide[] {
  const safeDuration = Math.max(8, Number(totalAudioDurationSec.toFixed(2)));
  const groups = buildSlidePhraseGroups(script, safeDuration);

  const flatSentences: { slideIdx: number; text: string }[] = [];
  groups.forEach((g, slideIdx) => {
    g.sentences.forEach((sentence) => {
      flatSentences.push({ slideIdx, text: sentence });
    });
  });

  const aligned = alignSentencesToSpeech(flatSentences, safeDuration, speechIntervals);

  // Slide boundaries connect seamlessly across [0 .. safeDuration] at midpoints of breath pauses
  const rawSlideRanges = groups.map((_, idx) => {
    const mine = aligned.filter((a) => a.slideIdx === idx);
    if (mine.length === 0) {
      return { start: 0, end: safeDuration };
    }
    return {
      start: mine[0].startSec,
      end: mine[mine.length - 1].endSec,
    };
  });

  const contiguousBounds: { startSec: number; endSec: number }[] = [];
  for (let idx = 0; idx < groups.length; idx++) {
    const prevEnd = idx === 0 ? 0 : contiguousBounds[idx - 1].endSec;
    let nextEnd = safeDuration;
    if (idx < groups.length - 1) {
      const currentRawEnd = rawSlideRanges[idx].end;
      const nextRawStart = rawSlideRanges[idx + 1].start;
      const midpoint = (currentRawEnd + nextRawStart) / 2;
      nextEnd = Number(Math.max(prevEnd + 1.5, Math.min(safeDuration - 1.5 * (groups.length - 1 - idx), midpoint)).toFixed(2));
    }
    contiguousBounds.push({
      startSec: Number(prevEnd.toFixed(2)),
      endSec: Number(nextEnd.toFixed(2)),
    });
  }

  return groups.map((g, idx) => {
    const bounds = contiguousBounds[idx];
    return {
      id: `slide-${idx + 1}`,
      heading: g.seg.heading,
      narration: g.text,
      visualCue: g.seg.visualCue,
      codeSnippet: g.seg.codeSnippet,
      codeLanguage: g.seg.codeLanguage,
      highlightLine: g.seg.highlightLine,
      startSec: bounds.startSec,
      endSec: bounds.endSec,
      durationSec: Number((bounds.endSec - bounds.startSec).toFixed(2)),
      slideIndex: idx + 1,
      totalSlides: groups.length,
    };
  });
}

function splitBalancedWordChunks(phrase: string, maxWordsPerCue: number): string[] {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  if (words.length <= maxWordsPerCue) return [words.join(' ')];

  // Evenly partition words so trailing cues are never tiny 1-word orphans
  const numChunks = Math.ceil(words.length / maxWordsPerCue);
  const chunks: string[] = [];
  let offset = 0;
  for (let i = 0; i < numChunks; i++) {
    const remainingWords = words.length - offset;
    const remainingChunks = numChunks - i;
    const take = Math.ceil(remainingWords / remainingChunks);
    chunks.push(words.slice(offset, offset + take).join(' '));
    offset += take;
  }
  return chunks;
}

/**
 * Generates tightly synchronized subtitle cues:
 * - Breaks at sentence boundaries first so cues never cross breath pauses.
 * - Uses balanced word chunks (no 1-word leftovers).
 * - Allocates cue timing strictly proportional to speaking-time weight (syllables/digits/punctuation)
 *   aligned to acoustic speech intervals when available.
 */
export function buildSubtitleCues(
  slides: TimedSlide[],
  wordsPerCue: number = 5,
  speechIntervals?: SpeechInterval[]
): SubtitleCue[] {
  if (slides.length === 0) return [];

  const totalDuration = slides[slides.length - 1].endSec;
  const flatSentences: { slideIdx: number; text: string }[] = [];
  slides.forEach((slide, slideIdx) => {
    const sentences = splitIntoSentences(slide.narration);
    if (sentences.length === 0) {
      flatSentences.push({ slideIdx, text: slide.narration });
    } else {
      sentences.forEach((s) => flatSentences.push({ slideIdx, text: s }));
    }
  });

  const alignedSentences = alignSentencesToSpeech(flatSentences, totalDuration, speechIntervals);
  const cues: SubtitleCue[] = [];

  for (const sentence of alignedSentences) {
    // Further split on internal commas/semicolons when splitting into chunks so phrasing stays natural
    const subClauses = sentence.text
      .split(/(?<=[,;:])\s+/)
      .map((c) => c.trim())
      .filter(Boolean);

    const chunks: string[] = [];
    for (const clause of subClauses.length > 0 ? subClauses : [sentence.text]) {
      const clauseWords = clause.split(/\s+/).filter(Boolean);
      // Merge very short trailing clause (<= 2 words) into previous chunk if it fits cleanly
      if (
        chunks.length > 0 &&
        clauseWords.length <= 2 &&
        chunks[chunks.length - 1].split(/\s+/).length + clauseWords.length <= wordsPerCue + 1
      ) {
        chunks[chunks.length - 1] = `${chunks[chunks.length - 1]} ${clause}`.trim();
      } else {
        chunks.push(...splitBalancedWordChunks(clause, wordsPerCue));
      }
    }

    if (chunks.length === 0) continue;

    const chunkWeights = chunks.map((c) => estimateTextWeight(c));
    const totalSentenceWeight = Math.max(1, chunkWeights.reduce((a, b) => a + b, 0));

    // Distribute sentence's active speech duration across its chunks proportionally by speaking weight
    const totalActiveSec = Math.max(
      0.2,
      sentence.activeIntervals.reduce((sum, iv) => sum + (iv.endSec - iv.startSec), 0)
    );

    const mapOffsetToTime = (offset: number): number => {
      let rem = Math.max(0, offset);
      for (const iv of sentence.activeIntervals) {
        const len = iv.endSec - iv.startSec;
        if (rem <= len + 1e-6) {
          return iv.startSec + rem;
        }
        rem -= len;
      }
      return sentence.endSec;
    };

    let weightCursor = 0;
    chunks.forEach((chunk, idx) => {
      const startOffset = (weightCursor / totalSentenceWeight) * totalActiveSec;
      weightCursor += chunkWeights[idx];
      const endOffset = (weightCursor / totalSentenceWeight) * totalActiveSec;

      const startSec = Number(mapOffsetToTime(startOffset).toFixed(2));
      const rawEnd = idx === chunks.length - 1 ? sentence.endSec : mapOffsetToTime(endOffset);
      const endSec = Number(Math.max(startSec + 0.25, rawEnd).toFixed(2));

      cues.push({
        startSec,
        endSec,
        text: chunk,
      });
    });
  }

  // Guarantee non-overlapping monotonic cue boundaries
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].startSec < cues[i - 1].endSec) {
      cues[i - 1].endSec = Number(Math.max(cues[i - 1].startSec + 0.2, cues[i].startSec).toFixed(2));
      if (cues[i].startSec < cues[i - 1].endSec) {
        cues[i].startSec = cues[i - 1].endSec;
        if (cues[i].endSec <= cues[i].startSec) {
          cues[i].endSec = Number((cues[i].startSec + 0.25).toFixed(2));
        }
      }
    }
  }

  return cues;
}

function formatAssTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Math.floor(clamped % 60);
  const centis = Math.round((clamped - Math.floor(clamped)) * 100) % 100;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function generateAssSubtitles(
  cues: SubtitleCue[],
  width: number,
  height: number,
  mode: 'landscape' | 'shorts'
): string {
  const fontSize = mode === 'shorts' ? Math.round(width * 0.056) : Math.round(height * 0.05);
  const marginV = mode === 'shorts' ? Math.round(height * 0.16) : Math.round(height * 0.075);
  const marginH = Math.round(width * 0.08);

  const header = `[Script Info]
Title: CodePulse Automated Captions
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,DejaVu Sans,${fontSize},&H00F8FAFC,&H003B82F6,&H00090D16,&HC80B1120,-1,0,0,0,100,100,0,0,3,3,0,2,${marginH},${marginH},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const events = cues.map((cue) => {
    const safeText = cue.text.replace(/[{}]/g, '').replace(/\r?\n/g, ' ');
    return `Dialogue: 0,${formatAssTimestamp(cue.startSec)},${formatAssTimestamp(cue.endSec)},Caption,,0,0,0,,${safeText}`;
  });

  return `${header}\n${events.join('\n')}\n`;
}

function tokenizeCodeLine(line: string): { text: string; color: string }[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
    return [{ text: line, color: '#64748B' }];
  }
  const keywordRegex = /\b(const|let|var|function|async|await|return|import|export|from|type|interface|if|else|for|of|new|class|pub|fn|def|struct|enum)\b/g;
  const parts: { text: string; color: string }[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = keywordRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: line.slice(lastIndex, match.index), color: '#E2E8F0' });
    }
    parts.push({ text: match[0], color: '#60A5FA' });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < line.length) {
    parts.push({ text: line.slice(lastIndex), color: '#E2E8F0' });
  }
  return parts.length > 0 ? parts : [{ text: line, color: '#E2E8F0' }];
}

/**
 * Renders a crisp vector SVG frame for a segment, featuring format context,
 * headline, code snippet card with line numbers & active line highlight, and slide progress.
 */
export function generateSlideSvg(
  slide: TimedSlide,
  meta: {
    videoTitle: string;
    format: VideoFormat;
    sourceLabel: string;
  },
  width: number,
  height: number,
  mode: 'landscape' | 'shorts',
  transparentBg: boolean = false
): string {
  const padX = mode === 'shorts' ? Math.round(width * 0.065) : Math.round(width * 0.06);
  const formatText = FORMAT_BADGE_TEXT[meta.format];
  const titleLines = wrapLines(slide.heading, mode === 'shorts' ? 24 : 44, 2);
  const codeLines = (slide.codeSnippet || '// Code preview')
    .replace(/\t/g, '  ')
    .split(/\r?\n/)
    .slice(0, mode === 'shorts' ? 11 : 10);

  const headerY = mode === 'shorts' ? Math.round(height * 0.09) : Math.round(height * 0.09);
  const titleStartY = mode === 'shorts' ? Math.round(height * 0.145) : Math.round(height * 0.165);
  const titleSize = mode === 'shorts' ? Math.round(width * 0.056) : Math.round(height * 0.052);
  const titleLineHeight = Math.round(titleSize * 1.24);

  const cardX = padX;
  const cardW = width - padX * 2;
  const cardY = mode === 'shorts' ? Math.round(height * 0.27) : Math.round(height * 0.30);
  const cardH = mode === 'shorts' ? Math.round(height * 0.43) : Math.round(height * 0.48);

  const codeFontSize = mode === 'shorts' ? Math.round(width * 0.027) : Math.round(height * 0.029);
  const codeLineHeight = Math.round(codeFontSize * 1.55);
  const maxCodeChars = mode === 'shorts' ? 40 : 66;

  const progressW = Math.round((cardW * slide.slideIndex) / slide.totalSlides);
  const progressY = mode === 'shorts' ? Math.round(height * 0.05) : Math.round(height * 0.045);

  const bgLayer = transparentBg
    ? ''
    : `<defs>
        <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#090D16"/>
          <stop offset="100%" stop-color="#111827"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>`;

  const codeRows = codeLines
    .map((rawLine, idx) => {
      const lineNo = idx + 1;
      const truncated = rawLine.length > maxCodeChars ? `${rawLine.slice(0, maxCodeChars - 3)}...` : rawLine;
      const y = cardY + Math.round(codeFontSize * 3.1) + idx * codeLineHeight;
      const isHighlighted = lineNo === slide.highlightLine;
      const highlightRect = isHighlighted
        ? `<rect x="${cardX + 8}" y="${y - codeFontSize}" width="${cardW - 16}" height="${codeLineHeight}" rx="6" fill="#2563EB" fill-opacity="0.18"/>`
        : '';

      const tokens = tokenizeCodeLine(truncated);
      const tspans = tokens
        .map((t) => `<tspan fill="${t.color}">${escapeXml(t.text)}</tspan>`)
        .join('');

      return `${highlightRect}
      <text x="${cardX + 26}" y="${y}" font-family="JetBrains Mono, DejaVu Sans Mono" font-size="${codeFontSize}" fill="${isHighlighted ? '#93C5FD' : '#475569'}">${String(lineNo).padStart(2, '0')}</text>
      <text x="${cardX + 26 + codeFontSize * 2.3}" y="${y}" font-family="JetBrains Mono, DejaVu Sans Mono" font-size="${codeFontSize}">${tspans}</text>`;
    })
    .join('\n');

  const titleElements = titleLines
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${titleStartY + idx * titleLineHeight}" font-family="DejaVu Sans" font-size="${titleSize}" font-weight="bold" fill="#F8FAFC">${escapeXml(line)}</text>`
    )
    .join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${bgLayer}
  <rect x="${padX}" y="${progressY}" width="${cardW}" height="4" rx="2" fill="#1E293B"/>
  <rect x="${padX}" y="${progressY}" width="${progressW}" height="4" rx="2" fill="#3B82F6"/>

  <text x="${padX}" y="${headerY}" font-family="JetBrains Mono, DejaVu Sans Mono" font-size="${Math.round(width * (mode === 'shorts' ? 0.025 : 0.015))}" font-weight="bold" fill="#60A5FA">${escapeXml(formatText)}  ·  ${escapeXml(meta.sourceLabel)}  ·  ${slide.slideIndex}/${slide.totalSlides}</text>

  ${titleElements}

  <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="16" fill="#0F172A" fill-opacity="0.92" stroke="#1E293B" stroke-width="2"/>
  <rect x="${cardX}" y="${cardY}" width="${cardW}" height="${Math.round(codeFontSize * 2.1)}" rx="16" fill="#1E293B" fill-opacity="0.75"/>
  <circle cx="${cardX + 24}" cy="${cardY + Math.round(codeFontSize * 1.05)}" r="5" fill="#EF4444" fill-opacity="0.8"/>
  <circle cx="${cardX + 42}" cy="${cardY + Math.round(codeFontSize * 1.05)}" r="5" fill="#F59E0B" fill-opacity="0.8"/>
  <circle cx="${cardX + 60}" cy="${cardY + Math.round(codeFontSize * 1.05)}" r="5" fill="#10B981" fill-opacity="0.8"/>
  <text x="${cardX + 84}" y="${cardY + Math.round(codeFontSize * 1.35)}" font-family="JetBrains Mono, DejaVu Sans Mono" font-size="${Math.round(codeFontSize * 0.85)}" fill="#94A3B8">${escapeXml(slide.codeLanguage || 'typescript')} — ${escapeXml(slide.visualCue.slice(0, 38))}</text>

  ${codeRows}
</svg>`;
}
