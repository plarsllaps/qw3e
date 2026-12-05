import type {
  GeminiVoiceName,
  SelfOptimizeGuardrails,
  SelfOptimizationStatePayload,
  SourceOrigin,
  StrategyChangeDiff,
  StrategyGenome,
  TopicItem,
  VideoFormat,
  VisualThemeId,
} from '../../shared/types';
import { FORMAT_ROTATION_ORDER, getNextFormat } from '../pipeline/dedup';

export interface VisualThemePalette {
  id: VisualThemeId;
  label: string;
  bgStart: string;
  bgEnd: string;
  gridColor: string;
  accentHex: string;
  accentSoftHex: string;
  waveformHex: string;
  cardBg: string;
  cardHeaderBg: string;
  cardBorder: string;
  highlightFill: string;
  highlightLineNo: string;
  captionOutlineHex: string;
}

export const VISUAL_THEME_PALETTES: Record<VisualThemeId, VisualThemePalette> = {
  midnight_blue: {
    id: 'midnight_blue',
    label: 'Midnight Blue',
    bgStart: '#090D16',
    bgEnd: '#111827',
    gridColor: '#1E293B@0.45',
    accentHex: '#3B82F6',
    accentSoftHex: '#60A5FA',
    waveformHex: '0x3B82F6',
    cardBg: '#0F172A',
    cardHeaderBg: '#1E293B',
    cardBorder: '#1E293B',
    highlightFill: '#2563EB',
    highlightLineNo: '#93C5FD',
    captionOutlineHex: '&H00090D16',
  },
  emerald_terminal: {
    id: 'emerald_terminal',
    label: 'Emerald Terminal',
    bgStart: '#07110D',
    bgEnd: '#0D1B16',
    gridColor: '#134E4A@0.40',
    accentHex: '#10B981',
    accentSoftHex: '#34D399',
    waveformHex: '0x10B981',
    cardBg: '#0A1612',
    cardHeaderBg: '#112921',
    cardBorder: '#164E3F',
    highlightFill: '#059669',
    highlightLineNo: '#6EE7B7',
    captionOutlineHex: '&H0007110D',
  },
  amber_forge: {
    id: 'amber_forge',
    label: 'Amber Forge',
    bgStart: '#120E08',
    bgEnd: '#1C160E',
    gridColor: '#451A03@0.40',
    accentHex: '#F59E0B',
    accentSoftHex: '#FBBF24',
    waveformHex: '0xF59E0B',
    cardBg: '#16110B',
    cardHeaderBg: '#291F14',
    cardBorder: '#452E15',
    highlightFill: '#D97706',
    highlightLineNo: '#FCD34D',
    captionOutlineHex: '&H00080E12',
  },
  crimson_pulse: {
    id: 'crimson_pulse',
    label: 'Crimson Pulse',
    bgStart: '#120A0D',
    bgEnd: '#1C1016',
    gridColor: '#4C0519@0.38',
    accentHex: '#F43F5E',
    accentSoftHex: '#FB7185',
    waveformHex: '0xF43F5E',
    cardBg: '#160C11',
    cardHeaderBg: '#2A141E',
    cardBorder: '#4C1D2D',
    highlightFill: '#E11D48',
    highlightLineNo: '#FDA4AF',
    captionOutlineHex: '&H000D0A12',
  },
  high_contrast_slate: {
    id: 'high_contrast_slate',
    label: 'High-Contrast Slate',
    bgStart: '#05070B',
    bgEnd: '#0F172A',
    gridColor: '#334155@0.35',
    accentHex: '#38BDF8',
    accentSoftHex: '#7DD3FC',
    waveformHex: '0x38BDF8',
    cardBg: '#0B1120',
    cardHeaderBg: '#1E293B',
    cardBorder: '#334155',
    highlightFill: '#0284C7',
    highlightLineNo: '#BAE6FD',
    captionOutlineHex: '&H0005070B',
  },
};

