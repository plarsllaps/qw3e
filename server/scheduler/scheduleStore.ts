import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AnalyticsWindowSample,
  ScheduleConfig,
  ScheduledJobRecord,
  ScheduleStatePayload,
} from '../../shared/types';
import { DATA_DIR } from '../pipeline/storage';
import {
  computeOptimalPostingSlots,
  getNextScheduledSlot,
  safeTimezone,
} from './scheduleLogic';

const SCHEDULE_FILE = path.join(DATA_DIR, 'schedule-state.json');
const STANDALONE_HEARTBEAT_FILE = path.join(DATA_DIR, 'worker-heartbeat.json');

export const DEFAULT_SCHEDULE_CONFIG: ScheduleConfig = {
  enabled: true,
  slot1Time: '09:00',
  slot2Time: '17:30',
  timezone: safeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  autoAdjustFromAnalytics: true,
  maxRetries: 3,
  catchUpMinutes: 90,
};

export interface PersistedScheduleState {
  config: ScheduleConfig;
  executedSlotKeys: string[];
  jobs: ScheduledJobRecord[];
  lastTickAt?: string;
  analyticsSamples: AnalyticsWindowSample[];
}

const DEFAULT_SCHEDULE_STATE: PersistedScheduleState = {
  config: DEFAULT_SCHEDULE_CONFIG,
  executedSlotKeys: [],
  jobs: [],
  analyticsSamples: [],
};

async function writeAtomic(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function readScheduleState(): Promise<PersistedScheduleState> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(SCHEDULE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedScheduleState>;
    return {
      config: {
        ...DEFAULT_SCHEDULE_CONFIG,
        ...(parsed.config ?? {}),
      },
      executedSlotKeys: Array.isArray(parsed.executedSlotKeys) ? parsed.executedSlotKeys : [],
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      lastTickAt: parsed.lastTickAt,
      analyticsSamples: Array.isArray(parsed.analyticsSamples) ? parsed.analyticsSamples : [],
    };
  } catch {
    return {
      ...DEFAULT_SCHEDULE_STATE,
      config: { ...DEFAULT_SCHEDULE_CONFIG },
    };
  }
}

export async function writeScheduleState(state: PersistedScheduleState): Promise<void> {
  await writeAtomic(SCHEDULE_FILE, state);
}

export async function writeStandaloneHeartbeat(pid: number): Promise<void> {
  await writeAtomic(STANDALONE_HEARTBEAT_FILE, {
    pid,
    updatedAt: new Date().toISOString(),
  });
}

export async function isStandaloneWorkerAlive(nowMs: number = Date.now()): Promise<boolean> {
  try {
    const raw = await fs.readFile(STANDALONE_HEARTBEAT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { updatedAt?: string };
    const ts = parsed.updatedAt ? Date.parse(parsed.updatedAt) : 0;
    return Number.isFinite(ts) && nowMs - ts < 45_000;
  } catch {
    return false;
  }
}

export async function getSchedulePayload(): Promise<ScheduleStatePayload> {
  const [state, standaloneAlive] = await Promise.all([
    readScheduleState(),
    isStandaloneWorkerAlive(),
  ]);
  const now = new Date();
  const nextSlot = getNextScheduledSlot(now, state.config, state.executedSlotKeys);
  const recommendation = computeOptimalPostingSlots(state.analyticsSamples, state.config);

  return {
    config: state.config,
    workerActive: state.config.enabled || standaloneAlive,
    isStandaloneWorkerRunning: standaloneAlive,
    lastTickAt: state.lastTickAt,
    nextSlot: {
      slotLabel: nextSlot.slotLabel,
      slotKey: nextSlot.slotKey,
      scheduledIso: nextSlot.scheduledIso,
      localDisplay: nextSlot.localDisplay,
    },
    executedSlotKeys: state.executedSlotKeys.slice(-20),
    jobs: state.jobs.slice(0, 30),
    recommendation,
  };
}
