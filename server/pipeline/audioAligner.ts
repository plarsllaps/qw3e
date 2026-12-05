import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI, Type } from '@google/genai';
import type { GeneratedScript } from '../../shared/types';
import {
  analyzeWavPcmBuffer,
  buildCanonicalCuePlan,
  buildSlidesFromAlignedCues,
  buildSubtitleCues,
  buildTimedSlides,
  parseSpeechIntervalsFromSilenceDetect,
  scaleSpeechIntervals,
  type PlannedCueItem,
  type SpeechAnalysis,
  type SubtitleCue,
  type TimedSlide,
} from './captions';
import { logEvent } from './storage';

const execFileAsync = promisify(execFile);

const ALIGN_MODELS = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'] as const;

export interface AlignedCueWithMeta extends SubtitleCue {
  slideIdx: number;
  sentenceIdx: number;
}

export interface MasterAudioTimeline {
  method: 'gemini_audio_pcm' | 'pcm_rms_model';
  durationSec: number;
  analysis: SpeechAnalysis;
  cues: AlignedCueWithMeta[];
  cuePlan: ReturnType<typeof buildCanonicalCuePlan>;
}

export async function analyzeWavSpeech(
  wavPath: string,
  fallbackDurationSec: number
): Promise<SpeechAnalysis> {
  try {
    const buf = await fs.readFile(wavPath);
    const pcm = analyzeWavPcmBuffer(buf);
    if (pcm && pcm.speechIntervals.length > 0) {
      return pcm;
    }
  } catch {
    // Fall through to ffmpeg silencedetect
  }

  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', wavPath, '-af', 'silencedetect=noise=-34dB:d=0.14', '-f', 'null', '-'],
      { maxBuffer: 1024 * 1024 * 4 }
    );
    const speechIntervals = parseSpeechIntervalsFromSilenceDetect(stderr, fallbackDurationSec);
    const pauses = [];
    for (let i = 1; i < speechIntervals.length; i++) {
      const startSec = speechIntervals[i - 1].endSec;
      const endSec = speechIntervals[i].startSec;
      const durationSec = Number((endSec - startSec).toFixed(3));
      if (durationSec > 0.06) {
        pauses.push({
          startSec,
          endSec,
          durationSec,
          midSec: Number(((startSec + endSec) / 2).toFixed(3)),
        });
      }
    }
    return {
      durationSec: fallbackDurationSec,
      speechIntervals,
      pauses,
    };
  } catch {
    return {
      durationSec: fallbackDurationSec,
      speechIntervals: [{ startSec: 0, endSec: fallbackDurationSec }],
      pauses: [],
    };
  }
}

export function validateAndRefineAlignedCues(
  rawRows: Array<{ index: number; startSec: number; endSec: number }>,
  cuePlan: PlannedCueItem[],
  totalDurationSec: number,
  analysis: SpeechAnalysis
): AlignedCueWithMeta[] | null {
  if (!Array.isArray(rawRows) || cuePlan.length === 0) return null;

  const byIndex = new Map<number, { startSec: number; endSec: number }>();
  for (const row of rawRows) {
    if (
      typeof row?.index === 'number' &&
      Number.isInteger(row.index) &&
      typeof row.startSec === 'number' &&
      Number.isFinite(row.startSec) &&
      typeof row.endSec === 'number' &&
      Number.isFinite(row.endSec)
    ) {
      byIndex.set(row.index, { startSec: row.startSec, endSec: row.endSec });
    }
  }

  if (byIndex.size !== cuePlan.length) {
    return null;
  }

  const ordered = cuePlan.map((item) => {
    const timing = byIndex.get(item.index)!;
    return {
      ...item,
      startSec: Math.max(0, timing.startSec),
      endSec: Math.min(totalDurationSec + 0.15, timing.endSec),
    };
  });

  // Reject badly ordered / hallucinated alignments before minor clamping
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].endSec <= ordered[i].startSec + 0.05) {
      return null;
    }
    if (i > 0 && ordered[i].startSec + 0.35 < ordered[i - 1].startSec) {
      return null;
    }
  }

  const lastEnd = ordered[ordered.length - 1].endSec;
  if (lastEnd < totalDurationSec * 0.7) {
    return null;
  }

  // Clamp strictly monotonic bounds and snap major pause edges to PCM energy silences
  const result: AlignedCueWithMeta[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const cur = ordered[i];
    let startSec = Math.min(totalDurationSec - 0.15, Math.max(0, cur.startSec));
    let endSec = Math.min(totalDurationSec, Math.max(startSec + 0.15, cur.endSec));

    if (i > 0) {
      const prev = result[i - 1];
      if (startSec < prev.endSec) {
        // Resolve minor border overlap cleanly at midpoint
        const mid = (prev.endSec + startSec) / 2;
        prev.endSec = Number(Math.max(prev.startSec + 0.15, mid).toFixed(2));
        startSec = prev.endSec;
        endSec = Math.max(startSec + 0.15, endSec);
      }
    }

    // Snap cue edge out of long PCM silence gaps (> 0.20s) when a pause edge sits within 0.18s
    for (const pause of analysis.pauses) {
      if (pause.durationSec < 0.2) continue;
      if (Math.abs(startSec - pause.endSec) <= 0.18 && startSec < pause.endSec) {
        if (i === 0 || pause.endSec >= result[i - 1].endSec) {
          startSec = pause.endSec;
        }
      }
      if (Math.abs(endSec - pause.startSec) <= 0.18 && endSec > pause.startSec && pause.startSec > startSec + 0.2) {
        endSec = pause.startSec;
      }
    }

    result.push({
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(Math.max(startSec + 0.15, endSec).toFixed(2)),
      text: cur.text,
      slideIdx: cur.slideIdx,
      sentenceIdx: cur.sentenceIdx,
    });
  }

  return result;
}

