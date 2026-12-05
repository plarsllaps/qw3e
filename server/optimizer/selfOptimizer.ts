import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  PipelineStatePayload,
  ScheduleStatePayload,
  SelfOptimizationRevision,
  SelfOptimizationStatePayload,
  SelfOptimizeGuardrails,
  StrategyChangeDiff,
  StrategyGenome,
  YouTubeStatePayload,
} from '../../shared/types';
import { getAnalyticsDashboard } from '../analytics/youtubeAnalytics';
import { annotateAndRankTopics } from '../pipeline/dedup';
import { getFullStatePayload, logEvent, readState, writeState } from '../pipeline/storage';
import { isValidTimeString } from '../scheduler/scheduleLogic';
import { getSchedulePayload, readScheduleState, writeScheduleState } from '../scheduler/scheduleStore';
import { buildQuotaState } from '../youtube/quotaLogic';
import { getYouTubeAuthStatus } from '../youtube/youtubeAuth';
import {
  readQuotaLedger,
  readYouTubeSettings,
  readYouTubeUploads,
  writeYouTubeSettings,
} from '../youtube/youtubeStore';
import {
  cloneGenome,
  DEFAULT_STRATEGY_GENOME,
  diffGenomes,
  type GenomePatchCandidate,
  type OptimizationMutationItem,
  parseMutationsToPatch,
  sanitizeGenomePatch,
  shouldRunAutoOptimization,
  VALID_VISUAL_THEMES,
  VALID_VOICES,
} from './selfOptimizeLogic';
import { readSelfOptimizationState, writeSelfOptimizationState } from './selfOptimizeStore';

const OPTIMIZER_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;

let activeOptimizationPromise: Promise<SelfOptimizationOutcome> | null = null;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export interface SelfOptimizationOutcome {
  changed: boolean;
  message: string;
  revision?: SelfOptimizationRevision;
  optimizer: SelfOptimizationStatePayload;
  state: PipelineStatePayload;
  schedule: ScheduleStatePayload;
  youtube?: YouTubeStatePayload;
}

async function applyGenomeToSubsystems(genome: StrategyGenome): Promise<void> {
  const [pipelineState, ytSettings] = await Promise.all([readState(), readYouTubeSettings()]);

  const nextTopics = annotateAndRankTopics(
    pipelineState.topics,
    pipelineState.history,
    Date.now(),
    genome
  );

  await writeState({
    ...pipelineState,
    topics: nextTopics,
    config: {
      ...pipelineState.config,
      defaultTtsVoice: genome.preferredVoice,
      hnMinScore: genome.hnMinScore,
    },
  });

  await writeYouTubeSettings({
    ...ytSettings,
    abTitleStrategy: genome.preferredAbTitleStrategy,
    uploadLandscape: genome.uploadLandscape,
    uploadShorts: genome.uploadShorts,
  });
}

