import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
  hashPassword,
  hashRecoveryLookup,
  normalizeRecoveryCode,
  validatePassword,
  validateUsername,
  verifyCsrfRequest,
  verifyPassword,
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

  const codeCheck = normalizeRecoveryCode(body.recoveryCode);
  if (!codeCheck.ok) {
    return NextResponse.json({ error: codeCheck.error }, { status: 400 });
  }

  const hasNewPassword =
    typeof body.newPassword === 'string' && body.newPassword.length > 0;
  let newPasswordHash: string | null = null;

  if (hasNewPassword) {
    const pwCheck = validatePassword(body.newPassword);
    if (!pwCheck.ok) {
      return NextResponse.json({ error: pwCheck.error }, { status: 400 });
    }
    const repeatPw =
      typeof body.repeatPassword === 'string' ? body.repeatPassword : undefined;
    if (repeatPw !== undefined && repeatPw !== pwCheck.value) {
      return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
    }
    newPasswordHash = hashPassword(pwCheck.value);
  }

  try {
    const db = getDb();
    const lookupHash = hashRecoveryLookup(codeCheck.normalized);

    let row = db
      .prepare(
        'SELECT id, username, password_hash, recovery_code_hash, created_at FROM users WHERE recovery_lookup_hash = ?'
      )
      .get(lookupHash) as
      | {
          id: unknown;
          username: unknown;
          password_hash: unknown;
          recovery_code_hash: unknown;
          created_at: unknown;
        }
      | undefined;

    if (!row && typeof body.username === 'string' && body.username.trim().length > 0) {
      const usernameCheck = validateUsername(body.username);
      if (usernameCheck.ok) {
        row = db
          .prepare(
            'SELECT id, username, password_hash, recovery_code_hash, created_at FROM users WHERE username_lower = ?'
          )
          .get(usernameCheck.lower) as
          | {
              id: unknown;
              username: unknown;
              password_hash: unknown;
              recovery_code_hash: unknown;
              created_at: unknown;
            }
          | undefined;
      }
    }

    const storedRecoveryHash =
      row?.recovery_code_hash && String(row.recovery_code_hash).length > 0
        ? String(row.recovery_code_hash)
        : row?.password_hash
        ? String(row.password_hash)
        : '';

    if (!row || !storedRecoveryHash || !verifyPassword(codeCheck.normalized, storedRecoveryHash)) {
      return NextResponse.json(
        { error: 'Invalid recovery code. No matching account found.' },
        { status: 401 }
      );
    }

    const userId = String(row.id);
    if (newPasswordHash) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newPasswordHash, userId);
    }

    const session = createSession(userId);

    const res = NextResponse.json({
      user: {
        id: userId,
        username: String(row.username),
        createdAt: Number(row.created_at),
      },
      token: session.token,
    });
    attachSessionCookie(res, session.token);
    return res;
  } catch (err) {
    console.error('[api/auth/recover] POST failed:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
