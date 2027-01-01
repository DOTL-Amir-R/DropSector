import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
  generateRecoveryCode,
  hashPassword,
  hashRecoveryLookup,
  normalizeRecoveryCode,
  validateOptionalEmail,
  validatePassword,
  validateUsername,
  verifyCsrfRequest,
} from '@/lib/server/auth';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!verifyCsrfRequest(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const usernameCheck = validateUsername(body.username);
  if (!usernameCheck.ok) {
    return NextResponse.json({ error: usernameCheck.error }, { status: 400 });
  }

  const emailCheck = validateOptionalEmail(body.email);
  if (!emailCheck.ok) {
    return NextResponse.json({ error: emailCheck.error }, { status: 400 });
  }

  const passwordCheck = validatePassword(body.password);
  if (!passwordCheck.ok) {
    return NextResponse.json({ error: passwordCheck.error }, { status: 400 });
  }

  const repeatPassword =
    typeof body.repeatPassword === 'string'
      ? body.repeatPassword
      : typeof body.confirmPassword === 'string'
      ? body.confirmPassword
      : undefined;

  if (repeatPassword !== undefined && repeatPassword !== passwordCheck.value) {
    return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
  }

  try {
    const db = getDb();

    // Fast pre-check for clear user feedback (UNIQUE index also enforces atomically)
    const existingUsername = db
      .prepare('SELECT id FROM users WHERE username_lower = ?')
      .get(usernameCheck.lower);
    if (existingUsername) {
      return NextResponse.json(
        { error: 'This username is already taken. Please choose another.' },
        { status: 409 }
      );
    }

    if (emailCheck.lower) {
      const existingEmail = db
        .prepare('SELECT id FROM users WHERE email_lower = ?')
        .get(emailCheck.lower);
      if (existingEmail) {
        return NextResponse.json(
          { error: 'This email address is already registered to another account.' },
          { status: 409 }
        );
      }
    }

    const userId = `usr_${crypto.randomUUID().replace(/-/g, '')}`;
    const passwordHash = hashPassword(passwordCheck.value);
    const recoveryCode = generateRecoveryCode();
    const normalizedRecovery = normalizeRecoveryCode(recoveryCode);
    const normalizedCodeStr = normalizedRecovery.ok
      ? normalizedRecovery.normalized
      : recoveryCode.replace(/-/g, '');
    const recoveryCodeHash = hashPassword(normalizedCodeStr);
    const recoveryLookupHash = hashRecoveryLookup(normalizedCodeStr);
    const now = Date.now();
    // Use user-supplied email when provided, or a unique internal placeholder for SQLite NOT NULL UNIQUE constraint
    const storedEmail = emailCheck.value ?? `${userId}@wallet.local`;
    const storedEmailLower = emailCheck.lower ?? `${userId}@wallet.local`;

    try {
      db.prepare(
        `INSERT INTO users (id, email, email_lower, username, username_lower, password_hash, recovery_code_hash, recovery_lookup_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        storedEmail,
        storedEmailLower,
        usernameCheck.value,
        usernameCheck.lower,
        passwordHash,
        recoveryCodeHash,
        recoveryLookupHash,
        now
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('username_lower')) {
        return NextResponse.json(
          { error: 'This username is already taken. Please choose another.' },
          { status: 409 }
        );
      }
      if (msg.includes('email_lower')) {
        return NextResponse.json(
          { error: 'This email address is already registered to another account.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
    }

    const session = createSession(userId);
    const res = NextResponse.json(
      {
        user: {
          id: userId,
          username: usernameCheck.value,
          createdAt: now,
          ...(emailCheck.value ? { email: emailCheck.value } : {}),
        },
        token: session.token,
        recoveryCode,
      },
      { status: 201 }
    );
    attachSessionCookie(res, session.token);
    return res;
  } catch (err) {
    console.error('[api/auth/register] POST failed:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
