import { useState } from 'react';
import {
  Check,
  Clock,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Terminal,
} from 'lucide-react';
import type { ScheduleConfig, ScheduleStatePayload } from '../../shared/types';

interface SchedulerViewProps {
  schedule: ScheduleStatePayload;
  onSaveSchedule: (next: Partial<ScheduleConfig>) => Promise<void>;
  onToggleWorker: () => Promise<void>;
  onTriggerJob: () => Promise<void>;
  onRefreshSchedule: () => Promise<void>;
  onInspectRun: (runId: string) => void;
}

const COMMON_TIMEZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Kolkata',
  'Australia/Sydney',
];

export function SchedulerView({
  schedule,
  onSaveSchedule,
  onToggleWorker,
  onTriggerJob,
  onRefreshSchedule,
  onInspectRun,
}: SchedulerViewProps) {
  const [slot1Time, setSlot1Time] = useState(schedule.config.slot1Time);
  const [slot2Time, setSlot2Time] = useState(schedule.config.slot2Time);
  const [timezone, setTimezone] = useState(schedule.config.timezone);
  const [autoAdjust, setAutoAdjust] = useState(schedule.config.autoAdjustFromAnalytics);
  const [maxRetries, setMaxRetries] = useState(schedule.config.maxRetries);
  const [catchUpMinutes, setCatchUpMinutes] = useState(schedule.config.catchUpMinutes);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const timezoneOptions = COMMON_TIMEZONES.includes(schedule.config.timezone)
    ? COMMON_TIMEZONES
    : [schedule.config.timezone, ...COMMON_TIMEZONES];

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSaving(true);
    try {
      await onSaveSchedule({
        slot1Time,
        slot2Time,
        timezone,
        autoAdjustFromAnalytics: autoAdjust,
        maxRetries,
        catchUpMinutes,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async () => {
    setActionError(null);
    setToggling(true);
    try {
      await onToggleWorker();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setToggling(false);
    }
  };

  const handleTrigger = async () => {
    setActionError(null);
    setTriggering(true);
    try {
      await onTriggerJob();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setTriggering(false);
    }
  };

  const hasRunningJob = schedule.jobs.some((j) => j.status === 'running');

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

      {/* Worker Runtime & Next Slot */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-50">
              Background Worker &amp; Twice-Daily Cadence
            </h2>
            <p className="text-sm text-slate-400 mt-0.5">
              Runs server-side on a persistent schedule without requiring an open browser tab.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggle}
              disabled={toggling}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {schedule.config.enabled ? (
                <>
                  <Pause className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span>Pause Worker</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  <span>Resume Worker</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleTrigger}
              disabled={triggering || hasRunningJob}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {triggering || hasRunningJob ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{hasRunningJob ? 'Job Running...' : 'Run Background Job Now'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-2 border-t border-slate-800">
          <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-1">
            <div className="text-xs text-slate-400">Worker State</div>
            <div className="text-sm font-semibold text-slate-100">
              {schedule.config.enabled ? (
                <span className="text-emerald-400">Active (Polling every 20s)</span>
              ) : (
                <span className="text-amber-400">Paused</span>
              )}
            </div>
            <div className="text-xs text-slate-500 font-mono">
              {schedule.isStandaloneWorkerRunning
                ? 'Mode: Standalone CLI daemon'
                : 'Mode: Server background loop'}
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-1">
            <div className="text-xs text-slate-400">Next Scheduled Run</div>
            <div className="text-sm font-semibold text-slate-100">
              {schedule.nextSlot.slotLabel}
            </div>
            <div className="text-xs text-slate-400 font-mono tabular-nums">
              {schedule.nextSlot.localDisplay}
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-1">
            <div className="text-xs text-slate-400">Last Worker Heartbeat</div>
            <div className="text-sm font-semibold text-slate-100 font-mono tabular-nums">
              {schedule.lastTickAt
                ? `${schedule.lastTickAt.slice(0, 19).replace('T', ' ')} UTC`
                : 'Initializing...'}
            </div>
            <div className="text-xs text-slate-500">
              {schedule.recommendation.mode === 'analytics_optimized'
                ? 'Windows optimized via Analytics'
                : 'Using default posting times'}
            </div>
          </div>
        </div>
      </section>

      {/* Posting Windows & Local Worker Deployment */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <form
          onSubmit={handleSave}
          className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5"
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50">
                Twice-Daily Posting Windows
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Start with two daily windows; automatically shifts once YouTube Analytics data accumulates.
              </p>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {saved ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{saved ? 'Saved' : 'Save Schedule'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="slot1-time" className="block text-xs font-medium text-slate-400">
                Daily Slot 1 (24h)
              </label>
              <input
                id="slot1-time"
                type="time"
                value={slot1Time}
                onChange={(e) => setSlot1Time(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="slot2-time" className="block text-xs font-medium text-slate-400">
                Daily Slot 2 (24h)
              </label>
              <input
                id="slot2-time"
                type="time"
                value={slot2Time}
                onChange={(e) => setSlot2Time(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="schedule-tz" className="block text-xs font-medium text-slate-400">
                Timezone
              </label>
              <select
                id="schedule-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {timezoneOptions.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="max-retries" className="block text-xs font-medium text-slate-400">
                Max Automatic Retries on Failure
              </label>
              <input
                id="max-retries"
                type="number"
                min={0}
                max={5}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="catchup-mins" className="block text-xs font-medium text-slate-400">
                Missed-Slot Catch-Up Window (minutes)
              </label>
              <input
                id="catchup-mins"
                type="number"
                min={15}
                max={360}
                value={catchUpMinutes}
                onChange={(e) => setCatchUpMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 space-y-2">
            <label className="flex items-start gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoAdjust}
                onChange={(e) => setAutoAdjust(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
              />
              <span>Auto-adjust posting times using YouTube Analytics data</span>
            </label>
            <p className="text-xs text-slate-400 pl-6">
              {schedule.recommendation.rationale}
            </p>
          </div>
        </form>

        {/* Local Machine Daemon Deployment */}
        <section className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center gap-2 text-slate-100">
            <Terminal className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold">
              Deploy Standalone on Local Machine
            </h3>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Run the worker as an independent OS daemon (with systemd, pm2, or tmux) so twice-daily runs execute even when the web dashboard is stopped or closed.
          </p>
          <pre className="overflow-x-auto rounded-lg bg-[#0B0F17] border border-slate-800 p-3.5 font-mono text-xs text-blue-200 leading-relaxed">
            <code>{`# Run standalone background worker\nnpm run worker\n\n# Or keep web UI + disable embedded loop\nWORKER_EMBEDDED=false npm start`}</code>
          </pre>
          <p className="text-xs text-slate-500">
            When the standalone worker is active, the web server automatically defers scheduling to it via heartbeat lock so slots never execute twice.
          </p>
        </section>
      </div>

      {/* Job Execution & Retry Ledger */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50">
              Background Job Queue &amp; Retry Ledger ({schedule.jobs.length})
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Tracks scheduled runs, manual triggers, exponential retries, and generated video IDs.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshSchedule}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {schedule.jobs.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400 flex flex-col items-center gap-2">
            <Clock className="h-5 w-5 text-slate-500" aria-hidden="true" />
            <span>No background jobs executed yet. Click &quot;Run Background Job Now&quot; to test the worker loop.</span>
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-800">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 pr-4">Slot / Trigger</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Attempt</th>
                  <th className="py-3 px-3">Produced Video</th>
                  <th className="py-3 pl-3 text-right">Started (UTC)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {schedule.jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-100">{job.slotLabel}</div>
                      <div className="text-xs text-slate-500 font-mono">{job.slotKey}</div>
                    </td>
                    <td className="py-3 px-3 text-xs font-medium whitespace-nowrap">
                      {job.status === 'completed' && <span className="text-emerald-400">Completed</span>}
                      {job.status === 'running' && <span className="text-blue-400">Running</span>}
                      {job.status === 'retrying' && (
                        <span className="text-amber-400">
                          Retrying ({job.nextRetryAt?.slice(11, 19)} UTC)
                        </span>
                      )}
                      {job.status === 'failed' && <span className="text-red-400">Failed</span>}
                      {job.status === 'queued' && <span className="text-slate-400">Queued</span>}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-300 tabular-nums">
                      {job.attempt}/{job.maxRetries + 1}
                    </td>
                    <td className="py-3 px-3 text-xs max-w-xs truncate">
                      {job.runId && job.videoTitle ? (
                        <button
                          type="button"
                          onClick={() => onInspectRun(job.runId!)}
                          className="text-blue-400 hover:text-blue-300 text-left truncate max-w-full"
                        >
                          {job.videoTitle}
                        </button>
                      ) : job.error ? (
                        <span className="text-red-300">{job.error}</span>
                      ) : (
                        <span className="text-slate-500">Producing...</span>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                      {job.startedAt.slice(0, 19).replace('T', ' ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