async function runOptimizationWithGemini(options: {
  optState: SelfOptimizationStatePayload;
  goalFocus?: string;
}): Promise<{
  evidenceBasis: 'youtube_analytics' | 'local_runs_audit';
  diagnosis: string;
  hypothesis: string;
  expectedImpact: string;
  proposedGenome: GenomePatchCandidate;
  proposedSchedule?: { slot1Time?: string; slot2Time?: string };
  metricsSnapshot: SelfOptimizationRevision['metricsSnapshot'];
}> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required to run autonomous self-optimization.');
  }

  const [analytics, pipelineState, scheduleState, ytSettings] = await Promise.all([
    getAnalyticsDashboard(),
    readState(),
    readScheduleState(),
    readYouTubeSettings(),
  ]);

  const hasAnalytics = analytics.summary.totalVideos >= 2;
  const evidenceBasis: 'youtube_analytics' | 'local_runs_audit' = hasAnalytics
    ? 'youtube_analytics'
    : 'local_runs_audit';

  const recentRunsSummary = pipelineState.runs.slice(0, 8).map((r) => {
    const words = r.script.fullNarration.trim().split(/\s+/).filter(Boolean).length;
    return {
      title: r.script.title,
      titleVariantB: r.script.titleVariantB,
      format: r.format,
      source: r.topic.source,
      topicTitle: r.topic.title.slice(0, 80),
      wordCount: words,
      audioDurationSec: r.audioDurationSec ?? null,
      ttsVoice: r.ttsVoice,
      status: r.status,
    };
  });

  const analyticsContext = hasAnalytics
    ? {
        summary: analytics.summary,
        abResults: analytics.abResults,
        formatBreakdown: analytics.formatBreakdown,
        postingRecommendation: analytics.postingRecommendation,
        topVideos: [...analytics.videos]
          .sort((a, b) => b.views - a.views)
          .slice(0, 4)
          .map((v) => ({
            title: v.title,
            variant: v.variant,
            format: v.format,
            titleVariantUsed: v.titleVariantUsed,
            views: v.views,
            retentionPct: v.averageViewPercentage,
            ctrPct: v.ctrPercent,
            publishedAt: v.publishedAt,
          })),
        weakVideos: [...analytics.videos]
          .sort((a, b) => a.views - b.views)
          .slice(0, 3)
          .map((v) => ({
            title: v.title,
            variant: v.variant,
            format: v.format,
            titleVariantUsed: v.titleVariantUsed,
            views: v.views,
            retentionPct: v.averageViewPercentage,
            ctrPct: v.ctrPercent,
          })),
      }
    : {
        note: 'Fewer than 2 synced YouTube Analytics videos exist yet. Audit local generated scripts, pacing/durations, topic source balance, and visual/hook variety to optimize early viewership readiness.',
        recentTopicsSample: pipelineState.topics.slice(0, 12).map((t) => ({
          title: t.title,
          source: t.source,
          score: t.score,
          tags: t.tags,
        })),
      };

  const priorRevisions = options.optState.revisions.slice(0, 4).map((r) => ({
    rev: r.revisionNumber,
    diagnosis: r.diagnosis,
    changes: r.changes.map((c) => `${c.label}: ${c.before} -> ${c.after}`),
    rolledBack: Boolean(r.rolledBackAt),
  }));

  const guardrails = options.optState.guardrails;
  const prompt = `You are the autonomous self-modification engine inside CodePulse Studio (an automated programming-news YouTube & Shorts generator).
Analyze the live metrics and recent productions below, decide what CodePulse needs to change in its OWN operating genome to maximize viewership (CTR, average percentage viewed, and reach), and output concrete parameter mutations.

User Strategic Focus: ${options.goalFocus?.trim() || 'Autonomous decision — maximize overall viewership, Shorts retention, and click-through rate.'}

Current Active Genome:
${JSON.stringify(options.optState.genome, null, 2)}

Current Schedule & YouTube Settings:
${JSON.stringify({
  slot1Time: scheduleState.config.slot1Time,
  slot2Time: scheduleState.config.slot2Time,
  timezone: scheduleState.config.timezone,
  abTitleStrategy: ytSettings.abTitleStrategy,
  uploadLandscape: ytSettings.uploadLandscape,
  uploadShorts: ytSettings.uploadShorts,
})}

Permitted Subsystems (Guardrails):
- allowScriptEdits: ${guardrails.allowScriptEdits} (word bounds 70..155, segmentCount 2..4, hookStyleDirective, systemInstructionAddendum, titleStyleA, titleStyleB, formatWeights 0.25..4.0)
- allowVisualEdits: ${guardrails.allowVisualEdits} (visualTheme in [${VALID_VISUAL_THEMES.join(', ')}], captionSizeScale 0.85..1.30, wordsPerCueShorts 2..5, wordsPerCueLandscape 4..7, showWaveform boolean, codeCardMaxLines 6..11)
- allowTopicEdits: ${guardrails.allowTopicEdits} (sourceWeights 0.4..2.5 for github_release/hacker_news/dev_blog_rss, keywordBoosts string[], keywordPenalties string[], hnMinScore 25..250)
- allowVoiceEdits: ${guardrails.allowVoiceEdits} (preferredVoice in [${VALID_VOICES.join(', ')}], shortsTargetDurationSec 38..58)
- allowScheduleEdits: ${guardrails.allowScheduleEdits} (slot1Time/slot2Time in 24h HH:MM)
- allowYouTubeEdits: ${guardrails.allowYouTubeEdits} (preferredAbTitleStrategy: alternate/always_a/always_b, uploadLandscape boolean, uploadShorts boolean)

Live Evidence (${evidenceBasis}):
${JSON.stringify(analyticsContext, null, 2)}

Recent Generated Runs (${recentRunsSummary.length}):
${JSON.stringify(recentRunsSummary, null, 2)}

Prior Self-Modifications (avoid repeating failed/rolled-back tweaks):
${JSON.stringify(priorRevisions, null, 2)}

Instructions:
1. Decide 3 to 7 high-leverage mutations justified by the data. Only touch subsystems whose guardrail flag is true.
2. Notice word/duration limits: if recent videos run >55s or retention lags, tighten targetWordCountMin/Max or shortsTargetDurationSec and use punchier wordsPerCueShorts (e.g., 2).
3. Emit each parameter change as an entry in \`mutations\` with \`field\` and stringified \`value\` using these exact field names:
   - Script: targetWordCountMin, targetWordCountMax, segmentCount, hookStyleDirective, systemInstructionAddendum, titleStyleA, titleStyleB, formatWeights.news_roundup, formatWeights.whats_new_in, formatWeights.quick_tip
   - Visual: visualTheme, captionSizeScale, wordsPerCueShorts, wordsPerCueLandscape, showWaveform, codeCardMaxLines
   - Topics: sourceWeights.github_release, sourceWeights.hacker_news, sourceWeights.dev_blog_rss, keywordBoosts (JSON array string e.g. '["rust","typescript"]'), keywordPenalties, hnMinScore
   - Voice: preferredVoice, shortsTargetDurationSec
   - Schedule: slot1Time, slot2Time
   - YouTube: preferredAbTitleStrategy, uploadLandscape, uploadShorts
4. Provide concise, non-empty diagnosis, hypothesis, and expectedImpact strings matching ONLY the mutations you emitted.`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      diagnosis: { type: Type.STRING },
      hypothesis: { type: Type.STRING },
      expectedImpact: { type: Type.STRING },
      mutations: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            field: { type: Type.STRING },
            value: { type: Type.STRING },
          },
          required: ['field', 'value'],
        },
      },
    },
    required: ['diagnosis', 'hypothesis', 'expectedImpact', 'mutations'],
  };

  let lastErr: unknown;
  for (const model of OPTIMIZER_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'You are an analytical YouTube growth engineer and autonomous system optimizer. Propose concrete, measured, evidence-backed mutations strictly within the allowed schema and bounds.',
          responseMimeType: 'application/json',
          responseSchema,
        },
      });
      const text = response.text?.trim();
      if (!text) throw new Error('Empty optimizer response');
      const parsed = JSON.parse(text) as {
        diagnosis: string;
        hypothesis: string;
        expectedImpact: string;
        mutations: OptimizationMutationItem[];
      };
      const { proposedGenome, proposedSchedule } = parseMutationsToPatch(
        Array.isArray(parsed.mutations) ? parsed.mutations : []
      );
      return {
        evidenceBasis,
        diagnosis: parsed.diagnosis?.trim() || 'Completed strategy evaluation.',
        hypothesis:
          parsed.hypothesis?.trim() ||
          'Adjusted high-leverage parameters based on observed pacing and topic signals.',
        expectedImpact:
          parsed.expectedImpact?.trim() ||
          'Expected to improve early Shorts retention and developer click-through rate.',
        proposedGenome,
        proposedSchedule,
        metricsSnapshot: {
          totalVideos: analytics.summary.totalVideos,
          totalViews: analytics.summary.totalViews,
          avgRetentionPercent: analytics.summary.avgRetentionPercent,
          avgCtrPercent: analytics.summary.avgCtrPercent,
          recentRunsCount: pipelineState.runs.length,
        },
      };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const transient = msg.includes('503') || msg.includes('429') || msg.includes('UNAVAILABLE');
      if (!transient) throw err;
    }
  }
  throw lastErr;
}

