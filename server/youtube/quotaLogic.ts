import crypto from 'node:crypto';
import type {
  GeneratedScript,
  QuotaLedgerEntry,
  QuotaState,
  YouTubeSettings,
  YouTubeUploadVariant,
} from '../../shared/types';

export const YOUTUBE_QUOTA_COSTS = {
  'videos.insert': 1600,
  'channels.list': 1,
  'videos.list': 1,
  'analytics.query': 1,
} as const;

export const DEFAULT_YOUTUBE_SETTINGS: YouTubeSettings = {
  autoUploadOnWorkerComplete: false,
  defaultPrivacyStatus: 'private',
  abTitleStrategy: 'alternate',
  uploadLandscape: true,
  uploadShorts: true,
  dailyQuotaLimit: 10_000,
  safetyReserveUnits: 400,
  maxUploadRetries: 3,
};

export interface PersistedQuotaLedger {
  datePt: string;
  usedUnits: number;
  entries: QuotaLedgerEntry[];
}

export function getPacificDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Returns the next midnight in America/Los_Angeles as an ISO UTC timestamp.
 */
export function getNextPacificMidnightIso(now: Date = new Date()): string {
  const todayPt = getPacificDateString(now);
  const [y, m, d] = todayPt.split('-').map(Number);
  const targetDayUtc = new Date(Date.UTC(y, m - 1, d + 1, 8, 0, 0));

  // Search around 07:00-09:00 UTC to handle PST (-8) vs PDT (-7) cleanly
  for (let hourOffset = -2; hourOffset <= 2; hourOffset++) {
    const candidate = new Date(targetDayUtc.getTime() + hourOffset * 3600_000);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(candidate);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const ptDay = `${map.year}-${map.month}-${map.day}`;
    const ptHour = Number(map.hour === '24' ? '0' : map.hour);
    if (ptDay !== todayPt && ptHour === 0) {
      return candidate.toISOString();
    }
  }
  return targetDayUtc.toISOString();
}

export function normalizeQuotaLedger(
  ledger: PersistedQuotaLedger,
  now: Date = new Date()
): PersistedQuotaLedger {
  const currentPt = getPacificDateString(now);
  if (ledger.datePt !== currentPt) {
    return {
      datePt: currentPt,
      usedUnits: 0,
      entries: [],
    };
  }
  return ledger;
}

export function buildQuotaState(
  ledger: PersistedQuotaLedger,
  settings: YouTubeSettings,
  now: Date = new Date()
): QuotaState {
  const normalized = normalizeQuotaLedger(ledger, now);
  const dailyLimit = Math.max(1600, settings.dailyQuotaLimit);
  const safetyReserve = Math.max(0, Math.min(dailyLimit - 1600, settings.safetyReserveUnits));
  const usedUnits = Math.max(0, normalized.usedUnits);
  const remainingUnits = Math.max(0, dailyLimit - usedUnits);
  const uploadBudgetRemaining = Math.max(0, dailyLimit - safetyReserve - usedUnits);
  const uploadsRemainingToday = Math.floor(
    uploadBudgetRemaining / YOUTUBE_QUOTA_COSTS['videos.insert']
  );

  return {
    datePt: normalized.datePt,
    dailyLimit,
    safetyReserve,
    usedUnits,
    remainingUnits,
    uploadBudgetRemaining,
    uploadsRemainingToday,
    nextResetUtc: getNextPacificMidnightIso(now),
    entries: normalized.entries.slice(0, 40),
  };
}

export function canAffordQuota(
  ledger: PersistedQuotaLedger,
  settings: YouTubeSettings,
  action: keyof typeof YOUTUBE_QUOTA_COSTS,
  now: Date = new Date()
): { allowed: boolean; reason?: string; cost: number; state: QuotaState } {
  const cost = YOUTUBE_QUOTA_COSTS[action];
  const state = buildQuotaState(ledger, settings, now);

  if (action === 'videos.insert') {
    if (state.uploadBudgetRemaining < cost) {
      return {
        allowed: false,
        cost,
        state,
        reason: `Daily upload quota guard reached (${state.usedUnits}/${state.dailyLimit} units used, ${state.safetyReserve} reserve protected). Next PT reset at ${state.nextResetUtc}.`,
      };
    }
    return { allowed: true, cost, state };
  }

  if (state.remainingUnits < cost) {
    return {
      allowed: false,
      cost,
      state,
      reason: `Daily YouTube API quota exhausted (${state.usedUnits}/${state.dailyLimit}). Next PT reset at ${state.nextResetUtc}.`,
    };
  }

  return { allowed: true, cost, state };
}

export function recordQuotaUsage(
  ledger: PersistedQuotaLedger,
  action: keyof typeof YOUTUBE_QUOTA_COSTS,
  detail: string,
  now: Date = new Date()
): PersistedQuotaLedger {
  const normalized = normalizeQuotaLedger(ledger, now);
  const cost = YOUTUBE_QUOTA_COSTS[action];
  const entry: QuotaLedgerEntry = {
    id: crypto.randomUUID(),
    timestamp: now.toISOString(),
    action,
    cost,
    detail,
  };

  return {
    datePt: normalized.datePt,
    usedUnits: normalized.usedUnits + cost,
    entries: [entry, ...normalized.entries].slice(0, 100),
  };
}

export function computeUploadRetryBackoffMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.round(attempt));
  const baseMs = 3 * 60_000; // 3 minutes, 6 minutes, 12 minutes...
  return Math.min(60 * 60_000, baseMs * Math.pow(2, safeAttempt - 1));
}

export function pickTitleVariant(
  strategy: YouTubeSettings['abTitleStrategy'],
  existingUploadCount: number,
  explicitVariant?: 'A' | 'B'
): 'A' | 'B' {
  if (explicitVariant === 'A' || explicitVariant === 'B') return explicitVariant;
  if (strategy === 'always_a') return 'A';
  if (strategy === 'always_b') return 'B';
  return existingUploadCount % 2 === 0 ? 'A' : 'B';
}

export function buildYouTubeVideoMetadata(params: {
  script: GeneratedScript;
  sourceUrl: string;
  variant: YouTubeUploadVariant;
  titleVariant: 'A' | 'B';
}): { title: string; description: string; tags: string[] } {
  const baseTitle =
    params.titleVariant === 'B' && params.script.titleVariantB?.trim()
      ? params.script.titleVariantB.trim()
      : params.script.title.trim();

  let title = baseTitle;
  if (params.variant === 'shorts' && !/#shorts\b/i.test(title)) {
    const suffix = ' #Shorts';
    if (title.length + suffix.length <= 100) {
      title = `${title}${suffix}`;
    } else {
      title = `${title.slice(0, 100 - suffix.length).trimEnd()}${suffix}`;
    }
  } else if (title.length > 100) {
    title = `${title.slice(0, 97).trimEnd()}...`;
  }

  const tags = Array.from(
    new Set(
      [
        ...(params.script.tags ?? []),
        'programming',
        'software engineering',
        ...(params.variant === 'shorts' ? ['Shorts', 'coding'] : []),
      ]
        .map((t) => t.replace(/[<>]/g, '').trim())
        .filter(Boolean)
    )
  ).slice(0, 20);

  const lines = [
    params.script.description.trim(),
    '',
    `Source: ${params.sourceUrl}`,
    `Title Variant: ${params.titleVariant}`,
    params.variant === 'shorts' ? '#Shorts #Programming #CodingNews' : '#Programming #DeveloperNews',
  ];

  return {
    title,
    description: lines.join('\n').slice(0, 4900),
    tags,
  };
}
