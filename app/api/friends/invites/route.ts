import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, verifyCsrfRequest } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

const INVITE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export async function POST(req: NextRequest) {
  try {
  if (!verifyCsrfRequest(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const user = getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const friendUserId = typeof body.friendUserId === 'string' ? body.friendUserId.trim() : '';
  const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
  const multiplayerType: 'sector_drop' | 'hell_command' =
    body.multiplayerType === 'hell_command' ? 'hell_command' : 'sector_drop';
  const mapName = typeof body.mapName === 'string' ? body.mapName.trim().slice(0, 80) : '';

  if (!friendUserId) {
    return NextResponse.json({ error: 'Friend user ID is required.' }, { status: 400 });
  }
  if (!/^[A-Z0-9_-]{3,16}$/.test(roomCode)) {
    return NextResponse.json({ error: 'Invalid room code.' }, { status: 400 });
  }

  const db = getDb();
  const [lowId, highId] = user.id < friendUserId ? [user.id, friendUserId] : [friendUserId, user.id];

  // Verify accepted friendship before allowing invite
  const friendship = db
    .prepare(
      `SELECT id FROM friendships WHERE user_low_id = ? AND user_high_id = ? AND status = 'accepted'`
    )
    .get(lowId, highId);

  if (!friendship) {
    return NextResponse.json({ error: 'You can only invite accepted friends.' }, { status: 403 });
  }

  const now = Date.now();
  const expiresAt = now + INVITE_TTL_MS;

  // Replace any existing pending invite from this sender to this friend for the same room
  db.prepare(
    `DELETE FROM room_invites
     WHERE sender_id = ? AND recipient_id = ? AND room_code = ? AND status = 'pending'`
  ).run(user.id, friendUserId, roomCode);

  const inviteId = `inv_${crypto.randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO room_invites (id, sender_id, recipient_id, room_code, multiplayer_type, map_name, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(inviteId, user.id, friendUserId, roomCode, multiplayerType, mapName, now, expiresAt);

  return NextResponse.json({ id: inviteId, roomCode, expiresAt }, { status: 201 });
  } catch (err) {
    console.error('[API /api/friends/invites] POST error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
  if (!verifyCsrfRequest(req)) {
    return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
  }

  const user = getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const inviteId = typeof body.inviteId === 'string' ? body.inviteId.trim() : '';
  const status = body.status === 'accepted' ? 'accepted' : body.status === 'dismissed' ? 'dismissed' : null;
  if (!inviteId || !status) {
    return NextResponse.json({ error: 'Invalid invite update.' }, { status: 400 });
  }

  const db = getDb();
  const res = db
    .prepare('UPDATE room_invites SET status = ? WHERE id = ? AND recipient_id = ?')
    .run(status, inviteId, user.id);

  if (Number(res.changes) === 0) {
    return NextResponse.json({ error: 'Invite not found.' }, { status: 404 });
  }

  return NextResponse.json({ ok: true, status });
  } catch (err) {
    console.error('[API /api/friends/invites] PATCH error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