async function requestGeminiAudioCueTimings(
  wavPath: string,
  cuePlan: PlannedCueItem[],
  durationSec: number
): Promise<Array<{ index: number; startSec: number; endSec: number }> | null> {
  if (!process.env.GEMINI_API_KEY) return null;

  const stat = await fs.stat(wavPath);
  if (stat.size > 15 * 1024 * 1024) return null;

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const wavBase64 = (await fs.readFile(wavPath)).toString('base64');
  const prompt = `Listen carefully to this ${durationSec.toFixed(2)}s narration audio and return exact monotonic timestamps (startSec, endSec in decimal seconds) matching when each ordered subtitle cue is spoken. Ensure no cue drifts early or late relative to the spoken words and leave breath pauses between sentences.\n\nCues:\n${cuePlan
    .map((c) => `${c.index}: ${c.text}`)
    .join('\n')}`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      cues: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            index: { type: Type.INTEGER },
            startSec: { type: Type.NUMBER },
            endSec: { type: Type.NUMBER },
          },
          required: ['index', 'startSec', 'endSec'],
        },
      },
    },
    required: ['cues'],
  };

  for (const model of ALIGN_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'audio/wav', data: wavBase64 } },
              { text: prompt },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: schema,
        },
      });
      const text = response.text?.trim();
      if (!text) continue;
      const parsed = JSON.parse(text) as {
        cues?: Array<{ index: number; startSec: number; endSec: number }>;
      };
      if (Array.isArray(parsed.cues) && parsed.cues.length === cuePlan.length) {
        return parsed.cues;
      }
    } catch {
      // Try next fallback model or fall through to PCM acoustic alignment
    }
  }

  return null;
}

