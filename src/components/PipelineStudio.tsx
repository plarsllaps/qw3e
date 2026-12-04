import { useState } from 'react';
import {
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Video,
  AlertCircle,
  Check,
} from 'lucide-react';
import type {
  GeminiVoiceName,
  TopicItem,
  TtsProvider,
  VideoFormat,
  VideoResolution,
  VideoRun,
} from '../../shared/types';

interface PipelineStudioProps {
  topics: TopicItem[];
  selectedTopic: TopicItem | null;
  onSelectTopic: (topic: TopicItem) => void;
  nextRotatedFormat: VideoFormat;
  selectedFormat: VideoFormat;
  onSelectFormat: (fmt: VideoFormat) => void;
  ttsProvider: TtsProvider;
  onSelectTtsProvider: (provider: TtsProvider) => void;
  ttsVoice: GeminiVoiceName;
  onSelectTtsVoice: (voice: GeminiVoiceName) => void;
  resolution: VideoResolution;
  onSelectResolution: (res: VideoResolution) => void;
  activeRun: VideoRun | null;
  busyStage: string | null;
  errorMessage: string | null;
  onFetchSources: () => Promise<void>;
  onGenerateScript: () => Promise<void>;
  onSynthesizeVoice: (runId: string) => Promise<void>;
  onRenderVideo: (runId: string) => Promise<void>;
  onSaveScriptEdits: (runId: string, updates: { title: string; titleVariantB: string; fullNarration: string }) => Promise<void>;
}

const FORMAT_OPTIONS: { id: VideoFormat; label: string }[] = [
  { id: 'news_roundup', label: 'News Roundup' },
  { id: 'whats_new_in', label: "What's New in X" },
  { id: 'quick_tip', label: 'Quick Tip' },
];

const VOICE_OPTIONS: GeminiVoiceName[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];

