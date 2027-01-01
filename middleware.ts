import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, X-Requested-With';

const NATIVE_LOOPBACK_PROTOCOLS = new Set(['http:', 'https:', 'capacitor:', 'ionic:']);
const NATIVE_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

function parseConfiguredAllowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const raw = process.env.ALLOWED_CORS_ORIGINS || '';
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed || trimmed === '*') continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        allowed.add(parsed.origin.toLowerCase());
      }
    } catch {
      // Ignore malformed entries
    }
  }
  return allowed;
}

function isOriginAllowed(origin: string, req: NextRequest): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const originLower = parsed.origin.toLowerCase();
  const originHost = parsed.host.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  // 1. Exact same-origin (matching Host or X-Forwarded-Host)
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  const host = req.headers.get('host')?.trim().toLowerCase();
  if ((forwardedHost && originHost === forwardedHost) || (host && originHost === host)) {
    return true;
  }

  // 2. Native Capacitor WebView and local loopback origins
  if (NATIVE_LOOPBACK_PROTOCOLS.has(parsed.protocol) && NATIVE_LOOPBACK_HOSTS.has(hostname)) {
    return true;
  }

  // 3. Cloudflare Workers / Pages and PaaS deployment origins
  if (
    parsed.protocol === 'https:' &&
    (hostname.endsWith('.workers.dev') ||
      hostname.endsWith('.pages.dev') ||
      hostname.endsWith('.paasta.app'))
  ) {
    return true;
  }

  // 4. Explicitly allowlisted external origins from ALLOWED_CORS_ORIGINS env var
  const configured = parseConfiguredAllowedOrigins();
  if (configured.has(originLower)) {
    return true;
  }

  return false;
}

function applyCorsHeaders(headers: Headers, origin: string): void {
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
  headers.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  headers.set('Access-Control-Max-Age', '86400');

  const existingVary = headers.get('Vary');
  if (!existingVary) {
    headers.set('Vary', 'Origin');
  } else if (!existingVary.toLowerCase().includes('origin')) {
    headers.set('Vary', `${existingVary}, Origin`);
  }
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '0.0.0.0' || lower === '::1') {
    return true;
  }
  if (
    lower.startsWith('10.') ||
    lower.startsWith('192.168.') ||
    lower.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves an optional external multiplayer backend origin configured via `NEXT_PUBLIC_BACKEND_URL`.
 */
function resolveExternalBackendOrigin(req: NextRequest): string | null {
  const reqHost = (
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.trim() ||
    req.nextUrl.host ||
    ''
  ).toLowerCase();

  const rawConfigured = (process.env.NEXT_PUBLIC_BACKEND_URL || '').trim();
  if (!rawConfigured) return null;

  try {
    const parsed = new URL(rawConfigured);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const targetHost = parsed.host.toLowerCase();
    if (!targetHost || targetHost === reqHost || isPrivateOrLoopbackHost(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function middleware(req: NextRequest) {
  const origin = req.headers.get('origin')?.trim();
  const allowed = Boolean(origin && isOriginAllowed(origin, req));

  if (req.method === 'OPTIONS') {
    const res = new NextResponse(null, { status: allowed ? 204 : 403 });
    if (allowed && origin) {
      applyCorsHeaders(res.headers, origin);
    }
    return res;
  }

  const externalOrigin = resolveExternalBackendOrigin(req);
  if (externalOrigin && !req.headers.get('x-sector-proxied')) {
    try {
      const targetUrl = `${externalOrigin}${req.nextUrl.pathname}${req.nextUrl.search}`;
      const proxyHeaders = new Headers();

      const contentType = req.headers.get('content-type');
      if (contentType) proxyHeaders.set('Content-Type', contentType);

      const authorization = req.headers.get('authorization');
      if (authorization) proxyHeaders.set('Authorization', authorization);

      const cookie = req.headers.get('cookie');
      if (cookie) proxyHeaders.set('Cookie', cookie);

      const accept = req.headers.get('accept');
      if (accept) proxyHeaders.set('Accept', accept);

      proxyHeaders.set('X-Requested-With', 'XMLHttpRequest');
      proxyHeaders.set('Origin', externalOrigin);
      proxyHeaders.set('X-Sector-Proxied', '1');

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const bodyBuffer = hasBody ? await req.arrayBuffer() : undefined;

      const upstreamRes = await fetch(targetUrl, {
        method: req.method,
        headers: proxyHeaders,
        body: bodyBuffer && bodyBuffer.byteLength > 0 ? bodyBuffer : undefined,
        redirect: 'manual',
      });

      const resHeaders = new Headers();
      const upstreamContentType = upstreamRes.headers.get('content-type');
      if (upstreamContentType) {
        resHeaders.set('Content-Type', upstreamContentType);
      }
      const upstreamSetCookie = upstreamRes.headers.get('set-cookie');
      if (upstreamSetCookie) {
        resHeaders.set('Set-Cookie', upstreamSetCookie);
      }
      if (allowed && origin) {
        applyCorsHeaders(resHeaders, origin);
      }

      return new NextResponse(upstreamRes.body, {
        status: upstreamRes.status,
        headers: resHeaders,
      });
    } catch (err) {
      console.error('[middleware] Failed to proxy /api request to external backend:', err);
      const errRes = NextResponse.json(
        { error: 'Command uplink offline, please try again shortly.' },
        { status: 502 }
      );
      if (allowed && origin) {
        applyCorsHeaders(errRes.headers, origin);
      }
      return errRes;
    }
  }

  const res = NextResponse.next();
  if (allowed && origin) {
    applyCorsHeaders(res.headers, origin);
  }
  return res;
}

export const config = {
  matcher: ['/api/:path*'],
};
