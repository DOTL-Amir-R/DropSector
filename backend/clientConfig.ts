export interface ResolvedBackendEndpoint {
  httpBase: string;
  wsUrl: string;
  normalizedHost: string;
  isCustomBackend: boolean;
}

export type BackendUrlValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; error: string };

export const MULTIPLAYER_API_PATH = '/api/multiplayer';
export const PRESENCE_API_PATH = '/api/presence';
export const HEALTH_API_PATH = '/api/backend/health';
export const SECTOR_WS_PATH = '/ws/sector';

const STORAGE_KEY = 'sector_backend_server_url';
export const BACKEND_URL_CHANGED_EVENT = 'sector-backend-url-changed';
export const SERVER_DOWN_ERROR_MESSAGE = 'Command uplink offline, please try again shortly.';

const IPV4_OR_LOCAL_REGEX = /^(?:\d{1,3}(?:\.\d{1,3}){3}|localhost)(?::\d{1,5})?(?:\/.*)?$/i;

/**
 * Strictly validates and normalizes a user-entered or env-configured backend server URL.
 * Only permits http:// and https:// schemes and rejects embedded credentials or malformed hosts.
 */
export function validateBackendUrlInput(raw: string): BackendUrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a server URL (for example, https://your-server.com).' };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: 'Only http:// and https:// server URLs are supported.' };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    const useHttp = IPV4_OR_LOCAL_REGEX.test(candidate);
    candidate = `${useHttp ? 'http' : 'https'}://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Invalid URL format. Example: https://sector-backend.example.com' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// server URLs are supported.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Server URL must not include embedded credentials.' };
  }

  const host = parsed.hostname.trim().toLowerCase();
  if (!host || /\s/.test(host) || (!host.includes('.') && host !== 'localhost')) {
    return { ok: false, error: 'Please enter a valid domain name or IP address.' };
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const normalized = `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
  return { ok: true, normalized };
}

export function getDefaultEnvBackendUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_BACKEND_URL || '').trim();
  if (!raw) return '';
  const check = validateBackendUrlInput(raw);
  return check.ok ? check.normalized : '';
}

export function getCustomSavedBackendUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
      const check = validateBackendUrlInput(saved);
      if (check.ok) return check.normalized;
    }
  } catch {}
  return '';
}

export function getSavedBackendUrl(): string {
  const custom = getCustomSavedBackendUrl();
  if (custom) return custom;
  return getDefaultEnvBackendUrl();
}

export function setSavedBackendUrl(url: string): void {
  if (typeof window === 'undefined') return;
  let normalized = '';
  try {
    const clean = url.trim();
    if (clean) {
      const check = validateBackendUrlInput(clean);
      if (!check.ok) return;
      normalized = check.normalized;
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {}

  try {
    window.dispatchEvent(
      new CustomEvent(BACKEND_URL_CHANGED_EVENT, { detail: normalized || getDefaultEnvBackendUrl() })
    );
  } catch {}
}

/**
 * Detects whether the app is running inside a packaged mobile WebView
 * rather than being served directly from the Node.js / Cloudflare web server.
 */
export function isNativeApkRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const cap = (
      window as unknown as {
        Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
      }
    ).Capacitor;
    if (cap?.isNativePlatform?.()) return true;
    const platform = cap?.getPlatform?.();
    if (platform === 'android' || platform === 'ios') return true;

    const proto = window.location.protocol;
    if (proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:') {
      return true;
    }

    if (
      (proto === 'http:' || proto === 'https:') &&
      window.location.hostname === 'localhost' &&
      !window.location.port &&
      typeof navigator !== 'undefined' &&
      /Android/i.test(navigator.userAgent)
    ) {
      return true;
    }
  } catch {}
  return false;
}

/**
 * Resolves a relative `/api/...` path against the configured remote server when pointing
 * at a custom backend host, while preserving same-origin relative URLs on standard web
 * and Cloudflare edge proxy deployments.
 */
