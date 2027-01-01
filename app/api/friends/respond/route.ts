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

  const friendshipId = typeof body.friendshipId === 'string' ? body.friendshipId.trim() : '';
  const action = typeof body.action === 'string' ? body.action.trim() : '';

  if (!friendshipId || !['accept', 'decline', 'cancel', 'remove'].includes(action)) {
    return NextResponse.json({ error: 'Invalid friendship action.' }, { status: 400 });
  }

  const db = getDb();
  const row = db
    .prepare(
      'SELECT id, user_low_id, user_high_id, requester_id, status FROM friendships WHERE id = ?'
    )
    .get(friendshipId);

  if (!row) {
    return NextResponse.json({ error: 'Friendship record not found.' }, { status: 404 });
  }

  const isMember = String(row.user_low_id) === user.id || String(row.user_high_id) === user.id;
  if (!isMember) {
    return NextResponse.json({ error: 'Not authorized to modify this friendship.' }, { status: 403 });
  }

  if (action === 'accept') {
    if (String(row.status) !== 'pending' || String(row.requester_id) === user.id) {
      return NextResponse.json({ error: 'Only the recipient can accept a pending request.' }, { status: 400 });
    }
    db.prepare('UPDATE friendships SET status = ?, updated_at = ? WHERE id = ?').run(
      'accepted',
      Date.now(),
      friendshipId
    );
    return NextResponse.json({ ok: true, status: 'accepted' });
  }

  // decline, cancel, or remove deletes the friendship record
  db.prepare('DELETE FROM friendships WHERE id = ?').run(friendshipId);
  return NextResponse.json({ ok: true, status: 'removed' });
  } catch (err) {
    console.error('[API /api/friends/respond] POST error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
