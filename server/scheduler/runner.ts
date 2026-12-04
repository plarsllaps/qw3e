import crypto from 'node:crypto';
import type { ScheduledJobRecord } from '../../shared/types';
import { executeEndToEndPipeline } from '../pipeline/runPipelineJob';
import { logEvent } from '../pipeline/storage';
import { readAnalyticsStore } from '../analytics/analyticsStore';
import { syncYouTubeAnalytics } from '../analytics/youtubeAnalytics';
import { isPersistentYouTubeReadyForWorker } from '../youtube/youtubeAuth';
import { readYouTubeSettings, readYouTubeUploads } from '../youtube/youtubeStore';
import { processDueYouTubeUploads, queueRunUploads } from '../youtube/youtubeUploader';
import {
  computeOptimalPostingSlots,
  computeRetryBackoffMs,
  findDueSlot,
} from './scheduleLogic';
import {
  isStandaloneWorkerAlive,
  readScheduleState,
  writeScheduleState,
  writeStandaloneHeartbeat,
} from './scheduleStore';

let activeJobPromise: Promise<void> | null = null;
let schedulerInterval: NodeJS.Timeout | null = null;
let lastBackgroundAnalyticsAttemptMs = 0;

async function upsertJob(record: ScheduledJobRecord): Promise<void> {
  const state = await readScheduleState();
  const existingIdx = state.jobs.findIndex((j) => j.id === record.id);
  const nextJobs = [...state.jobs];
  if (existingIdx >= 0) {
    nextJobs[existingIdx] = record;
  } else {
    nextJobs.unshift(record);
  }
  await writeScheduleState({
    ...state,
    jobs: nextJobs.slice(0, 50),
  });
}

async function executeJob(job: ScheduledJobRecord, forceRefreshSources: boolean): Promise<void> {
  const runningJob: ScheduledJobRecord = {
    ...job,
    status: 'running',
    error: undefined,
    nextRetryAt: undefined,
  };
  await upsertJob(runningJob);

  try {
    const run = await executeEndToEndPipeline({
      forceRefreshSources,
    });

    await upsertJob({
      ...runningJob,
      status: 'completed',
      finishedAt: new Date().toISOString(),
      runId: run.id,
      videoTitle: run.script.title,
    });

    // Trigger Phase 3 background YouTube upload if persistent auth + auto-upload are enabled
    try {
      const [ytSettings, persistentReady] = await Promise.all([
        readYouTubeSettings(),
        isPersistentYouTubeReadyForWorker(),
      ]);
      if (ytSettings.autoUploadOnWorkerComplete && persistentReady) {
        await queueRunUploads({ run, executeImmediately: true });
      }
    } catch (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
      await logEvent('error', 'youtube', 'Auto-upload after worker render failed', msg);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'system', `Background job ${job.slotLabel} attempt ${job.attempt} failed`, message);

    if (job.attempt <= job.maxRetries) {
      const delayMs = computeRetryBackoffMs(job.attempt);
      const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
      await upsertJob({
        ...runningJob,
        status: 'retrying',
        error: message,
        nextRetryAt,
      });
    } else {
      await upsertJob({
        ...runningJob,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        error: message,
      });
    }
  }
}

