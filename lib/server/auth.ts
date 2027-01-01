import crypto from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { getDb } from './db';

export interface AuthenticatedUser {
  id: string;
  username: string;
  createdAt: number;
  email?: string;
}

export const SESSION_COOKIE_NAME = 'sd_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const USERNAME_REGEX = /^[A-Za-z0-9_]{3,24}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const NATIVE_LOOPBACK_PROTOCOLS = new Set(['http:', 'https:', 'capacitor:', 'ionic:']);
const NATIVE_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  if (typeof plain !== 'string' || typeof storedHash !== 'string' || !storedHash) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(16);
  let chars = '';
  for (let i = 0; i < 16; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

export function normalizeRecoveryCode(
  raw: unknown
):
  | { ok: true; normalized: string; formatted: string }
  | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Recovery code is required.' };
  }
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length !== 16) {
    return {
      ok: false,
      error: 'Recovery code must be 16 characters (XXXX-XXXX-XXXX-XXXX).',
    };
  }
  return {
    ok: true,
    normalized: cleaned,
    formatted: `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}-${cleaned.slice(8, 12)}-${cleaned.slice(12, 16)}`,
  };
}

export function hashRecoveryLookup(normalizedCode: string): string {
  return crypto.createHash('sha256').update(normalizedCode).digest('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function validateUsername(
  raw: unknown
): { ok: true; value: string; lower: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Username is required.' };
  }
  const trimmed = raw.trim();
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Username must be 3–24 characters using letters, numbers, or underscores.',
    };
  }
  return { ok: true, value: trimmed, lower: trimmed.toLowerCase() };
}

export function validatePassword(
  raw: unknown
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || raw.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters.' };
  }
  if (raw.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  return { ok: true, value: raw };
}

export function validateOptionalEmail(
  raw: unknown
): { ok: true; value?: string; lower?: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Invalid email address.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true };
  }
  if (trimmed.length > 254 || !EMAIL_REGEX.test(trimmed)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  if (trimmed.toLowerCase().endsWith('@wallet.local')) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }
  return { ok: true, value: trimmed, lower: trimmed.toLowerCase() };
}

export function createSession(userId: string): {
  id: string;
  token: string;
  expiresAt: number;
} {
  const db = getDb();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const sessionId = `ses_${crypto.randomUUID().replace(/-/g, '')}`;
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(sessionId, userId, tokenHash, now, expiresAt);

  return { id: sessionId, token, expiresAt };
}

export function extractSessionToken(req: NextRequest): string | null {
  const authHeader = req.headers.get('authorization')?.trim();
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer.length >= 16) {
      return bearer;
    }
  }

  const cookieVal = req.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (cookieVal && cookieVal.length >= 16) {
    return cookieVal;
  }

  return null;
}

export function getAuthenticatedUser(req: NextRequest): AuthenticatedUser | null {
  const token = extractSessionToken(req);
  if (!token) return null;

  const db = getDb();
  const now = Date.now();
  const tokenHash = hashSessionToken(token);

  const row = db
    .prepare(
      `SELECT u.id, u.username, u.email, u.created_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, now) as
    | {
        id: unknown;
        username: unknown;
        email: unknown;
        created_at: unknown;
      }
    | undefined;

  if (!row) return null;

  const rawEmail = typeof row.email === 'string' ? row.email : '';
  const publicEmail = rawEmail && !rawEmail.endsWith('@wallet.local') ? rawEmail : undefined;

  return {
    id: String(row.id),
    username: String(row.username),
    createdAt: Number(row.created_at),
    ...(publicEmail ? { email: publicEmail } : {}),
  };
}

export function revokeSessionToken(token: string): void {
  if (!token) return;
  const db = getDb();
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token));
}

export function attachSessionCookie(res: NextResponse, token: string): void {
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${SESSION_MAX_AGE_SEC}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: NextResponse): void {
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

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

export function isAllowedCsrfOrigin(origin: string, req: NextRequest): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const originLower = parsed.origin.toLowerCase();
  const originHost = parsed.host.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  const host = req.headers.get('host')?.trim().toLowerCase();
  if ((forwardedHost && originHost === forwardedHost) || (host && originHost === host)) {
    return true;
  }

  if (NATIVE_LOOPBACK_PROTOCOLS.has(parsed.protocol) && NATIVE_LOOPBACK_HOSTS.has(hostname)) {
    return true;
  }

  if (
    parsed.protocol === 'https:' &&
    (hostname.endsWith('.workers.dev') ||
      hostname.endsWith('.pages.dev') ||
      hostname.endsWith('.paasta.app'))
  ) {
    return true;
  }

  return parseConfiguredAllowedOrigins().has(originLower);
}

export function verifyCsrfRequest(req: NextRequest): boolean {
  const origin = req.headers.get('origin')?.trim();
  if (origin) {
    return isAllowedCsrfOrigin(origin, req);
  }

  const referer = req.headers.get('referer')?.trim();
  if (referer) {
    try {
      const refererOrigin = new URL(referer).origin;
      return isAllowedCsrfOrigin(refererOrigin, req);
    } catch {
      return false;
    }
  }

  const secFetchSite = req.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return false;
  }

  // Native WebViews, same-origin server fetches, or unit tests without Origin/Referer headers
  return true;
}
