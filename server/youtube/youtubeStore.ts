import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  YouTubeChannelInfo,
  YouTubeSettings,
  YouTubeUploadRecord,
} from '../../shared/types';
import { DATA_DIR } from '../pipeline/storage';
import {
  decryptSecretJson,
  encryptSecretJson,
  type EncryptedEnvelope,
} from './crypto';
import {
  DEFAULT_YOUTUBE_SETTINGS,
  getPacificDateString,
  normalizeQuotaLedger,
  type PersistedQuotaLedger,
} from './quotaLogic';

const QUOTA_FILE = path.join(DATA_DIR, 'youtube-quota.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'youtube-settings.json');
const UPLOADS_FILE = path.join(DATA_DIR, 'youtube-uploads.json');
const VAULT_FILE = path.join(DATA_DIR, 'youtube-token.enc.json');

export interface PersistedYouTubeVault {
  channel: YouTubeChannelInfo;
  scopes: string[];
  updatedAt: string;
  envelope: EncryptedEnvelope;
}

export interface DecryptedTokenPayload {
  refreshToken: string;
}

async function writeAtomic(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function readJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function readYouTubeSettings(): Promise<YouTubeSettings> {
  const loaded = await readJson<Partial<YouTubeSettings>>(SETTINGS_FILE, {});
  return {
    ...DEFAULT_YOUTUBE_SETTINGS,
    ...loaded,
  };
}

export async function writeYouTubeSettings(settings: YouTubeSettings): Promise<void> {
  await writeAtomic(SETTINGS_FILE, settings);
}

export async function readQuotaLedger(): Promise<PersistedQuotaLedger> {
  const fallback: PersistedQuotaLedger = {
    datePt: getPacificDateString(),
    uploadsUsed: 0,
    usedUnits: 0,
    entries: [],
  };
  const loaded = await readJson<Partial<PersistedQuotaLedger>>(QUOTA_FILE, fallback);
  const normalized = normalizeQuotaLedger({
    datePt: typeof loaded.datePt === 'string' ? loaded.datePt : fallback.datePt,
    uploadsUsed: typeof loaded.uploadsUsed === 'number' ? loaded.uploadsUsed : undefined,
    usedUnits: typeof loaded.usedUnits === 'number' ? loaded.usedUnits : 0,
    entries: Array.isArray(loaded.entries) ? loaded.entries : [],
  });
  if (normalized.datePt !== loaded.datePt) {
    await writeAtomic(QUOTA_FILE, normalized);
  }
  return normalized;
}

export async function writeQuotaLedger(ledger: PersistedQuotaLedger): Promise<void> {
  await writeAtomic(QUOTA_FILE, ledger);
}

export async function readYouTubeUploads(): Promise<YouTubeUploadRecord[]> {
  const loaded = await readJson<YouTubeUploadRecord[]>(UPLOADS_FILE, []);
  return Array.isArray(loaded) ? loaded : [];
}

export async function writeYouTubeUploads(uploads: YouTubeUploadRecord[]): Promise<void> {
  await writeAtomic(UPLOADS_FILE, uploads.slice(0, 100));
}

export async function upsertYouTubeUpload(record: YouTubeUploadRecord): Promise<void> {
  const uploads = await readYouTubeUploads();
  const idx = uploads.findIndex((u) => u.id === record.id);
  const next = [...uploads];
  if (idx >= 0) {
    next[idx] = record;
  } else {
    next.unshift(record);
  }
  await writeYouTubeUploads(next);
}

export async function readPersistentVault(): Promise<PersistedYouTubeVault | null> {
  try {
    const raw = await fs.readFile(VAULT_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedYouTubeVault>;
    if (!parsed.channel || !parsed.envelope) return null;
    return parsed as PersistedYouTubeVault;
  } catch {
    return null;
  }
}

export async function savePersistentVault(params: {
  refreshToken: string;
  channel: YouTubeChannelInfo;
  scopes: string[];
  encryptionSecret: string;
}): Promise<PersistedYouTubeVault> {
  const envelope = encryptSecretJson<DecryptedTokenPayload>(
    { refreshToken: params.refreshToken },
    params.encryptionSecret
  );
  const vault: PersistedYouTubeVault = {
    channel: params.channel,
    scopes: params.scopes,
    updatedAt: new Date().toISOString(),
    envelope,
  };
  await writeAtomic(VAULT_FILE, vault);
  return vault;
}

export function decryptPersistentRefreshToken(
  vault: PersistedYouTubeVault,
  encryptionSecret: string
): string {
  const payload = decryptSecretJson<DecryptedTokenPayload>(vault.envelope, encryptionSecret);
  if (!payload.refreshToken) {
    throw new Error('Decrypted YouTube vault did not contain a refresh token.');
  }
  return payload.refreshToken;
}

export async function clearPersistentVault(): Promise<void> {
  await fs.rm(VAULT_FILE, { force: true }).catch(() => undefined);
}
