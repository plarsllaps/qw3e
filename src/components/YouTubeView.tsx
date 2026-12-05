import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  VideoRun,
  YouTubeAuthMode,
  YouTubePrivacyStatus,
  YouTubeSettings,
  YouTubeStatePayload,
  YouTubeUploadVariant,
} from '../../shared/types';

interface YouTubeViewProps {
  youtube: YouTubeStatePayload;
  runs: VideoRun[];
  onConnect: (mode: YouTubeAuthMode, vaultPassphrase?: string) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onUnlockVault: (passphrase: string) => Promise<void>;
  onSaveSettings: (next: Partial<YouTubeSettings>) => Promise<void>;
  onUploadRun: (params: {
    runId: string;
    variants: YouTubeUploadVariant[];
    privacyStatus: YouTubePrivacyStatus;
    titleVariant?: 'A' | 'B';
  }) => Promise<void>;
  onRetryUpload: (uploadId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export function YouTubeView({
  youtube,
  runs,
  onConnect,
  onDisconnect,
  onUnlockVault,
  onSaveSettings,
  onUploadRun,
  onRetryUpload,
  onRefresh,
}: YouTubeViewProps) {
  const { auth, quota, settings, uploads } = youtube;
  const renderedRuns = runs.filter((r) => r.status === 'rendered' && r.landscapeVideoUrl && r.shortsVideoUrl);

  const [authMode, setAuthMode] = useState<YouTubeAuthMode>('encrypted_persistent');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [autoUpload, setAutoUpload] = useState(settings.autoUploadOnWorkerComplete);
  const [defaultPrivacy, setDefaultPrivacy] = useState<YouTubePrivacyStatus>(settings.defaultPrivacyStatus);
  const [abStrategy, setAbStrategy] = useState(settings.abTitleStrategy);
  const [uploadLandscape, setUploadLandscape] = useState(settings.uploadLandscape);
  const [uploadShorts, setUploadShorts] = useState(settings.uploadShorts);
  const [dailyUploadLimit, setDailyUploadLimit] = useState(settings.dailyUploadLimit ?? 100);
  const [dailyLimit, setDailyLimit] = useState(settings.dailyQuotaLimit);
  const safetyReserve = settings.safetyReserveUnits;
  const [maxRetries, setMaxRetries] = useState(settings.maxUploadRetries);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savedSettings, setSavedSettings] = useState(false);

  const [selectedRunId, setSelectedRunId] = useState(renderedRuns[0]?.id ?? '');
  const [formatSelection, setFormatSelection] = useState<'both' | 'landscape' | 'shorts'>('both');
  const [privacyOverride, setPrivacyOverride] = useState<YouTubePrivacyStatus>(settings.defaultPrivacyStatus);
  const [titleOverride, setTitleOverride] = useState<'auto' | 'A' | 'B'>('auto');
  const [uploading, setUploading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const effectiveRunId =
    renderedRuns.some((r) => r.id === selectedRunId) ? selectedRunId : (renderedRuns[0]?.id ?? '');

  const uploadPct = Math.min(100, Math.round((quota.uploadsUsedToday / Math.max(1, quota.uploadLimit)) * 100));
  const quotaPct = Math.min(100, Math.round((quota.usedUnits / Math.max(1, quota.dailyLimit)) * 100));

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in some browsers; URL remains visible for manual copy
    }
  };

