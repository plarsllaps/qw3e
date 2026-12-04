import { Download, Trash2, Eye } from 'lucide-react';
import type { VideoRun } from '../../shared/types';

interface ArchiveViewProps {
  runs: VideoRun[];
  onOpenInStudio: (run: VideoRun) => void;
  onDeleteRun: (runId: string) => Promise<void>;
}

export function ArchiveView({ runs, onOpenInStudio, onDeleteRun }: ArchiveViewProps) {
  return (
    <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
      <div>
        <h2 className="font-display text-lg font-semibold text-slate-50">
          Rendered Video Bundles ({runs.length})
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          All generated scripts, WAV voiceovers, and dual-format 16:9 + 9:16 MP4 packages stored on disk.
        </p>
      </div>

      {runs.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-400">
          No video runs produced yet. Run the pipeline in Pipeline Studio to generate your first dual-format video bundle.
        </div>
      ) : (
        <div className="divide-y divide-slate-800">
          {runs.map((run) => (
            <article key={run.id} className="py-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1 min-w-0">
                  <h3 className="font-display text-base font-semibold text-slate-100">
                    {run.script.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                    <span>{run.format}</span>
                    <span aria-hidden="true">·</span>
                    <span>Status: {run.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>{run.resolution}</span>
                    {run.audioDurationSec && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{run.audioDurationSec}s</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{run.createdAt.slice(0, 16).replace('T', ' ')} UTC</span>
                  </div>
                  <div className="text-xs text-slate-400">
                    Title B: <span className="text-slate-300">{run.script.titleVariantB}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenInStudio(run)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-blue-600 transition-colors"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Inspect</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete run ${run.script.title}`}
                    onClick={() => onDeleteRun(run.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-red-300 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {run.landscapeVideoUrl && run.shortsVideoUrl && (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <a
                    href={run.landscapeVideoUrl}
                    download={`${run.id}-landscape-16x9.mp4`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#0B0F17] px-3 py-1.5 text-blue-300 hover:border-blue-500"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download 16:9 MP4</span>
                  </a>
                  <a
                    href={run.shortsVideoUrl}
                    download={`${run.id}-shorts-9x16.mp4`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#0B0F17] px-3 py-1.5 text-blue-300 hover:border-blue-500"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download 9:16 Shorts MP4</span>
                  </a>
                  {run.audioUrl && (
                    <a
                      href={run.audioUrl}
                      download={`${run.id}-voiceover.wav`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-[#0B0F17] px-3 py-1.5 text-slate-300 hover:border-slate-500"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download WAV</span>
                    </a>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
