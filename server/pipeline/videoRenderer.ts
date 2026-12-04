import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GeneratedScript, TopicItem, VideoResolution } from '../../shared/types';
import {
  buildSubtitleCues,
  buildTimedSlides,
  generateAssSubtitles,
  generateSlideSvg,
  parseSpeechIntervalsFromSilenceDetect,
  scaleSpeechIntervals,
  type SpeechInterval,
} from './captions';
import { fetchStockBrollClip } from './stockMedia';
import { logEvent } from './storage';

const execFileAsync = promisify(execFile);

function getDimensions(mode: 'landscape' | 'shorts', resolution: VideoResolution): { width: number; height: number } {
  if (resolution === '1080p') {
    return mode === 'landscape' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
  }
  return mode === 'landscape' ? { width: 1280, height: 720 } : { width: 720, height: 1280 };
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

async function detectSpeechIntervals(
  wavPath: string,
  audioDurationSec: number
): Promise<SpeechInterval[] | undefined> {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', wavPath, '-af', 'silencedetect=noise=-32dB:d=0.18', '-f', 'null', '-'],
      { maxBuffer: 1024 * 1024 * 4 }
    );
    const intervals = parseSpeechIntervalsFromSilenceDetect(stderr, audioDurationSec);
    return intervals.length >= 2 ? intervals : undefined;
  } catch {
    return undefined;
  }
}

async function renderSvgToPng(svgContent: string, svgPath: string, pngPath: string): Promise<void> {
  await fs.writeFile(svgPath, svgContent, 'utf8');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'svg_pipe',
    '-i', svgPath,
    '-frames:v', '1',
    pngPath,
  ]);
}

async function renderSingleVariant(options: {
  mode: 'landscape' | 'shorts';
  resolution: VideoResolution;
  script: GeneratedScript;
  topic: TopicItem;
  wavPath: string;
  audioDurationSec: number;
  speechIntervals?: SpeechInterval[];
  outputDir: string;
  stockClipPath: string | null;
}): Promise<string> {
  const { width, height } = getDimensions(options.mode, options.resolution);
  const workDir = path.join(options.outputDir, `tmp_${options.mode}`);
  await fs.mkdir(workDir, { recursive: true });

  // Ensure Shorts stay strictly <= 59s if narration ran slightly long
  const needsTempoTrim = options.mode === 'shorts' && options.audioDurationSec > 58.5;
  const effectiveDuration = needsTempoTrim ? 58.0 : options.audioDurationSec;
  const tempoFactor = needsTempoTrim ? Math.min(1.35, options.audioDurationSec / 58.0) : 1.0;

  const alignedIntervals = options.speechIntervals
    ? scaleSpeechIntervals(options.speechIntervals, tempoFactor, effectiveDuration)
    : undefined;

  const slides = buildTimedSlides(options.script, effectiveDuration, alignedIntervals);
  const cues = buildSubtitleCues(slides, options.mode === 'shorts' ? 4 : 6, alignedIntervals);
  const assText = generateAssSubtitles(cues, width, height, options.mode);

  const assPath = path.join(workDir, 'subtitles.ass');
  await fs.writeFile(assPath, assText, 'utf8');

  const pngFiles: { pngPath: string; durationSec: number }[] = [];
  for (const slide of slides) {
    const svg = generateSlideSvg(
      slide,
      {
        videoTitle: options.script.title,
        format: options.script.format,
        sourceLabel: options.topic.sourceLabel,
      },
      width,
      height,
      options.mode,
      true
    );
    const svgPath = path.join(workDir, `${slide.id}.svg`);
    const pngPath = path.join(workDir, `${slide.id}.png`);
    await renderSvgToPng(svg, svgPath, pngPath);
    pngFiles.push({ pngPath, durationSec: slide.durationSec });
  }

  // Concat demuxer file for slide PNG sequence
  const concatLines: string[] = [];
  for (const item of pngFiles) {
    concatLines.push(`file '${item.pngPath.replace(/'/g, "'\\''")}'`);
    concatLines.push(`duration ${item.durationSec.toFixed(2)}`);
  }
  const lastPng = pngFiles[pngFiles.length - 1];
  concatLines.push(`file '${lastPng.pngPath.replace(/'/g, "'\\''")}'`);

  const concatPath = path.join(workDir, 'slides.txt');
  await fs.writeFile(concatPath, concatLines.join('\n'), 'utf8');

  const outputMp4 = path.join(
    options.outputDir,
    options.mode === 'landscape' ? 'landscape.mp4' : 'shorts.mp4'
  );

  const waveHeight = Math.round(height * 0.06);
  const waveY = options.mode === 'shorts' ? Math.round(height * 0.72) : Math.round(height * 0.805);
  const escapedAss = escapeFilterPath(assPath);

  const args: string[] = ['-y'];

  if (options.stockClipPath) {
    args.push('-stream_loop', '-1', '-i', options.stockClipPath);
  } else {
    args.push('-f', 'lavfi', '-i', `color=c=#090D16:s=${width}x${height}:r=30:d=${effectiveDuration.toFixed(2)}`);
  }

  args.push('-f', 'concat', '-safe', '0', '-i', concatPath);
  args.push('-i', options.wavPath);

  const audioChain = needsTempoTrim
    ? `[2:a]atempo=${tempoFactor.toFixed(3)}[aud];`
    : `[2:a]acopy[aud];`;

  const bgFilter = options.stockClipPath
    ? `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},eq=brightness=-0.38:saturation=0.45,fps=30[bg];`
    : `[0:v]drawgrid=w=64:h=64:t=1:c=#1E293B@0.45[bg];`;

  const filterComplex = [
    audioChain,
    `[aud]asplit=2[aud_out][aud_wave];`,
    bgFilter,
    `[aud_wave]showwaves=s=${width}x${waveHeight}:mode=cline:colors=0x3B82F6:rate=30,colorkey=0x000000:0.12:0.25[waves];`,
    `[bg][1:v]overlay=0:0:shortest=1[with_slides];`,
    `[with_slides][waves]overlay=0:${waveY}:shortest=1[with_waves];`,
    `[with_waves]ass='${escapedAss}'[vout]`,
  ].join('');

  args.push(
    '-filter_complex', filterComplex,
    '-map', '[vout]',
    '-map', '[aud_out]',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '22',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-t', effectiveDuration.toFixed(2),
    '-movflags', '+faststart',
    outputMp4
  );

  await execFileAsync('ffmpeg', args, { maxBuffer: 1024 * 1024 * 8 });

  // Clean up temporary PNG/SVG workspace
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);

  return outputMp4;
}

