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

  const db = getDb();
  const now = Date.now();

  // Fetch all friendships involving current user
  const rows = db
    .prepare(
      `SELECT
         f.id AS friendship_id,
         f.requester_id,
         f.status,
         f.created_at,
         f.updated_at,
         u.id AS other_id,
         u.username AS other_username,
         u.created_at AS other_created_at
       FROM friendships f
       INNER JOIN users u
         ON u.id = CASE WHEN f.user_low_id = ? THEN f.user_high_id ELSE f.user_low_id END
       WHERE f.user_low_id = ? OR f.user_high_id = ?
       ORDER BY f.updated_at DESC`
    )
    .all(user.id, user.id, user.id);

  const friends: Array<{
    friendshipId: string;
    userId: string;
    username: string;
    since: number;
  }> = [];
  const incomingRequests: Array<{
    friendshipId: string;
    userId: string;
    username: string;
    createdAt: number;
  }> = [];
  const outgoingRequests: Array<{
    friendshipId: string;
    userId: string;
    username: string;
    createdAt: number;
  }> = [];

  for (const row of rows) {
    const status = String(row.status);
    const friendshipId = String(row.friendship_id);
    const otherId = String(row.other_id);
    const otherUsername = String(row.other_username);

    if (status === 'accepted') {
      friends.push({
        friendshipId,
        userId: otherId,
        username: otherUsername,
        since: Number(row.updated_at),
      });
    } else if (status === 'pending') {
      if (String(row.requester_id) === user.id) {
        outgoingRequests.push({
          friendshipId,
          userId: otherId,
          username: otherUsername,
          createdAt: Number(row.created_at),
        });
      } else {
        incomingRequests.push({
          friendshipId,
          userId: otherId,
          username: otherUsername,
          createdAt: Number(row.created_at),
        });
      }
    }
  }

  // Clean up expired invites and fetch active room invites sent to this user
  db.prepare('DELETE FROM room_invites WHERE expires_at <= ?').run(now);
  const inviteRows = db
    .prepare(
      `SELECT
         ri.id,
         ri.room_code,
         ri.multiplayer_type,
         ri.map_name,
         ri.created_at,
         ri.expires_at,
         u.id AS sender_id,
         u.username AS sender_username
       FROM room_invites ri
       INNER JOIN users u ON u.id = ri.sender_id
       WHERE ri.recipient_id = ? AND ri.status = 'pending' AND ri.expires_at > ?
       ORDER BY ri.created_at DESC
       LIMIT 20`
    )
    .all(user.id, now);

  const roomInvites = inviteRows.map((r) => ({
    id: String(r.id),
    roomCode: String(r.room_code),
    multiplayerType:
      r.multiplayer_type === 'hell_command' ? ('hell_command' as const) : ('sector_drop' as const),
    mapName: String(r.map_name || ''),
    senderId: String(r.sender_id),
    senderUsername: String(r.sender_username),
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
  }));

  return NextResponse.json({
    friends,
    incomingRequests,
    outgoingRequests,
    roomInvites,
  });
  } catch (err) {
    console.error('[API /api/friends] GET error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
