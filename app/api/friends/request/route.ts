import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, verifyCsrfRequest } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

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

  const db = getDb();
  let targetRow: Record<string, unknown> | undefined;

  if (typeof body.targetUserId === 'string' && body.targetUserId.trim()) {
    targetRow = db
      .prepare('SELECT id, username FROM users WHERE id = ?')
      .get(body.targetUserId.trim());
  } else if (typeof body.username === 'string' && body.username.trim()) {
    targetRow = db
      .prepare('SELECT id, username FROM users WHERE username_lower = ?')
      .get(body.username.trim().toLowerCase());
  } else {
    return NextResponse.json({ error: 'Target username or user ID is required.' }, { status: 400 });
  }

  if (!targetRow) {
    return NextResponse.json({ error: 'Player not found.' }, { status: 404 });
  }

  const targetId = String(targetRow.id);
  const targetUsername = String(targetRow.username);

  if (targetId === user.id) {
    return NextResponse.json({ error: 'You cannot add yourself as a friend.' }, { status: 400 });
  }

  const [lowId, highId] = user.id < targetId ? [user.id, targetId] : [targetId, user.id];
  const existing = db
    .prepare(
      'SELECT id, status, requester_id FROM friendships WHERE user_low_id = ? AND user_high_id = ?'
    )
    .get(lowId, highId);

  const now = Date.now();

  if (existing) {
    if (String(existing.status) === 'accepted') {
      return NextResponse.json({ error: `You are already friends with ${targetUsername}.` }, { status: 409 });
    }
    if (String(existing.requester_id) === user.id) {
      return NextResponse.json({ error: 'Friend request already sent.' }, { status: 409 });
    }
    // The other user already sent a request — auto-accept!
    db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE id = ?').run(
      'accepted',
      now,
      String(existing.id)
    );
    return NextResponse.json({
      friendshipId: String(existing.id),
      status: 'accepted',
      username: targetUsername,
    });
  }

  const friendshipId = `fr_${crypto.randomUUID().replace(/-/g, '')}`;
  db.prepare(
    `INSERT INTO friendships (id, user_low_id, user_high_id, requester_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?)`
  ).run(friendshipId, lowId, highId, user.id, now, now);

  return NextResponse.json(
    {
      friendshipId,
      status: 'pending',
      username: targetUsername,
    },
    { status: 201 }
  );
  } catch (err) {
    console.error('[API /api/friends/request] POST error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
