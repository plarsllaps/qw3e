import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { VideoAnalyticsRecord } from '../../shared/types';
import { DATA_DIR } from '../pipeline/storage';

const ANALYTICS_FILE = path.join(DATA_DIR, 'youtube-analytics.json');

export interface PersistedAnalyticsStore {
  lastSyncedAt?: string;
  records: VideoAnalyticsRecord[];
}

export async function readAnalyticsStore(): Promise<PersistedAnalyticsStore> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(ANALYTICS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedAnalyticsStore>;
    return {
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
      records: Array.isArray(parsed.records) ? parsed.records : [],
    };
  } catch {
    return { records: [] };
  }
}

export async function writeAnalyticsStore(store: PersistedAnalyticsStore): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${ANALYTICS_FILE}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpPath, ANALYTICS_FILE);
}
