import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
 * Uses Node 22's built-in `node:sqlite` (`DatabaseSync`) with WAL mode enabled so
 * PaaSTA.cloud containers persist rooms & match statistics cleanly across restarts
 * with zero native `node-gyp` dependencies.
 */
export class SqliteRoomRepository implements IRoomRepository {
  public readonly providerName = 'sqlite' as const;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath?: string) {
    const rawPath = (dbPath && dbPath.trim()) || process.env.SQLITE_DB_PATH?.trim() || './data/sectordrop.db';
    this.dbPath = rawPath === ':memory:' ? ':memory:' : path.resolve(rawPath);

    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_rooms_status_updated ON rooms (status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS match_stats (
        match_id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        map_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        winner_slot TEXT,
        duration_seconds INTEGER NOT NULL,
        total_ticks INTEGER NOT NULL,
        finished_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_match_stats_finished ON match_stats (finished_at DESC);
    `);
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
    try {
      this.db.close();
    } catch {
      // Ignore close errors during shutdown
    }
  }
}