  const handleConnectClick = async () => {
    setActionError(null);
    setConnecting(true);
    try {
      await onConnect(
        authMode,
        authMode === 'encrypted_persistent' && !auth.encryptionKeyConfigured ? vaultPassphrase : undefined
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  const handleUnlockClick = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setUnlocking(true);
    try {
      await onUnlockVault(unlockPassphrase);
      setUnlockPassphrase('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setUnlocking(false);
    }
  };

  const handleDisconnectClick = async () => {
    setActionError(null);
    setDisconnecting(true);
    try {
      await onDisconnect();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSavingSettings(true);
    try {
      await onSaveSettings({
        autoUploadOnWorkerComplete: autoUpload,
        defaultPrivacyStatus: defaultPrivacy,
        abTitleStrategy: abStrategy,
        uploadLandscape,
        uploadShorts,
        dailyUploadLimit,
        dailyQuotaLimit: dailyLimit,
        safetyReserveUnits: safetyReserve,
        maxUploadRetries: maxRetries,
      });
      setSavedSettings(true);
      setTimeout(() => setSavedSettings(false), 2000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleManualUpload = async () => {
    if (!effectiveRunId) return;
    setActionError(null);
    setUploading(true);
    try {
      const variants: YouTubeUploadVariant[] =
        formatSelection === 'both'
          ? ['landscape', 'shorts']
          : [formatSelection];
      await onUploadRun({
        runId: effectiveRunId,
        variants,
        privacyStatus: privacyOverride,
        titleVariant: titleOverride === 'auto' ? undefined : titleOverride,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleRetryClick = async (uploadId: string) => {
    setActionError(null);
    setRetryingId(uploadId);
    try {
      await onRetryUpload(uploadId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRetryingId(null);
    }
  };

  const callbackEntries = [
    { key: 'active', label: 'Current Origin Callback', url: auth.callbackUrls.activeOriginCallback },
    ...(auth.callbackUrls.devCallback && auth.callbackUrls.devCallback !== auth.callbackUrls.activeOriginCallback
      ? [{ key: 'dev', label: 'Development Callback', url: auth.callbackUrls.devCallback }]
      : []),
    ...(auth.callbackUrls.sharedCallback
      ? [{ key: 'shared', label: 'Shared App Callback', url: auth.callbackUrls.sharedCallback }]
      : []),
    ...(auth.callbackUrls.localCallback !== auth.callbackUrls.activeOriginCallback
      ? [{ key: 'local', label: 'Local Machine Callback', url: auth.callbackUrls.localCallback }]
      : []),
  ];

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

      {/* OAuth Connection & Daily Quota */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <section className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-50">
                YouTube OAuth &amp; Token Storage
              </h2>
              <p className="text-sm text-slate-400 mt-0.5">
                Connect your channel with AES-256-GCM persistent refresh tokens for unattended uploads or session-only memory login.
              </p>
            </div>
            {auth.connected && (
              <button
                type="button"
                onClick={handleDisconnectClick}
                disabled={disconnecting}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-red-950/60 hover:border-red-800 hover:text-red-200 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disconnect</span>
              </button>
            )}
          </div>

          {auth.vaultLocked ? (
            <form
              onSubmit={handleUnlockClick}
              className="rounded-lg border border-amber-800/60 bg-amber-950/20 p-4 space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-medium text-amber-200">
                <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Encrypted vault for {auth.channel?.title ?? 'YouTube channel'} is locked</span>
              </div>
              <p className="text-xs text-slate-300">
                Enter your vault passphrase (or configure <code className="font-mono text-amber-200">TOKEN_ENCRYPTION_KEY</code> on the server) to resume unattended uploads.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  value={unlockPassphrase}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                  placeholder="Vault passphrase (min 8 chars)"
                  className="flex-1 rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={unlocking || unlockPassphrase.trim().length < 8}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {unlocking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <KeyRound className="h-4 w-4" aria-hidden="true" />}
                  <span>Unlock Vault</span>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectClick}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Clear Vault
                </button>
              </div>
            </form>
          ) : auth.connected && auth.channel ? (
            <div className="rounded-lg border border-emerald-900/50 bg-[#0B0F17] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-950/60 text-emerald-400 shrink-0">
                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-semibold text-slate-100 truncate">
                      {auth.channel.title}
                    </div>
                    <div className="text-xs text-slate-400 font-mono truncate">
                      {auth.channel.handle ? `${auth.channel.handle} · ` : ''}
                      {auth.channel.id}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-400 whitespace-nowrap shrink-0">
                  Connected
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-2 border-t border-slate-800 text-xs">
                <div>
                  <span className="text-slate-400">Token Mode: </span>
                  <span className="text-slate-200 font-medium">
                    {auth.mode === 'encrypted_persistent'
                      ? 'Persistent (AES-256-GCM Vault)'
                      : 'Session-Only (Memory Only)'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400">Background Auto-Upload: </span>
                  <span className="text-slate-200 font-medium">
                    {auth.mode === 'encrypted_persistent' ? 'Supported' : 'Requires Persistent Mode'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {!auth.oauthConfigured && (
                <div className="rounded-lg border border-amber-800/50 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 leading-relaxed">
                  Google OAuth client credentials are not set on the server yet. Add{' '}
                  <code className="font-mono">GOOGLE_OAUTH_CLIENT_ID</code> and{' '}
                  <code className="font-mono">GOOGLE_OAUTH_CLIENT_SECRET</code> to your AI Studio Secrets or local <code className="font-mono">.env</code> file, register the callback URLs below in Google Cloud Console, then connect.
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label
                  className={`cursor-pointer rounded-lg border p-3.5 space-y-1 transition-colors ${
                    authMode === 'encrypted_persistent'
                      ? 'border-blue-500 bg-blue-950/20'
                      : 'border-slate-800 bg-[#0B0F17] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="yt-auth-mode"
                      checked={authMode === 'encrypted_persistent'}
                      onChange={() => setAuthMode('encrypted_persistent')}
                      className="text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm font-medium text-slate-100">
                      Persistent Encrypted Token
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 pl-6">
                    Encrypts your refresh token with AES-256-GCM so background twice-daily uploads work unattended.
                  </p>
                </label>

                <label
                  className={`cursor-pointer rounded-lg border p-3.5 space-y-1 transition-colors ${
                    authMode === 'session_only'
                      ? 'border-blue-500 bg-blue-950/20'
                      : 'border-slate-800 bg-[#0B0F17] hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="yt-auth-mode"
                      checked={authMode === 'session_only'}
                      onChange={() => setAuthMode('session_only')}
                      className="text-blue-600 focus:ring-blue-500"
                    />
                    <span className="text-sm font-medium text-slate-100">
                      Session-Only Login
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 pl-6">
                    Keeps access token strictly in memory for this session; cleared on logout, reload, or server restart.
                  </p>
                </label>
              </div>

              {authMode === 'encrypted_persistent' && !auth.encryptionKeyConfigured && (
                <div className="space-y-1.5">
                  <label htmlFor="vault-passphrase" className="block text-xs font-medium text-slate-400">
                    Vault Encryption Passphrase (used since TOKEN_ENCRYPTION_KEY env var is unset)
                  </label>
                  <input
                    id="vault-passphrase"
                    type="password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Enter at least 8 characters to encrypt refresh token"
                    className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={handleConnectClick}
                disabled={
                  connecting ||
                  !auth.oauthConfigured ||
                  (authMode === 'encrypted_persistent' &&
                    !auth.encryptionKeyConfigured &&
                    vaultPassphrase.trim().length < 8)
                }
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
              >
                {connecting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Connect YouTube Channel</span>
              </button>
            </div>
          )}

          {/* Authorized Redirect URIs */}
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="text-xs font-medium text-slate-400">
              Authorized Redirect URIs for Google Cloud Console
            </div>
            <div className="space-y-1.5">
              {callbackEntries.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="text-slate-400 mr-2">{item.label}:</span>
                    <code className="font-mono text-blue-300 break-all">{item.url}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(item.key, item.url)}
                    aria-label={`Copy ${item.label}`}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 shrink-0"
                  >
                    {copiedKey === item.key ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Daily Quota Monitor */}
        <section className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-50">
                Daily YouTube API Quota
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Tracked in Pacific Time ({quota.datePt}). Free tier: 100 dedicated <code className="font-mono">videos.insert</code> calls/day + 10,000 general units.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh YouTube status and quota"
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800 shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-slate-400">Dedicated Uploads Used (videos.insert)</span>
              <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                {quota.uploadsUsedToday.toLocaleString()} / {quota.uploadLimit.toLocaleString()}
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  uploadPct >= 85 ? 'bg-amber-500' : 'bg-blue-500'
                }`}
                style={{ width: `${uploadPct}%` }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-slate-400">General API Pool (Read &amp; Analytics)</span>
              <span className="font-mono text-sm font-semibold text-slate-100 tabular-nums">
                {quota.usedUnits.toLocaleString()} / {quota.dailyLimit.toLocaleString()}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  quotaPct >= 85 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${quotaPct}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 space-y-1">
              <div className="text-slate-400">Uploads Remaining Today</div>
              <div className="font-mono text-xl font-bold text-slate-50 tabular-nums">
                {quota.uploadsRemainingToday}
              </div>
              <div className="text-slate-500 font-mono tabular-nums">
                1 call/video · $0 free tier
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 space-y-1">
              <div className="text-slate-400">General Units Free</div>
              <div className="font-mono text-xl font-bold text-slate-50 tabular-nums">
                {quota.remainingUnits.toLocaleString()}
              </div>
              <div className="text-slate-500 font-mono tabular-nums">
                Reset {quota.nextResetUtc.slice(11, 16)} UTC
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="text-xs font-medium text-slate-400">
              Recent Quota Operations ({quota.entries.length})
            </div>
            {quota.entries.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">
                No YouTube API quota spent today.
              </div>
            ) : (
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {quota.entries.slice(0, 8).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 text-xs rounded bg-[#0B0F17] px-2.5 py-1.5 border border-slate-800/80"
                  >
                    <div className="truncate text-slate-300">
                      <span className="font-mono text-slate-400 mr-1.5">{entry.action}</span>
                      <span>{entry.detail}</span>
                    </div>
                    <span className="font-mono text-amber-300 tabular-nums shrink-0">
                      -{entry.cost}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Upload Settings & Manual Publish */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <form
          onSubmit={handleSaveSettingsSubmit}
          className="xl:col-span-7 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-50">
                Upload Automation &amp; Quota Safeguards
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure unattended upload behavior, default visibility, A/B title rotation, and daily quota guardrails.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-100 hover:bg-blue-600 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {savedSettings ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{savedSettings ? 'Saved' : 'Save Settings'}</span>
            </button>
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-[#0B0F17] p-3 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoUpload}
              onChange={(e) => setAutoUpload(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
            />
            <span>
              Auto-upload 16:9 and 9:16 Shorts when background worker finishes rendering
              <span className="block text-xs text-slate-400 mt-0.5">
                Requires Persistent Encrypted OAuth mode so the worker can refresh access tokens autonomously.
              </span>
            </span>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="yt-privacy" className="block text-xs font-medium text-slate-400">
                Default Privacy Status
              </label>
              <select
                id="yt-privacy"
                value={defaultPrivacy}
                onChange={(e) => setDefaultPrivacy(e.target.value as YouTubePrivacyStatus)}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="private">Private (Safe Testing)</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="yt-ab" className="block text-xs font-medium text-slate-400">
                Title A/B Selection Strategy
              </label>
              <select
                id="yt-ab"
                value={abStrategy}
                onChange={(e) => setAbStrategy(e.target.value as YouTubeSettings['abTitleStrategy'])}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="alternate">Alternate Title A / Title B (For Phase 4 A/B Analytics)</option>
                <option value="always_a">Always Title Variant A</option>
                <option value="always_b">Always Title Variant B</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="yt-upload-limit" className="block text-xs font-medium text-slate-400">
                Daily Upload Cap (calls)
              </label>
              <input
                id="yt-upload-limit"
                type="number"
                min={1}
                max={10000}
                step={1}
                value={dailyUploadLimit}
                onChange={(e) => setDailyUploadLimit(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="yt-quota-limit" className="block text-xs font-medium text-slate-400">
                General Pool Cap (units)
              </label>
              <input
                id="yt-quota-limit"
                type="number"
                min={100}
                max={1000000}
                step={100}
                value={dailyLimit}
                onChange={(e) => setDailyLimit(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="yt-retries" className="block text-xs font-medium text-slate-400">
                Max Upload Retries
              </label>
              <input
                id="yt-retries"
                type="number"
                min={0}
                max={5}
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 font-mono text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-300 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={uploadLandscape}
                onChange={(e) => setUploadLandscape(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600"
              />
              <span>Auto-upload 16:9 Landscape</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={uploadShorts}
                onChange={(e) => setUploadShorts(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-blue-600"
              />
              <span>Auto-upload 9:16 #Shorts</span>
            </label>
          </div>
        </form>

        {/* Manual Upload Bundle Trigger */}
        <section className="xl:col-span-5 rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-50">
              Publish Rendered Video Bundle
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Upload any rendered 16:9 + 9:16 bundle manually to verify OAuth and YouTube visibility before enabling auto-upload.
            </p>
          </div>

          {renderedRuns.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-4 text-xs text-slate-400">
              No rendered dual-format MP4 bundles available yet. Produce a video in Pipeline Studio first.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="manual-run" className="block text-xs font-medium text-slate-400">
                  Rendered Video Run
                </label>
                <select
                  id="manual-run"
                  value={effectiveRunId}
                  onChange={(e) => setSelectedRunId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none"
                >
                  {renderedRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.script.title} ({run.resolution})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label htmlFor="manual-variants" className="block text-xs font-medium text-slate-400">
                    Formats
                  </label>
                  <select
                    id="manual-variants"
                    value={formatSelection}
                    onChange={(e) => setFormatSelection(e.target.value as 'both' | 'landscape' | 'shorts')}
                    className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="both">Both (2 upload calls)</option>
                    <option value="landscape">16:9 Only (1 call)</option>
                    <option value="shorts">9:16 Shorts (1 call)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-privacy" className="block text-xs font-medium text-slate-400">
                    Visibility
                  </label>
                  <select
                    id="manual-privacy"
                    value={privacyOverride}
                    onChange={(e) => setPrivacyOverride(e.target.value as YouTubePrivacyStatus)}
                    className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="private">Private</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="public">Public</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="manual-title" className="block text-xs font-medium text-slate-400">
                    Title Variant
                  </label>
                  <select
                    id="manual-title"
                    value={titleOverride}
                    onChange={(e) => setTitleOverride(e.target.value as 'auto' | 'A' | 'B')}
                    className="w-full rounded-lg border border-slate-700 bg-[#0B0F17] px-2.5 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="auto">Auto Rotate</option>
                    <option value="A">Title A</option>
                    <option value="B">Title B</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={handleManualUpload}
                disabled={uploading || !auth.connected}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap transition-colors"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{auth.connected ? 'Upload Selected Formats to YouTube' : 'Connect YouTube First to Upload'}</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Upload & Retry Queue */}
      <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-50">
            YouTube Upload &amp; Retry Ledger ({uploads.length})
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Tracks resumable 16:9 and 9:16 #Shorts uploads, exponential retry timers, and quota costs.
          </p>
        </div>

        {uploads.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">
            No YouTube uploads queued yet.
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-800">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 text-xs font-medium text-slate-400">
                  <th className="py-3 pr-4">Video &amp; Format</th>
                  <th className="py-3 px-3">Title / Visibility</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Attempt</th>
                  <th className="py-3 px-3">Quota</th>
                  <th className="py-3 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {uploads.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 pr-4 max-w-xs">
                      <div className="font-medium text-slate-100 truncate">{item.title}</div>
                      <div className="text-xs text-slate-500 font-mono">
                        {item.variant === 'shorts' ? '9:16 #Shorts' : '16:9 Landscape'} · {item.runId}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-300 whitespace-nowrap">
                      <span className="font-mono">Variant {item.titleVariantUsed}</span>
                      <span className="mx-1.5 text-slate-600">·</span>
                      <span className="capitalize">{item.privacyStatus}</span>
                    </td>
                    <td className="py-3 px-3 text-xs">
                      {item.status === 'uploaded' && <span className="text-emerald-400 font-medium">Uploaded</span>}
                      {item.status === 'uploading' && <span className="text-blue-400 font-medium">Uploading</span>}
                      {item.status === 'queued' && <span className="text-slate-300">Queued</span>}
                      {item.status === 'retrying' && (
                        <div className="text-amber-400">
                          <div>Retrying ({item.nextRetryAt?.slice(11, 19)} UTC)</div>
                          {item.error && <div className="text-slate-400 truncate max-w-xs">{item.error}</div>}
                        </div>
                      )}
                      {item.status === 'failed' && (
                        <div className="text-red-400">
                          <div>Failed</div>
                          {item.error && <div className="text-red-300/80 truncate max-w-xs">{item.error}</div>}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {item.attempt}/{item.maxRetries + 1}
                    </td>
                    <td className="py-3 px-3 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {item.quotaCost} {item.quotaCost === 1 ? 'call' : 'units'}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      {item.youtubeUrl ? (
                        <a
                          href={item.youtubeUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-blue-300 hover:border-blue-500"
                        >
                          <span>Watch</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      ) : (item.status === 'retrying' || item.status === 'failed' || item.status === 'queued') ? (
                        <button
                          type="button"
                          onClick={() => handleRetryClick(item.id)}
                          disabled={retryingId === item.id || !auth.connected}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                        >
                          {retryingId === item.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>Retry</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500">—</span>
                      )}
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
