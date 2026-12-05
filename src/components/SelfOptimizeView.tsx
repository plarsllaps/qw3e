import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  History,
  Loader2,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type {
  SelfOptimizationStatePayload,
  SelfOptimizeGuardrails,
  VisualThemeId,
} from '../../shared/types';

interface SelfOptimizeViewProps {
  optimizer: SelfOptimizationStatePayload;
  onRunOptimization: (goalFocus?: string) => Promise<{ changed: boolean; message: string }>;
  onSaveGuardrails: (next: Partial<SelfOptimizeGuardrails>) => Promise<void>;
  onRollbackRevision: (revisionId: string) => Promise<void>;
  onResetBaseline: () => Promise<{ changed: boolean; message: string }>;
}

const THEME_LABELS: Record<VisualThemeId, { label: string; swatch: string }> = {
  midnight_blue: { label: 'Midnight Blue', swatch: '#3B82F6' },
  emerald_terminal: { label: 'Emerald Terminal', swatch: '#10B981' },
  amber_forge: { label: 'Amber Forge', swatch: '#F59E0B' },
  crimson_pulse: { label: 'Crimson Pulse', swatch: '#F43F5E' },
  high_contrast_slate: { label: 'High-Contrast Slate', swatch: '#38BDF8' },
};

const TRIGGER_LABELS: Record<'manual' | 'auto_analytics' | 'auto_worker', string> = {
  manual: 'Manual audit',
  auto_analytics: 'Analytics sync',
  auto_worker: 'Background worker',
};

