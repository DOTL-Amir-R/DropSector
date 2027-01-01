import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/server/auth';
import { getDb } from '@/lib/server/db';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return NextResponse.json({ user: null, stats: null, pendingFriendRequests: 0, pendingInvites: 0 });
  }

  const db = getDb();
  const now = Date.now();

  const matchStatsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_matches,
         SUM(CASE WHEN result = 'victory' THEN 1 ELSE 0 END) AS wins,
         SUM(CASE WHEN result = 'defeat' THEN 1 ELSE 0 END) AS losses
       FROM matches
       WHERE recorded_by_user_id = ?`
    )
    .get(user.id);

  const pendingReqRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM friendships
       WHERE status = 'pending'
         AND (user_low_id = ? OR user_high_id = ?)
         AND requester_id != ?`
    )
    .get(user.id, user.id, user.id);

  const pendingInviteRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM room_invites
       WHERE recipient_id = ? AND status = 'pending' AND expires_at > ?`
    )
    .get(user.id, now);

  return NextResponse.json({
    user,
    stats: {
      totalMatches: Number(matchStatsRow?.total_matches ?? 0),
      wins: Number(matchStatsRow?.wins ?? 0),
      losses: Number(matchStatsRow?.losses ?? 0),
    },
    pendingFriendRequests: Number(pendingReqRow?.cnt ?? 0),
    pendingInvites: Number(pendingInviteRow?.cnt ?? 0),
  });
  } catch (err) {
    console.error('[API /api/auth/me] GET error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
