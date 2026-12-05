export type VideoFormat = 'news_roundup' | 'whats_new_in' | 'quick_tip';

export type SourceOrigin = 'github_release' | 'hacker_news' | 'dev_blog_rss';

export type TtsProvider = 'gemini' | 'flite';

export type GeminiVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type VideoResolution = '720p' | '1080p';

export interface TopicItem {
  id: string;
  topicKey: string;
  title: string;
  summary: string;
  url: string;
  source: SourceOrigin;
  sourceLabel: string;
  publishedAt: string;
  score: number;
  tags: string[];
  onCooldown: boolean;
  cooldownReason?: string;
  cooldownUntil?: string;
}

export interface ScriptSegment {
  index: number;
  heading: string;
  narration: string;
  visualCue: string;
  codeSnippet: string;
  codeLanguage: string;
  highlightLine: number;
  durationHintSec: number;
}

export interface GeneratedScript {
  title: string;
  titleVariantB: string;
  description: string;
  tags: string[];
  format: VideoFormat;
  topicKey: string;
  hook: string;
  segments: ScriptSegment[];
  outro: string;
  fullNarration: string;
}

export type RunStatus = 'scripted' | 'voiced' | 'rendered' | 'failed';

export interface VideoRun {
  id: string;
  createdAt: string;
  status: RunStatus;
  format: VideoFormat;
  topic: TopicItem;
  script: GeneratedScript;
  ttsProvider: TtsProvider;
  ttsVoice: GeminiVoiceName;
  resolution: VideoResolution;
  audioUrl?: string;
  audioDurationSec?: number;
  landscapeVideoUrl?: string;
  shortsVideoUrl?: string;
  stockMediaUsed?: string;
  error?: string;
}

export interface CoveredTopicRecord {
  topicKey: string;
  title: string;
  url: string;
  format: VideoFormat;
  coveredAt: string;
}

export interface PipelineLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  stage: 'sources' | 'dedup' | 'script' | 'tts' | 'video' | 'youtube' | 'system';
  message: string;
  details?: string;
}

export interface SourceFetchResult {
  fetchedAt: string;
  totalItems: number;
  freshItems: number;
  cooldownItems: number;
  sourceStatus: {
    source: SourceOrigin;
    label: string;
    count: number;
    error?: string;
  }[];
}

export interface PipelineConfig {
  githubRepos: string[];
  rssFeeds: string[];
  hnMinScore: number;
  defaultTtsProvider: TtsProvider;
  defaultTtsVoice: GeminiVoiceName;
  defaultResolution: VideoResolution;
}

export interface PipelineStatePayload {
  topics: TopicItem[];
  history: CoveredTopicRecord[];
  runs: VideoRun[];
  config: PipelineConfig;
  nextRotatedFormat: VideoFormat;
  lastFetch?: SourceFetchResult;
  logs: PipelineLogEntry[];
}

export interface AnalyticsWindowSample {
  publishedAt: string;
  views: number;
  ctrPercent: number;
  avgViewPercentage: number;
}

export interface ScheduleConfig {
  enabled: boolean;
  slot1Time: string; // HH:MM 24h
  slot2Time: string; // HH:MM 24h
  timezone: string;
  autoAdjustFromAnalytics: boolean;
  maxRetries: number;
  catchUpMinutes: number;
}

export type ScheduledJobStatus = 'queued' | 'running' | 'retrying' | 'completed' | 'failed';

export interface ScheduledJobRecord {
  id: string;
  slotKey: string; // e.g. 2026-12-04#slot-1 or manual-...
  slotLabel: string;
  trigger: 'scheduled' | 'manual';
  scheduledFor: string;
  startedAt: string;
  finishedAt?: string;
  status: ScheduledJobStatus;
  attempt: number;
  maxRetries: number;
  nextRetryAt?: string;
  runId?: string;
  videoTitle?: string;
  error?: string;
}

