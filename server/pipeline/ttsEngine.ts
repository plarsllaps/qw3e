import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GoogleGenAI } from '@google/genai';
import type { GeminiVoiceName, TtsProvider } from '../../shared/types';
import { logEvent } from './storage';

const execFileAsync = promisify(execFile);

// speechMetadata and speechConfig require v1beta on @google/genai >= 3.0 / 2.32
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export async function probeAudioDurationSec(filePath: string): Promise<number> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]);
  const parsed = Number.parseFloat(stdout.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Unable to determine audio duration from ${filePath}`);
  }
  return Number(parsed.toFixed(2));
}

function sanitizeForFlite(text: string): string {
  return text
    .replace(/[\r\n]+/g, ' ')
    .replace(/['"`\\]/g, '')
    .replace(/[:;]/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

async function synthesizeWithGemini(
  text: string,
  voiceName: GeminiVoiceName,
  outWavPath: string
): Promise<void> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not set for Gemini TTS.');
  }

  const response = await ttsAi.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text,
            speechMetadata: {
              style: 'Crisp, upbeat, articulate tech news presenter',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('Gemini TTS returned no inline audio data.');
  }

  const wavBuffer = Buffer.from(base64Audio, 'base64');
  await fs.writeFile(outWavPath, wavBuffer);
}

async function synthesizeWithFlite(text: string, outWavPath: string): Promise<void> {
  const safeText = sanitizeForFlite(text);
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'lavfi',
    '-i', `flite=text='${safeText}':voice=slt`,
    '-ar', '24000',
    '-ac', '1',
    outWavPath,
  ]);
}

export async function synthesizeVoiceover(options: {
  text: string;
  provider: TtsProvider;
  voice: GeminiVoiceName;
  outputDir: string;
}): Promise<{ wavPath: string; durationSec: number; actualProvider: TtsProvider }> {
  await fs.mkdir(options.outputDir, { recursive: true });
  const wavPath = path.join(options.outputDir, 'voiceover.wav');

  await logEvent('info', 'tts', `Synthesizing voiceover using ${options.provider} (${options.voice})`);

  let actualProvider = options.provider;
  if (options.provider === 'gemini') {
    try {
      await synthesizeWithGemini(options.text, options.voice, wavPath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await logEvent('warn', 'tts', 'Gemini TTS failed, falling back to local FFmpeg libflite TTS', msg);
      actualProvider = 'flite';
      await synthesizeWithFlite(options.text, wavPath);
    }
  } else {
    await synthesizeWithFlite(options.text, wavPath);
  }

  const durationSec = await probeAudioDurationSec(wavPath);
  await logEvent('info', 'tts', `Voiceover synthesized (${durationSec}s, engine: ${actualProvider})`);

  return { wavPath, durationSec, actualProvider };
}