export async function runSchedulerTick(mode: 'embedded' | 'standalone'): Promise<void> {
  if (mode === 'standalone') {
    await writeStandaloneHeartbeat(process.pid);
  } else if (await isStandaloneWorkerAlive()) {
    // Standalone worker process is actively managing the schedule
    return;
  }

  const now = new Date();
  let state = await readScheduleState();

  // Apply analytics-driven posting window optimization once enough samples exist
  if (state.config.autoAdjustFromAnalytics) {
    const rec = computeOptimalPostingSlots(state.analyticsSamples, state.config);
    if (
      rec.mode === 'analytics_optimized' &&
      (rec.recommendedSlot1 !== state.config.slot1Time || rec.recommendedSlot2 !== state.config.slot2Time)
    ) {
      state = {
        ...state,
        config: {
          ...state.config,
          slot1Time: rec.recommendedSlot1,
          slot2Time: rec.recommendedSlot2,
        },
      };
      await logEvent('info', 'system', rec.rationale);
    }
  }

  await writeScheduleState({
    ...state,
    lastTickAt: now.toISOString(),
  });

  // Process any pending or retrying YouTube uploads whenever persistent OAuth is unlocked
  await processDueYouTubeUploads().catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'youtube', 'Background upload retry tick failed', msg);
  });

  // Periodically refresh YouTube Analytics every 6 hours when persistent auth & uploaded videos exist
  const sixHoursMs = 6 * 3600_000;
  if (now.getTime() - lastBackgroundAnalyticsAttemptMs > sixHoursMs) {
    lastBackgroundAnalyticsAttemptMs = now.getTime();
    try {
      const [persistentReady, uploads, analyticsStore] = await Promise.all([
        isPersistentYouTubeReadyForWorker(),
        readYouTubeUploads(),
        readAnalyticsStore(),
      ]);
      const hasUploaded = uploads.some((u) => u.status === 'uploaded');
      const lastSyncMs = analyticsStore.lastSyncedAt ? Date.parse(analyticsStore.lastSyncedAt) : 0;
      if (persistentReady && hasUploaded && now.getTime() - lastSyncMs > sixHoursMs) {
        await syncYouTubeAnalytics();
      }
    } catch (syncErr) {
      const msg = syncErr instanceof Error ? syncErr.message : String(syncErr);
      await logEvent('warn', 'youtube', 'Background analytics sync skipped', msg);
    }
  }

  if (!state.config.enabled || activeJobPromise) {
    return;
  }

  // 1. Check pending retries whose backoff timer elapsed
  const dueRetry = state.jobs.find(
    (j) =>
      j.status === 'retrying' &&
      j.nextRetryAt &&
      Date.parse(j.nextRetryAt) <= now.getTime()
  );

  if (dueRetry) {
    const retryJob: ScheduledJobRecord = {
      ...dueRetry,
      attempt: dueRetry.attempt + 1,
    };
    activeJobPromise = executeJob(retryJob, false).finally(() => {
      activeJobPromise = null;
    });
    return;
  }

  // 2. Check twice-daily due slot
  const dueSlot = findDueSlot(now, state.config, state.executedSlotKeys);
  if (!dueSlot) {
    return;
  }

  const nextExecuted = [...state.executedSlotKeys, dueSlot.slotKey].slice(-60);
  await writeScheduleState({
    ...state,
    lastTickAt: now.toISOString(),
    executedSlotKeys: nextExecuted,
  });

  const job: ScheduledJobRecord = {
    id: `job-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    slotKey: dueSlot.slotKey,
    slotLabel: dueSlot.slotLabel,
    trigger: 'scheduled',
    scheduledFor: dueSlot.scheduledIso,
    startedAt: now.toISOString(),
    status: 'running',
    attempt: 1,
    maxRetries: state.config.maxRetries,
  };

  await logEvent('info', 'system', `Background worker triggered ${dueSlot.slotLabel}`);
  activeJobPromise = executeJob(job, true).finally(() => {
    activeJobPromise = null;
  });
}

export async function triggerManualBackgroundJob(): Promise<ScheduledJobRecord> {
  if (activeJobPromise) {
    throw new Error('A background pipeline job is already running.');
  }

  const state = await readScheduleState();
  const now = new Date();
  const job: ScheduledJobRecord = {
    id: `job-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    slotKey: `manual-${now.toISOString()}`,
    slotLabel: 'Manual Background Run',
    trigger: 'manual',
    scheduledFor: now.toISOString(),
    startedAt: now.toISOString(),
    status: 'running',
    attempt: 1,
    maxRetries: state.config.maxRetries,
  };

  await upsertJob(job);
  await logEvent('info', 'system', 'Queued manual background worker job');

  activeJobPromise = executeJob(job, false).finally(() => {
    activeJobPromise = null;
  });

  return job;
}

export function startSchedulerLoop(mode: 'embedded' | 'standalone', intervalMs: number = 20_000): () => void {
  if (schedulerInterval) {
    return () => stopSchedulerLoop();
  }

  void runSchedulerTick(mode).catch((err) => {
    console.error('Initial scheduler tick failed:', err);
  });

  schedulerInterval = setInterval(() => {
    void runSchedulerTick(mode).catch((err) => {
      console.error('Scheduler tick failed:', err);
    });
  }, intervalMs);

  return () => stopSchedulerLoop();
}

export function stopSchedulerLoop(): void {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