export interface OptimalSlotsRecommendation {
  mode: 'using_defaults' | 'analytics_optimized';
  sampleCount: number;
  minRequiredSamples: number;
  recommendedSlot1: string;
  recommendedSlot2: string;
  rationale: string;
}

export interface ScheduleStatePayload {
  config: ScheduleConfig;
  workerActive: boolean;
  isStandaloneWorkerRunning: boolean;
  lastTickAt?: string;
  nextSlot: {
    slotLabel: string;
    slotKey: string;
    scheduledIso: string;
    localDisplay: string;
  };
  executedSlotKeys: string[];
  jobs: ScheduledJobRecord[];
  recommendation: OptimalSlotsRecommendation;
}

export type YouTubeAuthMode = 'encrypted_persistent' | 'session_only';

export type YouTubePrivacyStatus = 'private' | 'unlisted' | 'public';

export type YouTubeUploadVariant = 'landscape' | 'shorts';

export type YouTubeUploadStatus = 'queued' | 'uploading' | 'retrying' | 'uploaded' | 'failed';

export interface YouTubeChannelInfo {
  id: string;
  title: string;
  handle?: string;
  thumbnailUrl?: string;
}

export interface YouTubeAuthStatus {
  connected: boolean;
  mode: YouTubeAuthMode | null;
  oauthConfigured: boolean;
  encryptionKeyConfigured: boolean;
  vaultLocked: boolean;
  channel?: YouTubeChannelInfo;
  expiresAt?: string;
  scopes: string[];
  callbackUrls: {
    activeOriginCallback: string;
    devCallback?: string;
    sharedCallback?: string;
    localCallback: string;
  };
}

export interface QuotaLedgerEntry {
  id: string;
  timestamp: string;
  action: 'videos.insert' | 'channels.list' | 'videos.list' | 'analytics.query';
  cost: number;
  detail: string;
}

export interface QuotaState {
  datePt: string;
  uploadLimit: number;
  uploadsUsedToday: number;
  uploadsRemainingToday: number;
  dailyLimit: number;
  safetyReserve: number;
  usedUnits: number;
  remainingUnits: number;
  nextResetUtc: string;
  entries: QuotaLedgerEntry[];
}

export interface YouTubeSettings {
  autoUploadOnWorkerComplete: boolean;
  defaultPrivacyStatus: YouTubePrivacyStatus;
  abTitleStrategy: 'alternate' | 'always_a' | 'always_b';
  uploadLandscape: boolean;
  uploadShorts: boolean;
  dailyUploadLimit: number;
  dailyQuotaLimit: number;
  safetyReserveUnits: number;
  maxUploadRetries: number;
}

export interface YouTubeUploadRecord {
  id: string;
  runId: string;
  variant: YouTubeUploadVariant;
  title: string;
  titleVariantUsed: 'A' | 'B';
  privacyStatus: YouTubePrivacyStatus;
  status: YouTubeUploadStatus;
  attempt: number;
  maxRetries: number;
  nextRetryAt?: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  quotaCost: number;
  error?: string;
  createdAt: string;
  uploadedAt?: string;
}

export interface YouTubeStatePayload {
  auth: YouTubeAuthStatus;
  quota: QuotaState;
  settings: YouTubeSettings;
  uploads: YouTubeUploadRecord[];
}

export interface VideoAnalyticsRecord {
  youtubeVideoId: string;
  uploadId: string;
  runId: string;
  variant: YouTubeUploadVariant;
  format: VideoFormat;
  title: string;
  titleVariantUsed: 'A' | 'B';
  publishedAt: string;
  youtubeUrl: string;
  views: number;
  estimatedMinutesWatched: number;
  averageViewDurationSec: number;
  averageViewPercentage: number;
  impressions?: number;
  ctrPercent: number | null;
  likes: number;
  comments: number;
  lastSyncedAt: string;
}

export interface AbVariantSummary {
  variant: 'A' | 'B';
  videoCount: number;
  totalViews: number;
  avgViews: number;
  avgWatchTimeMinutes: number;
  avgCtrPercent: number | null;
  avgRetentionPercent: number;
}