export function SelfOptimizeView({
  optimizer,
  onRunOptimization,
  onSaveGuardrails,
  onRollbackRevision,
  onResetBaseline,
}: SelfOptimizeViewProps) {
  const [goalFocus, setGoalFocus] = useState('');
  const [running, setRunning] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [savingGuardrails, setSavingGuardrails] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [guardrails, setGuardrails] = useState<SelfOptimizeGuardrails>(optimizer.guardrails);

  useEffect(() => {
    setGuardrails(optimizer.guardrails);
  }, [optimizer.guardrails]);

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setStatusBanner(null);
    setRunning(true);
    try {
      const outcome = await onRunOptimization(goalFocus.trim() || undefined);
      setStatusBanner(outcome.message);
      setGoalFocus('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveGuardrails = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSavingGuardrails(true);
    try {
      await onSaveGuardrails(guardrails);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingGuardrails(false);
    }
  };

  const handleRollback = async (revisionId: string) => {
    setActionError(null);
    setStatusBanner(null);
    setRollingBackId(revisionId);
    try {
      await onRollbackRevision(revisionId);
      setStatusBanner('Restored previous strategy genome.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRollingBackId(null);
    }
  };

  const handleReset = async () => {
    setActionError(null);
    setStatusBanner(null);
    setResetting(true);
    try {
      const outcome = await onResetBaseline();
      setStatusBanner(outcome.message || 'Reset strategy genome to baseline defaults.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setResetting(false);
    }
  };

  const { genome } = optimizer;
  const themeMeta = THEME_LABELS[genome.visualTheme] ?? THEME_LABELS.midnight_blue;

  return (
    <div className="space-y-6">
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          {actionError}
        </div>
      )}

      {statusBanner && (
        <div
          role="status"
          className="rounded-lg border border-blue-900/60 bg-blue-950/30 px-4 py-3 text-sm text-blue-200"
        >
          {statusBanner}
        </div>
      )}

      {/* Control Header & Trigger */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              Autonomous Self-Optimization Engine
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Evaluates viewership metrics, script pacing, and topic performance to rewrite CodePulse&apos;s own prompts, visual theme, caption cadence, topic weights, and schedule.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
              <span>Active Revision: Rev #{optimizer.activeRevisionNumber}</span>
              <span aria-hidden="true">·</span>
              <span>
                {optimizer.lastOptimizedAt
                  ? `Last tuned ${optimizer.lastOptimizedAt.slice(0, 19).replace('T', ' ')} UTC`
                  : 'Baseline configuration active'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {optimizer.runsSinceLastOptimization} run(s) since last audit
              </span>
              {genome.visualTheme === 'midnight_blue' &&
                genome.targetWordCountMin === 105 &&
                genome.targetWordCountMax === 135 &&
                genome.wordsPerCueShorts === 3 &&
                genome.shortsTargetDurationSec === 58 &&
                genome.keywordBoosts.length === 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-300">At baseline defaults</span>
                  </>
                )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleReset}
            disabled={resetting || running}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {resetting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Reset Baseline</span>
          </button>
        </div>

        <form onSubmit={handleRun} className="flex flex-col gap-3 sm:flex-row sm:items-end pt-3 border-t border-slate-800">
          <div className="flex-1 space-y-1.5">
            <label htmlFor="optimizer-goal" className="block text-xs font-medium text-slate-400">
              Optional Strategic Focus (leave blank to let CodePulse decide autonomously)
            </label>
            <input
              id="optimizer-goal"
              type="text"
              value={goalFocus}
              onChange={(e) => setGoalFocus(e.target.value)}
              placeholder="e.g. Maximize 3-second Shorts hook retention and favor Rust/TypeScript releases"
              disabled={running}
              className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50"
            />
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{running ? 'Analyzing & Modifying...' : 'Analyze & Self-Modify'}</span>
          </button>
        </form>
      </section>

      {/* Active Strategy Genome + Autonomous Guardrails */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <section className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50">
              Active Strategy Genome
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Live operating directives applied across script generation, TTS voice, FFmpeg rendering, topic ranking, and uploads.
            </p>
          </div>

          <div className="space-y-4 divide-y divide-slate-800">
            {/* Script & Title DNA */}
            <div className="space-y-2.5">
              <div className="text-xs font-medium text-blue-400">Script, Hooks &amp; Titles</div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
                <div>
                  <dt className="text-slate-500">Target Length</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.targetWordCountMin}–{genome.targetWordCountMax} words
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Segments / Cards</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.segmentCount} segments
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">A/B Strategy</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 mt-0.5">
                    {genome.preferredAbTitleStrategy}
                  </dd>
                </div>
              </dl>
              <div className="space-y-2 pt-1 text-xs">
                <div>
                  <span className="text-slate-500">Hook Directive: </span>
                  <span className="text-slate-200">{genome.hookStyleDirective}</span>
                </div>
                <div>
                  <span className="text-slate-500">Creative Addendum: </span>
                  <span className="text-slate-200">{genome.systemInstructionAddendum}</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <span className="text-slate-500">Title A Style: </span>
                    <span className="text-slate-300">{genome.titleStyleA}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Title B Style: </span>
                    <span className="text-slate-300">{genome.titleStyleB}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Visuals, Captions & Voice */}
            <div className="pt-4 space-y-2.5">
              <div className="text-xs font-medium text-blue-400">Visual Presentation, Captions &amp; Voice</div>
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 text-xs">
                <div>
                  <dt className="text-slate-500">Visual Theme</dt>
                  <dd className="flex items-center gap-2 text-sm font-semibold text-slate-100 mt-0.5">
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: themeMeta.swatch }}
                      aria-hidden="true"
                    />
                    <span>{themeMeta.label}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Caption Scale</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.captionSizeScale}x
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Shorts / 16:9 Cue Pace</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.wordsPerCueShorts}w / {genome.wordsPerCueLandscape}w
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Voice Persona</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 mt-0.5">
                    {genome.preferredVoice}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Shorts Duration Cap</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.shortsTargetDurationSec}s
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Waveform &amp; Code Lines</dt>
                  <dd className="font-mono text-sm font-semibold text-slate-100 tabular-nums mt-0.5">
                    {genome.showWaveform ? 'On' : 'Off'} · {genome.codeCardMaxLines} lines
                  </dd>
                </div>
              </dl>
            </div>

            {/* Format Mix & Topic Weights */}
            <div className="pt-4 space-y-2.5">
              <div className="text-xs font-medium text-blue-400">Format Weights &amp; Topic Selection</div>
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <dt className="text-slate-500">Format Weights</dt>
                  <dd className="font-mono text-slate-200 tabular-nums mt-0.5">
                    Roundup {genome.formatWeights.news_roundup}x · What&apos;s New {genome.formatWeights.whats_new_in}x · Tip {genome.formatWeights.quick_tip}x
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Source Weights (HN min {genome.hnMinScore})</dt>
                  <dd className="font-mono text-slate-200 tabular-nums mt-0.5">
                    GitHub {genome.sourceWeights.github_release}x · HN {genome.sourceWeights.hacker_news}x · RSS {genome.sourceWeights.dev_blog_rss}x
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Boosted Keywords</dt>
                  <dd className="font-mono text-emerald-300 mt-0.5">
                    {genome.keywordBoosts.length > 0 ? genome.keywordBoosts.join(', ') : 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Deprioritized Keywords</dt>
                  <dd className="font-mono text-amber-300 mt-0.5">
                    {genome.keywordPenalties.length > 0 ? genome.keywordPenalties.join(', ') : 'None'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>

        {/* Autonomous Permissions & Cadence */}
        <form
          onSubmit={handleSaveGuardrails}
          className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50 flex items-center gap-2">
                <Sliders className="h-4 w-4 text-blue-400" aria-hidden="true" />
                <span>Self-Modification Safeguards</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Control which subsystems CodePulse can adjust autonomously.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingGuardrails}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {savedNotice ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{savedNotice ? 'Saved' : 'Save Safeguards'}</span>
            </button>
          </div>

          <div className="space-y-3 border-t border-slate-800 pt-4">
            <label className="flex items-start gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={guardrails.autoOptimizeEnabled}
                onChange={(e) =>
                  setGuardrails((g) => ({ ...g, autoOptimizeEnabled: e.target.checked }))
                }
                className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
              />
              <span>
                Allow autonomous self-modification after YouTube Analytics syncs or background runs
              </span>
            </label>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <label htmlFor="auto-every-n" className="block text-xs text-slate-400">
                  Audit Every N Runs
                </label>
                <input
                  id="auto-every-n"
                  type="number"
                  min={1}
                  max={10}
                  value={guardrails.autoEveryNRuns}
                  onChange={(e) =>
                    setGuardrails((g) => ({ ...g, autoEveryNRuns: Number(e.target.value) || 1 }))
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-1.5 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="auto-cooldown-hrs" className="block text-xs text-slate-400">
                  Min Hours Cooldown
                </label>
                <input
                  id="auto-cooldown-hrs"
                  type="number"
                  min={1}
                  max={72}
                  value={guardrails.minHoursBetweenAutoEdits}
                  onChange={(e) =>
                    setGuardrails((g) => ({
                      ...g,
                      minHoursBetweenAutoEdits: Number(e.target.value) || 1,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-1.5 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-slate-800 pt-4">
            <div className="text-xs font-medium text-slate-400">Permitted Mutation Scopes</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs text-slate-200">
              {(
                [
                  ['allowScriptEdits', 'Scripts, hooks & format mix'],
                  ['allowVisualEdits', 'Visual theme & caption pace'],
                  ['allowTopicEdits', 'Topic weights & keywords'],
                  ['allowVoiceEdits', 'TTS voice & duration cap'],
                  ['allowScheduleEdits', 'Twice-daily schedule hours'],
                  ['allowYouTubeEdits', 'A/B title & upload formats'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer py-1">
                  <input
                    type="checkbox"
                    checked={guardrails[key]}
                    onChange={(e) =>
                      setGuardrails((g) => ({ ...g, [key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </div>
        </form>
      </div>

      {/* Revision Audit Log */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50 flex items-center gap-2">
              <History className="h-4 w-4 text-blue-400" aria-hidden="true" />
              <span>Self-Modification Revision History ({optimizer.revisions.length})</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Every autonomous or manual mutation is versioned with its reasoning, exact diffs, and one-click rollback.
            </p>
          </div>
        </div>

        {optimizer.revisions.length === 0 ? (
          <div className="py-10 text-center space-y-2 border-t border-slate-800">
            <p className="text-sm text-slate-400">
              No self-modifications recorded yet. Click &quot;Analyze &amp; Self-Modify&quot; above to run CodePulse&apos;s first viewership optimization pass.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800 border-t border-slate-800">
            {optimizer.revisions.map((rev) => (
              <article key={rev.id} className="py-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
                      <span className="font-semibold text-slate-100">Rev #{rev.revisionNumber}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-400">
                        {rev.createdAt.slice(0, 19).replace('T', ' ')} UTC
                      </span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-blue-300">{TRIGGER_LABELS[rev.triggeredBy]}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-400">
                        {rev.evidenceBasis === 'youtube_analytics'
                          ? `YouTube Analytics (${rev.metricsSnapshot.totalVideos} videos, ${rev.metricsSnapshot.totalViews} views)`
                          : `Local Runs Audit (${rev.metricsSnapshot.recentRunsCount} runs)`}
                      </span>
                      {rev.rolledBackAt && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-amber-400">Rolled back</span>
                        </>
                      )}
                    </div>
                    {rev.goalFocus && (
                      <div className="text-xs text-slate-400">
                        Focus: <span className="text-slate-200">{rev.goalFocus}</span>
                      </div>
                    )}
                  </div>

                  {!rev.rolledBackAt && (
                    <button
                      type="button"
                      onClick={() => handleRollback(rev.id)}
                      disabled={rollingBackId === rev.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {rollingBackId === rev.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Rollback Rev #{rev.revisionNumber}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-3 text-xs">
                  <div>
                    <div className="text-slate-500 font-medium">Diagnosis</div>
                    <p className="text-slate-200 mt-0.5 leading-relaxed">{rev.diagnosis}</p>
                  </div>
                  <div>
                    <div className="text-slate-500 font-medium">Hypothesis</div>
                    <p className="text-slate-200 mt-0.5 leading-relaxed">{rev.hypothesis}</p>
                  </div>
                  <div>
                    <div className="text-slate-500 font-medium">Expected Impact</div>
                    <p className="text-emerald-300 mt-0.5 leading-relaxed">{rev.expectedImpact}</p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800/80 text-slate-500">
                        <th className="py-1.5 pr-3 font-medium">Parameter</th>
                        <th className="py-1.5 px-3 font-medium">Previous</th>
                        <th className="py-1.5 pl-3 font-medium">Modified To</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {rev.changes.map((c) => (
                        <tr key={c.field}>
                          <td className="py-1.5 pr-3 font-medium text-slate-300 whitespace-nowrap">
                            {c.label}
                          </td>
                          <td className="py-1.5 px-3 font-mono text-slate-400">
                            {c.before}
                          </td>
                          <td className="py-1.5 pl-3 font-mono text-blue-300">
                            <span className="inline-flex items-center gap-1.5">
                              <ArrowRight className="h-3 w-3 text-slate-500 shrink-0" aria-hidden="true" />
                              <span>{c.after}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
