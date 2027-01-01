import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function resolveSqliteDbPath(overridePath?: string): string {
  const raw =
    (overridePath && overridePath.trim()) ||
    process.env.SQLITE_DB_PATH?.trim() ||
    './data/sectordrop.db';
  return raw === ':memory:' ? ':memory:' : path.resolve(raw);
}

export function initDatabaseSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      email_lower TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      recovery_code_hash TEXT NOT NULL DEFAULT '',
      recovery_lookup_hash TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_users_recovery_lookup ON users (recovery_lookup_hash);

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      user_low_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_high_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_friendships_pair ON friendships (user_low_id, user_high_id);
    CREATE INDEX IF NOT EXISTS idx_friendships_high_status ON friendships (user_high_id, status);

    CREATE TABLE IF NOT EXISTS room_invites (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_code TEXT NOT NULL,
      multiplayer_type TEXT NOT NULL DEFAULT 'sector_drop',
      map_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_room_invites_recipient ON room_invites (recipient_id, status, expires_at);

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      recorded_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      map_id TEXT NOT NULL,
      map_name TEXT NOT NULL,
      mode TEXT NOT NULL,
      duration_sec INTEGER NOT NULL,
      result TEXT NOT NULL,
      winner_team TEXT NOT NULL DEFAULT '',
      player_faction TEXT NOT NULL DEFAULT '',
      enemy_faction TEXT NOT NULL DEFAULT '',
      is_multiplayer INTEGER NOT NULL DEFAULT 0,
      has_replay INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      ended_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_matches_user_ended ON matches (recorded_by_user_id, ended_at DESC);

    CREATE TABLE IF NOT EXISTS match_participants (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      slot_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      is_ai INTEGER NOT NULL DEFAULT 0,
      faction TEXT NOT NULL DEFAULT '',
      team TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL,
      units_eliminated INTEGER NOT NULL DEFAULT 0,
      buildings_constructed INTEGER NOT NULL DEFAULT 0,
      squads_lost INTEGER NOT NULL DEFAULT 0,
      supply_earned INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_match_participants_match ON match_participants (match_id);
    CREATE INDEX IF NOT EXISTS idx_match_participants_user ON match_participants (user_id);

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

declare global {
  var __SECTOR_DROP_SQLITE_DB__: DatabaseSync | undefined;
  var __SECTOR_DROP_SQLITE_PATH__: string | undefined;
}

export function getDb(overridePath?: string): DatabaseSync {
  const targetPath = resolveSqliteDbPath(overridePath);

  if (
    globalThis.__SECTOR_DROP_SQLITE_DB__ &&
    globalThis.__SECTOR_DROP_SQLITE_PATH__ === targetPath
  ) {
    return globalThis.__SECTOR_DROP_SQLITE_DB__;
  }

  if (globalThis.__SECTOR_DROP_SQLITE_DB__) {
    try {
      globalThis.__SECTOR_DROP_SQLITE_DB__.close();
    } catch {
      // Ignore close errors when switching database paths in tests
    }
    globalThis.__SECTOR_DROP_SQLITE_DB__ = undefined;
    globalThis.__SECTOR_DROP_SQLITE_PATH__ = undefined;
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  initDatabaseSchema(db);

  globalThis.__SECTOR_DROP_SQLITE_DB__ = db;
  globalThis.__SECTOR_DROP_SQLITE_PATH__ = targetPath;
  return db;
}

export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

export function closeDb(): void {
  if (!globalThis.__SECTOR_DROP_SQLITE_DB__) return;
  try {
    globalThis.__SECTOR_DROP_SQLITE_DB__.close();
  } catch {
    // Ignore close errors
  } finally {
    globalThis.__SECTOR_DROP_SQLITE_DB__ = undefined;
    globalThis.__SECTOR_DROP_SQLITE_PATH__ = undefined;
  }
}
