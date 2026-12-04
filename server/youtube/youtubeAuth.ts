import crypto from 'node:crypto';
import type {
  YouTubeAuthMode,
  YouTubeAuthStatus,
  YouTubeChannelInfo,
} from '../../shared/types';
import { logEvent } from '../pipeline/storage';
import { canAffordQuota, recordQuotaUsage } from './quotaLogic';
import {
  clearPersistentVault,
  decryptPersistentRefreshToken,
  readPersistentVault,
  readQuotaLedger,
  readYouTubeSettings,
  savePersistentVault,
  writeQuotaLedger,
} from './youtubeStore';

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
];

const CALLBACK_PATH = '/api/auth/youtube/callback';

interface PendingOAuthRequest {
  mode: YouTubeAuthMode;
  redirectUri: string;
  vaultSecret?: string;
  createdAt: number;
}

interface InMemorySessionAuth {
  accessToken: string;
  expiresAt: number;
  channel: YouTubeChannelInfo;
  scopes: string[];
}

interface PersistentAccessCache {
  accessToken: string;
  expiresAt: number;
}

const pendingOAuthStates = new Map<string, PendingOAuthRequest>();
const sessionAuthMap = new Map<string, InMemorySessionAuth>();
let inMemoryVaultPassphrase: string | null = null;
let persistentAccessCache: PersistentAccessCache | null = null;

function cleanEnvSecret(val: string | undefined): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed || trimmed.startsWith('MY_')) return '';
  return trimmed;
}

export function getGoogleOAuthCredentials(): { clientId: string; clientSecret: string } {
  return {
    clientId: cleanEnvSecret(process.env.GOOGLE_OAUTH_CLIENT_ID),
    clientSecret: cleanEnvSecret(process.env.GOOGLE_OAUTH_CLIENT_SECRET),
  };
}

export function isOAuthConfigured(): boolean {
  const { clientId, clientSecret } = getGoogleOAuthCredentials();
  return Boolean(clientId && clientSecret);
}

export function getEffectiveEncryptionSecret(): string {
  const envKey = cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY);
  if (envKey) return envKey;
  return inMemoryVaultPassphrase ?? '';
}

export function isAllowedClientOrigin(origin: string): boolean {
  return (
    /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(origin)
  );
}

export function resolveRedirectUri(requestedOrigin?: string): string {
  const appUrl = cleanEnvSecret(process.env.APP_URL).replace(/\/+$/, '');
  if (requestedOrigin && isAllowedClientOrigin(requestedOrigin)) {
    return `${requestedOrigin}${CALLBACK_PATH}`;
  }
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    return `${appUrl}${CALLBACK_PATH}`;
  }
  const port = Number(process.env.PORT) || 3000;
  return `http://localhost:${port}${CALLBACK_PATH}`;
}

export function getCallbackUrlSummary(requestedOrigin?: string): YouTubeAuthStatus['callbackUrls'] {
  const appUrl = cleanEnvSecret(process.env.APP_URL).replace(/\/+$/, '');
  const port = Number(process.env.PORT) || 3000;
  const localCallback = `http://localhost:${port}${CALLBACK_PATH}`;
  const devCallback = appUrl && /^https?:\/\//i.test(appUrl) ? `${appUrl}${CALLBACK_PATH}` : undefined;
  const sharedCallback = devCallback?.includes('ais-dev-')
    ? devCallback.replace('ais-dev-', 'ais-pre-')
    : undefined;

  return {
    activeOriginCallback: resolveRedirectUri(requestedOrigin),
    devCallback,
    sharedCallback,
    localCallback,
  };
}

function purgeExpiredStates(): void {
  const now = Date.now();
  for (const [key, item] of pendingOAuthStates.entries()) {
    if (now - item.createdAt > 10 * 60_000) {
      pendingOAuthStates.delete(key);
    }
  }
}