export interface FormatPerformanceSummary {
  format: VideoFormat;
  videoCount: number;
  avgViews: number;
  avgRetentionPercent: number;
  avgCtrPercent: number | null;
}

export interface DashboardSuggestion {
  id: string;
  category: 'posting_window' | 'title_ab' | 'format_mix' | 'shorts_vs_landscape';
  title: string;
  detail: string;
  actionable: boolean;
}

export interface AnalyticsDashboardPayload {
  lastSyncedAt?: string;
  summary: {
    totalVideos: number;
    totalViews: number;
    totalWatchTimeMinutes: number;
    avgCtrPercent: number | null;
    avgRetentionPercent: number;
    landscapeCount: number;
    shortsCount: number;
  };
  videos: VideoAnalyticsRecord[];
  abResults: {
    variantA: AbVariantSummary;
    variantB: AbVariantSummary;
    winner: 'A' | 'B' | 'tie' | 'insufficient_data';
    confidenceNote: string;
  };
  formatBreakdown: FormatPerformanceSummary[];
  postingRecommendation: OptimalSlotsRecommendation;
  suggestions: DashboardSuggestion[];
}

export type VisualThemeId =
  | 'midnight_blue'
  | 'emerald_terminal'
  | 'amber_forge'
  | 'crimson_pulse'
  | 'high_contrast_slate';

export interface StrategyGenome {
  targetWordCountMin: number;
  targetWordCountMax: number;
  segmentCount: number;
  hookStyleDirective: string;
  systemInstructionAddendum: string;
  titleStyleA: string;
  titleStyleB: string;
  preferredVoice: GeminiVoiceName;
  shortsTargetDurationSec: number;
  visualTheme: VisualThemeId;
  captionSizeScale: number;
  wordsPerCueShorts: number;
  wordsPerCueLandscape: number;
  showWaveform: boolean;
  codeCardMaxLines: number;
  formatWeights: Record<VideoFormat, number>;
  sourceWeights: Record<SourceOrigin, number>;
  keywordBoosts: string[];
  keywordPenalties: string[];
  hnMinScore: number;
  preferredAbTitleStrategy: YouTubeSettings['abTitleStrategy'];
  uploadLandscape: boolean;
  uploadShorts: boolean;
}

export interface SelfOptimizeGuardrails {
  autoOptimizeEnabled: boolean;
  autoEveryNRuns: number;
  minHoursBetweenAutoEdits: number;
  allowScriptEdits: boolean;
  allowVisualEdits: boolean;
  allowTopicEdits: boolean;
  allowVoiceEdits: boolean;
  allowScheduleEdits: boolean;
  allowYouTubeEdits: boolean;
}

export interface StrategyChangeDiff {
  field: string;
  category: 'script' | 'visual' | 'topics' | 'voice' | 'schedule' | 'youtube';
  label: string;
  before: string;
  after: string;
}

export interface SelfOptimizationRevision {
  id: string;
  revisionNumber: number;
  createdAt: string;
  triggeredBy: 'manual' | 'auto_analytics' | 'auto_worker';
  goalFocus?: string;
  evidenceBasis: 'youtube_analytics' | 'local_runs_audit';
  diagnosis: string;
  hypothesis: string;
  expectedImpact: string;
  changes: StrategyChangeDiff[];
  genomeBefore: StrategyGenome;
  genomeAfter: StrategyGenome;
  metricsSnapshot: {
    totalVideos: number;
    totalViews: number;
    avgRetentionPercent: number;
    avgCtrPercent: number | null;
    recentRunsCount: number;
  };
  rolledBackAt?: string;
}

export interface SelfOptimizationStatePayload {
  activeRevisionNumber: number;
  lastOptimizedAt?: string;
  runsSinceLastOptimization: number;
  genome: StrategyGenome;
  guardrails: SelfOptimizeGuardrails;
  revisions: SelfOptimizationRevision[];
}




