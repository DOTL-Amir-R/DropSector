import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import {
  attachSessionCookie,
  createSession,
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

  const usernameCheck = validateUsername(body.username);
  if (!usernameCheck.ok) {
    return NextResponse.json({ error: usernameCheck.error }, { status: 400 });
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    return NextResponse.json({ error: 'Password is required.' }, { status: 400 });
  }

  try {
    const db = getDb();
    const row = db
      .prepare(
        'SELECT id, username, email, password_hash, created_at FROM users WHERE username_lower = ?'
      )
      .get(usernameCheck.lower) as
      | {
          id: unknown;
          username: unknown;
          email: unknown;
          password_hash: unknown;
          created_at: unknown;
        }
      | undefined;

    if (!row || !verifyPassword(password, String(row.password_hash))) {
      return NextResponse.json(
        { error: 'Invalid username or password.' },
        { status: 401 }
      );
    }

    const userId = String(row.id);
    const session = createSession(userId);
    const rawEmail = typeof row.email === 'string' ? row.email : '';
    const publicEmail =
      rawEmail && !rawEmail.endsWith('@wallet.local') ? rawEmail : undefined;

    const res = NextResponse.json({
      user: {
        id: userId,
        username: String(row.username),
        createdAt: Number(row.created_at),
        ...(publicEmail ? { email: publicEmail } : {}),
      },
      token: session.token,
    });
    attachSessionCookie(res, session.token);
    return res;
  } catch (err) {
    console.error('[api/auth/login] POST failed:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
