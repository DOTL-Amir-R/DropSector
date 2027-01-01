import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, verifyCsrfRequest } from '@/lib/server/auth';
import { getDb, runInTransaction } from '@/lib/server/db';
import type {
  MatchHistoryRecord,
  MatchParticipantRecord,
  RecordMatchRequestBody,
} from '@/lib/replay/types';
import { SERVER_DOWN_ERROR_MESSAGE } from '@/backend/clientConfig';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    const rawLimit = Number(req.nextUrl.searchParams.get('limit') || '30');
    const limit = Math.max(1, Math.min(50, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 30));

    const db = getDb();
    const matchRows = db
      .prepare(
        `SELECT DISTINCT
           m.id,
           m.map_id,
           m.map_name,
           m.mode,
           m.duration_sec,
           m.result,
           m.winner_team,
           m.player_faction,
           m.enemy_faction,
           m.is_multiplayer,
           m.has_replay,
           m.started_at,
           m.ended_at
         FROM matches m
         LEFT JOIN match_participants mp ON mp.match_id = m.id
         WHERE m.recorded_by_user_id = ? OR mp.user_id = ?
         ORDER BY m.ended_at DESC
         LIMIT ?`
      )
      .all(user.id, user.id, limit);

    const partStmt = db.prepare(
      `SELECT
         id,
         user_id,
         slot_id,
         display_name,
         is_ai,
         faction,
         team,
         color,
         result,
         units_eliminated,
         buildings_constructed,
         squads_lost,
         supply_earned
       FROM match_participants
       WHERE match_id = ?
       ORDER BY is_ai ASC, slot_id ASC`
    );

    const matches: MatchHistoryRecord[] = matchRows.map((m) => {
      const matchId = String(m.id);
      const pRows = partStmt.all(matchId);
      const participants: MatchParticipantRecord[] = pRows.map((p) => ({
        id: String(p.id),
        userId: p.user_id ? String(p.user_id) : null,
        slotId: String(p.slot_id),
        displayName: String(p.display_name),
        isAi: Number(p.is_ai) === 1,
        faction: String(p.faction),
        team: String(p.team),
        color: String(p.color),
        result:
          p.result === 'victory' || p.result === 'defeat' || p.result === 'draw'
            ? p.result
            : 'defeat',
        unitsEliminated: Number(p.units_eliminated ?? 0),
        buildingsConstructed: Number(p.buildings_constructed ?? 0),
        squadsLost: Number(p.squads_lost ?? 0),
        supplyEarned: Number(p.supply_earned ?? 0),
      }));

      return {
        id: matchId,
        mapId: String(m.map_id),
        mapName: String(m.map_name),
        mode: String(m.mode),
        durationSec: Number(m.duration_sec),
        result:
          m.result === 'victory' || m.result === 'defeat' || m.result === 'draw'
            ? m.result
            : 'defeat',
        winnerTeam: String(m.winner_team || ''),
        playerFaction: String(m.player_faction || 'vanguard'),
        enemyFaction: String(m.enemy_faction || 'hostile'),
        isMultiplayer: Number(m.is_multiplayer) === 1,
        hasReplay: false,
        startedAt: Number(m.started_at),
        endedAt: Number(m.ended_at),
        participants,
      };
    });

    return NextResponse.json({ matches });
  } catch (err) {
    console.error('[API /api/matches] GET error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!verifyCsrfRequest(req)) {
      return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403 });
    }

    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
    }

    let body: RecordMatchRequestBody;
    try {
      body = (await req.json()) as RecordMatchRequestBody;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const mapId = typeof body.mapId === 'string' ? body.mapId.trim().slice(0, 80) : '';
    const mapName = typeof body.mapName === 'string' ? body.mapName.trim().slice(0, 100) : mapId;
    const mode = typeof body.mode === 'string' ? body.mode.trim().slice(0, 40) : 'tactical';
    const result: 'victory' | 'defeat' | 'draw' =
      body.result === 'victory' || body.result === 'defeat' || body.result === 'draw'
        ? body.result
        : 'defeat';
    const durationSec = Math.max(
      0,
      Math.min(86400, Math.round(Number(body.durationSec) || 0))
    );
    const playerFaction =
      typeof body.playerFaction === 'string' ? body.playerFaction.trim().slice(0, 32) : 'vanguard';
    const enemyFaction =
      typeof body.enemyFaction === 'string' ? body.enemyFaction.trim().slice(0, 32) : 'hostile';
    const winnerTeam =
      typeof body.winnerTeam === 'string' ? body.winnerTeam.trim().slice(0, 32) : '';
    const isMultiplayer = Boolean(body.isMultiplayer);
    const now = Date.now();
    const endedAt = Number.isFinite(Number(body.endedAt)) ? Number(body.endedAt) : now;
    const startedAt = Number.isFinite(Number(body.startedAt))
      ? Number(body.startedAt)
      : Math.max(0, endedAt - durationSec * 1000);

    if (!mapId) {
      return NextResponse.json({ error: 'mapId is required.' }, { status: 400 });
    }

    const rawParticipants = Array.isArray(body.participants) ? body.participants.slice(0, 16) : [];
    const matchId = `m_${crypto.randomUUID().replace(/-/g, '')}`;

    runInTransaction((db) => {
      db.prepare(
        `INSERT INTO matches (
           id, recorded_by_user_id, map_id, map_name, mode, duration_sec, result,
           winner_team, player_faction, enemy_faction, is_multiplayer, has_replay, started_at, ended_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        matchId,
        user.id,
        mapId,
        mapName,
        mode,
        durationSec,
        result,
        winnerTeam,
        playerFaction,
        enemyFaction,
        isMultiplayer ? 1 : 0,
        startedAt,
        endedAt
      );

      const insertParticipant = db.prepare(
        `INSERT INTO match_participants (
           id, match_id, user_id, slot_id, display_name, is_ai, faction, team, color,
           result, units_eliminated, buildings_constructed, squads_lost, supply_earned
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const normalizedParticipants: MatchParticipantRecord[] =
        rawParticipants.length > 0
          ? rawParticipants
          : [
              {
                slotId: 'slot-1',
                displayName: user.username,
                isAi: false,
                faction: playerFaction,
                team: 'player',
                color: '#FACC15',
                result,
                unitsEliminated: 0,
                buildingsConstructed: 0,
                squadsLost: 0,
                supplyEarned: 0,
              },
            ];

      const matchingUserIdx = normalizedParticipants.findIndex(
        (p) => !p.isAi && String(p.displayName || '').toLowerCase() === user.username.toLowerCase()
      );
      const fallbackHumanIdx = normalizedParticipants.findIndex((p) => !p.isAi);
      const localParticipantIdx = matchingUserIdx >= 0 ? matchingUserIdx : fallbackHumanIdx;

      for (let idx = 0; idx < normalizedParticipants.length; idx++) {
        const p = normalizedParticipants[idx];
        const isAi = Boolean(p.isAi);
        const attachUserId = !isAi && idx === localParticipantIdx ? user.id : null;

        const pResult: 'victory' | 'defeat' | 'draw' =
          p.result === 'victory' || p.result === 'defeat' || p.result === 'draw'
            ? p.result
            : result;

        insertParticipant.run(
          `mp_${crypto.randomUUID().replace(/-/g, '')}`,
          matchId,
          attachUserId,
          String(p.slotId || `slot-${idx + 1}`).slice(0, 32),
          (attachUserId ? user.username : String(p.displayName || 'Commander')).slice(0, 48),
          isAi ? 1 : 0,
          String(p.faction || playerFaction).slice(0, 32),
          String(p.team || '').slice(0, 24),
          String(p.color || '').slice(0, 24),
          pResult,
          Math.max(0, Math.round(Number(p.unitsEliminated) || 0)),
          Math.max(0, Math.round(Number(p.buildingsConstructed) || 0)),
          Math.max(0, Math.round(Number(p.squadsLost) || 0)),
          Math.max(0, Math.round(Number(p.supplyEarned) || 0))
        );
      }
    });

    return NextResponse.json(
      {
        matchId,
        hasReplay: false,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[API /api/matches] POST error:', err);
    return NextResponse.json({ error: SERVER_DOWN_ERROR_MESSAGE }, { status: 500 });
  }
}
