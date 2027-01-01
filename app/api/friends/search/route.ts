import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const rawQuery = (req.nextUrl.searchParams.get('q') || '').trim();
  if (rawQuery.length < 2 || rawQuery.length > 32) {
    return NextResponse.json({ users: [] });
  }

  // Escape SQL LIKE wildcards safely
  const escaped = rawQuery.toLowerCase().replace(/[\\%_]/g, '\\$&');
  const pattern = `%${escaped}%`;

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.created_at
       FROM users u
       WHERE u.id != ? AND u.username_lower LIKE ? ESCAPE '\\'
       ORDER BY
         CASE WHEN u.username_lower = ? THEN 0 WHEN u.username_lower LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END,
         u.username_lower ASC
       LIMIT 12`
    )
    .all(user.id, pattern, rawQuery.toLowerCase(), `${escaped}%`);

  // Attach current friendship relationship for each matched user
  const results = rows.map((r) => {
    const otherId = String(r.id);
    const [lowId, highId] = user.id < otherId ? [user.id, otherId] : [otherId, user.id];
    const rel = db
      .prepare(
        'SELECT id, status, requester_id FROM friendships WHERE user_low_id = ? AND user_high_id = ?'
      )
      .get(lowId, highId);

    let relation: 'none' | 'accepted' | 'pending_outgoing' | 'pending_incoming' = 'none';
    let friendshipId: string | null = null;
    if (rel) {
      friendshipId = String(rel.id);
      if (String(rel.status) === 'accepted') {
        relation = 'accepted';
      } else {
        relation = String(rel.requester_id) === user.id ? 'pending_outgoing' : 'pending_incoming';
      }
    }

    return {
      id: otherId,
      username: String(r.username),
      relation,
      friendshipId,
    };
  });

  return NextResponse.json({ users: results });
  } catch (err) {
    console.error('[API /api/friends/search] GET error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
