import type {
  AnalyticsWindowSample,
  OptimalSlotsRecommendation,
  ScheduleConfig,
} from '../../shared/types';

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function isValidTimeString(hhmm: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm.trim());
}

export function parseTimeString(hhmm: string): { hour: number; minute: number } {
  const clean = isValidTimeString(hhmm) ? hhmm.trim() : '09:00';
  const [h, m] = clean.split(':').map((n) => Number.parseInt(n, 10));
  return { hour: h, minute: m };
}

export function safeTimezone(tz?: string): string {
  const candidate = tz?.trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const tz = safeTimezone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) =>
    Number.parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10);

  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
  };
}

/**
 * Resolves a local wall-clock date+time in an IANA timezone into a UTC Date.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const tz = safeTimezone(timeZone);
  const utcGuessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const guessParts = getZonedParts(new Date(utcGuessMs), tz);
  const guessAsUtcMs = Date.UTC(
    guessParts.year,
    guessParts.month - 1,
    guessParts.day,
    guessParts.hour,
    guessParts.minute,
    0,
    0
  );
  const diffMs = utcGuessMs - guessAsUtcMs;
  const corrected = new Date(utcGuessMs + diffMs);

  // Second pass handles DST boundary transitions
  const verifyParts = getZonedParts(corrected, tz);
  const verifyAsUtcMs = Date.UTC(
    verifyParts.year,
    verifyParts.month - 1,
    verifyParts.day,
    verifyParts.hour,
    verifyParts.minute,
    0,
    0
  );
  return new Date(corrected.getTime() + (utcGuessMs - verifyAsUtcMs));
}

function formatDateKey(parts: Pick<ZonedDateParts, 'year' | 'month' | 'day'>): string {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function addDaysToParts(
  parts: Pick<ZonedDateParts, 'year' | 'month' | 'day'>,
  days: number
): Pick<ZonedDateParts, 'year' | 'month' | 'day'> {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export interface SlotCandidate {
  slotKey: string;
  slotLabel: string;
  scheduledUtc: Date;
  scheduledIso: string;
  localDisplay: string;
}

function buildDaySlots(
  dayParts: Pick<ZonedDateParts, 'year' | 'month' | 'day'>,
  config: ScheduleConfig
): SlotCandidate[] {
  const tz = safeTimezone(config.timezone);
  const dateKey = formatDateKey(dayParts);
  const t1 = parseTimeString(config.slot1Time);
  const t2 = parseTimeString(config.slot2Time);

  const rawSlots = [
    { id: 'slot-1', label: `Slot 1 (${config.slot1Time})`, time: t1 },
    { id: 'slot-2', label: `Slot 2 (${config.slot2Time})`, time: t2 },
  ];

  return rawSlots
    .map((s) => {
      const utc = zonedWallTimeToUtc(
        dayParts.year,
        dayParts.month,
        dayParts.day,
        s.time.hour,
        s.time.minute,
        tz
      );
      return {
        slotKey: `${dateKey}#${s.id}`,
        slotLabel: s.label,
        scheduledUtc: utc,
        scheduledIso: utc.toISOString(),
        localDisplay: `${dateKey} ${String(s.time.hour).padStart(2, '0')}:${String(s.time.minute).padStart(2, '0')} (${tz})`,
      };
    })
    .sort((a, b) => a.scheduledUtc.getTime() - b.scheduledUtc.getTime());
}

/**
 * Checks if either of today's twice-daily slots is currently due (within catchUpMinutes)
 * and has not yet been executed.
 */
export function findDueSlot(
  now: Date,
  config: ScheduleConfig,
  executedSlotKeys: string[]
): SlotCandidate | null {
  if (!config.enabled) return null;
  const tz = safeTimezone(config.timezone);
  const today = getZonedParts(now, tz);
  const candidates = buildDaySlots(today, config);
  const executedSet = new Set(executedSlotKeys);
  const catchUpMs = Math.max(1, config.catchUpMinutes) * 60_000;

  for (const slot of candidates) {
    if (executedSet.has(slot.slotKey)) continue;
    const elapsedMs = now.getTime() - slot.scheduledUtc.getTime();
    if (elapsedMs >= 0 && elapsedMs <= catchUpMs) {
      return slot;
    }
  }
  return null;
}