export async function buildMasterAudioTimeline(options: {
  script: GeneratedScript;
  wavPath: string;
  audioDurationSec: number;
  wordsPerCue?: number;
}): Promise<MasterAudioTimeline> {
  const analysis = await analyzeWavSpeech(options.wavPath, options.audioDurationSec);
  const actualDuration = analysis.durationSec > 0.5 ? analysis.durationSec : options.audioDurationSec;
  const wordsPerCue = Math.max(2, Math.min(6, Math.round(options.wordsPerCue ?? 4)));
  const cuePlan = buildCanonicalCuePlan(options.script, actualDuration, wordsPerCue);

  try {
    const rawAligned = await requestGeminiAudioCueTimings(
      options.wavPath,
      cuePlan.cues,
      actualDuration
    );
    if (rawAligned) {
      const validated = validateAndRefineAlignedCues(
        rawAligned,
        cuePlan.cues,
        actualDuration,
        analysis
      );
      if (validated) {
        await logEvent(
          'info',
          'video',
          `Aligned ${validated.length} subtitle cues via Gemini audio + PCM pause anchoring`
        );
        return {
          method: 'gemini_audio_pcm',
          durationSec: actualDuration,
          analysis,
          cues: validated,
          cuePlan,
        };
      }
    }
  } catch {
    // Fall back gracefully to PCM RMS acoustic alignment
  }

  // Fallback Tier-0: Fixed active-speech + soft PCM pause alignment
  const slides = buildTimedSlides(options.script, actualDuration, analysis.speechIntervals);
  const baseCues = buildSubtitleCues(slides, 4, analysis.speechIntervals);

  // Reconcile metadata lengths if chunk counts matched cuePlan, else map by slide bounds
  const cues: AlignedCueWithMeta[] = baseCues.map((c, idx) => {
    const matchedPlan = cuePlan.cues.length === baseCues.length ? cuePlan.cues[idx] : undefined;
    const ownerSlideIdx =
      matchedPlan?.slideIdx ??
      Math.max(
        0,
        slides.findIndex((s) => c.startSec >= s.startSec - 0.05 && c.startSec < s.endSec)
      );
    return {
      ...c,
      slideIdx: ownerSlideIdx >= 0 ? ownerSlideIdx : 0,
      sentenceIdx: matchedPlan?.sentenceIdx ?? idx,
    };
  });

  await logEvent(
    'info',
    'video',
    `Aligned ${cues.length} subtitle cues using PCM RMS speech energy (${analysis.speechIntervals.length} intervals)`
  );

  return {
    method: 'pcm_rms_model',
    durationSec: actualDuration,
    analysis,
    cues,
    cuePlan,
  };
}

export function buildVariantSlidesAndCues(
  timeline: MasterAudioTimeline,
  mode: 'landscape' | 'shorts',
  effectiveDurationSec: number,
  tempoFactor: number,
  maxPairedWords?: number
): { slides: TimedSlide[]; cues: SubtitleCue[] } {
  const scaledMicroCues: AlignedCueWithMeta[] = timeline.cues.map((c) => {
    const startSec = Number(Math.max(0, c.startSec / tempoFactor).toFixed(2));
    const endSec = Number(Math.min(effectiveDurationSec, Math.max(startSec + 0.15, c.endSec / tempoFactor)).toFixed(2));
    return {
      ...c,
      startSec,
      endSec,
    };
  });

  // For landscape (or wider cue pace), pair adjacent micro-cues within the same sentence when gap < 0.18s
  const pairLimit = Math.max(2, Math.min(7, Math.round(maxPairedWords ?? (mode === 'landscape' ? 6 : 3))));
  let outputCues: AlignedCueWithMeta[];
  if (mode === 'landscape' || pairLimit >= 4) {
    outputCues = [];
    for (const cue of scaledMicroCues) {
      const prev = outputCues[outputCues.length - 1];
      const prevWords = prev ? prev.text.split(/\s+/).filter(Boolean).length : 0;
      const curWords = cue.text.split(/\s+/).filter(Boolean).length;
      if (
        prev &&
        prev.slideIdx === cue.slideIdx &&
        prev.sentenceIdx === cue.sentenceIdx &&
        cue.startSec - prev.endSec < 0.18 &&
        prevWords + curWords <= pairLimit
      ) {
        prev.text = `${prev.text} ${cue.text}`.trim();
        prev.endSec = cue.endSec;
      } else {
        outputCues.push({ ...cue });
      }
    }
  } else {
    outputCues = scaledMicroCues;
  }

  // Fallback check if scaled intervals needed
  const scaledSpeech = scaleSpeechIntervals(
    timeline.analysis.speechIntervals,
    tempoFactor,
    effectiveDurationSec
  );
  if (outputCues.length === 0) {
    const slides = buildTimedSlides(
      {
        title: timeline.cuePlan.groups[0]?.seg.heading ?? 'Video',
        titleVariantB: '',
        description: '',
        tags: [],
        format: 'news_roundup',
        topicKey: '',
        hook: '',
        segments: timeline.cuePlan.groups.map((g) => g.seg),
        outro: '',
        fullNarration: '',
      },
      effectiveDurationSec,
      scaledSpeech
    );
    return {
      slides,
      cues: buildSubtitleCues(slides, mode === 'shorts' ? 4 : 6, scaledSpeech),
    };
  }

  const slides = buildSlidesFromAlignedCues(
    timeline.cuePlan.groups,
    outputCues.map((c) => c.slideIdx),
    outputCues,
    effectiveDurationSec
  );

  return {
    slides,
    cues: outputCues.map(({ startSec, endSec, text }) => ({ startSec, endSec, text })),
  };
}
