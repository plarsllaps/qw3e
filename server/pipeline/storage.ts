import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  CoveredTopicRecord,
  PipelineConfig,
  PipelineLogEntry,
  PipelineStatePayload,
  SourceFetchResult,
  TopicItem,
  VideoFormat,
  VideoRun,
} from '../../shared/types';
import { selectAdaptiveFormat } from '../optimizer/selfOptimizeLogic';
import { readSelfOptimizationState } from '../optimizer/selfOptimizeStore';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const OUTPUT_DIR = path.join(DATA_DIR, 'output');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
const STATE_FILE = path.join(DATA_DIR, 'pipeline-state.json');
const LOGS_FILE = path.join(DATA_DIR, 'pipeline-logs.json');

export const DEFAULT_CONFIG: PipelineConfig = {
  githubRepos: [
    'nodejs/node',
    'microsoft/TypeScript',
    'oven-sh/bun',
    'facebook/react',
    'vercel/next.js',
    'rust-lang/rust',
  ],
  rssFeeds: [
    'https://blog.rust-lang.org/feed.xml',
    'https://nodejs.org/en/feed/blog.xml',
    'https://dev.to/feed/tag/programming',
    'https://martinfowler.com/feed.atom',
  ],
  hnMinScore: 60,
  defaultTtsProvider: 'gemini',
  defaultTtsVoice: 'Kore',
  defaultResolution: '720p',
};

interface PersistedState {
  topics: TopicItem[];
  history: CoveredTopicRecord[];
  runs: VideoRun[];
  config: PipelineConfig;
  lastFetch?: SourceFetchResult;
}

const DEFAULT_STATE: PersistedState = {
  topics: [],
  history: [],
  runs: [],
  config: DEFAULT_CONFIG,
};

async function ensureDirs(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.mkdir(CACHE_DIR, { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(filePath: string, data: unknown): Promise<void> {
  await ensureDirs();
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

export async function readState(): Promise<PersistedState> {
  await ensureDirs();
  const loaded = await readJsonFile<Partial<PersistedState>>(STATE_FILE, {});
  return {
    topics: Array.isArray(loaded.topics) ? loaded.topics : [],
    history: Array.isArray(loaded.history) ? loaded.history : [],
    runs: Array.isArray(loaded.runs) ? loaded.runs : [],
    config: {
      ...DEFAULT_CONFIG,
      ...(loaded.config ?? {}),
    },
    lastFetch: loaded.lastFetch,
  };
}

export async function writeState(state: PersistedState): Promise<void> {
  await writeJsonAtomic(STATE_FILE, state);
}

export async function readLogs(): Promise<PipelineLogEntry[]> {
  await ensureDirs();
  const logs = await readJsonFile<PipelineLogEntry[]>(LOGS_FILE, []);
  return Array.isArray(logs) ? logs : [];
}

export async function logEvent(
  level: PipelineLogEntry['level'],
  stage: PipelineLogEntry['stage'],
  message: string,
  details?: string
): Promise<PipelineLogEntry> {
  const entry: PipelineLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    stage,
    message,
    details,
  };

  if (level === 'error') {
    console.error(`[${stage}] ${message}${details ? ` — ${details}` : ''}`);
  } else if (level === 'warn') {
    console.warn(`[${stage}] ${message}${details ? ` — ${details}` : ''}`);
  } else {
    console.log(`[${stage}] ${message}`);
  }

  try {
    const existing = await readLogs();
    const updated = [entry, ...existing].slice(0, 400);
    await writeJsonAtomic(LOGS_FILE, updated);
  } catch (err) {
    console.error('Failed to persist log entry:', err);
  }

  return entry;
}

export async function clearLogs(): Promise<void> {
  await writeJsonAtomic(LOGS_FILE, []);
}

export async function getFullStatePayload(): Promise<PipelineStatePayload> {
  const [state, logs, optState] = await Promise.all([
    readState(),
    readLogs(),
    readSelfOptimizationState(),
  ]);
  const recentFormats: VideoFormat[] = state.runs.map((r) => r.format);
  return {
    ...state,
    nextRotatedFormat: selectAdaptiveFormat(recentFormats, optState.genome.formatWeights),
    logs,
  };
}

export function getRunOutputDir(runId: string): string {
  const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(OUTPUT_DIR, safeId);
}