export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;

  // On Cloudflare Workers (*.workers.dev), keep `/api/...` same-origin unless a custom
  // backend URL was saved in localStorage, allowing edge middleware to proxy if configured.
  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.workers.dev') &&
    !getCustomSavedBackendUrl()
  ) {
    return normalizedPath;
  }

  const configured = getSavedBackendUrl();
  if (!configured) {
    return normalizedPath;
  }

  if (typeof window !== 'undefined') {
    try {
      const parsedConfigured = new URL(configured);
      const isSameOrigin =
        parsedConfigured.origin.toLowerCase() === window.location.origin.toLowerCase() &&
        (parsedConfigured.pathname === '' || parsedConfigured.pathname === '/');
      if (isSameOrigin) {
        return normalizedPath;
      }
    } catch {
      return normalizedPath;
    }
  }

  return `${configured.replace(/\/+$/, '')}${normalizedPath}`;
}

/**
 * Resolves the target HTTP and WebSocket URLs for the 10Hz Server-Authoritative Backend
 * across Node/Paasta servers, Cloudflare Durable Objects, LAN IPs, and same-origin deployments.
 */
export function resolveBackendEndpoints(
  customHostInput?: string | null,
  customPortInput?: string | null
): ResolvedBackendEndpoint {
  if (typeof window === 'undefined') {
    const envUrl = getDefaultEnvBackendUrl();
    return {
      httpBase: envUrl,
      wsUrl: envUrl ? `${envUrl.replace(/^http/i, 'ws')}${SECTOR_WS_PATH}` : '',
      normalizedHost: envUrl,
      isCustomBackend: Boolean(envUrl),
    };
  }

  const pageIsHttps = window.location.protocol === 'https:';

  const rawInput = (
    customHostInput?.trim() ||
    getSavedBackendUrl() ||
    ''
  ).trim();
  const rawPort = (customPortInput || '').trim().replace(/[^\d]/g, '');

  if (!rawInput) {
    if (!pageIsHttps && window.location.hostname === 'localhost' && !window.location.port && !isNativeApkRuntime()) {
      const port = rawPort || '3000';
      return {
        httpBase: `http://127.0.0.1:${port}`,
        wsUrl: `ws://127.0.0.1:${port}${SECTOR_WS_PATH}`,
        normalizedHost: `127.0.0.1:${port}`,
        isCustomBackend: false,
      };
    }
    const wsProto = pageIsHttps ? 'wss:' : 'ws:';
    return {
      httpBase: '',
      wsUrl: `${wsProto}//${window.location.host}${SECTOR_WS_PATH}`,
      normalizedHost: '',
      isCustomBackend: false,
    };
  }

  let parsed = rawInput
    .replace(/^https?:\/\//i, '')
    .replace(/^wss?:\/\//i, '')
    .replace(/\/+$/, '');

  let explicitPort = rawPort;
  if (parsed.includes(':')) {
    const parts = parsed.split(':');
    parsed = parts[0];
    if (parts[1] && !explicitPort) {
      explicitPort = parts[1];
    }
  }

  const isRawIp =
    /^\d{1,3}(\.\d{1,3}){3}$/.test(parsed) ||
    parsed.startsWith('localhost') ||
    parsed === '127.0.0.1';
  const isDomainHost = !isRawIp && (parsed.includes('.') || parsed === window.location.host);

  const effectivePort = explicitPort || '3000';
  const hostWithPort =
    (!isDomainHost || isRawIp) && !parsed.includes(':')
      ? `${parsed}:${effectivePort}`
      : parsed;

  const sameHost = hostWithPort === window.location.host;
  const isSecure =
    rawInput.startsWith('https://') ||
    rawInput.startsWith('wss://') ||
    (isDomainHost && (pageIsHttps || !rawInput.startsWith('http://')));
  const httpProto = isSecure ? 'https://' : 'http://';
  const wsProto = isSecure ? 'wss://' : 'ws://';

  return {
    httpBase: sameHost ? '' : `${httpProto}${hostWithPort}`,
    wsUrl: `${wsProto}${hostWithPort}${SECTOR_WS_PATH}`,
    normalizedHost: sameHost ? '' : hostWithPort,
    isCustomBackend: !sameHost,
  };
}