export function createYouTubeAuthUrl(params: {
  mode: YouTubeAuthMode;
  requestedOrigin?: string;
  vaultPassphrase?: string;
}): { url: string; redirectUri: string } {
  const { clientId } = getGoogleOAuthCredentials();
  if (!clientId) {
    throw new Error(
      'Google OAuth is not configured yet. Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in environment secrets.'
    );
  }

  let vaultSecret: string | undefined;
  if (params.mode === 'encrypted_persistent') {
    vaultSecret = cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY) || (params.vaultPassphrase ?? '').trim();
    if (!vaultSecret || vaultSecret.length < 8) {
      throw new Error(
        'Persistent mode requires TOKEN_ENCRYPTION_KEY (or a vault passphrase of at least 8 characters) to encrypt your refresh token.'
      );
    }
  }

  purgeExpiredStates();
  const state = crypto.randomBytes(24).toString('hex');
  const redirectUri = resolveRedirectUri(params.requestedOrigin);

  pendingOAuthStates.set(state, {
    mode: params.mode,
    redirectUri,
    vaultSecret,
    createdAt: Date.now(),
  });

  const search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YOUTUBE_OAUTH_SCOPES.join(' '),
    state,
    include_granted_scopes: 'true',
    access_type: params.mode === 'encrypted_persistent' ? 'offline' : 'online',
    prompt: params.mode === 'encrypted_persistent' ? 'consent' : 'select_account',
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${search.toString()}`,
    redirectUri,
  };
}

async function fetchChannelInfo(accessToken: string): Promise<YouTubeChannelInfo> {
  const [ledger, settings] = await Promise.all([readQuotaLedger(), readYouTubeSettings()]);
  const quotaCheck = canAffordQuota(ledger, settings, 'channels.list');
  if (!quotaCheck.allowed) {
    throw new Error(quotaCheck.reason ?? 'Quota exceeded for channels.list');
  }

  const res = await fetch(
    'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(12_000),
    }
  );

  await writeQuotaLedger(
    recordQuotaUsage(ledger, 'channels.list', 'Fetched connected YouTube channel profile')
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`YouTube channel lookup failed (${res.status}): ${body.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string } };
      };
    }>;
  };

  const first = data.items?.[0];
  if (!first?.id) {
    throw new Error('Google account connected, but no YouTube channel was found on this account.');
  }

  return {
    id: first.id,
    title: first.snippet?.title ?? 'YouTube Channel',
    handle: first.snippet?.customUrl,
    thumbnailUrl: first.snippet?.thumbnails?.default?.url,
  };
}

export async function handleYouTubeOAuthCallback(params: {
  code?: string;
  state?: string;
  error?: string;
}): Promise<
  | { ok: true; mode: YouTubeAuthMode; channelTitle: string; sessionToken?: string }
  | { ok: false; message: string }
> {
  if (params.error) {
    return { ok: false, message: `Google authorization denied: ${params.error}` };
  }
  if (!params.code || !params.state) {
    return { ok: false, message: 'Missing authorization code or state parameter.' };
  }

  purgeExpiredStates();
  const pending = pendingOAuthStates.get(params.state);
  if (!pending) {
    return { ok: false, message: 'OAuth state is invalid or expired. Please try connecting again.' };
  }
  pendingOAuthStates.delete(params.state);

  const { clientId, clientSecret } = getGoogleOAuthCredentials();
  if (!clientId || !clientSecret) {
    return { ok: false, message: 'Server OAuth credentials are not configured.' };
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: params.code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: pending.redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(
        tokenJson.error_description || tokenJson.error || `Token exchange failed (${tokenRes.status})`
      );
    }

    const expiresAt = Date.now() + (Number(tokenJson.expires_in) || 3600) * 1000;
    const channel = await fetchChannelInfo(tokenJson.access_token);
    const scopes = tokenJson.scope ? tokenJson.scope.split(/\s+/).filter(Boolean) : YOUTUBE_OAUTH_SCOPES;

    if (pending.mode === 'encrypted_persistent') {
      if (!tokenJson.refresh_token) {
        throw new Error(
          'Google did not issue a refresh token. Revoke prior app consent in Google Account Security and reconnect with Persistent mode.'
        );
      }
      const secret = pending.vaultSecret || getEffectiveEncryptionSecret();
      if (!secret) {
        throw new Error('Encryption secret missing during OAuth callback.');
      }

      if (!cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY)) {
        inMemoryVaultPassphrase = secret;
      }

      await savePersistentVault({
        refreshToken: tokenJson.refresh_token,
        channel,
        scopes,
        encryptionSecret: secret,
      });

      persistentAccessCache = {
        accessToken: tokenJson.access_token,
        expiresAt,
      };

      await logEvent(
        'info',
        'youtube',
        `Connected YouTube channel "${channel.title}" in persistent AES-256-GCM encrypted mode`
      );
      return { ok: true, mode: 'encrypted_persistent', channelTitle: channel.title };
    }

    // Session-only in-memory mode (cleared on logout or server restart)
    const sessionToken = crypto.randomBytes(32).toString('hex');
    sessionAuthMap.set(sessionToken, {
      accessToken: tokenJson.access_token,
      expiresAt,
      channel,
      scopes,
    });

    await logEvent(
      'info',
      'youtube',
      `Connected YouTube channel "${channel.title}" in session-only memory mode`
    );
    return {
      ok: true,
      mode: 'session_only',
      channelTitle: channel.title,
      sessionToken,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await logEvent('error', 'youtube', 'YouTube OAuth callback failed', message);
    return { ok: false, message };
  }
}

