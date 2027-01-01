import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getDb, initDatabaseSchema, resolveSqliteDbPath } from '@/lib/server/db';
import type { IRoomRepository, MatchStatsRecord, SectorRoomState } from '../types';

const STALE_ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const STALE_PLAYING_TTL_MS = 20 * 60 * 1000;

function serializeSafeRoomState(room: SectorRoomState): string {
  const {
    code,
    roomName,
    isPrivate,
    passwordHash,
    hostSlot,
    hostClientId,
    status,
    gameType,
    mode,
    mapId,
    worldSeed,
    matchDurationSec,
    slots,
    lastAssignedSlot,
    createdAt,
    updatedAt,
  } = room;

  return JSON.stringify({
    code,
    roomName,
    isPrivate,
    ...(passwordHash ? { passwordHash } : {}),
    hostSlot,
    ...(hostClientId ? { hostClientId } : {}),
    status,
    ...(gameType ? { gameType } : {}),
    mode,
    mapId,
    worldSeed,
    matchDurationSec,
    slots,
    ...(lastAssignedSlot ? { lastAssignedSlot } : {}),
    createdAt,
    updatedAt,
  });
}

function parseJsonSafe<T>(raw: unknown): T | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * GoF Repository Strategy: Zero-native-build Persistent SQLite Repository.
 *
 * Uses Node 22's built-in `node:sqlite` (`DatabaseSync`) via the unified
 * singleton in `lib/server/db.ts` so rooms, auth, friends, invites, and match
 * history share one persistent WAL-mode database (`/app/data/sectordrop.db`).
 */
export class SqliteRoomRepository implements IRoomRepository {
  public readonly providerName = 'sqlite' as const;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly ownsConnection: boolean;
  private closed = false;

  constructor(dbPath?: string) {
    const defaultPath = resolveSqliteDbPath();
    this.dbPath = resolveSqliteDbPath(dbPath);

    if (!dbPath || this.dbPath === defaultPath) {
      this.db = getDb();
      this.ownsConnection = false;
    } else {
      if (this.dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      }
      this.db = new DatabaseSync(this.dbPath);
      initDatabaseSchema(this.db);
      this.ownsConnection = true;
    }
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  public isHealthy(): boolean {
    if (this.closed) return false;
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get();
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  public async getRoom(code: string): Promise<SectorRoomState | null> {
    if (this.closed) return null;
    const clean = code.toUpperCase().trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT payload_json FROM rooms WHERE code = ?')
      .get(clean);
    return parseJsonSafe<SectorRoomState>(row?.payload_json);
  }

  public async saveRoom(room: SectorRoomState): Promise<void> {
    if (this.closed) return;
    const clean = room.code.toUpperCase().trim();
    if (!clean) return;
    const normalized: SectorRoomState = {
      ...room,
      code: clean,
    };
    const payloadJson = serializeSafeRoomState(normalized);
    this.db
      .prepare(
        `INSERT INTO rooms (code, status, updated_at, payload_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           status = excluded.status,
           updated_at = excluded.updated_at,
           payload_json = excluded.payload_json`
      )
      .run(clean, normalized.status, normalized.updatedAt, payloadJson);
  }

  public async deleteRoom(code: string): Promise<void> {
    if (this.closed) return;
    const clean = code.toUpperCase().trim();
    if (!clean) return;
    this.db.prepare('DELETE FROM rooms WHERE code = ?').run(clean);
  }

  public async listRooms(lobbyOnly: boolean = false): Promise<SectorRoomState[]> {
    if (this.closed) return [];
    const now = Date.now();
    this.db.prepare('DELETE FROM rooms WHERE updated_at < ?').run(now - STALE_ROOM_TTL_MS);
    this.db
      .prepare("DELETE FROM rooms WHERE status = 'playing' AND updated_at < ?")
      .run(now - STALE_PLAYING_TTL_MS);

    const rows = lobbyOnly
      ? this.db
          .prepare("SELECT payload_json FROM rooms WHERE status = 'lobby' ORDER BY updated_at DESC")
          .all()
      : this.db
          .prepare(
            `SELECT payload_json FROM rooms
             ORDER BY CASE WHEN status = 'lobby' THEN 0 ELSE 1 END ASC, updated_at DESC`
          )
          .all();

    const rooms: SectorRoomState[] = [];
    for (const row of rows) {
      const parsed = parseJsonSafe<SectorRoomState>(row.payload_json);
      if (parsed) rooms.push(parsed);
    }
    return rooms;
  }

  public async recordMatchStats(stats: MatchStatsRecord): Promise<void> {
    if (this.closed) return;
    const payloadJson = JSON.stringify(stats);
    this.db
      .prepare(
        `INSERT INTO match_stats (
           match_id,
           room_code,
           map_id,
           mode,
           winner_slot,
           duration_seconds,
           total_ticks,
           finished_at,
           payload_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(match_id) DO UPDATE SET
           winner_slot = excluded.winner_slot,
           duration_seconds = excluded.duration_seconds,
           total_ticks = excluded.total_ticks,
           finished_at = excluded.finished_at,
           payload_json = excluded.payload_json`
      )
      .run(
        stats.matchId,
        stats.roomCode.toUpperCase().trim(),
        stats.mapId,
        stats.mode,
        stats.winnerSlot ?? null,
        Math.round(stats.durationSeconds),
        Math.round(stats.totalTicks),
        Math.round(stats.finishedAt),
        payloadJson,
      );
  }

  public async getRecentMatchStats(limit: number = 20): Promise<MatchStatsRecord[]> {
    if (this.closed) return [];
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT payload_json FROM match_stats ORDER BY finished_at DESC LIMIT ?')
      .all(safeLimit);

    const records: MatchStatsRecord[] = [];
    for (const row of rows) {
      const parsed = parseJsonSafe<MatchStatsRecord>(row.payload_json);
      if (parsed) records.push(parsed);
    }
    return records;
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    if (!this.ownsConnection) return;
    try {
      this.db.close();
    } catch {
      // Ignore close errors during shutdown
    }
  }
}
