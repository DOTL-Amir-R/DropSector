import { NextRequest, NextResponse } from 'next/server';
import { getRoomManagerService } from '@/backend/core/RoomManagerService';
import { detectLocalNetworkInterfaces } from '@/backend/core/networkInterfaces';
import type { BackendInboundRequest, PlayerSlotId } from '@/backend/types';
import { ALL_PLAYER_SLOTS } from '@/backend/types';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control':
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, post-check=0, pre-check=0',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: NO_CACHE_HEADERS });
}

export async function GET(req: NextRequest) {
  try {
    const roomManager = getRoomManagerService();
    const { searchParams } = new URL(req.url);
    const code = searchParams.get('code') || undefined;
    const rawSlot = searchParams.get('slot') || undefined;
    const slot =
      rawSlot && ALL_PLAYER_SLOTS.includes(rawSlot as PlayerSlotId)
        ? (rawSlot as PlayerSlotId)
        : undefined;

    const result = await roomManager.handleQueryState({ code, slot });
    const port = Number(process.env.PORT || 3000);

    return NextResponse.json(
      {
        ...result.body,
        ...(!code ? { interfaces: detectLocalNetworkInterfaces(port) } : {}),
      },
      { status: result.status, headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/multiplayer] GET error:', err);
    return NextResponse.json(
      { ok: false, error: SERVER_DOWN_ERROR_MESSAGE },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: BackendInboundRequest;
    try {
      body = (await req.json()) as BackendInboundRequest;
    } catch {
      return NextResponse.json(
        { ok: false, type: 'ERROR', error: 'Invalid JSON request body.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const roomManager = getRoomManagerService();
    const result = await roomManager.dispatchAction(body);
    const actionKey = String(body.action || body.type || '').trim().toUpperCase();
    const port = Number(process.env.PORT || 3000);

    return NextResponse.json(
      {
        ...result.body,
        ...(actionKey === 'CREATE_ROOM'
          ? { interfaces: detectLocalNetworkInterfaces(port) }
          : {}),
      },
      { status: result.status, headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/multiplayer] POST error:', err);
    return NextResponse.json(
      { ok: false, type: 'ERROR', error: SERVER_DOWN_ERROR_MESSAGE },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
