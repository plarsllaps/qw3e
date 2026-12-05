import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  VideoRun,
  YouTubePrivacyStatus,
  YouTubeUploadRecord,
  YouTubeUploadVariant,
} from '../../shared/types';
import { getRunOutputDir, logEvent, readState } from '../pipeline/storage';
import {
  YOUTUBE_QUOTA_COSTS,
  buildYouTubeVideoMetadata,
  canAffordQuota,
  computeUploadRetryBackoffMs,
  getNextPacificMidnightIso,
  pickTitleVariant,
  recordQuotaUsage,
} from './quotaLogic';
import {
  getValidYouTubeAccessToken,
  isPersistentYouTubeReadyForWorker,
} from './youtubeAuth';
import {
  readQuotaLedger,
  readYouTubeSettings,
  readYouTubeUploads,
  upsertYouTubeUpload,
  writeQuotaLedger,
} from './youtubeStore';

let activeUploadPromise: Promise<void> | null = null;

function resolveVariantFilePath(runId: string, variant: YouTubeUploadVariant): string {
  const dir = path.resolve(getRunOutputDir(runId));
  const filename = variant === 'shorts' ? 'shorts.mp4' : 'landscape.mp4';
  const resolved = path.resolve(dir, filename);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Invalid video artifact path');
  }
  return resolved;
}

async function uploadMp4ToYouTubeResumable(params: {
  accessToken: string;
  filePath: string;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: YouTubePrivacyStatus;
  onSessionInitiated: () => Promise<void>;
}): Promise<{ youtubeVideoId: string }> {
  const stat = await fs.stat(params.filePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error('Rendered MP4 file is missing or empty.');
  }

  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(stat.size),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: params.title,
          description: params.description,
          tags: params.tags,
          categoryId: '28', // Science & Technology
        },
        status: {
          privacyStatus: params.privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube resumable init failed (${initRes.status}): ${errText.slice(0, 260)}`);
  }

  // Consumes 1 call from the dedicated videos.insert daily allocation (100/day default)
  await params.onSessionInitiated();

  const uploadUri = initRes.headers.get('location');
  if (!uploadUri) {
    throw new Error('YouTube API did not return a resumable upload Location header.');
  }

  const videoBytes = await fs.readFile(params.filePath);
  const putRes = await fetch(uploadUri, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(videoBytes.byteLength),
    },
    body: videoBytes,
    signal: AbortSignal.timeout(180_000),
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`YouTube binary upload failed (${putRes.status}): ${errText.slice(0, 260)}`);
  }

  const uploaded = (await putRes.json()) as { id?: string };
  if (!uploaded.id) {
    throw new Error('YouTube upload succeeded without returning a video ID.');
  }

  return { youtubeVideoId: uploaded.id };
}

export async function executeUploadRecord(
  recordId: string,
  sessionToken?: string
): Promise<YouTubeUploadRecord> {
  const uploads = await readYouTubeUploads();
  const record = uploads.find((u) => u.id === recordId);
  if (!record) {
    throw new Error(`Upload record ${recordId} not found.`);
  }

  const [state, settings, ledger] = await Promise.all([
    readState(),
    readYouTubeSettings(),
    readQuotaLedger(),
  ]);

  const run = state.runs.find((r) => r.id === record.runId);
  if (!run) {
    const failed: YouTubeUploadRecord = {
      ...record,
      status: 'failed',
      error: `Associated video run ${record.runId} no longer exists.`,
    };
    await upsertYouTubeUpload(failed);
    return failed;
  }

  const quotaCheck = canAffordQuota(ledger, settings, 'videos.insert');
  if (!quotaCheck.allowed) {
    const deferred: YouTubeUploadRecord = {
      ...record,
      status: 'retrying',
      nextRetryAt: getNextPacificMidnightIso(),
      error: quotaCheck.reason,
    };
    await upsertYouTubeUpload(deferred);
    await logEvent('warn', 'youtube', `Deferred ${record.variant} upload due to daily quota guard`, quotaCheck.reason);
    return deferred;
  }

  const uploading: YouTubeUploadRecord = {
    ...record,
    status: 'uploading',
    error: undefined,
    nextRetryAt: undefined,
  };
  await upsertYouTubeUpload(uploading);

  try {
    const { accessToken } = await getValidYouTubeAccessToken(sessionToken);
    const filePath = resolveVariantFilePath(run.id, record.variant);
    const meta = buildYouTubeVideoMetadata({
      script: run.script,
      sourceUrl: run.topic.url,
      variant: record.variant,
      titleVariant: record.titleVariantUsed,
    });

    const { youtubeVideoId } = await uploadMp4ToYouTubeResumable({
      accessToken,
      filePath,
      title: meta.title,
      description: meta.description,
      tags: meta.tags,
      privacyStatus: record.privacyStatus,
      onSessionInitiated: async () => {
        const latestLedger = await readQuotaLedger();
        await writeQuotaLedger(
          recordQuotaUsage(
            latestLedger,
            'videos.insert',
            `Uploaded ${record.variant}: ${meta.title.slice(0, 60)}`
          )
        );
      },
    });

    const youtubeUrl =
      record.variant === 'shorts'
        ? `https://youtube.com/shorts/${youtubeVideoId}`
        : `https://www.youtube.com/watch?v=${youtubeVideoId}`;

    const completed: YouTubeUploadRecord = {
      ...uploading,
      status: 'uploaded',
      youtubeVideoId,
      youtubeUrl,
      quotaCost: YOUTUBE_QUOTA_COSTS['videos.insert'],
      uploadedAt: new Date().toISOString(),
    };
    await upsertYouTubeUpload(completed);
    await logEvent(
      'info',
      'youtube',
      `Uploaded ${record.variant} video "${meta.title}" (${youtubeVideoId})`,
      youtubeUrl
    );
    return completed;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logEvent(
      'error',
      'youtube',
      `YouTube upload failed (${record.variant}, attempt ${record.attempt}/${record.maxRetries + 1})`,
      message
    );

    const isRetryable = uploading.attempt <= uploading.maxRetries;
    const delayMs = computeUploadRetryBackoffMs(uploading.attempt);
    const failedOrRetrying: YouTubeUploadRecord = isRetryable
      ? {
          ...uploading,
          status: 'retrying',
          nextRetryAt: new Date(Date.now() + delayMs).toISOString(),
          error: message,
        }
      : {
          ...uploading,
          status: 'failed',
          error: message,
        };

    await upsertYouTubeUpload(failedOrRetrying);
    return failedOrRetrying;
  }
}

