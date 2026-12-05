import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GeneratedScript, StrategyGenome, TopicItem, VideoResolution } from '../../shared/types';
import { DEFAULT_STRATEGY_GENOME, VISUAL_THEME_PALETTES } from '../optimizer/selfOptimizeLogic';
import {
  buildMasterAudioTimeline,
  buildVariantSlidesAndCues,
  type MasterAudioTimeline,
} from './audioAligner';
import { generateAssSubtitles, generateSlideSvg } from './captions';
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

function buildAtempoFilterChain(factor: number): string {
  if (factor <= 1.001) return '[2:a]acopy[aud];';
  const filters: string[] = [];
  let remaining = factor;
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  filters.push(`atempo=${remaining.toFixed(4)}`);
  return `[2:a]${filters.join(',')}[aud];`;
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
  timeline: MasterAudioTimeline;
  outputDir: string;
  stockClipPath: string | null;
  genome: StrategyGenome;
}): Promise<string> {
  const { width, height } = getDimensions(options.mode, options.resolution);
  const workDir = path.join(options.outputDir, `tmp_${options.mode}`);
  await fs.mkdir(workDir, { recursive: true });

  const palette = VISUAL_THEME_PALETTES[options.genome.visualTheme] ?? VISUAL_THEME_PALETTES.midnight_blue;
  const actualDurationSec = options.timeline.durationSec;
  const targetCap = Math.max(38, Math.min(58.5, options.genome.shortsTargetDurationSec || 58));
  // Ensure Shorts stay strictly <= targetCap (and always <= 58.5s) while keeping audio tempo locked 1:1 to caption timestamps
  const needsTempoTrim = options.mode === 'shorts' && actualDurationSec > targetCap;
  const effectiveDuration = needsTempoTrim ? Math.min(58, targetCap) : actualDurationSec;
  const tempoFactor = needsTempoTrim ? actualDurationSec / effectiveDuration : 1.0;

  const { slides, cues } = buildVariantSlidesAndCues(
    options.timeline,
    options.mode,
    effectiveDuration,
    tempoFactor,
    options.mode === 'landscape'
      ? options.genome.wordsPerCueLandscape
      : options.genome.wordsPerCueShorts
  );
  const assText = generateAssSubtitles(cues, width, height, options.mode, {
    captionSizeScale: options.genome.captionSizeScale,
    visualTheme: options.genome.visualTheme,
  });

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
      true,
      {
        visualTheme: options.genome.visualTheme,
        codeCardMaxLines: options.genome.codeCardMaxLines,
      }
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
    args.push('-f', 'lavfi', '-i', `color=c=${palette.bgStart}:s=${width}x${height}:r=30:d=${effectiveDuration.toFixed(2)}`);
  }

  args.push('-f', 'concat', '-safe', '0', '-i', concatPath);
  args.push('-i', options.wavPath);

  const audioChain = buildAtempoFilterChain(tempoFactor);

  const bgFilter = options.stockClipPath
    ? `[0:v]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},eq=brightness=-0.38:saturation=0.45,fps=30[bg];`
    : `[0:v]setpts=PTS-STARTPTS,drawgrid=w=64:h=64:t=1:c=${palette.gridColor}[bg];`;

  const filterComplex = options.genome.showWaveform
    ? [
        audioChain,
        `[aud]asplit=2[aud_out][aud_wave];`,
        bgFilter,
        `[aud_wave]showwaves=s=${width}x${waveHeight}:mode=cline:colors=${palette.waveformHex}:rate=30,colorkey=0x000000:0.12:0.25[waves];`,
        `[bg][1:v]overlay=0:0:shortest=1[with_slides];`,
        `[with_waves_pre]null` // placeholder never emitted
      ].slice(0, 5).concat([
        `[with_slides][waves]overlay=0:${waveY}:shortest=1[with_waves];`,
        `[with_waves]ass='${escapedAss}'[vout]`,
      ]).join('')
    : [
        audioChain,
        `[aud]acopy[aud_out];`,
        bgFilter,
        `[bg][1:v]overlay=0:0:shortest=1[with_slides];`,
        `[with_slides]ass='${escapedAss}'[vout]`,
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
  genome?: StrategyGenome;
}): Promise<{
  landscapePath: string;
  shortsPath: string;
  stockMediaUsed: string;
}> {
  const genome = options.genome ?? DEFAULT_STRATEGY_GENOME;
  const palette = VISUAL_THEME_PALETTES[genome.visualTheme] ?? VISUAL_THEME_PALETTES.midnight_blue;
  await fs.mkdir(options.outputDir, { recursive: true });
  await logEvent(
    'info',
    'video',
    `Rendering dual-format (${options.resolution}, theme: ${palette.label}) 16:9 + 9:16 Shorts MP4s for "${options.script.title}"`
  );

  const [stockClip, timeline] = await Promise.all([
    fetchStockBrollClip(options.topic.tags[0] || options.topic.title),
    buildMasterAudioTimeline({
      script: options.script,
      wavPath: options.wavPath,
      audioDurationSec: options.audioDurationSec,
      wordsPerCue: genome.wordsPerCueShorts,
    }),
  ]);
  const stockMediaUsed = stockClip
    ? stockClip.attribution
    : `FFmpeg ${palette.label} Grid${genome.showWaveform ? ' + Waveform' : ''}`;

  try {
    const [landscapePath, shortsPath] = await Promise.all([
      renderSingleVariant({
        mode: 'landscape',
        resolution: options.resolution,
        script: options.script,
        topic: options.topic,
        wavPath: options.wavPath,
        timeline,
        outputDir: options.outputDir,
        stockClipPath: stockClip?.path ?? null,
        genome,
      }),
      renderSingleVariant({
        mode: 'shorts',
        resolution: options.resolution,
        script: options.script,
        topic: options.topic,
        wavPath: options.wavPath,
        timeline,
        outputDir: options.outputDir,
        stockClipPath: stockClip?.path ?? null,
        genome,
      }),
    ]);

    await logEvent('info', 'video', `Rendered landscape.mp4 and shorts.mp4 (${stockMediaUsed}, align: ${timeline.method})`);
    return { landscapePath, shortsPath, stockMediaUsed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'video', 'FFmpeg dual-format video render failed', msg);
    throw new Error(`Video rendering failed: ${msg}`);
  }
}