export const VALID_VISUAL_THEMES = Object.keys(VISUAL_THEME_PALETTES) as VisualThemeId[];
export const VALID_VOICES: readonly GeminiVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

export const DEFAULT_STRATEGY_GENOME: StrategyGenome = {
  targetWordCountMin: 105,
  targetWordCountMax: 135,
  segmentCount: 3,
  hookStyleDirective:
    'Open with 1 punchy sentence (<= 12 words) highlighting why developers should care right now.',
  systemInstructionAddendum:
    'Prioritize concrete technical specificity, real API names, and conversational speaking rhythm.',
  titleStyleA: 'Clear, direct developer release or takeaway title (<= 65 chars).',
  titleStyleB: 'Outcome-oriented or curiosity-gap developer title without clickbait lies (<= 65 chars).',
  preferredVoice: 'Kore',
  shortsTargetDurationSec: 58,
  visualTheme: 'midnight_blue',
  captionSizeScale: 1.0,
  wordsPerCueShorts: 3,
  wordsPerCueLandscape: 5,
  showWaveform: true,
  codeCardMaxLines: 10,
  formatWeights: {
    news_roundup: 1.0,
    whats_new_in: 1.0,
    quick_tip: 1.0,
  },
  sourceWeights: {
    github_release: 1.0,
    hacker_news: 1.0,
    dev_blog_rss: 1.0,
  },
  keywordBoosts: [],
  keywordPenalties: [],
  hnMinScore: 60,
  preferredAbTitleStrategy: 'alternate',
  uploadLandscape: true,
  uploadShorts: true,
};

export const DEFAULT_GUARDRAILS: SelfOptimizeGuardrails = {
  autoOptimizeEnabled: true,
  autoEveryNRuns: 3,
  minHoursBetweenAutoEdits: 6,
  allowScriptEdits: true,
  allowVisualEdits: true,
  allowTopicEdits: true,
  allowVoiceEdits: true,
  allowScheduleEdits: true,
  allowYouTubeEdits: true,
};