export async function unlockPersistentVault(passphrase: string): Promise<YouTubeChannelInfo> {
  const vault = await readPersistentVault();
  if (!vault) {
    throw new Error('No persistent encrypted YouTube vault exists on disk.');
  }
  const secret = cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY) || passphrase.trim();
  // Verify decryption succeeds before storing passphrase in memory
  decryptPersistentRefreshToken(vault, secret);
  if (!cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY)) {
    inMemoryVaultPassphrase = secret;
  }
  await logEvent('info', 'youtube', `Unlocked encrypted YouTube vault for "${vault.channel.title}"`);
  return vault.channel;
}

export async function getValidYouTubeAccessToken(sessionToken?: string): Promise<{
  accessToken: string;
  mode: YouTubeAuthMode;
  channel: YouTubeChannelInfo;
}> {
  if (sessionToken) {
    const session = sessionAuthMap.get(sessionToken);
    if (session && session.expiresAt > Date.now() + 30_000) {
      return {
        accessToken: session.accessToken,
        mode: 'session_only',
        channel: session.channel,
      };
    }
    if (session) {
      sessionAuthMap.delete(sessionToken);
      throw new Error('Session-only YouTube login expired. Reconnect your YouTube channel.');
    }
  }

  const vault = await readPersistentVault();
  if (!vault) {
    throw new Error('No connected YouTube account. Connect YouTube in the YouTube & Quota tab.');
  }

  if (persistentAccessCache && persistentAccessCache.expiresAt > Date.now() + 90_000) {
    return {
      accessToken: persistentAccessCache.accessToken,
      mode: 'encrypted_persistent',
      channel: vault.channel,
    };
  }

  const secret = getEffectiveEncryptionSecret();
  if (!secret) {
    throw new Error(
      'Encrypted YouTube vault is locked. Set TOKEN_ENCRYPTION_KEY or unlock the vault in YouTube & Quota.'
    );
  }

  const refreshToken = decryptPersistentRefreshToken(vault, secret);
  const { clientId, clientSecret } = getGoogleOAuthCredentials();
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET missing.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(
      `Refresh token exchange failed: ${data.error_description || data.error || res.status}`
    );
  }

  persistentAccessCache = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };

  return {
    accessToken: data.access_token,
    mode: 'encrypted_persistent',
    channel: vault.channel,
  };
}

export async function isPersistentYouTubeReadyForWorker(): Promise<boolean> {
  const vault = await readPersistentVault();
  if (!vault) return false;
  return Boolean(getEffectiveEncryptionSecret());
}

export async function getYouTubeAuthStatus(params: {
  sessionToken?: string;
  requestedOrigin?: string;
}): Promise<YouTubeAuthStatus> {
  const oauthConfigured = isOAuthConfigured();
  const encryptionKeyConfigured = Boolean(cleanEnvSecret(process.env.TOKEN_ENCRYPTION_KEY));
  const callbackUrls = getCallbackUrlSummary(params.requestedOrigin);

  if (params.sessionToken) {
    const session = sessionAuthMap.get(params.sessionToken);
    if (session && session.expiresAt > Date.now()) {
      return {
        connected: true,
        mode: 'session_only',
        oauthConfigured,
        encryptionKeyConfigured,
        vaultLocked: false,
        channel: session.channel,
        expiresAt: new Date(session.expiresAt).toISOString(),
        scopes: session.scopes,
        callbackUrls,
      };
    }
  }

  const vault = await readPersistentVault();
  if (vault) {
    const hasSecret = Boolean(getEffectiveEncryptionSecret());
    return {
      connected: hasSecret,
      mode: 'encrypted_persistent',
      oauthConfigured,
      encryptionKeyConfigured,
      vaultLocked: !hasSecret,
      channel: vault.channel,
      expiresAt: persistentAccessCache
        ? new Date(persistentAccessCache.expiresAt).toISOString()
        : undefined,
      scopes: vault.scopes,
      callbackUrls,
    };
  }

  return {
    connected: false,
    mode: null,
    oauthConfigured,
    encryptionKeyConfigured,
    vaultLocked: false,
    scopes: YOUTUBE_OAUTH_SCOPES,
    callbackUrls,
  };
}

export async function disconnectYouTubeAuth(sessionToken?: string): Promise<void> {
  if (sessionToken) {
    sessionAuthMap.delete(sessionToken);
  }
  persistentAccessCache = null;
  inMemoryVaultPassphrase = null;
  await clearPersistentVault();
  await logEvent('info', 'youtube', 'Disconnected YouTube OAuth session and cleared stored tokens');
}
