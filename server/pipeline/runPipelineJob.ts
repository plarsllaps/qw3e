import crypto from 'node:crypto';
import type {
  GeminiVoiceName,
  TopicItem,
  TtsProvider,
  VideoFormat,
  VideoResolution,
  VideoRun,
} from '../../shared/types';
import { selectAdaptiveFormat } from '../optimizer/selfOptimizeLogic';
import { readSelfOptimizationState } from '../optimizer/selfOptimizeStore';
import { recordCompletedRunAndMaybeOptimize } from '../optimizer/selfOptimizer';
import { annotateAndRankTopics } from './dedup';
import { fetchAllContentSources } from './sources';
import { generateVideoScript } from './scriptGenerator';
import { synthesizeVoiceover } from './ttsEngine';
import { renderDualFormatVideos } from './videoRenderer';
import { getRunOutputDir, logEvent, readState, writeState } from './storage';

export function mediaUrl(runId: string, filename: string): string {
  return `/api/media/${encodeURIComponent(runId)}/${encodeURIComponent(filename)}`;
}

export async function executeEndToEndPipeline(options: {
  topicId?: string;
  format?: VideoFormat;
  ttsProvider?: TtsProvider;
  ttsVoice?: GeminiVoiceName;
  resolution?: VideoResolution;
  refreshSourcesIfEmpty?: boolean;
  forceRefreshSources?: boolean;
} = {}): Promise<VideoRun> {
  let [state, optState] = await Promise.all([readState(), readSelfOptimizationState()]);

  if (options.forceRefreshSources || (options.refreshSourcesIfEmpty !== false && state.topics.length === 0)) {
    await fetchAllContentSources(state.config);
    state = await readState();
  }

  let freshTopics = state.topics.filter((t) => !t.onCooldown);
  if (freshTopics.length === 0 && !options.topicId) {
    await fetchAllContentSources(state.config);
    state = await readState();
    freshTopics = state.topics.filter((t) => !t.onCooldown);
  }

  const selectedTopic: TopicItem | undefined =
    (options.topicId ? state.topics.find((t) => t.id === options.topicId) : undefined) ??
    freshTopics[0] ??
    state.topics[0];

  if (!selectedTopic) {
    throw new Error('Unable to fetch any programming topics from configured sources.');
  }

  const genome = optState.genome;
  const chosenFormat =
    options.format ?? selectAdaptiveFormat(state.runs.map((r) => r.format), genome.formatWeights);
  const chosenProvider = options.ttsProvider ?? state.config.defaultTtsProvider;
  const chosenVoice = options.ttsVoice ?? genome.preferredVoice ?? state.config.defaultTtsVoice;
  const chosenRes = options.resolution ?? state.config.defaultResolution;

  const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const outDir = getRunOutputDir(runId);

  const related = freshTopics.filter((t) => t.id !== selectedTopic.id).slice(0, 3);
  const script = await generateVideoScript(selectedTopic, chosenFormat, related, genome);

  const { wavPath, durationSec, actualProvider } = await synthesizeVoiceover({
    text: script.fullNarration,
    provider: chosenProvider,
    voice: chosenVoice,
    outputDir: outDir,
  });

  const { stockMediaUsed } = await renderDualFormatVideos({
    script,
    topic: selectedTopic,
    wavPath,
    audioDurationSec: durationSec,
    resolution: chosenRes,
    outputDir: outDir,
    genome,
  });

  const completedRun: VideoRun = {
    id: runId,
    createdAt: new Date().toISOString(),
    status: 'rendered',
    format: chosenFormat,
    topic: selectedTopic,
    script,
    ttsProvider: actualProvider,
    ttsVoice: chosenVoice,
    resolution: chosenRes,
    audioUrl: `${mediaUrl(runId, 'voiceover.wav')}?t=${Date.now()}`,
    audioDurationSec: durationSec,
    landscapeVideoUrl: `${mediaUrl(runId, 'landscape.mp4')}?t=${Date.now()}`,
    shortsVideoUrl: `${mediaUrl(runId, 'shorts.mp4')}?t=${Date.now()}`,
    stockMediaUsed,
  };

  const latestState = await readState();
  const newRecord = {
    topicKey: selectedTopic.topicKey,
    title: selectedTopic.title,
    url: selectedTopic.url,
    format: chosenFormat,
    coveredAt: new Date().toISOString(),
  };

  const nextHistory = [
    newRecord,
    ...latestState.history.filter(
      (h) => h.topicKey !== newRecord.topicKey && h.url !== newRecord.url
    ),
  ].slice(0, 200);

  const nextTopics = annotateAndRankTopics(latestState.topics, nextHistory, Date.now(), genome);

  await writeState({
    ...latestState,
    runs: [completedRun, ...latestState.runs].slice(0, 30),
    history: nextHistory,
    topics: nextTopics,
  });

  await logEvent('info', 'system', `Completed dual-format pipeline run "${completedRun.script.title}"`);
  await recordCompletedRunAndMaybeOptimize('auto_worker');
  return completedRun;
}