export function cloneGenome(genome: StrategyGenome): StrategyGenome {
  return {
    ...genome,
    formatWeights: { ...genome.formatWeights },
    sourceWeights: { ...genome.sourceWeights },
    keywordBoosts: [...genome.keywordBoosts],
    keywordPenalties: [...genome.keywordPenalties],
  };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sanitizeStringList(list: unknown, maxItems = 12): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().toLowerCase().slice(0, 32);
    if (clean.length < 2 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeDirective(value: unknown, fallback: string, maxLen = 260): string {
  if (typeof value !== 'string') return fallback;
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length < 10) return fallback;
  return clean.slice(0, maxLen);
}

export interface OptimizationMutationItem {
  field: string;
  value: string;
}

function parseBool(raw: string): boolean | undefined {
  const s = raw.trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  return undefined;
}

function parseNum(raw: string): number | undefined {
  const n = Number(raw.trim().replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function parseStrList(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v));
      }
    } catch {
      // fall through to comma split
    }
  }
  return trimmed
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseMutationsToPatch(mutations: OptimizationMutationItem[]): {
  proposedGenome: GenomePatchCandidate;
  proposedSchedule: { slot1Time?: string; slot2Time?: string };
} {
  const proposedGenome: GenomePatchCandidate = {};
  const proposedSchedule: { slot1Time?: string; slot2Time?: string } = {};

  for (const item of mutations) {
    const field = String(item.field ?? '').trim();
    const rawVal = String(item.value ?? '').trim();
    if (!field || !rawVal) continue;

    switch (field) {
      case 'targetWordCountMin':
        proposedGenome.targetWordCountMin = parseNum(rawVal);
        break;
      case 'targetWordCountMax':
        proposedGenome.targetWordCountMax = parseNum(rawVal);
        break;
      case 'segmentCount':
        proposedGenome.segmentCount = parseNum(rawVal);
        break;
      case 'hookStyleDirective':
        proposedGenome.hookStyleDirective = rawVal;
        break;
      case 'systemInstructionAddendum':
        proposedGenome.systemInstructionAddendum = rawVal;
        break;
      case 'titleStyleA':
        proposedGenome.titleStyleA = rawVal;
        break;
      case 'titleStyleB':
        proposedGenome.titleStyleB = rawVal;
        break;
      case 'preferredVoice':
        proposedGenome.preferredVoice = rawVal as GeminiVoiceName;
        break;
      case 'shortsTargetDurationSec':
        proposedGenome.shortsTargetDurationSec = parseNum(rawVal);
        break;
      case 'visualTheme':
        proposedGenome.visualTheme = rawVal as VisualThemeId;
        break;
      case 'captionSizeScale':
        proposedGenome.captionSizeScale = parseNum(rawVal);
        break;
      case 'wordsPerCueShorts':
        proposedGenome.wordsPerCueShorts = parseNum(rawVal);
        break;
      case 'wordsPerCueLandscape':
        proposedGenome.wordsPerCueLandscape = parseNum(rawVal);
        break;
      case 'showWaveform': {
        const b = parseBool(rawVal);
        if (b !== undefined) proposedGenome.showWaveform = b;
        break;
      }
      case 'codeCardMaxLines':
        proposedGenome.codeCardMaxLines = parseNum(rawVal);
        break;
      case 'hnMinScore':
        proposedGenome.hnMinScore = parseNum(rawVal);
        break;
      case 'keywordBoosts':
        proposedGenome.keywordBoosts = parseStrList(rawVal);
        break;
      case 'keywordPenalties':
        proposedGenome.keywordPenalties = parseStrList(rawVal);
        break;
      case 'preferredAbTitleStrategy':
        proposedGenome.preferredAbTitleStrategy = rawVal as 'alternate' | 'always_a' | 'always_b';
        break;
      case 'uploadLandscape': {
        const b = parseBool(rawVal);
        if (b !== undefined) proposedGenome.uploadLandscape = b;
        break;
      }
      case 'uploadShorts': {
        const b = parseBool(rawVal);
        if (b !== undefined) proposedGenome.uploadShorts = b;
        break;
      }
      case 'formatWeights.news_roundup':
      case 'formatWeights.whats_new_in':
      case 'formatWeights.quick_tip': {
        const key = field.split('.')[1] as VideoFormat;
        const num = parseNum(rawVal);
        if (num !== undefined) {
          proposedGenome.formatWeights = { ...(proposedGenome.formatWeights ?? {}), [key]: num };
        }
        break;
      }
      case 'formatWeights': {
        try {
          const obj = JSON.parse(rawVal) as Partial<Record<VideoFormat, number>>;
          if (obj && typeof obj === 'object') {
            proposedGenome.formatWeights = { ...(proposedGenome.formatWeights ?? {}), ...obj };
          }
        } catch {
          // ignore malformed JSON
        }
        break;
      }
      case 'sourceWeights.github_release':
      case 'sourceWeights.hacker_news':
      case 'sourceWeights.dev_blog_rss': {
        const key = field.split('.')[1] as SourceOrigin;
        const num = parseNum(rawVal);
        if (num !== undefined) {
          proposedGenome.sourceWeights = { ...(proposedGenome.sourceWeights ?? {}), [key]: num };
        }
        break;
      }
      case 'sourceWeights': {
        try {
          const obj = JSON.parse(rawVal) as Partial<Record<SourceOrigin, number>>;
          if (obj && typeof obj === 'object') {
            proposedGenome.sourceWeights = { ...(proposedGenome.sourceWeights ?? {}), ...obj };
          }
        } catch {
          // ignore malformed JSON
        }
        break;
      }
      case 'slot1Time':
      case 'proposedSchedule.slot1Time':
        proposedSchedule.slot1Time = rawVal;
        break;
      case 'slot2Time':
      case 'proposedSchedule.slot2Time':
        proposedSchedule.slot2Time = rawVal;
        break;
      default:
        break;
    }
  }

  return { proposedGenome, proposedSchedule };
}

