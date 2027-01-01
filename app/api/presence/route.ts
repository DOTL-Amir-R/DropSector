import { NextRequest, NextResponse } from 'next/server';
import { getPresenceService } from '@/backend/core/PresenceService';
import { getRoomManagerService } from '@/backend/core/RoomManagerService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const noCacheHeaders: Record<string, string> = {
  'Cache-Control':
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, post-check=0, pre-check=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Surrogate-Control': 'no-store',
  'Pragma': 'no-cache',
  'Expires': '0',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: noCacheHeaders });
}

export async function GET(request: NextRequest) {
  try {
    const presence = getPresenceService();
    const roomManager = getRoomManagerService();
    const { searchParams } = new URL(request.url);
    const clientId = searchParams.get('clientId');

    const onlineCount = clientId
      ? presence.heartbeat(clientId, 'http').onlineCount
      : presence.getOnlineCount();
    const openRoomsCount = roomManager.listActiveRooms(true).length;

    return NextResponse.json(
      {
        ok: true,
        onlineCount,
        openRoomsCount,
        serverTime: Date.now(),
      },
      { status: 200, headers: noCacheHeaders }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Presence service unavailable' },
      { status: 500, headers: noCacheHeaders }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const presence = getPresenceService();
    const roomManager = getRoomManagerService();

    let body: { clientId?: string; action?: string; username?: string } = {};
    const rawText = await request.text().catch(() => '');
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch {
        body = {};
      }
    }

    const action = String(body.action || 'heartbeat').trim().toLowerCase();
    const result =
      action === 'leave' || action === 'disconnect'
        ? presence.disconnect(body.clientId)
        : presence.heartbeat(body.clientId, 'http', body.username);

    const openRoomsCount = roomManager.listActiveRooms(true).length;

    return NextResponse.json(
      {
        ok: true,
        onlineCount: result.onlineCount,
        openRoomsCount,
        serverTime: Date.now(),
      },
      { status: 200, headers: noCacheHeaders }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Presence update failed' },
      { status: 500, headers: noCacheHeaders }
    );
  }
}
