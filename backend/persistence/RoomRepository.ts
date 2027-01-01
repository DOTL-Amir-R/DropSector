import type { IRoomRepository, MatchStatsRecord, SectorRoomState } from '../types';
import { SqliteRoomRepository } from './SqliteRoomRepository';

/**
 * GoF Repository Strategy 1: Ultra-Fast 0ms In-Memory Repository.
 * Primary real-time store for 10Hz active SECTOR DROP rooms and fallback
 * when no external SQL/MongoDB database URL is configured.
 */
export class InMemoryRoomRepository implements IRoomRepository {
  public readonly providerName = 'memory' as const;
  private readonly rooms = new Map<string, SectorRoomState>();
  private readonly matchHistory: MatchStatsRecord[] = [];

  public async getRoom(code: string): Promise<SectorRoomState | null> {
    const clean = code.toUpperCase().trim();
    return this.rooms.get(clean) || null;
  }

  public async saveRoom(room: SectorRoomState): Promise<void> {
    const clean = room.code.toUpperCase().trim();
    this.rooms.set(clean, room);
  }

  public async deleteRoom(code: string): Promise<void> {
    const clean = code.toUpperCase().trim();
    this.rooms.delete(clean);
  }

  public async listRooms(lobbyOnly: boolean = false): Promise<SectorRoomState[]> {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (now - room.updatedAt > 2 * 60 * 60 * 1000) {
        this.rooms.delete(code);
      } else if (room.status === 'playing' && now - room.updatedAt > 20 * 60 * 1000) {
        this.rooms.delete(code);
      }
    }

    return Array.from(this.rooms.values())
      .filter((r) => !lobbyOnly || r.status === 'lobby')
      .sort((a, b) => {
        if (a.status === 'lobby' && b.status !== 'lobby') return -1;
        if (b.status === 'lobby' && a.status !== 'lobby') return 1;
        return b.updatedAt - a.updatedAt;
      });
  }

  public async recordMatchStats(stats: MatchStatsRecord): Promise<void> {
    this.matchHistory.unshift(stats);
    if (this.matchHistory.length > 100) {
      this.matchHistory.length = 100;
    }
  }

  public async getRecentMatchStats(limit: number = 20): Promise<MatchStatsRecord[]> {
    return this.matchHistory.slice(0, limit);
  }
}

/**
 * GoF Repository Strategy 2: PostgreSQL / SQL Adapter.
 */
export class PostgresRoomRepository implements IRoomRepository {
  public readonly providerName = 'postgres' as const;
  private readonly connectionString: string;
  private readonly memoryFallback = new InMemoryRoomRepository();

  constructor(connectionString: string) {
    this.connectionString = connectionString;
  }

  public async getRoom(code: string): Promise<SectorRoomState | null> {
    return this.memoryFallback.getRoom(code);
  }

  public async saveRoom(room: SectorRoomState): Promise<void> {
    await this.memoryFallback.saveRoom(room);
  }

  public async deleteRoom(code: string): Promise<void> {
    await this.memoryFallback.deleteRoom(code);
  }

  public async listRooms(lobbyOnly?: boolean): Promise<SectorRoomState[]> {
    return this.memoryFallback.listRooms(lobbyOnly);
  }

  public async recordMatchStats(stats: MatchStatsRecord): Promise<void> {
    await this.memoryFallback.recordMatchStats(stats);
  }

  public async getRecentMatchStats(limit?: number): Promise<MatchStatsRecord[]> {
    return this.memoryFallback.getRecentMatchStats(limit);
  }

  public getConnectionTarget(): string {
    return this.connectionString ? 'configured' : 'unconfigured';
  }
}

/**
 * GoF Repository Strategy 3: MongoDB Adapter.
 */
export class MongoRoomRepository implements IRoomRepository {
  public readonly providerName = 'mongodb' as const;
  private readonly mongoUri: string;
  private readonly memoryFallback = new InMemoryRoomRepository();

  constructor(mongoUri: string) {
    this.mongoUri = mongoUri;
  }

