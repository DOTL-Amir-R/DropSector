import { NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = getDb();
    const row = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
    if (row?.ok !== 1) {
      return NextResponse.json(
        { ok: false, database: 'error', error: SERVER_DOWN_ERROR_MESSAGE },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { ok: true, database: 'connected' },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, database: 'error', error: SERVER_DOWN_ERROR_MESSAGE },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