export interface GenomePatchCandidate {
  targetWordCountMin?: number;
  targetWordCountMax?: number;
  segmentCount?: number;
  hookStyleDirective?: string;
  systemInstructionAddendum?: string;
  titleStyleA?: string;
  titleStyleB?: string;
  preferredVoice?: GeminiVoiceName;
  shortsTargetDurationSec?: number;
  visualTheme?: VisualThemeId;
  captionSizeScale?: number;
  wordsPerCueShorts?: number;
  wordsPerCueLandscape?: number;
  showWaveform?: boolean;
  codeCardMaxLines?: number;
  formatWeights?: Partial<Record<VideoFormat, number>>;
  sourceWeights?: Partial<Record<SourceOrigin, number>>;
  keywordBoosts?: string[];
  keywordPenalties?: string[];
  hnMinScore?: number;
  preferredAbTitleStrategy?: 'alternate' | 'always_a' | 'always_b';
  uploadLandscape?: boolean;
  uploadShorts?: boolean;
}

/**
 * Validates, clamps, and filters proposed self-modifications against active guardrails.
 * Guarantees safe operational bounds across every subsystem.
 */
export function sanitizeGenomePatch(
  current: StrategyGenome,
  patch: GenomePatchCandidate,
  guardrails: SelfOptimizeGuardrails
): StrategyGenome {
  const next = cloneGenome(current);

  if (guardrails.allowScriptEdits) {
    let minW =
      typeof patch.targetWordCountMin === 'number' && Number.isFinite(patch.targetWordCountMin)
        ? clamp(Math.round(patch.targetWordCountMin), 70, 130)
        : next.targetWordCountMin;
    let maxW =
      typeof patch.targetWordCountMax === 'number' && Number.isFinite(patch.targetWordCountMax)
        ? clamp(Math.round(patch.targetWordCountMax), 90, 155)
        : next.targetWordCountMax;

    if (maxW < minW + 10) {
      maxW = clamp(minW + 15, 90, 155);
      minW = Math.min(minW, maxW - 10);
    }

    next.targetWordCountMin = minW;
    next.targetWordCountMax = maxW;

    if (typeof patch.segmentCount === 'number' && Number.isFinite(patch.segmentCount)) {
      next.segmentCount = clamp(Math.round(patch.segmentCount), 2, 4);
    }

    next.hookStyleDirective = sanitizeDirective(patch.hookStyleDirective, next.hookStyleDirective, 240);
    next.systemInstructionAddendum = sanitizeDirective(
      patch.systemInstructionAddendum,
      next.systemInstructionAddendum,
      320
    );
    next.titleStyleA = sanitizeDirective(patch.titleStyleA, next.titleStyleA, 200);
    next.titleStyleB = sanitizeDirective(patch.titleStyleB, next.titleStyleB, 200);

    if (patch.formatWeights) {
      for (const fmt of FORMAT_ROTATION_ORDER) {
        const w = patch.formatWeights[fmt];
        if (typeof w === 'number' && Number.isFinite(w)) {
          next.formatWeights[fmt] = round2(clamp(w, 0.25, 4.0));
        }
      }
    }
  }

  if (guardrails.allowVoiceEdits) {
    if (patch.preferredVoice && VALID_VOICES.includes(patch.preferredVoice)) {
      next.preferredVoice = patch.preferredVoice;
    }
    if (
      typeof patch.shortsTargetDurationSec === 'number' &&
      Number.isFinite(patch.shortsTargetDurationSec)
    ) {
      next.shortsTargetDurationSec = clamp(Math.round(patch.shortsTargetDurationSec), 38, 58);
    }
  }

  if (guardrails.allowVisualEdits) {
    if (patch.visualTheme && VALID_VISUAL_THEMES.includes(patch.visualTheme)) {
      next.visualTheme = patch.visualTheme;
    }
    if (typeof patch.captionSizeScale === 'number' && Number.isFinite(patch.captionSizeScale)) {
      next.captionSizeScale = round2(clamp(patch.captionSizeScale, 0.85, 1.3));
    }
    if (typeof patch.wordsPerCueShorts === 'number' && Number.isFinite(patch.wordsPerCueShorts)) {
      next.wordsPerCueShorts = clamp(Math.round(patch.wordsPerCueShorts), 2, 5);
    }
    if (
      typeof patch.wordsPerCueLandscape === 'number' &&
      Number.isFinite(patch.wordsPerCueLandscape)
    ) {
      next.wordsPerCueLandscape = clamp(Math.round(patch.wordsPerCueLandscape), 4, 7);
    }
    if (typeof patch.showWaveform === 'boolean') {
      next.showWaveform = patch.showWaveform;
    }
    if (typeof patch.codeCardMaxLines === 'number' && Number.isFinite(patch.codeCardMaxLines)) {
      next.codeCardMaxLines = clamp(Math.round(patch.codeCardMaxLines), 6, 11);
    }
  }

  if (guardrails.allowTopicEdits) {
    if (patch.sourceWeights) {
      const origins: SourceOrigin[] = ['github_release', 'hacker_news', 'dev_blog_rss'];
      for (const origin of origins) {
        const w = patch.sourceWeights[origin];
        if (typeof w === 'number' && Number.isFinite(w)) {
          next.sourceWeights[origin] = round2(clamp(w, 0.4, 2.5));
        }
      }
    }
    if (patch.keywordBoosts !== undefined) {
      const cleanedBoosts = sanitizeStringList(patch.keywordBoosts, 12);
      if (cleanedBoosts.length > 0 || patch.keywordBoosts.length === 0) {
        next.keywordBoosts = cleanedBoosts;
      }
    }
    if (patch.keywordPenalties !== undefined) {
      const cleanedPenalties = sanitizeStringList(patch.keywordPenalties, 12);
      const boostSet = new Set(next.keywordBoosts);
      next.keywordPenalties = cleanedPenalties.filter((k) => !boostSet.has(k));
    }
    if (typeof patch.hnMinScore === 'number' && Number.isFinite(patch.hnMinScore)) {
      next.hnMinScore = clamp(Math.round(patch.hnMinScore), 25, 250);
    }
  }

  if (guardrails.allowYouTubeEdits) {
    if (
      patch.preferredAbTitleStrategy === 'alternate' ||
      patch.preferredAbTitleStrategy === 'always_a' ||
      patch.preferredAbTitleStrategy === 'always_b'
    ) {
      next.preferredAbTitleStrategy = patch.preferredAbTitleStrategy;
    }
    const wantLandscape =
      typeof patch.uploadLandscape === 'boolean' ? patch.uploadLandscape : next.uploadLandscape;
    const wantShorts =
      typeof patch.uploadShorts === 'boolean' ? patch.uploadShorts : next.uploadShorts;
    if (wantLandscape || wantShorts) {
      next.uploadLandscape = wantLandscape;
      next.uploadShorts = wantShorts;
    }
  }

  return next;
}