export function getNextScheduledSlot(
  now: Date,
  config: ScheduleConfig,
  executedSlotKeys: string[]
): SlotCandidate {
  const tz = safeTimezone(config.timezone);
  const today = getZonedParts(now, tz);
  const tomorrow = addDaysToParts(today, 1);
  const executedSet = new Set(executedSlotKeys);

  const candidates = [...buildDaySlots(today, config), ...buildDaySlots(tomorrow, config)];
  for (const slot of candidates) {
    if (executedSet.has(slot.slotKey)) continue;
    if (slot.scheduledUtc.getTime() >= now.getTime() - 60_000) {
      return slot;
    }
  }
  return buildDaySlots(tomorrow, config)[0];
}

export function computeRetryBackoffMs(attempt: number): number {
  const clamped = Math.max(1, attempt);
  return 2 * 60_000 * Math.pow(2, clamped - 1);
}

function circularHourDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 24 - diff);
}

/**
 * Adjusts twice-daily posting windows once sufficient YouTube Analytics data exists.
 * Keeps default posting windows until `minRequiredSamples` videos have metrics.
 */
export function computeOptimalPostingSlots(
  samples: AnalyticsWindowSample[],
  currentConfig: ScheduleConfig,
  minRequiredSamples: number = 6
): OptimalSlotsRecommendation {
  if (samples.length < minRequiredSamples) {
    return {
      mode: 'using_defaults',
      sampleCount: samples.length,
      minRequiredSamples,
      recommendedSlot1: currentConfig.slot1Time,
      recommendedSlot2: currentConfig.slot2Time,
      rationale: `Using default posting times (${currentConfig.slot1Time} & ${currentConfig.slot2Time}) until ${minRequiredSamples} videos have YouTube Analytics data.`,
    };
  }

  const tz = safeTimezone(currentConfig.timezone);
  const hourBuckets = new Map<number, { totalScore: number; count: number }>();

  for (const sample of samples) {
    const dt = new Date(sample.publishedAt);
    if (!Number.isFinite(dt.getTime())) continue;
    const { hour } = getZonedParts(dt, tz);
    const score =
      sample.ctrPercent * 8 +
      sample.avgViewPercentage * 0.7 +
      Math.log10(Math.max(10, sample.views)) * 10;

    const existing = hourBuckets.get(hour) ?? { totalScore: 0, count: 0 };
    hourBuckets.set(hour, {
      totalScore: existing.totalScore + score,
      count: existing.count + 1,
    });
  }

  const rankedHours = Array.from(hourBuckets.entries())
    .map(([hour, stats]) => ({
      hour,
      avgScore: stats.totalScore / stats.count,
    }))
    .sort((a, b) => b.avgScore - a.avgScore);

  if (rankedHours.length < 2) {
    return {
      mode: 'using_defaults',
      sampleCount: samples.length,
      minRequiredSamples,
      recommendedSlot1: currentConfig.slot1Time,
      recommendedSlot2: currentConfig.slot2Time,
      rationale: 'Insufficient hour spread in analytics samples; retaining default windows.',
    };
  }

  const bestHour = rankedHours[0].hour;
  const secondBest =
    rankedHours.find((h) => circularHourDistance(h.hour, bestHour) >= 4) ?? rankedHours[1];

  const sortedHours = [bestHour, secondBest.hour].sort((a, b) => a - b);
  const recommendedSlot1 = `${String(sortedHours[0]).padStart(2, '0')}:00`;
  const recommendedSlot2 = `${String(sortedHours[1]).padStart(2, '0')}:00`;

  return {
    mode: 'analytics_optimized',
    sampleCount: samples.length,
    minRequiredSamples,
    recommendedSlot1,
    recommendedSlot2,
    rationale: `Shifted posting windows to ${recommendedSlot1} and ${recommendedSlot2} (${tz}) based on ${samples.length} YouTube Analytics samples.`,
  };
}
