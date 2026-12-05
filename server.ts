import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import type {
  GeminiVoiceName,
  GeneratedScript,
  PipelineConfig,
  TopicItem,
  TtsProvider,
  VideoFormat,
  VideoResolution,
  VideoRun,
  YouTubeAuthMode,
  YouTubePrivacyStatus,
  YouTubeSettings,
  YouTubeStatePayload,
  YouTubeUploadVariant,
} from './shared/types';
import { annotateAndRankTopics } from './server/pipeline/dedup';
import { fetchAllContentSources } from './server/pipeline/sources';
import { generateVideoScript } from './server/pipeline/scriptGenerator';
import { synthesizeVoiceover } from './server/pipeline/ttsEngine';
import { renderDualFormatVideos } from './server/pipeline/videoRenderer';
import { executeEndToEndPipeline } from './server/pipeline/runPipelineJob';
import {
  clearLogs,
  getFullStatePayload,
  getRunOutputDir,
  logEvent,
  readState,
  writeState,
} from './server/pipeline/storage';
import { isValidTimeString, safeTimezone } from './server/scheduler/scheduleLogic';
import {
  getSchedulePayload,
  readScheduleState,
  writeScheduleState,
} from './server/scheduler/scheduleStore';
import {
  startSchedulerLoop,
  triggerManualBackgroundJob,
} from './server/scheduler/runner';
import { buildQuotaState } from './server/youtube/quotaLogic';
import {
  createYouTubeAuthUrl,
  disconnectYouTubeAuth,
  getYouTubeAuthStatus,
  handleYouTubeOAuthCallback,
  unlockPersistentVault,
} from './server/youtube/youtubeAuth';
import {
  readQuotaLedger,
  readYouTubeSettings,
  readYouTubeUploads,
  writeYouTubeSettings,
} from './server/youtube/youtubeStore';
import { queueRunUploads, retryUploadNow } from './server/youtube/youtubeUploader';
import {
  getAnalyticsDashboard,
  syncYouTubeAnalytics,
} from './server/analytics/youtubeAnalytics';
import { computeOptimalPostingSlots } from './server/scheduler/scheduleLogic';
import { selectAdaptiveFormat } from './server/optimizer/selfOptimizeLogic';
import { readSelfOptimizationState } from './server/optimizer/selfOptimizeStore';
import {
  resetOptimizerToBaseline,
  rollbackToRevision,
  runSelfOptimization,
  updateOptimizerGuardrails,
} from './server/optimizer/selfOptimizer';
import type { SelfOptimizeGuardrails } from './shared/types';

const PORT = Number(process.env.PORT) || 3000;

function mediaUrl(runId: string, filename: string): string {
  return `/api/media/${encodeURIComponent(runId)}/${encodeURIComponent(filename)}`;
}