export function diffGenomes(before: StrategyGenome, after: StrategyGenome): StrategyChangeDiff[] {
  const diffs: StrategyChangeDiff[] = [];

  const pushIf = (
    field: string,
    category: StrategyChangeDiff['category'],
    label: string,
    a: string,
    b: string
  ) => {
    if (a !== b) {
      diffs.push({ field, category, label, before: a, after: b });
    }
  };

  pushIf(
    'wordRange',
    'script',
    'Script Word Target',
    `${before.targetWordCountMin}-${before.targetWordCountMax}w`,
    `${after.targetWordCountMin}-${after.targetWordCountMax}w`
  );
  pushIf('segmentCount', 'script', 'Segment Count', String(before.segmentCount), String(after.segmentCount));
  pushIf('hookStyleDirective', 'script', 'Hook Directive', before.hookStyleDirective, after.hookStyleDirective);
  pushIf(
    'systemInstructionAddendum',
    'script',
    'System Creative Prompt',
    before.systemInstructionAddendum,
    after.systemInstructionAddendum
  );
  pushIf('titleStyleA', 'script', 'Title Style A', before.titleStyleA, after.titleStyleA);
  pushIf('titleStyleB', 'script', 'Title Style B', before.titleStyleB, after.titleStyleB);

  pushIf('preferredVoice', 'voice', 'TTS Voice', before.preferredVoice, after.preferredVoice);
  pushIf(
    'shortsTargetDurationSec',
    'voice',
    'Shorts Target Duration',
    `${before.shortsTargetDurationSec}s`,
    `${after.shortsTargetDurationSec}s`
  );

  pushIf(
    'visualTheme',
    'visual',
    'Visual Theme',
    VISUAL_THEME_PALETTES[before.visualTheme].label,
    VISUAL_THEME_PALETTES[after.visualTheme].label
  );
  pushIf(
    'captionSizeScale',
    'visual',
    'Caption Scale',
    `${before.captionSizeScale}x`,
    `${after.captionSizeScale}x`
  );
  pushIf(
    'wordsPerCueShorts',
    'visual',
    'Shorts Caption Pace',
    `${before.wordsPerCueShorts} words/cue`,
    `${after.wordsPerCueShorts} words/cue`
  );
  pushIf(
    'wordsPerCueLandscape',
    'visual',
    'Landscape Caption Pace',
    `${before.wordsPerCueLandscape} words/cue`,
    `${after.wordsPerCueLandscape} words/cue`
  );
  pushIf(
    'showWaveform',
    'visual',
    'Audio Waveform',
    before.showWaveform ? 'Enabled' : 'Hidden',
    after.showWaveform ? 'Enabled' : 'Hidden'
  );
  pushIf(
    'codeCardMaxLines',
    'visual',
    'Code Card Density',
    `${before.codeCardMaxLines} lines`,
    `${after.codeCardMaxLines} lines`
  );

  const fmtSummary = (w: Record<VideoFormat, number>) =>
    `Roundup ${w.news_roundup}x / What's New ${w.whats_new_in}x / Tip ${w.quick_tip}x`;
  pushIf(
    'formatWeights',
    'script',
    'Format Mix Weights',
    fmtSummary(before.formatWeights),
    fmtSummary(after.formatWeights)
  );

  const srcSummary = (w: Record<SourceOrigin, number>) =>
    `GH ${w.github_release}x / HN ${w.hacker_news}x / RSS ${w.dev_blog_rss}x`;
  pushIf(
    'sourceWeights',
    'topics',
    'Source Ranking Weights',
    srcSummary(before.sourceWeights),
    srcSummary(after.sourceWeights)
  );
  pushIf(
    'keywordBoosts',
    'topics',
    'Boosted Keywords',
    before.keywordBoosts.join(', ') || 'None',
    after.keywordBoosts.join(', ') || 'None'
  );
  pushIf(
    'keywordPenalties',
    'topics',
    'Deprioritized Keywords',
    before.keywordPenalties.join(', ') || 'None',
    after.keywordPenalties.join(', ') || 'None'
  );
  pushIf('hnMinScore', 'topics', 'HN Score Floor', String(before.hnMinScore), String(after.hnMinScore));

  pushIf(
    'preferredAbTitleStrategy',
    'youtube',
    'A/B Title Strategy',
    before.preferredAbTitleStrategy,
    after.preferredAbTitleStrategy
  );
  const targetStr = (l: boolean, s: boolean) =>
    l && s ? '16:9 + 9:16 Both' : s ? '9:16 Shorts Only' : '16:9 Only';
  pushIf(
    'uploadVariants',
    'youtube',
    'Upload Format Focus',
    targetStr(before.uploadLandscape, before.uploadShorts),
    targetStr(after.uploadLandscape, after.uploadShorts)
  );

  return diffs;
}

