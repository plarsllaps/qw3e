import { useCallback, useEffect, useState } from 'react';
import { Loader2, Menu, Play } from 'lucide-react';
import type {
  AnalyticsDashboardPayload,
  GeminiVoiceName,
  PipelineConfig,
  PipelineStatePayload,
  ScheduleConfig,
  ScheduleStatePayload,
  SelfOptimizationStatePayload,
  SelfOptimizeGuardrails,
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
} from '../shared/types';
import { Sidebar, type StudioTab } from './components/Sidebar';
import { PipelineStudio } from './components/PipelineStudio';
import { DashboardView } from './components/DashboardView';
import { SelfOptimizeView } from './components/SelfOptimizeView';
import { TopicPoolView } from './components/TopicPoolView';
import { SchedulerView } from './components/SchedulerView';
import { YouTubeView } from './components/YouTubeView';
import { ArchiveView } from './components/ArchiveView';
import { SourcesLogsView } from './components/SourcesLogsView';

const TAB_LABELS: Record<StudioTab, { phase: string; title: string }> = {
  studio: { phase: 'Phase 1', title: 'Pipeline Studio' },
  dashboard: { phase: 'Phase 4', title: 'Performance & A/B Insights' },
  optimize: { phase: 'Autonomous', title: 'Self-Optimization Engine' },
  topics: { phase: 'Phase 1', title: 'Topic Pool & 7-Day Cooldowns' },
  schedule: { phase: 'Phase 2', title: 'Schedule & Background Worker' },
  youtube: { phase: 'Phase 3', title: 'YouTube OAuth & Upload Quota' },
  archive: { phase: 'Phase 1', title: 'Rendered Archive' },
  sources: { phase: 'Phase 1', title: 'Sources & Logs' },
};

