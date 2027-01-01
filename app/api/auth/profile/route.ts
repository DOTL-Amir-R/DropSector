import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  getAuthenticatedUser,
  hashPassword,
  normalizeRecoveryCode,
  validateOptionalEmail,
  validatePassword,
  validateUsername,
  verifyCsrfRequest,
  verifyPassword,
} from '@/lib/server/auth';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

async function handleUpdateProfile(req: NextRequest) {
  if (!verifyCsrfRequest(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const authUser = getAuthenticatedUser(req);
  if (!authUser) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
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

  const usernameInput =
    typeof body.username === 'string' && body.username.trim().length > 0
      ? body.username
      : authUser.username;
  const usernameCheck = validateUsername(usernameInput);
  if (!usernameCheck.ok) {
    return NextResponse.json({ error: usernameCheck.error }, { status: 400 });
  }

  const emailCheck = validateOptionalEmail(body.email);
  if (!emailCheck.ok) {
    return NextResponse.json({ error: emailCheck.error }, { status: 400 });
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
      return NextResponse.json({ error: 'New passwords do not match.' }, { status: 400 });
    }
    newPasswordHash = hashPassword(pwCheck.value);
  }

  try {
    const db = getDb();
    const row = db
      .prepare(
        'SELECT id, username, email, password_hash, recovery_code_hash, created_at FROM users WHERE id = ?'
      )
      .get(authUser.id) as
      | {
          id: unknown;
          username: unknown;
          email: unknown;
          password_hash: unknown;
          recovery_code_hash: unknown;
          created_at: unknown;
        }
      | undefined;

    if (!row) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }

    const storedRecoveryHash =
      row.recovery_code_hash && String(row.recovery_code_hash).length > 0
        ? String(row.recovery_code_hash)
        : row.password_hash
        ? String(row.password_hash)
        : '';

    if (!storedRecoveryHash || !verifyPassword(codeCheck.normalized, storedRecoveryHash)) {
      return NextResponse.json(
        { error: 'Invalid recovery code. Please check your recovery code and try again.' },
        { status: 401 }
      );
    }

    // Check username uniqueness if changed
    const existingUsername = db
      .prepare('SELECT id FROM users WHERE username_lower = ? AND id != ?')
      .get(usernameCheck.lower, authUser.id);
    if (existingUsername) {
      return NextResponse.json(
        { error: 'This username is already taken by another player.' },
        { status: 409 }
      );
    }

    // Check email uniqueness if provided
    if (emailCheck.lower) {
      const existingEmail = db
        .prepare('SELECT id FROM users WHERE email_lower = ? AND id != ?')
        .get(emailCheck.lower, authUser.id);
      if (existingEmail) {
        return NextResponse.json(
          { error: 'This email address is already registered to another account.' },
          { status: 409 }
        );
      }
    }

    const storedEmail = emailCheck.value ?? `${authUser.id}@wallet.local`;
    const storedEmailLower = emailCheck.lower ?? `${authUser.id}@wallet.local`;

    try {
      if (newPasswordHash) {
        db.prepare(
          `UPDATE users
           SET username = ?, username_lower = ?, email = ?, email_lower = ?, password_hash = ?
           WHERE id = ?`
        ).run(
          usernameCheck.value,
          usernameCheck.lower,
          storedEmail,
          storedEmailLower,
          newPasswordHash,
          authUser.id
        );
      } else {
        db.prepare(
          `UPDATE users
           SET username = ?, username_lower = ?, email = ?, email_lower = ?
           WHERE id = ?`
        ).run(
          usernameCheck.value,
          usernameCheck.lower,
          storedEmail,
          storedEmailLower,
          authUser.id
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('username_lower')) {
        return NextResponse.json(
          { error: 'This username is already taken by another player.' },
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

    return NextResponse.json({
      user: {
        id: authUser.id,
        username: usernameCheck.value,
        createdAt: Number(row.created_at),
        ...(emailCheck.value ? { email: emailCheck.value } : {}),
      },
    });
  } catch (err) {
    console.error('[api/auth/profile] update failed:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  return handleUpdateProfile(req);
}

export async function POST(req: NextRequest) {
  return handleUpdateProfile(req);
}