export async function runSelfOptimization(options: {
  triggeredBy: SelfOptimizationRevision['triggeredBy'];
  goalFocus?: string;
  sessionToken?: string;
}): Promise<SelfOptimizationOutcome> {
  if (activeOptimizationPromise) {
    return activeOptimizationPromise;
  }

  activeOptimizationPromise = (async () => {
    const optState = await readSelfOptimizationState();
    const beforeGenome = cloneGenome(optState.genome);

    await logEvent(
      'info',
      'system',
      `Running autonomous self-optimization (${options.triggeredBy})...`,
      options.goalFocus
    );

    const decision = await runOptimizationWithGemini({
      optState,
      goalFocus: options.goalFocus,
    });

    const nextGenome = sanitizeGenomePatch(
      beforeGenome,
      decision.proposedGenome,
      optState.guardrails
    );
    const changes: StrategyChangeDiff[] = diffGenomes(beforeGenome, nextGenome);

    // Apply optional schedule adjustment if allowed and valid HH:MM
    if (optState.guardrails.allowScheduleEdits && decision.proposedSchedule) {
      const scheduleState = await readScheduleState();
      const s1 =
        decision.proposedSchedule.slot1Time && isValidTimeString(decision.proposedSchedule.slot1Time)
          ? decision.proposedSchedule.slot1Time.trim()
          : scheduleState.config.slot1Time;
      const s2 =
        decision.proposedSchedule.slot2Time && isValidTimeString(decision.proposedSchedule.slot2Time)
          ? decision.proposedSchedule.slot2Time.trim()
          : scheduleState.config.slot2Time;

      if (s1 !== scheduleState.config.slot1Time || s2 !== scheduleState.config.slot2Time) {
        changes.push({
          field: 'scheduleSlots',
          category: 'schedule',
          label: 'Daily Posting Windows',
          before: `${scheduleState.config.slot1Time} & ${scheduleState.config.slot2Time}`,
          after: `${s1} & ${s2}`,
        });
        await writeScheduleState({
          ...scheduleState,
          config: {
            ...scheduleState.config,
            slot1Time: s1,
            slot2Time: s2,
          },
        });
      }
    }

    const nowIso = new Date().toISOString();

    if (changes.length === 0) {
      const updatedOpt: SelfOptimizationStatePayload = {
        ...optState,
        lastOptimizedAt: nowIso,
        runsSinceLastOptimization: 0,
      };
      await writeSelfOptimizationState(updatedOpt);
      await logEvent('info', 'system', 'Self-optimization review kept current genome unchanged', decision.diagnosis);
      const [state, schedule] = await Promise.all([getFullStatePayload(), getSchedulePayload()]);
      return {
        changed: false,
        message: decision.diagnosis,
        optimizer: updatedOpt,
        state,
        schedule,
      };
    }

    await applyGenomeToSubsystems(nextGenome);

    const nextRevisionNumber = optState.activeRevisionNumber + 1;
    const revision: SelfOptimizationRevision = {
      id: `opt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      revisionNumber: nextRevisionNumber,
      createdAt: nowIso,
      triggeredBy: options.triggeredBy,
      goalFocus: options.goalFocus?.trim() || undefined,
      evidenceBasis: decision.evidenceBasis,
      diagnosis: decision.diagnosis,
      hypothesis: decision.hypothesis,
      expectedImpact: decision.expectedImpact,
      changes,
      genomeBefore: beforeGenome,
      genomeAfter: nextGenome,
      metricsSnapshot: decision.metricsSnapshot,
    };

    const nextOptState: SelfOptimizationStatePayload = {
      ...optState,
      activeRevisionNumber: nextRevisionNumber,
      lastOptimizedAt: nowIso,
      runsSinceLastOptimization: 0,
      genome: nextGenome,
      revisions: [revision, ...optState.revisions].slice(0, 30),
    };
    await writeSelfOptimizationState(nextOptState);

    await logEvent(
      'info',
      'system',
      `Self-modified strategy (Rev #${nextRevisionNumber}, ${changes.length} change${changes.length === 1 ? '' : 's'})`,
      decision.diagnosis
    );

    const [state, schedule, auth, settings, ledger, uploads] = await Promise.all([
      getFullStatePayload(),
      getSchedulePayload(),
      getYouTubeAuthStatus({ sessionToken: options.sessionToken }),
      readYouTubeSettings(),
      readQuotaLedger(),
      readYouTubeUploads(),
    ]);

    return {
      changed: true,
      message: `Applied ${changes.length} optimization(s) in Rev #${nextRevisionNumber}`,
      revision,
      optimizer: nextOptState,
      state,
      schedule,
      youtube: {
        auth,
        quota: buildQuotaState(ledger, settings),
        settings,
        uploads: uploads.slice(0, 40),
      },
    };
  })().finally(() => {
    activeOptimizationPromise = null;
  });

  return activeOptimizationPromise;
}

export async function rollbackToRevision(
  revisionId: string,
  sessionToken?: string
): Promise<SelfOptimizationOutcome> {
  const optState = await readSelfOptimizationState();
  const target = optState.revisions.find((r) => r.id === revisionId);
  if (!target) {
    throw new Error('Optimization revision not found.');
  }

  const restoredGenome = cloneGenome(target.genomeBefore);
  await applyGenomeToSubsystems(restoredGenome);

  const nowIso = new Date().toISOString();
  const nextRevisions = optState.revisions.map((r) =>
    r.id === revisionId ? { ...r, rolledBackAt: nowIso } : r
  );

  const nextOptState: SelfOptimizationStatePayload = {
    ...optState,
    genome: restoredGenome,
    revisions: nextRevisions,
  };
  await writeSelfOptimizationState(nextOptState);

  await logEvent(
    'warn',
    'system',
    `Rolled back strategy genome to before Rev #${target.revisionNumber}`
  );

  const [state, schedule, auth, settings, ledger, uploads] = await Promise.all([
    getFullStatePayload(),
    getSchedulePayload(),
    getYouTubeAuthStatus({ sessionToken }),
    readYouTubeSettings(),
    readQuotaLedger(),
    readYouTubeUploads(),
  ]);

  return {
    changed: true,
    message: `Rolled back to state before Rev #${target.revisionNumber}`,
    optimizer: nextOptState,
    state,
    schedule,
    youtube: {
      auth,
      quota: buildQuotaState(ledger, settings),
      settings,
      uploads: uploads.slice(0, 40),
    },
  };
}

export async function resetOptimizerToBaseline(
  sessionToken?: string
): Promise<SelfOptimizationOutcome> {
  const optState = await readSelfOptimizationState();
  const beforeGenome = cloneGenome(optState.genome);
  const baseline = cloneGenome(DEFAULT_STRATEGY_GENOME);
  const changes = diffGenomes(beforeGenome, baseline);

  await applyGenomeToSubsystems(baseline);

  const nextRevisionNumber = changes.length > 0 ? optState.activeRevisionNumber + 1 : optState.activeRevisionNumber;
  const nowIso = new Date().toISOString();
  const resetRevision: SelfOptimizationRevision | undefined =
    changes.length > 0
      ? {
          id: `opt-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          revisionNumber: nextRevisionNumber,
          createdAt: nowIso,
          triggeredBy: 'manual',
          evidenceBasis: 'local_runs_audit',
          diagnosis: 'Manual baseline reset requested.',
          hypothesis: 'Return all parameters to CodePulse default baseline configuration.',
          expectedImpact: 'Restores standard pacing, Midnight Blue theme, and equal format rotation.',
          changes,
          genomeBefore: beforeGenome,
          genomeAfter: baseline,
          metricsSnapshot: {
            totalVideos: 0,
            totalViews: 0,
            avgRetentionPercent: 0,
            avgCtrPercent: null,
            recentRunsCount: 0,
          },
        }
      : undefined;

  const nextOptState: SelfOptimizationStatePayload = {
    ...optState,
    activeRevisionNumber: nextRevisionNumber,
    runsSinceLastOptimization: 0,
    genome: baseline,
    revisions: resetRevision ? [resetRevision, ...optState.revisions].slice(0, 30) : optState.revisions,
  };
  await writeSelfOptimizationState(nextOptState);
  await logEvent('info', 'system', 'Reset self-optimization strategy genome to baseline defaults');

  const [state, schedule, auth, settings, ledger, uploads] = await Promise.all([
    getFullStatePayload(),
    getSchedulePayload(),
    getYouTubeAuthStatus({ sessionToken }),
    readYouTubeSettings(),
    readQuotaLedger(),
    readYouTubeUploads(),
  ]);

  return {
    changed: changes.length > 0,
    message:
      changes.length > 0
        ? 'Strategy genome reset to baseline defaults.'
        : 'Strategy genome is already at baseline defaults.',
    revision: resetRevision,
    optimizer: nextOptState,
    state,
    schedule,
    youtube: {
      auth,
      quota: buildQuotaState(ledger, settings),
      settings,
      uploads: uploads.slice(0, 40),
    },
  };
}

export async function updateOptimizerGuardrails(
  incoming: Partial<SelfOptimizeGuardrails>
): Promise<SelfOptimizationStatePayload> {
  const current = await readSelfOptimizationState();
  const g = current.guardrails;
  const nextGuardrails: SelfOptimizeGuardrails = {
    autoOptimizeEnabled:
      typeof incoming.autoOptimizeEnabled === 'boolean'
        ? incoming.autoOptimizeEnabled
        : g.autoOptimizeEnabled,
    autoEveryNRuns:
      typeof incoming.autoEveryNRuns === 'number' && Number.isFinite(incoming.autoEveryNRuns)
        ? Math.max(1, Math.min(10, Math.round(incoming.autoEveryNRuns)))
        : g.autoEveryNRuns,
    minHoursBetweenAutoEdits:
      typeof incoming.minHoursBetweenAutoEdits === 'number' &&
      Number.isFinite(incoming.minHoursBetweenAutoEdits)
        ? Math.max(1, Math.min(72, Math.round(incoming.minHoursBetweenAutoEdits)))
        : g.minHoursBetweenAutoEdits,
    allowScriptEdits:
      typeof incoming.allowScriptEdits === 'boolean' ? incoming.allowScriptEdits : g.allowScriptEdits,
    allowVisualEdits:
      typeof incoming.allowVisualEdits === 'boolean' ? incoming.allowVisualEdits : g.allowVisualEdits,
    allowTopicEdits:
      typeof incoming.allowTopicEdits === 'boolean' ? incoming.allowTopicEdits : g.allowTopicEdits,
    allowVoiceEdits:
      typeof incoming.allowVoiceEdits === 'boolean' ? incoming.allowVoiceEdits : g.allowVoiceEdits,
    allowScheduleEdits:
      typeof incoming.allowScheduleEdits === 'boolean'
        ? incoming.allowScheduleEdits
        : g.allowScheduleEdits,
    allowYouTubeEdits:
      typeof incoming.allowYouTubeEdits === 'boolean'
        ? incoming.allowYouTubeEdits
        : g.allowYouTubeEdits,
  };

  const nextState: SelfOptimizationStatePayload = {
    ...current,
    guardrails: nextGuardrails,
  };
  await writeSelfOptimizationState(nextState);
  await logEvent('info', 'system', 'Updated autonomous self-optimization guardrails');
  return nextState;
}

export async function recordCompletedRunAndMaybeOptimize(
  triggeredBy: 'auto_worker' | 'auto_analytics' = 'auto_worker'
): Promise<void> {
  try {
    const current = await readSelfOptimizationState();
    const updated: SelfOptimizationStatePayload = {
      ...current,
      runsSinceLastOptimization:
        triggeredBy === 'auto_worker'
          ? current.runsSinceLastOptimization + 1
          : current.runsSinceLastOptimization,
    };
    await writeSelfOptimizationState(updated);

    if (shouldRunAutoOptimization(updated, triggeredBy) && process.env.GEMINI_API_KEY) {
      await runSelfOptimization({ triggeredBy });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await logEvent('warn', 'system', 'Autonomous background self-optimization skipped', msg);
  }
}
