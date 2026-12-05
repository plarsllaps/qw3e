import {
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Cpu,
  Film,
  FolderOpen,
  Layers,
  Rss,
  Youtube,
} from 'lucide-react';

export type StudioTab =
  | 'studio'
  | 'dashboard'
  | 'optimize'
  | 'topics'
  | 'schedule'
  | 'youtube'
  | 'archive'
  | 'sources';

interface SidebarProps {
  activeTab: StudioTab;
  onSelectTab: (tab: StudioTab) => void;
  topicCount: number;
  freshTopicCount: number;
  runCount: number;
  errorCount: number;
  workerActive: boolean;
  youtubeConnected: boolean;
  trackedVideoCount: number;
  optimizerRevision: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: { id: StudioTab; label: string; icon: typeof Film }[] = [
  { id: 'studio', label: 'Pipeline Studio', icon: Film },
  { id: 'dashboard', label: 'Analytics Dashboard', icon: BarChart3 },
  { id: 'optimize', label: 'Self-Optimization', icon: Cpu },
  { id: 'topics', label: 'Topic Pool', icon: Layers },
  { id: 'schedule', label: 'Schedule & Worker', icon: CalendarClock },
  { id: 'youtube', label: 'YouTube & Quota', icon: Youtube },
  { id: 'archive', label: 'Rendered Archive', icon: FolderOpen },
  { id: 'sources', label: 'Sources & Logs', icon: Rss },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  topicCount,
  freshTopicCount,
  runCount,
  errorCount,
  workerActive,
  youtubeConnected,
  trackedVideoCount,
  optimizerRevision,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-800 bg-[#0E131F] transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center px-6 border-b border-slate-800">
          <a
            href="#studio"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('studio');
              onCloseMobile();
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0"
          >
            CodePulse
          </a>
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 space-y-1 px-3 py-5">
          <div className="px-3 pb-2 text-xs font-medium text-slate-400">
            Workspace
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            let countText = '';
            if (item.id === 'dashboard' && trackedVideoCount > 0) {
              countText = String(trackedVideoCount);
            } else if (item.id === 'optimize') {
              countText = `Rev ${optimizerRevision}`;
            } else if (item.id === 'topics' && topicCount > 0) {
              countText = `${freshTopicCount}/${topicCount}`;
            } else if (item.id === 'schedule') {
              countText = workerActive ? 'On' : 'Paused';
            } else if (item.id === 'youtube') {
              countText = youtubeConnected ? 'Linked' : 'Setup';
            } else if (item.id === 'archive' && runCount > 0) {
              countText = String(runCount);
            } else if (item.id === 'sources' && errorCount > 0) {
              countText = `${errorCount} err`;
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500 ${
                  isActive
                    ? 'bg-blue-600/15 text-blue-300'
                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {countText && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      item.id === 'sources' && errorCount > 0
                        ? 'text-red-400'
                        : (item.id === 'schedule' && workerActive) ||
                          (item.id === 'youtube' && youtubeConnected)
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {countText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 space-y-3">
          <div className="text-xs font-medium text-slate-400">Delivery Phases</div>
          <ul className="space-y-2 text-xs">
            <li className="flex items-center gap-2 text-emerald-400 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Phase 1: Content Pipeline</span>
            </li>
            <li className="flex items-center gap-2 text-emerald-400 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Phase 2: Background Worker</span>
            </li>
            <li className="flex items-center gap-2 text-emerald-400 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Phase 3: YouTube OAuth &amp; Upload</span>
            </li>
            <li className="flex items-center gap-2 text-emerald-400 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Phase 4: Analytics &amp; A/B Insights</span>
            </li>
          </ul>
        </div>
      </aside>
    </>
  );
}
