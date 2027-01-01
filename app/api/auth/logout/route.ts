import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  extractSessionToken,
  revokeSessionToken,
  verifyCsrfRequest,
} from '@/lib/server/auth';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
  if (!verifyCsrfRequest(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const token = extractSessionToken(req);
  if (token) {
    revokeSessionToken(token);
  }

  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
  } catch (err) {
    console.error('[API /api/auth/logout] POST error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