export function PipelineStudio({
  topics,
  selectedTopic,
  onSelectTopic,
  nextRotatedFormat,
  selectedFormat,
  onSelectFormat,
  ttsProvider,
  onSelectTtsProvider,
  ttsVoice,
  onSelectTtsVoice,
  resolution,
  onSelectResolution,
  activeRun,
  busyStage,
  errorMessage,
  onFetchSources,
  onGenerateScript,
  onSynthesizeVoice,
  onRenderVideo,
  onSaveScriptEdits,
}: PipelineStudioProps) {
  const [editTitle, setEditTitle] = useState<string | null>(null);
  const [editTitleB, setEditTitleB] = useState<string | null>(null);
  const [editNarration, setEditNarration] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const freshTopics = topics.filter((t) => !t.onCooldown);
  const displayRun = activeRun;
  const currentTitle = editTitle ?? displayRun?.script.title ?? '';
  const currentTitleB = editTitleB ?? displayRun?.script.titleVariantB ?? '';
  const currentNarration = editNarration ?? displayRun?.script.fullNarration ?? '';

  const wordCount = currentNarration.trim() ? currentNarration.trim().split(/\s+/).length : 0;
  const estSeconds = Math.round((wordCount / 150) * 60);

  const handleResetEdits = () => {
    setEditTitle(null);
    setEditTitleB(null);
    setEditNarration(null);
  };

  const handleSaveEdits = async () => {
    if (!displayRun) return;
    await onSaveScriptEdits(displayRun.id, {
      title: currentTitle,
      titleVariantB: currentTitleB,
      fullNarration: currentNarration,
    });
    handleResetEdits();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const hasUnsavedChanges =
    displayRun !== null &&
    (editTitle !== null || editTitleB !== null || editNarration !== null);

  return (
    <div className="space-y-6">
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1">{errorMessage}</div>
        </div>
      )}

      {/* Configuration & Pipeline Controls */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              01. Topic &amp; Production Controls
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Select a fresh topic from GitHub Releases, Hacker News, or Dev Blogs RSS and rotate the format.
            </p>
          </div>
          <button
            type="button"
            onClick={onFetchSources}
            disabled={busyStage !== null}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {busyStage === 'sources' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Fetch Fresh Sources</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Topic Selector */}
          <div className="lg:col-span-5 space-y-1.5">
            <label htmlFor="topic-select" className="block text-xs font-medium text-slate-400">
              Source Topic ({freshTopics.length} fresh · {topics.length - freshTopics.length} on 7-day cooldown)
            </label>
            <select
              id="topic-select"
              value={selectedTopic?.id ?? ''}
              onChange={(e) => {
                const found = topics.find((t) => t.id === e.target.value);
                if (found) onSelectTopic(found);
              }}
              disabled={topics.length === 0 || busyStage !== null}
              className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-50"
            >
              {topics.length === 0 ? (
                <option value="">Click "Fetch Fresh Sources" to load programming topics</option>
              ) : (
                topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.onCooldown ? `[Cooldown] ` : ''}
                    {topic.title.slice(0, 72)} ({topic.sourceLabel})
                  </option>
                ))
              )}
            </select>
            {selectedTopic && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 pt-1">
                <span>{selectedTopic.sourceLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">Score {selectedTopic.score}</span>
                <span aria-hidden="true">·</span>
                <a
                  href={selectedTopic.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                >
                  <span>Source</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                {selectedTopic.onCooldown && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-400">On 7-day cooldown</span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Format Rotation */}
          <div className="lg:col-span-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-400">
              <span>Format Rotation</span>
              <span className="text-blue-400">
                Next: {FORMAT_OPTIONS.find((f) => f.id === nextRotatedFormat)?.label}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0F17] p-1 border border-slate-800">
              {FORMAT_OPTIONS.map((fmt) => {
                const active = selectedFormat === fmt.id;
                return (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => onSelectFormat(fmt.id)}
                    disabled={busyStage !== null}
                    className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap truncate ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {fmt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* TTS & Resolution */}
          <div className="lg:col-span-4 grid grid-cols-3 gap-2.5">
            <div className="space-y-1.5">
              <label htmlFor="tts-provider" className="block text-xs font-medium text-slate-400 whitespace-nowrap">
                Voice Engine
              </label>
              <select
                id="tts-provider"
                value={ttsProvider}
                onChange={(e) => onSelectTtsProvider(e.target.value as TtsProvider)}
                disabled={busyStage !== null}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="gemini">Gemini TTS</option>
                <option value="flite">Local Flite</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="tts-voice" className="block text-xs font-medium text-slate-400 whitespace-nowrap">
                Voice
              </label>
              <select
                id="tts-voice"
                value={ttsVoice}
                onChange={(e) => onSelectTtsVoice(e.target.value as GeminiVoiceName)}
                disabled={busyStage !== null || ttsProvider !== 'gemini'}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-50"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="video-res" className="block text-xs font-medium text-slate-400 whitespace-nowrap">
                Output
              </label>
              <select
                id="video-res"
                value={resolution}
                onChange={(e) => onSelectResolution(e.target.value as VideoResolution)}
                disabled={busyStage !== null}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="720p">720p HD</option>
                <option value="1080p">1080p FHD</option>
              </select>
            </div>
          </div>
        </div>

        {/* Step-by-Step Pipeline Execution */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-800/80">
          <button
            type="button"
            onClick={onGenerateScript}
            disabled={!selectedTopic || busyStage !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
          >
            {busyStage === 'script' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <FileCode2 className="h-4 w-4 text-blue-400" aria-hidden="true" />
            )}
            <span>1. Generate Script</span>
          </button>

          <button
            type="button"
            onClick={() => displayRun && onSynthesizeVoice(displayRun.id)}
            disabled={!displayRun || busyStage !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
          >
            {busyStage === 'tts' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4 text-blue-400" aria-hidden="true" />
            )}
            <span>2. Synthesize Voiceover</span>
          </button>

          <button
            type="button"
            onClick={() => displayRun?.audioUrl && onRenderVideo(displayRun.id)}
            disabled={!displayRun?.audioUrl || busyStage !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-400 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
          >
            {busyStage === 'video' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Video className="h-4 w-4" aria-hidden="true" />
            )}
            <span>3. Render 16:9 + 9:16 Videos</span>
          </button>

          {busyStage && (
            <span className="text-xs text-blue-300 font-mono">
              Running stage: {busyStage}...
            </span>
          )}
        </div>
      </section>

      {/* Output Stage: Script & Media Previews */}
      {!displayRun ? (
        <section className="rounded-xl border border-slate-800 bg-[#111827] p-10 text-center space-y-3">
          <h3 className="font-display text-base font-semibold text-slate-200">
            Ready to Produce Phase 1 Video Assets
          </h3>
          <p className="text-sm text-slate-400 max-w-xl mx-auto">
            Click <strong className="text-slate-200">Run Auto Pipeline</strong> in the top bar for one-click end-to-end production, or step through Script, Voiceover, and Dual-Format Video Rendering above.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
          {/* Left: Script & Code Segments */}
          <section className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-50">
                  02. Generated Script &amp; Code Cards
                </h2>
                <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                  <span>{wordCount} words</span>
                  <span aria-hidden="true">·</span>
                  <span>~{estSeconds}s read time</span>
                  <span aria-hidden="true">·</span>
                  <span>{displayRun.script.segments.length} segments</span>
                </div>
              </div>
              {hasUnsavedChanges && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetEdits}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdits}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap shrink-0"
                  >
                    Save Script
                  </button>
                </div>
              )}
              {savedNotice && !hasUnsavedChanges && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Saved
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="script-title-a" className="block text-xs font-medium text-slate-400">
                  Title Variant A
                </label>
                <input
                  id="script-title-a"
                  type="text"
                  value={currentTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="script-title-b" className="block text-xs font-medium text-slate-400">
                  Title Variant B (A/B Ready)
                </label>
                <input
                  id="script-title-b"
                  type="text"
                  value={currentTitleB}
                  onChange={(e) => setEditTitleB(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="script-narration" className="block text-xs font-medium text-slate-400">
                Full Spoken Voiceover Script (TTS Input)
              </label>
              <textarea
                id="script-narration"
                rows={4}
                value={currentNarration}
                onChange={(e) => setEditNarration(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-800">
              <div className="text-xs font-medium text-slate-400">Visual Code Segments</div>
              {displayRun.script.segments.map((seg) => (
                <div
                  key={seg.index}
                  className="rounded-lg bg-[#0B0F17] p-3.5 space-y-2 border border-slate-800/80"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-100">
                      {seg.index}. {seg.heading}
                    </span>
                    <span className="font-mono text-slate-400">
                      {seg.codeLanguage} · line {seg.highlightLine}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{seg.narration}</p>
                  <pre className="overflow-x-auto rounded-md bg-slate-950 p-3 font-mono text-xs text-blue-200 leading-relaxed">
                    <code>{seg.codeSnippet}</code>
                  </pre>
                </div>
              ))}
            </div>
          </section>

          {/* Right: Audio & Dual Video Previews */}
          <section className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-50">
                  03. Voiceover &amp; Dual-Format Video Output
                </h2>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
                  <span>Status: {displayRun.status}</span>
                  {displayRun.audioDurationSec && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{displayRun.audioDurationSec}s audio</span>
                    </>
                  )}
                  {displayRun.stockMediaUsed && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{displayRun.stockMediaUsed}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Audio Preview */}
            <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-4 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  Voiceover WAV ({displayRun.ttsProvider === 'gemini' ? `Gemini TTS · ${displayRun.ttsVoice}` : 'Local FFmpeg Flite'})
                </span>
                {displayRun.audioUrl && (
                  <a
                    href={displayRun.audioUrl}
                    download={`${displayRun.id}-voiceover.wav`}
                    className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>WAV</span>
                  </a>
                )}
              </div>
              {displayRun.audioUrl ? (
                <audio controls src={displayRun.audioUrl} className="w-full h-10" />
              ) : (
                <div className="flex items-center gap-2 py-2 text-xs text-slate-500">
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Synthesize voiceover in Step 2 to preview audio.</span>
                </div>
              )}
            </div>

            {/* Dual MP4 Previews */}
            {displayRun.landscapeVideoUrl && displayRun.shortsVideoUrl ? (
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-12 items-start">
                <div className="sm:col-span-7 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Standard Short (16:9 Landscape)</span>
                    <a
                      href={displayRun.landscapeVideoUrl}
                      download={`${displayRun.id}-landscape-16x9.mp4`}
                      className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>MP4</span>
                    </a>
                  </div>
                  <video
                    controls
                    playsInline
                    src={displayRun.landscapeVideoUrl}
                    className="w-full aspect-video rounded-lg bg-black border border-slate-800"
                  />
                </div>

                <div className="sm:col-span-5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>YouTube Shorts (9:16 Mobile)</span>
                    <a
                      href={displayRun.shortsVideoUrl}
                      download={`${displayRun.id}-shorts-9x16.mp4`}
                      className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>MP4</span>
                    </a>
                  </div>
                  <video
                    controls
                    playsInline
                    src={displayRun.shortsVideoUrl}
                    className="w-full max-h-[420px] aspect-[9/16] rounded-lg bg-black border border-slate-800 mx-auto"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-800 bg-[#0B0F17] p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-300">
                  Dual 16:9 + 9:16 MP4 Preview
                </p>
                <p className="text-xs text-slate-500">
                  Run Step 3 after voiceover synthesis to render both the landscape video and mobile YouTube Shorts MP4.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
