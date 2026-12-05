import type { CoveredTopicRecord, StrategyGenome, TopicItem, VideoFormat } from '../../shared/types';
import { computeAdjustedTopicScore } from '../optimizer/selfOptimizeLogic';

export const COOLDOWN_DAYS = 7;
export const COOLDOWN_MS = COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export const FORMAT_ROTATION_ORDER: readonly VideoFormat[] = [
  'news_roundup',
  'whats_new_in',
  'quick_tip',
];

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'of', 'in', 'on', 'to', 'with',
  'by', 'is', 'are', 'was', 'were', 'from', 'at', 'as', 'it', 'this',
  'that', 'new', 'how', 'why', 'what', 'whats', 'release', 'released',
  'update', 'updates', 'version', 'introducing', 'announcing', 'show', 'hn',
]);

/**
 * Extracts normalized keywords from a title for semantic overlap checks.
 * Strips pure patch/version numbers so "Node 22.11.0" and "Node 22.11.1" or
 * two articles about "React Compiler Beta" share high keyword overlap.
 */
export function extractKeywords(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/v?\d+\.\d+(\.\d+)?(-[a-z0-9.]+)?/g, ' ')
    .replace(/[^a-z0-9+#.\s-]/g, ' ');

  const tokens = cleaned
    .split(/[\s/_-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  return Array.from(new Set(tokens));
}

export function normalizeTopicKey(title: string, url?: string): string {
  const keywords = extractKeywords(title);
  if (keywords.length > 0) {
    return keywords.slice(0, 6).join('-');
  }
  if (url) {
    return url
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
  }
  return 'untitled-topic';
}

export function computeKeywordOverlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function normalizeUrlForMatch(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.hostname.toLowerCase()}${pathname}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, '');
  }
}

export interface CooldownCheckResult {
  onCooldown: boolean;
  reason?: string;
  cooldownUntil?: string;
}

export function isTopicOnCooldown(
  candidate: { topicKey: string; title: string; url: string },
  history: CoveredTopicRecord[],
  nowMs: number = Date.now(),
  windowDays: number = COOLDOWN_DAYS
): CooldownCheckResult {
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const candidateUrl = normalizeUrlForMatch(candidate.url);
  const candidateKeywords = extractKeywords(candidate.title);

  for (const record of history) {
    const coveredMs = Date.parse(record.coveredAt);
    if (!Number.isFinite(coveredMs)) continue;
    const elapsed = nowMs - coveredMs;
    if (elapsed < 0 || elapsed >= windowMs) continue;

    const cooldownUntil = new Date(coveredMs + windowMs).toISOString();

    if (candidateUrl && normalizeUrlForMatch(record.url) === candidateUrl) {
      return {
        onCooldown: true,
        reason: `Exact URL covered recently ("${record.title}")`,
        cooldownUntil,
      };
    }

    if (record.topicKey && record.topicKey === candidate.topicKey) {
      return {
        onCooldown: true,
        reason: `Topic key "${record.topicKey}" covered within ${windowDays} days`,
        cooldownUntil,
      };
    }

    const recordKeywords = extractKeywords(record.title);
    const overlap = computeKeywordOverlap(candidateKeywords, recordKeywords);
    if (overlap >= 0.55) {
      return {
        onCooldown: true,
        reason: `Similar topic "${record.title}" covered within ${windowDays} days (${Math.round(overlap * 100)}% overlap)`,
        cooldownUntil,
      };
    }
  }

  return { onCooldown: false };
}

/**
 * Strictly rotates formats: news_roundup -> whats_new_in -> quick_tip -> news_roundup.
 */
export function getNextFormat(recentFormats: VideoFormat[]): VideoFormat {
  if (recentFormats.length === 0) {
    return FORMAT_ROTATION_ORDER[0];
  }
  const latest = recentFormats[0];
  const idx = FORMAT_ROTATION_ORDER.indexOf(latest);
  if (idx === -1) return FORMAT_ROTATION_ORDER[0];
  return FORMAT_ROTATION_ORDER[(idx + 1) % FORMAT_ROTATION_ORDER.length];
}

export function annotateAndRankTopics(
  items: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[],
  history: CoveredTopicRecord[],
  nowMs: number = Date.now(),
  genome?: StrategyGenome
): TopicItem[] {
  const seenUrls = new Set<string>();
  const uniqueItems: Omit<TopicItem, 'onCooldown' | 'cooldownReason' | 'cooldownUntil'>[] = [];

  for (const item of items) {
    const normUrl = normalizeUrlForMatch(item.url);
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    uniqueItems.push(item);
  }

  const annotated: TopicItem[] = uniqueItems.map((item) => {
    const check = isTopicOnCooldown(
      { topicKey: item.topicKey, title: item.title, url: item.url },
      history,
      nowMs
    );
    return {
      ...item,
      onCooldown: check.onCooldown,
      cooldownReason: check.reason,
      cooldownUntil: check.cooldownUntil,
    };
  });

  // Sort fresh topics first, then by strategy-weighted score descending, then newest
  return annotated.sort((a, b) => {
    if (a.onCooldown !== b.onCooldown) {
      return a.onCooldown ? 1 : -1;
    }
    const scoreA = computeAdjustedTopicScore(a, genome);
    const scoreB = computeAdjustedTopicScore(b, genome);
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });
}