/**
 * Computes effective topic ranking score from learned source multipliers and keyword preferences.
 */
export function computeAdjustedTopicScore(
  topic: Pick<TopicItem, 'title' | 'summary' | 'source' | 'score' | 'tags'>,
  genome?: StrategyGenome
): number {
  if (!genome) return topic.score;
  const sourceWeight = genome.sourceWeights[topic.source] ?? 1.0;
  const haystack = `${topic.title} ${topic.summary} ${topic.tags.join(' ')}`.toLowerCase();

  let boostBonus = 0;
  for (const kw of genome.keywordBoosts) {
    if (haystack.includes(kw.toLowerCase())) {
      boostBonus += 12;
    }
  }
  let penalty = 0;
  for (const kw of genome.keywordPenalties) {
    if (haystack.includes(kw.toLowerCase())) {
      penalty += 15;
    }
  }

  return Math.round(topic.score * sourceWeight + Math.min(36, boostBonus) - Math.min(45, penalty));
}

/**
 * Selects next format using self-tuned formatWeights paired with recent-run diversity
 * so winning formats produce more episodes while preserving exploration.
 */
export function selectAdaptiveFormat(
  recentFormats: VideoFormat[],
  formatWeights?: Record<VideoFormat, number>
): VideoFormat {
  if (!formatWeights) {
    return getNextFormat(recentFormats);
  }

  const allEqual =
    Math.abs(formatWeights.news_roundup - formatWeights.whats_new_in) < 0.05 &&
    Math.abs(formatWeights.whats_new_in - formatWeights.quick_tip) < 0.05;
  if (allEqual) {
    return getNextFormat(recentFormats);
  }

  const window = recentFormats.slice(0, 6);
  const totalRecent = window.length || 1;

  let bestFormat: VideoFormat = FORMAT_ROTATION_ORDER[0];
  let bestDesirability = -Infinity;

  const weightSum =
    FORMAT_ROTATION_ORDER.reduce((acc, f) => acc + Math.max(0.1, formatWeights[f] ?? 1), 0) || 3;

  for (const fmt of FORMAT_ROTATION_ORDER) {
    const targetShare = Math.max(0.1, formatWeights[fmt] ?? 1) / weightSum;
    const actualCount = window.filter((f) => f === fmt).length;
    const actualShare = actualCount / totalRecent;
    // Penalize immediate back-to-back repeats slightly while steering share toward targetShare
    const repeatPenalty = recentFormats[0] === fmt ? 0.18 : 0;
    const desirability = targetShare - actualShare * 0.85 - repeatPenalty;
    if (desirability > bestDesirability) {
      bestDesirability = desirability;
      bestFormat = fmt;
    }
  }

  return bestFormat;
}

export function shouldRunAutoOptimization(
  state: Pick<
    SelfOptimizationStatePayload,
    'guardrails' | 'lastOptimizedAt' | 'runsSinceLastOptimization'
  >,
  reason: 'auto_worker' | 'auto_analytics',
  nowMs: number = Date.now()
): boolean {
  if (!state.guardrails.autoOptimizeEnabled) return false;

  const lastMs = state.lastOptimizedAt ? Date.parse(state.lastOptimizedAt) : 0;
  const minCooldownMs = Math.max(1, state.guardrails.minHoursBetweenAutoEdits) * 3600_000;
  if (lastMs > 0 && nowMs - lastMs < minCooldownMs) {
    return false;
  }

  if (reason === 'auto_analytics') {
    return true;
  }

  return state.runsSinceLastOptimization >= Math.max(1, state.guardrails.autoEveryNRuns);
}
