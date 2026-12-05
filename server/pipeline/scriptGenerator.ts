import { GoogleGenAI, Type } from '@google/genai';
import type { GeneratedScript, StrategyGenome, TopicItem, VideoFormat } from '../../shared/types';
import { DEFAULT_STRATEGY_GENOME } from '../optimizer/selfOptimizeLogic';
import { logEvent } from './storage';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const FORMAT_INSTRUCTIONS: Record<VideoFormat, string> = {
  news_roundup:
    'Format: "News Roundup" — energetic developer news brief summarizing the headline, key technical shift, and why engineers care today.',
  whats_new_in:
    'Format: "What\'s New in X" — focused release breakdown highlighting the standout new API/feature with a crisp before-and-after or usage code snippet.',
  quick_tip:
    'Format: "Quick Tip" — practical developer tip derived from this topic with an immediately usable code snippet and gotcha to avoid.',
};

const SCRIPT_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      return parsed.error.code
        ? `Gemini API (${parsed.error.code}): ${parsed.error.message}`
        : parsed.error.message;
    }
  } catch {
    // raw string is not JSON
  }
  return raw;
}

async function generateWithModelFallback(
  prompt: string,
  systemInstruction: string,
  responseSchema: object
) {
  let lastErr: unknown;
  for (const model of SCRIPT_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
          },
        });
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
        if (!isTransient) throw err;
        await logEvent('warn', 'script', `Transient capacity/rate error on ${model} (attempt ${attempt + 1})`, msg);
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

export async function generateVideoScript(
  topic: TopicItem,
  format: VideoFormat,
  relatedTopics: TopicItem[] = [],
  genome: StrategyGenome = DEFAULT_STRATEGY_GENOME
): Promise<GeneratedScript> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }

  const secondaryContext =
    format === 'news_roundup' && relatedTopics.length > 0
      ? `\nAdditional trending dev items you can briefly weave into the roundup if helpful:\n${relatedTopics
          .slice(0, 2)
          .map((t) => `- ${t.title} (${t.sourceLabel})`)
          .join('\n')}`
      : '';

  const wordMin = genome.targetWordCountMin;
  const wordMax = genome.targetWordCountMax;
  const segCount = Math.max(2, Math.min(4, genome.segmentCount));
  const targetDuration = genome.shortsTargetDurationSec;

  const prompt = `Create a tight, engaging programming short-video script (must be ${wordMin}–${wordMax} spoken words total so the final video stays strictly under ${targetDuration} seconds for YouTube Shorts compatibility).

Primary Topic:
Title: ${topic.title}
Source: ${topic.sourceLabel}
URL: ${topic.url}
Summary: ${topic.summary}
${secondaryContext}

${FORMAT_INSTRUCTIONS[format]}

Self-Tuned Strategy Directives:
1. Hook: ${genome.hookStyleDirective}
2. Segments: ${segCount} concise segments. Each segment MUST include a clean, accurate, short codeSnippet (4–8 lines, <= 52 chars per line) relevant to the topic, plus codeLanguage, highlightLine (1-indexed line number), visualCue (e.g. "terminal benchmark", "API diff"), and 20–35 words of spoken narration.
3. Title & Title Variant B (<= 65 characters each, honest technical framing):
   - Primary Title (Variant A): ${genome.titleStyleA}
   - Alternative Title (Variant B): ${genome.titleStyleB}
4. fullNarration: The exact cohesive spoken script combining hook + all segment narrations + outro, written cleanly for text-to-speech (no markdown symbols, no URLs read aloud, natural punctuation).`;

  await logEvent('info', 'script', `Generating ${format} script with Gemini for "${topic.title}"`);

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING, description: 'Primary YouTube title (<= 65 chars)' },
      titleVariantB: { type: Type.STRING, description: 'A/B test alternative title (<= 65 chars)' },
      description: { type: Type.STRING, description: 'YouTube description with source credit' },
      tags: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '5 to 7 relevant programming tags',
      },
      hook: { type: Type.STRING, description: 'Opening 3-second hook sentence' },
      segments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            index: { type: Type.INTEGER },
            heading: { type: Type.STRING, description: 'Short 3-5 word slide heading' },
            narration: { type: Type.STRING, description: 'Spoken narration for this segment' },
            visualCue: { type: Type.STRING, description: 'Short visual/B-roll context label' },
            codeSnippet: { type: Type.STRING, description: '4 to 8 lines of clean code <= 52 chars wide' },
            codeLanguage: { type: Type.STRING, description: 'Language identifier e.g. typescript, rust, bash' },
            highlightLine: { type: Type.INTEGER, description: '1-based line number to highlight' },
            durationHintSec: { type: Type.INTEGER, description: 'Estimated duration in seconds' },
          },
          required: [
            'index',
            'heading',
            'narration',
            'visualCue',
            'codeSnippet',
            'codeLanguage',
            'highlightLine',
            'durationHintSec',
          ],
        },
      },
      outro: { type: Type.STRING, description: 'Closing 1-sentence CTA' },
      fullNarration: { type: Type.STRING, description: 'Complete TTS-ready spoken script' },
    },
    required: [
      'title',
      'titleVariantB',
      'description',
      'tags',
      'hook',
      'segments',
      'outro',
      'fullNarration',
    ],
  };

  try {
    const systemInstruction = `You are a senior software engineer and technical video producer writing concise, accurate scripts for short programming videos and YouTube Shorts. Never invent fake benchmarks or hallucinate APIs not grounded in the topic. ${genome.systemInstructionAddendum}`;
    const response = await generateWithModelFallback(
      prompt,
      systemInstruction,
      responseSchema
    );

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty script response.');
    }

    const parsed = JSON.parse(rawText) as Omit<GeneratedScript, 'format' | 'topicKey'>;
    const script: GeneratedScript = {
      ...parsed,
      format,
      topicKey: topic.topicKey,
      segments: (parsed.segments ?? []).slice(0, 4).map((seg, i) => ({
        ...seg,
        index: i + 1,
        highlightLine: Math.max(1, seg.highlightLine || 1),
        durationHintSec: Math.max(6, seg.durationHintSec || 12),
      })),
    };

    await logEvent('info', 'script', `Script generated: "${script.title}" (${script.segments.length} segments)`);
    return script;
  } catch (err) {
    const msg = formatGeminiError(err);
    await logEvent('error', 'script', `Script generation failed for "${topic.title}"`, msg);
    throw new Error(`Script generation failed: ${msg}`);
  }
}