function extractBearerToken(req: express.Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  const token = header.slice(7).trim();
  return token || undefined;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function buildYouTubeStatePayload(
  sessionToken?: string,
  requestedOrigin?: string
): Promise<YouTubeStatePayload> {
  const [auth, settings, ledger, uploads] = await Promise.all([
    getYouTubeAuthStatus({ sessionToken, requestedOrigin }),
    readYouTubeSettings(),
    readQuotaLedger(),
    readYouTubeUploads(),
  ]);
  return {
    auth,
    quota: buildQuotaState(ledger, settings),
    settings,
    uploads: uploads.slice(0, 40),
  };
}

async function createApp(): Promise<express.Express> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      phase: 4,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      youtubeOAuthConfigured: Boolean(
        process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET
      ),
    });
  });

  app.get('/api/state', async (_req, res) => {
    try {
      const payload = await getFullStatePayload();
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/sources/fetch', async (_req, res) => {
    try {
      const { topics, result } = await fetchAllContentSources();
      const payload = await getFullStatePayload();
      res.json({ result, topics, state: payload });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await logEvent('error', 'sources', 'Source fetch endpoint failed', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/config', async (req, res) => {
    try {
      const incoming = req.body as Partial<PipelineConfig>;
      const state = await readState();
      const nextConfig: PipelineConfig = {
        ...state.config,
        githubRepos: Array.isArray(incoming.githubRepos)
          ? incoming.githubRepos.map((s) => String(s).trim()).filter(Boolean)
          : state.config.githubRepos,
        rssFeeds: Array.isArray(incoming.rssFeeds)
          ? incoming.rssFeeds.map((s) => String(s).trim()).filter(Boolean)
          : state.config.rssFeeds,
        hnMinScore:
          typeof incoming.hnMinScore === 'number' && Number.isFinite(incoming.hnMinScore)
            ? Math.max(1, Math.min(500, incoming.hnMinScore))
            : state.config.hnMinScore,
        defaultTtsProvider:
          incoming.defaultTtsProvider === 'gemini' || incoming.defaultTtsProvider === 'flite'
            ? incoming.defaultTtsProvider
            : state.config.defaultTtsProvider,
        defaultTtsVoice: incoming.defaultTtsVoice ?? state.config.defaultTtsVoice,
        defaultResolution:
          incoming.defaultResolution === '720p' || incoming.defaultResolution === '1080p'
            ? incoming.defaultResolution
            : state.config.defaultResolution,
      };
      await writeState({ ...state, config: nextConfig });
      await logEvent('info', 'system', 'Updated pipeline configuration');
      res.json(await getFullStatePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/pipeline/script', async (req, res) => {
    try {
      const {
        topicId,
        format,
        ttsProvider,
        ttsVoice,
        resolution,
      } = req.body as {
        topicId?: string;
        format?: VideoFormat;
        ttsProvider?: TtsProvider;
        ttsVoice?: GeminiVoiceName;
        resolution?: VideoResolution;
      };

      const [state, optState] = await Promise.all([readState(), readSelfOptimizationState()]);
      const freshTopics = state.topics.filter((t) => !t.onCooldown);
      const selectedTopic: TopicItem | undefined =
        (topicId ? state.topics.find((t) => t.id === topicId) : undefined) ??
        freshTopics[0] ??
        state.topics[0];

      if (!selectedTopic) {
        res.status(400).json({ error: 'No topics available. Fetch sources first.' });
        return;
      }

      const chosenFormat =
        format ?? selectAdaptiveFormat(state.runs.map((r) => r.format), optState.genome.formatWeights);
      const related = freshTopics.filter((t) => t.id !== selectedTopic.id).slice(0, 3);

      const script = await generateVideoScript(selectedTopic, chosenFormat, related, optState.genome);
      const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

      const newRun: VideoRun = {
        id: runId,
        createdAt: new Date().toISOString(),
        status: 'scripted',
        format: chosenFormat,
        topic: selectedTopic,
        script,
        ttsProvider: ttsProvider ?? state.config.defaultTtsProvider,
        ttsVoice: ttsVoice ?? optState.genome.preferredVoice ?? state.config.defaultTtsVoice,
        resolution: resolution ?? state.config.defaultResolution,
      };

      await writeState({
        ...state,
        runs: [newRun, ...state.runs].slice(0, 30),
      });

      res.json({ run: newRun, state: await getFullStatePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/runs/:id/script', async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body as Partial<GeneratedScript>;
      const state = await readState();
      const idx = state.runs.findIndex((r) => r.id === id);
      if (idx === -1) {
        res.status(404).json({ error: 'Run not found' });
        return;
      }

      const current = state.runs[idx];
      const updatedRun: VideoRun = {
        ...current,
        script: {
          ...current.script,
          title: typeof updates.title === 'string' ? updates.title : current.script.title,
          titleVariantB:
            typeof updates.titleVariantB === 'string'
              ? updates.titleVariantB
              : current.script.titleVariantB,
          fullNarration:
            typeof updates.fullNarration === 'string'
              ? updates.fullNarration
              : current.script.fullNarration,
        },
      };

      const runs = [...state.runs];
      runs[idx] = updatedRun;
      await writeState({ ...state, runs });
      res.json({ run: updatedRun, state: await getFullStatePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/pipeline/voiceover', async (req, res) => {
    try {
      const { runId, ttsProvider, ttsVoice } = req.body as {
        runId: string;
        ttsProvider?: TtsProvider;
        ttsVoice?: GeminiVoiceName;
      };

      const state = await readState();
      const idx = state.runs.findIndex((r) => r.id === runId);
      if (idx === -1) {
        res.status(404).json({ error: 'Run not found' });
        return;
      }

      const run = state.runs[idx];
      const provider = ttsProvider ?? run.ttsProvider;
      const voice = ttsVoice ?? run.ttsVoice;
      const outDir = getRunOutputDir(run.id);

      const { durationSec, actualProvider } = await synthesizeVoiceover({
        text: run.script.fullNarration,
        provider,
        voice,
        outputDir: outDir,
      });

      const updatedRun: VideoRun = {
        ...run,
        status: 'voiced',
        ttsProvider: actualProvider,
        ttsVoice: voice,
        audioUrl: `${mediaUrl(run.id, 'voiceover.wav')}?t=${Date.now()}`,
        audioDurationSec: durationSec,
        landscapeVideoUrl: undefined,
        shortsVideoUrl: undefined,
        stockMediaUsed: undefined,
        error: undefined,
      };

      const runs = [...state.runs];
      runs[idx] = updatedRun;
      await writeState({ ...state, runs });

      res.json({ run: updatedRun, state: await getFullStatePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await logEvent('error', 'tts', 'Voiceover synthesis failed', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/pipeline/render', async (req, res) => {
    try {
      const { runId, resolution } = req.body as {
        runId: string;
        resolution?: VideoResolution;
      };

      const state = await readState();
      const idx = state.runs.findIndex((r) => r.id === runId);
      if (idx === -1) {
        res.status(404).json({ error: 'Run not found' });
        return;
      }

      const run = state.runs[idx];
      const outDir = getRunOutputDir(run.id);
      const wavPath = path.join(outDir, 'voiceover.wav');

      try {
        await fs.access(wavPath);
      } catch {
        res.status(400).json({ error: 'Voiceover WAV not found. Synthesize voiceover before rendering.' });
        return;
      }

      const optState = await readSelfOptimizationState();
      const chosenRes = resolution ?? run.resolution;
      const { stockMediaUsed } = await renderDualFormatVideos({
        script: run.script,
        topic: run.topic,
        wavPath,
        audioDurationSec: run.audioDurationSec ?? 30,
        resolution: chosenRes,
        outputDir: outDir,
        genome: optState.genome,
      });

      const updatedRun: VideoRun = {
        ...run,
        status: 'rendered',
        resolution: chosenRes,
        landscapeVideoUrl: `${mediaUrl(run.id, 'landscape.mp4')}?t=${Date.now()}`,
        shortsVideoUrl: `${mediaUrl(run.id, 'shorts.mp4')}?t=${Date.now()}`,
        stockMediaUsed,
        error: undefined,
      };

      const runs = [...state.runs];
      runs[idx] = updatedRun;

      // Record topic in 7-day deduplication history
      const newRecord = {
        topicKey: run.topic.topicKey,
        title: run.topic.title,
        url: run.topic.url,
        format: run.format,
        coveredAt: new Date().toISOString(),
      };
      const filteredHistory = state.history.filter(
        (h) => h.topicKey !== newRecord.topicKey && h.url !== newRecord.url
      );
      const nextHistory = [newRecord, ...filteredHistory].slice(0, 200);
      const nextTopics = annotateAndRankTopics(state.topics, nextHistory);

      await writeState({
        ...state,
        runs,
        history: nextHistory,
        topics: nextTopics,
      });

      res.json({ run: updatedRun, state: await getFullStatePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/pipeline/run-all', async (req, res) => {
    try {
      const {
        topicId,
        format,
        ttsProvider,
        ttsVoice,
        resolution,
      } = req.body as {
        topicId?: string;
        format?: VideoFormat;
        ttsProvider?: TtsProvider;
        ttsVoice?: GeminiVoiceName;
        resolution?: VideoResolution;
      };

      const completedRun = await executeEndToEndPipeline({
        topicId,
        format,
        ttsProvider,
        ttsVoice,
        resolution,
      });

      res.json({ run: completedRun, state: await getFullStatePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await logEvent('error', 'system', 'End-to-end pipeline run failed', msg);
      res.status(500).json({ error: msg });
    }
  });

  app.get('/api/schedule', async (_req, res) => {
    try {
      res.json(await getSchedulePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/schedule', async (req, res) => {
    try {
      const incoming = req.body as {
        enabled?: boolean;
        slot1Time?: string;
        slot2Time?: string;
        timezone?: string;
        autoAdjustFromAnalytics?: boolean;
        maxRetries?: number;
        catchUpMinutes?: number;
      };

      const current = await readScheduleState();
      const nextConfig = {
        ...current.config,
        enabled: typeof incoming.enabled === 'boolean' ? incoming.enabled : current.config.enabled,
        slot1Time:
          incoming.slot1Time && isValidTimeString(incoming.slot1Time)
            ? incoming.slot1Time.trim()
            : current.config.slot1Time,
        slot2Time:
          incoming.slot2Time && isValidTimeString(incoming.slot2Time)
            ? incoming.slot2Time.trim()
            : current.config.slot2Time,
        timezone: incoming.timezone ? safeTimezone(incoming.timezone) : current.config.timezone,
        autoAdjustFromAnalytics:
          typeof incoming.autoAdjustFromAnalytics === 'boolean'
            ? incoming.autoAdjustFromAnalytics
            : current.config.autoAdjustFromAnalytics,
        maxRetries:
          typeof incoming.maxRetries === 'number' && Number.isFinite(incoming.maxRetries)
            ? Math.max(0, Math.min(5, Math.round(incoming.maxRetries)))
            : current.config.maxRetries,
        catchUpMinutes:
          typeof incoming.catchUpMinutes === 'number' && Number.isFinite(incoming.catchUpMinutes)
            ? Math.max(15, Math.min(360, Math.round(incoming.catchUpMinutes)))
            : current.config.catchUpMinutes,
      };

      await writeScheduleState({
        ...current,
        config: nextConfig,
      });
      await logEvent(
        'info',
        'system',
        `Updated twice-daily schedule: ${nextConfig.slot1Time} & ${nextConfig.slot2Time} (${nextConfig.timezone})`
      );
      res.json(await getSchedulePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/schedule/toggle', async (_req, res) => {
    try {
      const current = await readScheduleState();
      const nextEnabled = !current.config.enabled;
      await writeScheduleState({
        ...current,
        config: {
          ...current.config,
          enabled: nextEnabled,
        },
      });
      await logEvent('info', 'system', `Background scheduler ${nextEnabled ? 'resumed' : 'paused'}`);
      res.json(await getSchedulePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/schedule/trigger', async (_req, res) => {
    try {
      const job = await triggerManualBackgroundJob();
      res.json({ job, schedule: await getSchedulePayload() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(409).json({ error: msg });
    }
  });

  // Phase 3: YouTube OAuth, Quota Guard & Upload Queue
  app.get('/api/youtube/status', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const originHeader = typeof req.query.origin === 'string' ? req.query.origin : undefined;
      res.json(await buildYouTubeStatePayload(sessionToken, originHeader));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/youtube/url', (req, res) => {
    try {
      const { mode, origin, vaultPassphrase } = req.body as {
        mode?: YouTubeAuthMode;
        origin?: string;
        vaultPassphrase?: string;
      };
      const authMode: YouTubeAuthMode =
        mode === 'session_only' ? 'session_only' : 'encrypted_persistent';
      const result = createYouTubeAuthUrl({
        mode: authMode,
        requestedOrigin: origin,
        vaultPassphrase,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  app.get(['/api/auth/youtube/callback', '/api/auth/youtube/callback/'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const oauthError = typeof req.query.error === 'string' ? req.query.error : undefined;

    const outcome = await handleYouTubeOAuthCallback({
      code,
      state,
      error: oauthError,
    });

    const postMessagePayload = outcome.ok
      ? {
          type: 'OAUTH_AUTH_SUCCESS',
          mode: outcome.mode,
          channelTitle: outcome.channelTitle,
          sessionToken: outcome.sessionToken,
        }
      : {
          type: 'OAUTH_AUTH_ERROR',
          error: outcome.message,
        };

    const serializedPayload = JSON.stringify(postMessagePayload).replace(/</g, '\\u003c');
    const heading = outcome.ok
      ? `Connected ${escapeHtml(outcome.channelTitle)}`
      : 'YouTube authorization failed';
    const detail = outcome.ok
      ? 'You can close this window and return to CodePulse Studio.'
      : escapeHtml(outcome.message);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>CodePulse YouTube Auth</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0B0F17;color:#F8FAFC;padding:24px;">
    <h2 style="margin:0 0 8px 0;">${heading}</h2>
    <p style="color:#94A3B8;font-size:14px;">${detail}</p>
    <script>
      (function () {
        var payload = ${serializedPayload};
        if (window.opener) {
          try {
            window.opener.postMessage(payload, window.location.origin);
          } catch (e) {}
          if (payload.type === 'OAUTH_AUTH_SUCCESS') {
            setTimeout(function () { window.close(); }, 350);
          }
        }
      })();
    </script>
  </body>
</html>`);
  });

  app.post('/api/youtube/unlock', async (req, res) => {
    try {
      const { passphrase } = req.body as { passphrase?: string };
      if (!passphrase || passphrase.trim().length < 8) {
        res.status(400).json({ error: 'Passphrase must be at least 8 characters.' });
        return;
      }
      await unlockPersistentVault(passphrase);
      res.json(await buildYouTubeStatePayload(extractBearerToken(req)));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(401).json({ error: msg });
    }
  });

  app.post('/api/youtube/logout', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      await disconnectYouTubeAuth(sessionToken);
      res.json(await buildYouTubeStatePayload(undefined));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/youtube/settings', async (req, res) => {
    try {
      const incoming = req.body as Partial<YouTubeSettings>;
      const current = await readYouTubeSettings();
      const next: YouTubeSettings = {
        ...current,
        autoUploadOnWorkerComplete:
          typeof incoming.autoUploadOnWorkerComplete === 'boolean'
            ? incoming.autoUploadOnWorkerComplete
            : current.autoUploadOnWorkerComplete,
        defaultPrivacyStatus:
          incoming.defaultPrivacyStatus === 'private' ||
          incoming.defaultPrivacyStatus === 'unlisted' ||
          incoming.defaultPrivacyStatus === 'public'
            ? incoming.defaultPrivacyStatus
            : current.defaultPrivacyStatus,
        abTitleStrategy:
          incoming.abTitleStrategy === 'alternate' ||
          incoming.abTitleStrategy === 'always_a' ||
          incoming.abTitleStrategy === 'always_b'
            ? incoming.abTitleStrategy
            : current.abTitleStrategy,
        uploadLandscape:
          typeof incoming.uploadLandscape === 'boolean'
            ? incoming.uploadLandscape
            : current.uploadLandscape,
        uploadShorts:
          typeof incoming.uploadShorts === 'boolean'
            ? incoming.uploadShorts
            : current.uploadShorts,
        dailyUploadLimit:
          typeof incoming.dailyUploadLimit === 'number' && Number.isFinite(incoming.dailyUploadLimit)
            ? Math.max(1, Math.min(10_000, Math.round(incoming.dailyUploadLimit)))
            : current.dailyUploadLimit,
        dailyQuotaLimit:
          typeof incoming.dailyQuotaLimit === 'number' && Number.isFinite(incoming.dailyQuotaLimit)
            ? Math.max(100, Math.min(1_000_000, Math.round(incoming.dailyQuotaLimit)))
            : current.dailyQuotaLimit,
        safetyReserveUnits:
          typeof incoming.safetyReserveUnits === 'number' &&
          Number.isFinite(incoming.safetyReserveUnits)
            ? Math.max(0, Math.min(5000, Math.round(incoming.safetyReserveUnits)))
            : current.safetyReserveUnits,
        maxUploadRetries:
          typeof incoming.maxUploadRetries === 'number' && Number.isFinite(incoming.maxUploadRetries)
            ? Math.max(0, Math.min(5, Math.round(incoming.maxUploadRetries)))
            : current.maxUploadRetries,
      };
      await writeYouTubeSettings(next);
      await logEvent('info', 'youtube', 'Updated YouTube upload and quota settings');
      res.json(await buildYouTubeStatePayload(extractBearerToken(req)));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/youtube/upload', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const { runId, variants, privacyStatus, titleVariant } = req.body as {
        runId?: string;
        variants?: YouTubeUploadVariant[];
        privacyStatus?: YouTubePrivacyStatus;
        titleVariant?: 'A' | 'B';
      };

      const state = await readState();
      const run = runId
        ? state.runs.find((r) => r.id === runId)
        : state.runs.find((r) => r.status === 'rendered');

      if (!run) {
        res.status(404).json({ error: 'Rendered video run not found. Render a video first.' });
        return;
      }

      const records = await queueRunUploads({
        run,
        variants,
        privacyStatus,
        titleVariant,
        sessionToken,
        executeImmediately: true,
      });

      res.json({
        records,
        youtube: await buildYouTubeStatePayload(sessionToken),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/youtube/retry/:uploadId', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const record = await retryUploadNow(req.params.uploadId, sessionToken);
      res.json({
        record,
        youtube: await buildYouTubeStatePayload(sessionToken),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  // Phase 4: Performance & A/B Insights Dashboard
  app.get('/api/analytics', async (_req, res) => {
    try {
      res.json(await getAnalyticsDashboard());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/analytics/sync', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const analytics = await syncYouTubeAnalytics(sessionToken);
      res.json({
        analytics,
        schedule: await getSchedulePayload(),
        youtube: await buildYouTubeStatePayload(sessionToken),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/analytics/apply-windows', async (_req, res) => {
    try {
      const scheduleState = await readScheduleState();
      const rec = computeOptimalPostingSlots(scheduleState.analyticsSamples, scheduleState.config);
      if (rec.mode !== 'analytics_optimized') {
        res.status(400).json({
          error: `Need at least ${rec.minRequiredSamples} synced videos to optimize posting windows.`,
        });
        return;
      }

      await writeScheduleState({
        ...scheduleState,
        config: {
          ...scheduleState.config,
          slot1Time: rec.recommendedSlot1,
          slot2Time: rec.recommendedSlot2,
        },
      });
      await logEvent(
        'info',
        'system',
        `Applied analytics-optimized posting windows: ${rec.recommendedSlot1} & ${rec.recommendedSlot2}`
      );
      res.json({
        analytics: await getAnalyticsDashboard(),
        schedule: await getSchedulePayload(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/analytics/apply-ab-winner', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const { strategy } = req.body as { strategy?: YouTubeSettings['abTitleStrategy'] };
      if (strategy !== 'always_a' && strategy !== 'always_b' && strategy !== 'alternate') {
        res.status(400).json({ error: 'Invalid A/B title strategy' });
        return;
      }
      const current = await readYouTubeSettings();
      await writeYouTubeSettings({ ...current, abTitleStrategy: strategy });
      await logEvent('info', 'youtube', `Updated Title A/B strategy to "${strategy}" from dashboard`);
      res.json({
        youtube: await buildYouTubeStatePayload(sessionToken),
        analytics: await getAnalyticsDashboard(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  // Autonomous Self-Optimization Engine
  app.get('/api/optimizer', async (_req, res) => {
    try {
      res.json(await readSelfOptimizationState());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/optimizer/guardrails', async (req, res) => {
    try {
      const incoming = req.body as Partial<SelfOptimizeGuardrails>;
      const next = await updateOptimizerGuardrails(incoming);
      res.json(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/optimizer/run', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const { goalFocus } = (req.body ?? {}) as { goalFocus?: string };
      const outcome = await runSelfOptimization({
        triggeredBy: 'manual',
        goalFocus,
        sessionToken,
      });
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/optimizer/rollback/:revisionId', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const outcome = await rollbackToRevision(req.params.revisionId, sessionToken);
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/optimizer/reset', async (req, res) => {
    try {
      const sessionToken = extractBearerToken(req);
      const outcome = await resetOptimizerToBaseline(sessionToken);
      res.json(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/runs/:id', async (req, res) => {
    try {
      const { id } = req.params;
      const state = await readState();
      const nextRuns = state.runs.filter((r) => r.id !== id);
      await writeState({ ...state, runs: nextRuns });
      await fs.rm(getRunOutputDir(id), { recursive: true, force: true }).catch(() => undefined);
      res.json(await getFullStatePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/history/:topicKey', async (req, res) => {
    try {
      const topicKey = decodeURIComponent(req.params.topicKey);
      const state = await readState();
      const nextHistory = state.history.filter((h) => h.topicKey !== topicKey);
      const nextTopics = annotateAndRankTopics(state.topics, nextHistory);
      await writeState({ ...state, history: nextHistory, topics: nextTopics });
      await logEvent('info', 'dedup', `Cleared 7-day cooldown for "${topicKey}"`);
      res.json(await getFullStatePayload());
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/logs', async (_req, res) => {
    await clearLogs();
    res.json(await getFullStatePayload());
  });

  app.get('/api/media/:runId/:filename', async (req, res) => {
    const { runId, filename } = req.params;
    const allowed = new Set(['voiceover.wav', 'landscape.mp4', 'shorts.mp4']);
    if (!allowed.has(filename)) {
      res.status(400).json({ error: 'Invalid media filename' });
      return;
    }

    const filePath = path.join(getRunOutputDir(runId), filename);
    if (!fsSync.existsSync(filePath)) {
      res.status(404).json({ error: 'Media file not found' });
      return;
    }

    const stat = await fs.stat(filePath);
    const contentType = filename.endsWith('.mp4') ? 'video/mp4' : 'audio/wav';
    const range = req.headers.range;

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = Number.parseInt(parts[0], 10);
      const end = parts[1] ? Number.parseInt(parts[1], 10) : stat.size - 1;
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });
      fsSync.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
    });
    fsSync.createReadStream(filePath).pipe(res);
  });

  const isProd = process.env.NODE_ENV === 'production' && fsSync.existsSync(path.resolve('dist'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

createApp()
  .then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`CodePulse Studio server running at http://0.0.0.0:${PORT}`);
      if (process.env.WORKER_EMBEDDED !== 'false') {
        startSchedulerLoop('embedded', 20_000);
      }
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