export async function queueRunUploads(params: {
  run: VideoRun;
  variants?: YouTubeUploadVariant[];
  privacyStatus?: YouTubePrivacyStatus;
  titleVariant?: 'A' | 'B';
  sessionToken?: string;
  executeImmediately?: boolean;
}): Promise<YouTubeUploadRecord[]> {
  const [settings, existingUploads] = await Promise.all([
    readYouTubeSettings(),
    readYouTubeUploads(),
  ]);

  const variants: YouTubeUploadVariant[] =
    params.variants && params.variants.length > 0
      ? params.variants
      : ([
          settings.uploadLandscape ? 'landscape' : null,
          settings.uploadShorts ? 'shorts' : null,
        ].filter(Boolean) as YouTubeUploadVariant[]);

  if (variants.length === 0) {
    throw new Error('Select at least one format (16:9 Landscape or 9:16 Shorts) to upload.');
  }

  const chosenTitleVariant = pickTitleVariant(
    settings.abTitleStrategy,
    existingUploads.length,
    params.titleVariant
  );
  const chosenPrivacy = params.privacyStatus ?? settings.defaultPrivacyStatus;
  const nowIso = new Date().toISOString();

  const createdRecords: YouTubeUploadRecord[] = [];
  for (const variant of variants) {
    const meta = buildYouTubeVideoMetadata({
      script: params.run.script,
      sourceUrl: params.run.topic.url,
      variant,
      titleVariant: chosenTitleVariant,
    });

    const record: YouTubeUploadRecord = {
      id: `yt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      runId: params.run.id,
      variant,
      title: meta.title,
      titleVariantUsed: chosenTitleVariant,
      privacyStatus: chosenPrivacy,
      status: 'queued',
      attempt: 1,
      maxRetries: settings.maxUploadRetries,
      quotaCost: YOUTUBE_QUOTA_COSTS['videos.insert'],
      createdAt: nowIso,
    };
    await upsertYouTubeUpload(record);
    createdRecords.push(record);
  }

  if (params.executeImmediately !== false) {
    const results: YouTubeUploadRecord[] = [];
    for (const rec of createdRecords) {
      results.push(await executeUploadRecord(rec.id, params.sessionToken));
    }
    return results;
  }

  return createdRecords;
}

export async function retryUploadNow(
  uploadId: string,
  sessionToken?: string
): Promise<YouTubeUploadRecord> {
  const uploads = await readYouTubeUploads();
  const found = uploads.find((u) => u.id === uploadId);
  if (!found) {
    throw new Error('Upload record not found');
  }
  if (found.status === 'uploaded') {
    return found;
  }

  const updated: YouTubeUploadRecord = {
    ...found,
    attempt: found.attempt + 1,
    status: 'queued',
    nextRetryAt: undefined,
  };
  await upsertYouTubeUpload(updated);
  return executeUploadRecord(updated.id, sessionToken);
}

export async function processDueYouTubeUploads(): Promise<void> {
  if (activeUploadPromise) return;
  const persistentReady = await isPersistentYouTubeReadyForWorker();
  if (!persistentReady) return;

  const uploads = await readYouTubeUploads();
  const nowMs = Date.now();

  const due = uploads.find(
    (u) =>
      u.status === 'queued' ||
      (u.status === 'retrying' && u.nextRetryAt && Date.parse(u.nextRetryAt) <= nowMs)
  );

  if (!due) return;

  const bumped: YouTubeUploadRecord =
    due.status === 'retrying' ? { ...due, attempt: due.attempt + 1 } : due;
  if (bumped !== due) {
    await upsertYouTubeUpload(bumped);
  }

  activeUploadPromise = executeUploadRecord(bumped.id)
    .then(() => undefined)
    .finally(() => {
      activeUploadPromise = null;
    });
  await activeUploadPromise;
}