export async function renderDualFormatVideos(options: {
  script: GeneratedScript;
  topic: TopicItem;
  wavPath: string;
  audioDurationSec: number;
  resolution: VideoResolution;
  outputDir: string;
}): Promise<{
  landscapePath: string;
  shortsPath: string;
  stockMediaUsed: string;
}> {
  await fs.mkdir(options.outputDir, { recursive: true });
  await logEvent(
    'info',
    'video',
    `Rendering dual-format (${options.resolution}) 16:9 + 9:16 Shorts MP4s for "${options.script.title}"`
  );

  const [stockClip, speechIntervals] = await Promise.all([
    fetchStockBrollClip(options.topic.tags[0] || options.topic.title),
    detectSpeechIntervals(options.wavPath, options.audioDurationSec),
  ]);
  const stockMediaUsed = stockClip ? stockClip.attribution : 'FFmpeg Procedural Grid + Audio Waveform';

  if (speechIntervals) {
    await logEvent(
      'info',
      'video',
      `Detected ${speechIntervals.length} acoustic speech segments for tight subtitle synchronization`
    );
  }

  try {
    const [landscapePath, shortsPath] = await Promise.all([
      renderSingleVariant({
        mode: 'landscape',
        resolution: options.resolution,
        script: options.script,
        topic: options.topic,
        wavPath: options.wavPath,
        audioDurationSec: options.audioDurationSec,
        speechIntervals,
        outputDir: options.outputDir,
        stockClipPath: stockClip?.path ?? null,
      }),
      renderSingleVariant({
        mode: 'shorts',
        resolution: options.resolution,
        script: options.script,
        topic: options.topic,
        wavPath: options.wavPath,
        audioDurationSec: options.audioDurationSec,
        speechIntervals,
        outputDir: options.outputDir,
        stockClipPath: stockClip?.path ?? null,
      }),
    ]);

    await logEvent('info', 'video', `Rendered landscape.mp4 and shorts.mp4 (${stockMediaUsed})`);
    return { landscapePath, shortsPath, stockMediaUsed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'video', 'FFmpeg dual-format video render failed', msg);
    throw new Error(`Video rendering failed: ${msg}`);
  }
}