export default function App() {
  const [state, setState] = useState<PipelineStatePayload | null>(null);
  const [schedule, setSchedule] = useState<ScheduleStatePayload | null>(null);
  const [youtube, setYoutube] = useState<YouTubeStatePayload | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsDashboardPayload | null>(null);
  const [optimizer, setOptimizer] = useState<SelfOptimizationStatePayload | null>(null);
  // Session-only YouTube bearer token lives strictly in React memory (never localStorage/sessionStorage)
  const [ytSessionToken, setYtSessionToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<StudioTab>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<VideoFormat>('news_roundup');
  const [ttsProvider, setTtsProvider] = useState<TtsProvider>('gemini');
  const [ttsVoice, setTtsVoice] = useState<GeminiVoiceName>('Kore');
  const [resolution, setResolution] = useState<VideoResolution>('720p');

  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const authHeaders = useCallback(
    (tokenOverride?: string | null): Record<string, string> => {
      const token = tokenOverride === undefined ? ytSessionToken : tokenOverride;
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    [ytSessionToken]
  );

  const applyStatePayload = useCallback((payload: PipelineStatePayload, syncDefaults = false) => {
    setState(payload);
    if (syncDefaults) {
      setSelectedFormat(payload.nextRotatedFormat);
      setTtsProvider(payload.config.defaultTtsProvider);
      setTtsVoice(payload.config.defaultTtsVoice);
      setResolution(payload.config.defaultResolution);
      if (payload.runs.length > 0) {
        setActiveRunId((prev) => prev ?? payload.runs[0].id);
      }
    }
    const fresh = payload.topics.filter((t) => !t.onCooldown);
    setSelectedTopicId((prev) => {
      if (prev && payload.topics.some((t) => t.id === prev)) return prev;
      return fresh[0]?.id ?? payload.topics[0]?.id ?? null;
    });
  }, []);

  const refreshYouTube = useCallback(
    async (tokenOverride?: string | null) => {
      const originParam = encodeURIComponent(window.location.origin);
      const res = await fetch(`/api/youtube/status?origin=${originParam}`, {
        headers: authHeaders(tokenOverride),
      });
      if (res.ok) {
        setYoutube((await res.json()) as YouTubeStatePayload);
      }
    },
    [authHeaders]
  );

  const refreshAll = useCallback(async () => {
    const originParam = encodeURIComponent(window.location.origin);
    const [stateRes, schedRes, ytRes, anRes, optRes] = await Promise.all([
      fetch('/api/state'),
      fetch('/api/schedule'),
      fetch(`/api/youtube/status?origin=${originParam}`, { headers: authHeaders() }),
      fetch('/api/analytics'),
      fetch('/api/optimizer'),
    ]);
    if (stateRes.ok) {
      applyStatePayload((await stateRes.json()) as PipelineStatePayload);
    }
    if (schedRes.ok) {
      setSchedule((await schedRes.json()) as ScheduleStatePayload);
    }
    if (ytRes.ok) {
      setYoutube((await ytRes.json()) as YouTubeStatePayload);
    }
    if (anRes.ok) {
      setAnalytics((await anRes.json()) as AnalyticsDashboardPayload);
    }
    if (optRes.ok) {
      setOptimizer((await optRes.json()) as SelfOptimizationStatePayload);
    }
  }, [applyStatePayload, authHeaders]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const originParam = encodeURIComponent(window.location.origin);
        const [stateRes, schedRes, ytRes, anRes, optRes] = await Promise.all([
          fetch('/api/state'),
          fetch('/api/schedule'),
          fetch(`/api/youtube/status?origin=${originParam}`),
          fetch('/api/analytics'),
          fetch('/api/optimizer'),
        ]);
        if (!stateRes.ok) throw new Error(`Failed to load pipeline state (${stateRes.status})`);
        const payload = (await stateRes.json()) as PipelineStatePayload;
        const schedPayload = schedRes.ok
          ? ((await schedRes.json()) as ScheduleStatePayload)
          : null;
        const ytPayload = ytRes.ok ? ((await ytRes.json()) as YouTubeStatePayload) : null;
        const anPayload = anRes.ok ? ((await anRes.json()) as AnalyticsDashboardPayload) : null;
        const optPayload = optRes.ok
          ? ((await optRes.json()) as SelfOptimizationStatePayload)
          : null;
        if (active) {
          applyStatePayload(payload, true);
          if (schedPayload) setSchedule(schedPayload);
          if (ytPayload) setYoutube(ytPayload);
          if (anPayload) setAnalytics(anPayload);
          if (optPayload) setOptimizer(optPayload);
        }
      } catch (err) {
        if (active) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyStatePayload]);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        event.origin !== window.location.origin &&
        !event.origin.endsWith('.run.app') &&
        !event.origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        const token = typeof event.data.sessionToken === 'string' ? event.data.sessionToken : null;
        if (token) {
          setYtSessionToken(token);
        }
        void refreshYouTube(token);
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setErrorMessage(String(event.data.error || 'YouTube OAuth authorization failed.'));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [refreshYouTube]);

  // Poll while a background worker job is actively running
  const hasRunningBackgroundJob = Boolean(schedule?.jobs.some((j) => j.status === 'running'));
  useEffect(() => {
    if (!hasRunningBackgroundJob) return;
    const timer = setInterval(() => {
      void refreshAll();
    }, 4000);
    return () => clearInterval(timer);
  }, [hasRunningBackgroundJob, refreshAll]);

  const handleFetchSources = async () => {
    setErrorMessage(null);
    setBusyStage('sources');
    try {
      const res = await fetch('/api/sources/fetch', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch sources');
      applyStatePayload(data.state);
      const fresh = (data.state as PipelineStatePayload).topics.filter((t) => !t.onCooldown);
      if (fresh.length > 0) setSelectedTopicId(fresh[0].id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleGenerateScript = async () => {
    setErrorMessage(null);
    setBusyStage('script');
    try {
      const res = await fetch('/api/pipeline/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topicId: selectedTopicId,
          format: selectedFormat,
          ttsProvider,
          ttsVoice,
          resolution,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Script generation failed');
      applyStatePayload(data.state);
      setActiveRunId(data.run.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleSynthesizeVoice = async (runId: string) => {
    setErrorMessage(null);
    setBusyStage('tts');
    try {
      const res = await fetch('/api/pipeline/voiceover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, ttsProvider, ttsVoice }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Voiceover synthesis failed');
      applyStatePayload(data.state);
      setActiveRunId(data.run.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleRenderVideo = async (runId: string) => {
    setErrorMessage(null);
    setBusyStage('video');
    try {
      const res = await fetch('/api/pipeline/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, resolution }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Video rendering failed');
      const nextState = data.state as PipelineStatePayload;
      applyStatePayload(nextState);
      setSelectedFormat(nextState.nextRotatedFormat);
      setActiveRunId(data.run.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleRunAutoPipeline = async () => {
    setErrorMessage(null);
    setBusyStage('end-to-end');
    try {
      const res = await fetch('/api/pipeline/run-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topicId: selectedTopicId,
          format: selectedFormat,
          ttsProvider,
          ttsVoice,
          resolution,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Pipeline run failed');
      const nextState = data.state as PipelineStatePayload;
      applyStatePayload(nextState);
      setSelectedFormat(nextState.nextRotatedFormat);
      setActiveRunId(data.run.id);
      setActiveTab('studio');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage(null);
    }
  };

  const handleSaveScriptEdits = async (
    runId: string,
    updates: { title: string; titleVariantB: string; fullNarration: string }
  ) => {
    setErrorMessage(null);
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/script`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMessage(data.error || 'Failed to save script changes');
      return;
    }
    applyStatePayload(data.state);
  };

  const handleDeleteRun = async (runId: string) => {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
    const nextState = (await res.json()) as PipelineStatePayload;
    if (res.ok) {
      applyStatePayload(nextState);
      if (activeRunId === runId) {
        setActiveRunId(nextState.runs[0]?.id ?? null);
      }
    }
  };

  const handleClearCooldown = async (topicKey: string) => {
    const res = await fetch(`/api/history/${encodeURIComponent(topicKey)}`, { method: 'DELETE' });
    if (res.ok) {
      applyStatePayload((await res.json()) as PipelineStatePayload);
    }
  };

  const handleSaveConfig = async (nextConfig: PipelineConfig) => {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(nextConfig),
    });
    if (res.ok) {
      applyStatePayload((await res.json()) as PipelineStatePayload);
    }
  };

  const handleClearLogs = async () => {
    const res = await fetch('/api/logs', { method: 'DELETE' });
    if (res.ok) {
      applyStatePayload((await res.json()) as PipelineStatePayload);
    }
  };

  const handleSaveSchedule = async (next: Partial<ScheduleConfig>) => {
    const res = await fetch('/api/schedule', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update schedule');
    setSchedule(data as ScheduleStatePayload);
  };

  const handleToggleWorker = async () => {
    const res = await fetch('/api/schedule/toggle', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to toggle worker');
    setSchedule(data as ScheduleStatePayload);
  };

  const handleTriggerJob = async () => {
    const res = await fetch('/api/schedule/trigger', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to trigger background job');
    setSchedule(data.schedule as ScheduleStatePayload);
  };

  const handleConnectYouTube = async (mode: YouTubeAuthMode, vaultPassphrase?: string) => {
    const res = await fetch('/api/auth/youtube/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode,
        origin: window.location.origin,
        vaultPassphrase,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to build Google OAuth URL');

    const popup = window.open(data.url, 'youtube_oauth_popup', 'width=560,height=680');
    if (!popup) {
      throw new Error('Popup window was blocked by the browser. Please allow popups for this site.');
    }
  };

  const handleDisconnectYouTube = async () => {
    const res = await fetch('/api/youtube/logout', {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to disconnect YouTube');
    setYtSessionToken(null);
    setYoutube(data as YouTubeStatePayload);
  };

  const handleUnlockVault = async (passphrase: string) => {
    const res = await fetch('/api/youtube/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ passphrase }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Incorrect vault passphrase');
    setYoutube(data as YouTubeStatePayload);
  };

  const handleSaveYouTubeSettings = async (next: Partial<YouTubeSettings>) => {
    const res = await fetch('/api/youtube/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(next),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save YouTube settings');
    setYoutube(data as YouTubeStatePayload);
  };

  const handleUploadToYouTube = async (params: {
    runId: string;
    variants: YouTubeUploadVariant[];
    privacyStatus: YouTubePrivacyStatus;
    titleVariant?: 'A' | 'B';
  }) => {
    const res = await fetch('/api/youtube/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'YouTube upload failed');
    setYoutube(data.youtube as YouTubeStatePayload);
    await refreshAll();
  };

  const handleRetryYouTubeUpload = async (uploadId: string) => {
    const res = await fetch(`/api/youtube/retry/${encodeURIComponent(uploadId)}`, {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload retry failed');
    setYoutube(data.youtube as YouTubeStatePayload);
    await refreshAll();
  };

  const handleSyncAnalytics = async () => {
    const res = await fetch('/api/analytics/sync', {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Analytics sync failed');
    setAnalytics(data.analytics as AnalyticsDashboardPayload);
    setSchedule(data.schedule as ScheduleStatePayload);
    setYoutube(data.youtube as YouTubeStatePayload);
  };

  const handleApplySuggestedWindows = async () => {
    const res = await fetch('/api/analytics/apply-windows', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to apply recommended windows');
    setAnalytics(data.analytics as AnalyticsDashboardPayload);
    setSchedule(data.schedule as ScheduleStatePayload);
  };

  const handleApplyAbStrategy = async (strategy: YouTubeSettings['abTitleStrategy']) => {
    const res = await fetch('/api/analytics/apply-ab-winner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ strategy }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to update A/B strategy');
    setYoutube(data.youtube as YouTubeStatePayload);
    setAnalytics(data.analytics as AnalyticsDashboardPayload);
  };

  const applyOptimizerOutcome = (data: {
    optimizer: SelfOptimizationStatePayload;
    state?: PipelineStatePayload;
    schedule?: ScheduleStatePayload;
    youtube?: YouTubeStatePayload;
  }) => {
    setOptimizer(data.optimizer);
    if (data.state) {
      applyStatePayload(data.state);
      setSelectedFormat(data.state.nextRotatedFormat);
      setTtsVoice(data.state.config.defaultTtsVoice);
    }
    if (data.schedule) setSchedule(data.schedule);
    if (data.youtube) setYoutube(data.youtube);
  };

  const handleRunOptimization = async (goalFocus?: string) => {
    const res = await fetch('/api/optimizer/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ goalFocus }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Self-optimization run failed');
    applyOptimizerOutcome(data);
    return { changed: Boolean(data.changed), message: String(data.message || '') };
  };

  const handleSaveGuardrails = async (next: Partial<SelfOptimizeGuardrails>) => {
    const res = await fetch('/api/optimizer/guardrails', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save safeguards');
    setOptimizer(data as SelfOptimizationStatePayload);
  };

  const handleRollbackRevision = async (revisionId: string) => {
    const res = await fetch(`/api/optimizer/rollback/${encodeURIComponent(revisionId)}`, {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to roll back revision');
    applyOptimizerOutcome(data);
  };

  const handleResetBaseline = async () => {
    const res = await fetch('/api/optimizer/reset', {
      method: 'POST',
      headers: authHeaders(),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to reset strategy baseline');
    applyOptimizerOutcome(data);
    return { changed: Boolean(data.changed), message: String(data.message || '') };
  };

  const topics = state?.topics ?? [];
  const selectedTopic: TopicItem | null =
    topics.find((t) => t.id === selectedTopicId) ?? null;
  const activeRun: VideoRun | null =
    state?.runs.find((r) => r.id === activeRunId) ?? state?.runs[0] ?? null;

  const freshTopicCount = topics.filter((t) => !t.onCooldown).length;
  const errorCount = (state?.logs ?? []).filter((l) => l.level === 'error').length;
  const activeCrumb = TAB_LABELS[activeTab];

  return (
    <div className="min-h-screen flex bg-[#0B0F17] text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        topicCount={topics.length}
        freshTopicCount={freshTopicCount}
        runCount={state?.runs.length ?? 0}
        errorCount={errorCount}
        workerActive={schedule?.config.enabled ?? true}
        youtubeConnected={youtube?.auth.connected ?? false}
        trackedVideoCount={analytics?.summary.totalVideos ?? 0}
        optimizerRevision={optimizer?.activeRevisionNumber ?? 0}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 border-b border-slate-800 bg-[#0B0F17] px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-slate-800 p-2 text-slate-300 hover:bg-slate-800 lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="text-sm text-slate-400 truncate">
              <span className="hidden sm:inline">{activeCrumb.phase}</span>
              <span className="hidden sm:inline mx-2 text-slate-600">/</span>
              <span className="font-medium text-slate-100">{activeCrumb.title}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRunAutoPipeline}
            disabled={busyStage !== null || loading}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {busyStage === 'end-to-end' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Run Auto Pipeline</span>
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {loading || !state ? (
            <div className="space-y-4">
              <div className="h-44 rounded-xl border border-slate-800 bg-[#111827] animate-pulse" />
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <div className="h-80 rounded-xl border border-slate-800 bg-[#111827] animate-pulse" />
                <div className="h-80 rounded-xl border border-slate-800 bg-[#111827] animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'studio' && (
                <PipelineStudio
                  topics={state.topics}
                  selectedTopic={selectedTopic}
                  onSelectTopic={(t) => setSelectedTopicId(t.id)}
                  nextRotatedFormat={state.nextRotatedFormat}
                  selectedFormat={selectedFormat}
                  onSelectFormat={setSelectedFormat}
                  ttsProvider={ttsProvider}
                  onSelectTtsProvider={setTtsProvider}
                  ttsVoice={ttsVoice}
                  onSelectTtsVoice={setTtsVoice}
                  resolution={resolution}
                  onSelectResolution={setResolution}
                  activeRun={activeRun}
                  busyStage={busyStage}
                  errorMessage={errorMessage}
                  onFetchSources={handleFetchSources}
                  onGenerateScript={handleGenerateScript}
                  onSynthesizeVoice={handleSynthesizeVoice}
                  onRenderVideo={handleRenderVideo}
                  onSaveScriptEdits={handleSaveScriptEdits}
                />
              )}

              {activeTab === 'dashboard' && analytics && schedule && youtube && (
                <DashboardView
                  analytics={analytics}
                  schedule={schedule}
                  youtube={youtube}
                  onSyncAnalytics={handleSyncAnalytics}
                  onApplyWindows={handleApplySuggestedWindows}
                  onApplyAbStrategy={handleApplyAbStrategy}
                  onNavigateToTab={setActiveTab}
                />
              )}

              {activeTab === 'optimize' && optimizer && (
                <SelfOptimizeView
                  optimizer={optimizer}
                  onRunOptimization={handleRunOptimization}
                  onSaveGuardrails={handleSaveGuardrails}
                  onRollbackRevision={handleRollbackRevision}
                  onResetBaseline={handleResetBaseline}
                />
              )}

              {activeTab === 'topics' && (
                <TopicPoolView
                  topics={state.topics}
                  history={state.history}
                  lastFetch={state.lastFetch}
                  busy={busyStage === 'sources'}
                  onFetchSources={handleFetchSources}
                  onSelectTopicForPipeline={(t) => {
                    setSelectedTopicId(t.id);
                    setActiveTab('studio');
                  }}
                  onClearCooldown={handleClearCooldown}
                />
              )}

              {activeTab === 'schedule' && schedule && (
                <SchedulerView
                  schedule={schedule}
                  onSaveSchedule={handleSaveSchedule}
                  onToggleWorker={handleToggleWorker}
                  onTriggerJob={handleTriggerJob}
                  onRefreshSchedule={refreshAll}
                  onInspectRun={(runId) => {
                    setActiveRunId(runId);
                    setActiveTab('studio');
                  }}
                />
              )}

              {activeTab === 'youtube' && youtube && (
                <YouTubeView
                  youtube={youtube}
                  runs={state.runs}
                  onConnect={handleConnectYouTube}
                  onDisconnect={handleDisconnectYouTube}
                  onUnlockVault={handleUnlockVault}
                  onSaveSettings={handleSaveYouTubeSettings}
                  onUploadRun={handleUploadToYouTube}
                  onRetryUpload={handleRetryYouTubeUpload}
                  onRefresh={() => refreshYouTube()}
                />
              )}

              {activeTab === 'archive' && (
                <ArchiveView
                  runs={state.runs}
                  onOpenInStudio={(run) => {
                    setActiveRunId(run.id);
                    setSelectedTopicId(run.topic.id);
                    setSelectedFormat(run.format);
                    setActiveTab('studio');
                  }}
                  onDeleteRun={handleDeleteRun}
                />
              )}

              {activeTab === 'sources' && (
                <SourcesLogsView
                  config={state.config}
                  logs={state.logs}
                  onSaveConfig={handleSaveConfig}
                  onClearLogs={handleClearLogs}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