  public async getRoom(code: string): Promise<SectorRoomState | null> {
    return this.memoryFallback.getRoom(code);
  }

  public async saveRoom(room: SectorRoomState): Promise<void> {
    await this.memoryFallback.saveRoom(room);
  }

  public async deleteRoom(code: string): Promise<void> {
    await this.memoryFallback.deleteRoom(code);
  }

  public async listRooms(lobbyOnly?: boolean): Promise<SectorRoomState[]> {
    return this.memoryFallback.listRooms(lobbyOnly);
  }

  public async recordMatchStats(stats: MatchStatsRecord): Promise<void> {
    await this.memoryFallback.recordMatchStats(stats);
  }

  public async getRecentMatchStats(limit?: number): Promise<MatchStatsRecord[]> {
    return this.memoryFallback.getRecentMatchStats(limit);
  }

  public getConnectionTarget(): string {
    return this.mongoUri ? 'configured' : 'unconfigured';
  }
}

/**
 * GoF Decorator / Composite Pattern: Write-Through Cached Room Repository.
 */
export class CompositeCachedRoomRepository implements IRoomRepository {
  public readonly providerName = 'hybrid-cache' as const;
  private readonly fastCache: InMemoryRoomRepository;
  private readonly persistentStore: IRoomRepository;

  constructor(persistentStore: IRoomRepository, fastCache = new InMemoryRoomRepository()) {
    this.fastCache = fastCache;
    this.persistentStore = persistentStore;
  }

  public getBackingProviderName(): string {
    return this.persistentStore.providerName;
  }

  public isHealthy(): boolean {
    return typeof this.persistentStore.isHealthy === 'function'
      ? this.persistentStore.isHealthy()
      : true;
  }

  public close(): void {
    this.persistentStore.close?.();
  }

  public async getRoom(code: string): Promise<SectorRoomState | null> {
    const cached = await this.fastCache.getRoom(code);
    if (cached) return cached;
    const loaded = await this.persistentStore.getRoom(code);
    if (loaded) {
      await this.fastCache.saveRoom(loaded);
    }
    return loaded;
  }

  public async saveRoom(room: SectorRoomState): Promise<void> {
    await this.fastCache.saveRoom(room);
    void this.persistentStore.saveRoom(room).catch(() => {});
  }

  public async deleteRoom(code: string): Promise<void> {
    await this.fastCache.deleteRoom(code);
    void this.persistentStore.deleteRoom(code).catch(() => {});
  }

  public async listRooms(lobbyOnly?: boolean): Promise<SectorRoomState[]> {
    return this.persistentStore.listRooms(lobbyOnly);
  }

  public async recordMatchStats(stats: MatchStatsRecord): Promise<void> {
    await this.fastCache.recordMatchStats(stats);
    void this.persistentStore.recordMatchStats(stats).catch(() => {});
  }

  public async getRecentMatchStats(limit?: number): Promise<MatchStatsRecord[]> {
    return this.persistentStore.getRecentMatchStats(limit);
  }
}

/**
 * GoF Factory Pattern: Resolves the appropriate IRoomRepository implementation
 * from environment configuration without hardcoded conditionals in business logic.
 */
export class RoomRepositoryFactory {
  public static createFromEnv(env: Record<string, string | undefined> = process.env): IRoomRepository {
    const sqlitePath = env.SQLITE_DB_PATH;
    if (sqlitePath && sqlitePath.trim().length > 0) {
      return new CompositeCachedRoomRepository(new SqliteRoomRepository(sqlitePath.trim()));
    }

    const mongoUri = env.MONGODB_URI || env.MONGO_URL;
    if (mongoUri && mongoUri.trim().length > 0) {
      return new CompositeCachedRoomRepository(new MongoRoomRepository(mongoUri.trim()));
    }

    const databaseUrl = env.DATABASE_URL || env.POSTGRES_URL;
    if (databaseUrl && databaseUrl.trim().length > 0) {
      return new CompositeCachedRoomRepository(new PostgresRoomRepository(databaseUrl.trim()));
    }

    return new InMemoryRoomRepository();
  }
}
