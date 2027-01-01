import crypto from 'crypto';
import { sanitizeMatchDurationSec } from '@/src/config/economyConfig';
import { BOT_CALLSIGNS, FACTION_PALETTE, normalizeHex } from '@/src/config/factions';
import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { resolveWorldPreset } from '@/src/config/worldConfig';
import {
  ALL_PLAYER_SLOTS,
  type BackendInboundActionType,
  type BackendInboundRequest,
  type BackendOutboundMessage,
  type BackendRuntimeConfig,
  type IRoomEventObserver,
  type IRoomRepository,
  type ISectorRoomEngine,
  type MultiplayerGameType,
  type PlayerSlotId,
  type RoomSlotInfo,
  type SectorCommandPacket,
  type SectorRoomState,
  type SerializedRoomMeta,
  type SerializedRoomSlot,
} from '../types';
import { SERVER_DOWN_ERROR_MESSAGE } from '../clientConfig';
import { RoomRepositoryFactory } from '../persistence/RoomRepository';
import { getPresenceService } from './PresenceService';
import { SectorRoomEngine } from './SectorRoomEngine';

const CLOSED_ROOM_RETENTION_MS = 15 * 60 * 1000;
const MIN_ROOM_PASSWORD_LEN = 2;
const MAX_ROOM_PASSWORD_LEN = 64;
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function hashRoomPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyRoomPassword(plainPassword: string, storedHash?: string): boolean {
  if (!storedHash || typeof plainPassword !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function pickAvailableColor(room: SectorRoomState, preferredHex?: string): string {
  const used = new Set(
    ALL_PLAYER_SLOTS.map((s) => room.slots[s]?.colorHex?.toUpperCase()).filter(Boolean) as string[]
  );
  if (preferredHex) {
    const norm = normalizeHex(preferredHex);
    if (!used.has(norm)) return norm;
  }
  const open = FACTION_PALETTE.find((c) => !used.has(c.hex.toUpperCase()));
  return open ? open.hex : FACTION_PALETTE[0].hex;
}

function sanitizeRoomCode(raw?: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

function sanitizeDifficulty(raw?: unknown): DifficultyId {
  return raw === 'easy' || raw === 'medium' || raw === 'hard' ? raw : 'medium';
}

function sanitizeMode(raw?: unknown): GameModeId {
  return raw === 'classic' || raw === 'tactical' ? raw : GAME_CONFIG.defaults.mode;
}

function sanitizeGameType(raw?: unknown): MultiplayerGameType {
  return raw === 'hell_command' ? 'hell_command' : 'sector_drop';
}

function sanitizeSeed(raw?: unknown): number {
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) return Math.floor(num);
  return Math.floor(100000 + Math.random() * 899999);
}

function generateFreshSeed(excludeSeed?: number): number {
  for (let i = 0; i < 8; i++) {
    const next = Math.floor(100000 + Math.random() * 899999);
    if (next !== excludeSeed) return next;
  }
  return ((excludeSeed ?? 100000) + 1) % 900000 + 100000;
}

type ActionHandlerFn = (req: BackendInboundRequest) => Promise<BackendOutboundMessage>;

/**
 * Centralized Server-Authoritative Room Manager Service (GoF Facade + Observer + Command Dispatcher).
 *
 * - Coordinates room lifecycle (`CREATE_ROOM`, `JOIN_ROOM`, `CLOSE_ROOM`, `UPDATE_SLOT`, `SWITCH_SLOT`, `LAUNCH_MATCH`).
 * - Runs the 10Hz Server-Authoritative Simulation Loop for all active `'playing'` SECTOR DROP rooms.
 * - Executes discrete player commands (`PLACE_LINE`, `FIRE_ARTILLERY`, `REPAIR_SECTOR`, `USE_EMP`).
 * - Persists rooms & match stats via `IRoomRepository` and pushes events via `IRoomEventObserver`.
 */
export class RoomManagerService {
  private readonly repository: IRoomRepository;
  private readonly config: BackendRuntimeConfig;
  private readonly rooms = new Map<string, SectorRoomState>();
  private readonly roomEngines = new Map<string, ISectorRoomEngine>();
  private readonly closedRooms = new Map<string, { closedAt: number; reason: string }>();
  private readonly observers = new Set<IRoomEventObserver>();
  private readonly actionHandlers = new Map<string, ActionHandlerFn>();
  private tickIntervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(repository?: IRoomRepository, config?: Partial<BackendRuntimeConfig>) {
    this.repository = repository || RoomRepositoryFactory.createFromEnv();
    this.config = {
      tickRateHz: config?.tickRateHz || 10,
      port: config?.port || Number(process.env.PORT || 3000),
      databaseUrl: config?.databaseUrl || process.env.DATABASE_URL,
      mongoUri: config?.mongoUri || process.env.MONGODB_URI,
      serverRegion: config?.serverRegion || process.env.PAASTA_REGION || 'global-edge',
      enableAuthoritativeSimulation: config?.enableAuthoritativeSimulation ?? true,
    };

    this.registerActionHandlers();
    this.startAuthoritativeTickLoop();
    void this.hydrateFromRepository();
  }

  private async hydrateFromRepository(): Promise<void> {
    try {
      const persisted = await this.repository.listRooms(true);
      for (const room of persisted) {
        if (!this.rooms.has(room.code)) {
          this.rooms.set(room.code, room);
        }
      }
    } catch {
      // Ignore startup hydration errors
    }
  }

  public getRepository(): IRoomRepository {
    return this.repository;
  }

  public getConfig(): BackendRuntimeConfig {
    return this.config;
  }

  public getRoom(code: string): SectorRoomState | null {
    const cleanCode = sanitizeRoomCode(code);
    if (!cleanCode) return null;
    return this.rooms.get(cleanCode) || null;
  }

  public isRoomClosed(code: string): { closedAt: number; reason: string } | null {
    const cleanCode = sanitizeRoomCode(code);
    if (!cleanCode) return null;
    this.pruneClosedRooms();
    return this.closedRooms.get(cleanCode) || null;
  }

  private pruneClosedRooms(): void {
    const now = Date.now();
    for (const [code, info] of this.closedRooms.entries()) {
      if (now - info.closedAt > CLOSED_ROOM_RETENTION_MS) {
        this.closedRooms.delete(code);
      }
    }
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `SD${Date.now().toString(36).toUpperCase().slice(-4)}`;
  }

  public markSlotConnected(code: string, slot: PlayerSlotId): void {
    const room = this.getRoom(code);
    if (!room) return;
    const entry = room.slots[slot];
    if (entry && entry.type === 'human') {
      entry.connected = true;
      entry.lastSeenAt = Date.now();
      room.updatedAt = Date.now();
    }
  }

  public markSlotDisconnected(code: string, slot: PlayerSlotId): void {
    const room = this.getRoom(code);
    if (!room) return;
    const entry = room.slots[slot];
    if (entry && entry.type === 'human') {
      entry.connected = false;
      entry.lastSeenAt = Date.now();
      room.updatedAt = Date.now();
      this.notifyObservers(room.code, {
        type: 'PEER_DISCONNECTED',
        ok: true,
        code: room.code,
        slot,
        room: this.decorateRoomMeta(room),
        serverTime: Date.now(),
      });
    }
  }

  /**
   * Authoritatively closes a room, stops its simulation engine, deletes persistence,
   * and broadcasts `ROOM_CLOSED` to all connected clients in that room.
   */
  public async forceCloseRoom(
    code: string,
    reason: string = 'The host closed the room.'
  ): Promise<{ closed: boolean; code: string }> {
    const cleanCode = sanitizeRoomCode(code);
    if (!cleanCode) return { closed: false, code: '' };

    this.roomEngines.delete(cleanCode);
    const removed = this.rooms.delete(cleanCode);
    this.closedRooms.set(cleanCode, {
      closedAt: Date.now(),
      reason,
    });
    await this.repository.deleteRoom(cleanCode).catch(() => {});

    this.notifyObservers(cleanCode, {
      type: 'ROOM_CLOSED',
      ok: true,
      code: cleanCode,
      room: null,
      roomClosed: true,
      reason,
      serverTime: Date.now(),
    });

    return { closed: removed, code: cleanCode };
  }

  public subscribe(observer: IRoomEventObserver): () => void {
    this.observers.add(observer);
    return () => {
      this.observers.delete(observer);
    };
  }

  private notifyObservers(
    roomCode: string,
    event: BackendOutboundMessage,
    excludeSlot?: PlayerSlotId,
    targetSlot?: PlayerSlotId
  ): void {
    const cleanCode = sanitizeRoomCode(roomCode);
    for (const observer of this.observers) {
      try {
        observer.onRoomEvent(cleanCode, event, excludeSlot, targetSlot);
      } catch {
        // Isolate observer transport errors
      }
    }
  }

  public getOrCreateRoomEngine(code: string, room?: SectorRoomState): ISectorRoomEngine {
    const cleanCode = sanitizeRoomCode(code);
    let engine = this.roomEngines.get(cleanCode);
    const targetRoom = room || this.rooms.get(cleanCode);
    if (!engine && targetRoom) {
      engine = new SectorRoomEngine(cleanCode, targetRoom);
      this.roomEngines.set(cleanCode, engine);
    }
    if (!engine) {
      throw new Error(`Cannot create engine for unknown room ${cleanCode}`);
    }
    return engine;
  }

  /**
   * Starts the 10Hz (100ms) Server-Authoritative Simulation Loop.
   */
  public startAuthoritativeTickLoop(): void {
    if (this.tickIntervalHandle || !this.config.enableAuthoritativeSimulation) return;
    const intervalMs = Math.max(50, Math.round(1000 / this.config.tickRateHz));
    const dtSeconds = intervalMs / 1000;

    this.tickIntervalHandle = setInterval(() => {
      this.stepAllPlayingRooms(dtSeconds);
    }, intervalMs);
  }

  public stopAuthoritativeTickLoop(): void {
    if (this.tickIntervalHandle) {
      clearInterval(this.tickIntervalHandle);
      this.tickIntervalHandle = null;
    }
  }

  public dispose(): void {
    this.stopAuthoritativeTickLoop();
    this.repository.close?.();
  }

  /**
   * Advances all active `'playing'` rooms at 10Hz and broadcasts `STATE_DELTA` / `MATCH_ENDED`.
   */
  public stepAllPlayingRooms(dtSeconds: number = 0.1): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (room.status !== 'playing') continue;
      if (now - room.updatedAt > 20 * 60 * 1000) continue;

      const engine = this.getOrCreateRoomEngine(code, room);
      const result = engine.stepTick(dtSeconds);

      this.notifyObservers(code, {
        type: 'STATE_DELTA',
        ok: true,
        code,
        delta: result.delta,
        tick: result.delta.tick,
        serverTime: now,
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      });

      if (result.ended) {
        room.status = 'finished';
        room.updatedAt = now;

        if (result.summary) {
          const top = result.summary.standings[0];
          const winnerSlot =
            result.summary.result === 'draw'
              ? 'draw'
              : ((top?.id as PlayerSlotId | undefined) ?? null);
          void this.repository
            .recordMatchStats({
              matchId: `${code}-${now}`,
              roomCode: code,
              mapId: room.mapId,
              mode: room.mode,
              winnerSlot,
              durationSeconds: result.summary.durationSec,
              totalTicks: result.delta.tick,
              participants: result.summary.standings.map((s) => ({
                slot: s.id as PlayerSlotId,
                name: s.callsign,
                colorHex: s.colorHex,
                type: s.type,
                score: s.score,
              })),
              finishedAt: now,
            })
            .catch(() => {});
        }

        this.notifyObservers(code, {
          type: 'MATCH_ENDED',
          ok: true,
          code,
          room: this.decorateRoomMeta(room),
          delta: result.delta,
          summary: result.summary,
          serverTime: now,
          tickRateHz: this.config.tickRateHz,
          authorityMode: 'server-10hz',
        });

        void this.repository.saveRoom(room).catch(() => {});
      }
    }
  }

  public decorateRoomMeta(room: SectorRoomState): SerializedRoomMeta {
    const slots: Record<PlayerSlotId, SerializedRoomSlot | null> = {
      'slot-1': null,
      'slot-2': null,
      'slot-3': null,
      'slot-4': null,
    };
    let playerCount = 0;
    let humanCount = 0;
    for (const slotId of ALL_PLAYER_SLOTS) {
      const s = room.slots[slotId];
      if (!s) continue;
      playerCount += 1;
      if (s.type === 'human') humanCount += 1;
      const { clientId: _omit, ...safeSlot } = s;
      void _omit;
      slots[slotId] = safeSlot;
    }

    return {
      code: room.code,
      roomName: room.roomName,
      isPrivate: room.isPrivate,
      hostSlot: room.hostSlot,
      status: room.status,
      gameType: sanitizeGameType(room.gameType),
      mode: room.mode,
      mapId: room.mapId,
      worldSeed: room.worldSeed,
      matchDurationSec: sanitizeMatchDurationSec(room.matchDurationSec),
      slots,
      playerCount,
      humanCount,
      maxPlayers: ALL_PLAYER_SLOTS.length,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      authorityMode: 'server-10hz',
      tickRateHz: this.config.tickRateHz,
      serverRegion: this.config.serverRegion,
    };
  }

  public listActiveRooms(lobbyOnly: boolean = true): SerializedRoomMeta[] {
    const now = Date.now();
    for (const [code, r] of this.rooms.entries()) {
      if (now - r.updatedAt > 2 * 60 * 60 * 1000) {
        this.rooms.delete(code);
        this.roomEngines.delete(code);
      }
    }
    return Array.from(this.rooms.values())
      .filter((r) => !lobbyOnly || r.status === 'lobby')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => this.decorateRoomMeta(r));
  }

  private isCallerHost(room: SectorRoomState, req: BackendInboundRequest): boolean {
    const cleanClientId = req.clientId?.trim() || '';
    const matchesClient = Boolean(
      room.hostClientId && cleanClientId && cleanClientId === room.hostClientId
    );
    const matchesSlotFallback = !room.hostClientId && req.slot === room.hostSlot;
    return matchesClient || matchesSlotFallback;
  }

  /**
   * Handles GET state queries (`/api/multiplayer?code=...&slot=...`).
   */
  public async handleQueryState(params: {
    code?: string;
    slot?: PlayerSlotId;
  }): Promise<{ status: number; body: BackendOutboundMessage }> {
    const cleanCode = sanitizeRoomCode(params.code);
    const slot = params.slot;

    if (!cleanCode) {
      return {
        status: 200,
        body: {
          type: 'HELLO',
          ok: true,
          rooms: this.listActiveRooms(true),
          onlineCount: getPresenceService().getOnlineCount(),
          serverTime: Date.now(),
          tickRateHz: this.config.tickRateHz,
          authorityMode: 'server-10hz',
          persistenceProvider: this.repository.providerName,
        },
      };
    }

    const closedInfo = this.isRoomClosed(cleanCode);
    if (closedInfo && !this.rooms.get(cleanCode)) {
      return {
        status: 410,
        body: {
          type: 'ROOM_CLOSED',
          ok: false,
          code: cleanCode,
          room: null,
          roomClosed: true,
          reason: closedInfo.reason,
          error: closedInfo.reason,
          onlineCount: getPresenceService().getOnlineCount(),
          serverTime: Date.now(),
        },
      };
    }

    let room = this.rooms.get(cleanCode) || null;
    if (!room && !closedInfo) {
      const fromRepo = await this.repository.getRoom(cleanCode);
      if (fromRepo) {
        this.rooms.set(cleanCode, fromRepo);
        room = fromRepo;
      }
    }

    if (!room) {
      return {
        status: 404,
        body: {
          type: 'ERROR',
          ok: false,
          code: cleanCode,
          room: null,
          roomClosed: Boolean(closedInfo),
          error: closedInfo ? closedInfo.reason : 'Room not found',
          onlineCount: getPresenceService().getOnlineCount(),
        },
      };
    }

    if (slot && ALL_PLAYER_SLOTS.includes(slot) && room.slots[slot]?.type === 'human') {
      this.markSlotConnected(cleanCode, slot);
    }

    const delta =
      room.status === 'playing' || room.status === 'finished'
        ? this.getOrCreateRoomEngine(cleanCode, room).buildStateDelta()
        : null;

    return {
      status: 200,
      body: {
        type: 'ROOM_UPDATED',
        ok: true,
        room: this.decorateRoomMeta(room),
        rooms: this.listActiveRooms(true),
        delta,
        onlineCount: getPresenceService().getOnlineCount(),
        serverTime: Date.now(),
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
        persistenceProvider: this.repository.providerName,
      },
    };
  }

  /**
   * Dispatches any inbound command/action via the `actionHandlers` map.
   */
  public async dispatchAction(req: BackendInboundRequest): Promise<{
    status: number;
    body: BackendOutboundMessage;
  }> {
    const actionKey = String(req.action || req.type || '').trim().toUpperCase();
    const handler = this.actionHandlers.get(actionKey);
    if (!handler) {
      return {
        status: 400,
        body: {
          type: 'ERROR',
          ok: false,
          error: `Unknown action: ${actionKey}`,
        },
      };
    }

    try {
      const response = await handler(req);
      let status = 200;
      if (response.ok === false) {
        if (response.requiresPassword) {
          status = 403;
        } else if (response.roomClosed) {
          status = 410;
        } else if (response.error?.toLowerCase().includes('only the room host')) {
          status = 403;
        } else if (response.error?.toLowerCase().includes('not found')) {
          status = 404;
        } else {
          status = 400;
        }
      }
      return { status, body: response };
    } catch (err) {
      console.error('[RoomManagerService] Unhandled action error:', err);
      return {
        status: 500,
        body: {
          type: 'ERROR',
          ok: false,
          error: SERVER_DOWN_ERROR_MESSAGE,
        },
      };
    }
  }

  public registerActionHandler(
    action: BackendInboundActionType | string,
    handler: ActionHandlerFn
  ): void {
    this.actionHandlers.set(action.toUpperCase().trim(), handler);
  }

  private registerActionHandlers(): void {
    this.registerActionHandler('HELLO', async () => ({
      type: 'HELLO',
      ok: true,
      rooms: this.listActiveRooms(true),
      onlineCount: getPresenceService().getOnlineCount(),
      serverTime: Date.now(),
      tickRateHz: this.config.tickRateHz,
      authorityMode: 'server-10hz',
      persistenceProvider: this.repository.providerName,
    }));

    this.registerActionHandler('PING', async (req) => ({
      type: 'PONG',
      ok: true,
      clientTime: req.clientTime || Date.now(),
      serverTime: Date.now(),
      tickRateHz: this.config.tickRateHz,
      authorityMode: 'server-10hz',
    }));

    this.registerActionHandler('CREATE_ROOM', async (req) => {
      const isPrivate = Boolean(req.isPrivate);
      const rawPassword = typeof req.password === 'string' ? req.password.trim() : '';
      if (isPrivate) {
        if (rawPassword.length < MIN_ROOM_PASSWORD_LEN || rawPassword.length > MAX_ROOM_PASSWORD_LEN) {
          return {
            type: 'ERROR',
            ok: false,
            error: `Private rooms require a password (${MIN_ROOM_PASSWORD_LEN}–${MAX_ROOM_PASSWORD_LEN} characters).`,
          };
        }
      }

      const code = sanitizeRoomCode(req.code) || this.generateUniqueRoomCode();
      const now = Date.now();
      const passwordHash = isPrivate ? hashRoomPassword(rawPassword) : undefined;
      const hostName =
        String(req.hostName || req.name || GAME_CONFIG.defaults.playerCallsign)
          .trim()
          .slice(0, 14)
          .toUpperCase() || GAME_CONFIG.defaults.playerCallsign;
      const hostColor = normalizeHex(
        req.colorHex || GAME_CONFIG.defaults.playerColorHex,
        FACTION_PALETTE[0].hex
      );

      const room: SectorRoomState = {
        code,
        roomName:
          typeof req.roomName === 'string' && req.roomName.trim()
            ? req.roomName.trim().slice(0, 36)
            : `${hostName}'S SECTOR`,
        isPrivate,
        passwordHash,
        hostSlot: 'slot-1',
        hostClientId: req.clientId?.trim() || undefined,
        status: 'lobby',
        gameType: sanitizeGameType(req.gameType),
        mode: sanitizeMode(req.mode),
        mapId: resolveWorldPreset(req.mapId || GAME_CONFIG.defaults.mapId).id,
        worldSeed: sanitizeSeed(req.worldSeed),
        matchDurationSec: sanitizeMatchDurationSec(req.matchDurationSec),
        slots: {
          'slot-1': {
            slot: 'slot-1',
            type: 'human',
            name: hostName,
            colorHex: hostColor,
            difficulty: 'medium',
            ready: true,
            connected: true,
            lastSeenAt: now,
            clientId: req.clientId?.trim() || undefined,
          },
          'slot-2': null,
          'slot-3': null,
          'slot-4': null,
        },
        createdAt: now,
        updatedAt: now,
      };

      this.rooms.set(code, room);
      this.closedRooms.delete(code);
      this.roomEngines.set(code, new SectorRoomEngine(code, room));
      await this.repository.saveRoom(room);

      return {
        type: 'ROOM_CREATED',
        ok: true,
        code,
        room: this.decorateRoomMeta(room),
        rooms: this.listActiveRooms(true),
        slot: 'slot-1',
        onlineCount: getPresenceService().getOnlineCount(),
        serverTime: now,
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      };
    });

    this.registerActionHandler('JOIN_ROOM', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      let room = cleanCode ? this.rooms.get(cleanCode) || null : null;

      if (!room && cleanCode) {
        const closedInfo = this.isRoomClosed(cleanCode);
        if (closedInfo) {
          return {
            type: 'ROOM_CLOSED',
            ok: false,
            code: cleanCode,
            room: null,
            roomClosed: true,
            reason: closedInfo.reason,
            error: closedInfo.reason,
          };
        }
        const fromRepo = await this.repository.getRoom(cleanCode);
        if (fromRepo) {
          this.rooms.set(cleanCode, fromRepo);
          room = fromRepo;
        }
      }

      if (!cleanCode && !room) {
        const firstPublic = this.listActiveRooms(true).find((r) => !r.isPrivate && r.playerCount < r.maxPlayers);
        if (firstPublic) {
          room = this.rooms.get(firstPublic.code) || null;
        }
      }

      if (!room) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'Room not found on server',
        };
      }

      const cleanClientId = req.clientId?.trim() || '';
      const existingSlotId = cleanClientId
        ? ALL_PLAYER_SLOTS.find((s) => room!.slots[s]?.clientId === cleanClientId)
        : undefined;

      if (room.isPrivate && !existingSlotId && room.hostClientId !== cleanClientId) {
        const providedPassword = typeof req.password === 'string' ? req.password.trim() : '';
        if (!providedPassword) {
          return {
            type: 'ERROR',
            ok: false,
            requiresPassword: true,
            error: 'This private room requires a password.',
          };
        }
        if (!verifyRoomPassword(providedPassword, room.passwordHash)) {
          return {
            type: 'ERROR',
            ok: false,
            requiresPassword: true,
            error: 'Incorrect room password.',
          };
        }
      }

      const now = Date.now();
      let assignedSlot: PlayerSlotId | undefined = existingSlotId;

      if (assignedSlot) {
        const existingSlot = room.slots[assignedSlot];
        if (existingSlot) {
          existingSlot.connected = true;
          existingSlot.lastSeenAt = now;
        }
      } else {
        if (room.status !== 'lobby') {
          return {
            type: 'ERROR',
            ok: false,
            error: 'Match is already underway in this room.',
          };
        }
        const preferred =
          req.preferredSlot && ALL_PLAYER_SLOTS.includes(req.preferredSlot) && !room.slots[req.preferredSlot]
            ? req.preferredSlot
            : ALL_PLAYER_SLOTS.find((s) => !room!.slots[s]);

        if (!preferred) {
          return {
            type: 'ERROR',
            ok: false,
            error: `Room is full (${ALL_PLAYER_SLOTS.length}/${ALL_PLAYER_SLOTS.length} slots filled).`,
          };
        }

        const slotNum = ALL_PLAYER_SLOTS.indexOf(preferred) + 1;
        const guestName =
          String(req.guestName || req.name || `COMMANDER-${slotNum}`)
            .trim()
            .slice(0, 14)
            .toUpperCase() || `COMMANDER-${slotNum}`;
        const colorHex = pickAvailableColor(room, req.colorHex);

        room.slots[preferred] = {
          slot: preferred,
          type: 'human',
          name: guestName,
          colorHex,
          difficulty: 'medium',
          ready: false,
          connected: true,
          lastSeenAt: now,
          clientId: cleanClientId || undefined,
        };
        assignedSlot = preferred;
      }

      room.lastAssignedSlot = assignedSlot;
      room.updatedAt = now;
      const engine = this.getOrCreateRoomEngine(room.code, room);
      engine.syncRoomConfig(room, false);
      await this.repository.saveRoom(room);

      const meta = this.decorateRoomMeta(room);
      this.notifyObservers(
        room.code,
        {
          type: 'ROOM_UPDATED',
          ok: true,
          code: room.code,
          room: meta,
          onlineCount: getPresenceService().getOnlineCount(),
          serverTime: now,
        },
        assignedSlot
      );

      return {
        type: 'ROOM_JOINED',
        ok: true,
        code: room.code,
        room: meta,
        slot: assignedSlot,
        delta: room.status === 'playing' ? engine.buildStateDelta() : null,
        onlineCount: getPresenceService().getOnlineCount(),
        serverTime: now,
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      };
    });

    this.registerActionHandler('CLOSE_ROOM', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      if (!cleanCode) {
        return { type: 'ERROR', ok: false, error: 'Missing room code' };
      }

      const room = this.rooms.get(cleanCode);
      if (!room) {
        const alreadyClosed = this.isRoomClosed(cleanCode);
        if (alreadyClosed) {
          return {
            type: 'ROOM_CLOSED',
            ok: true,
            code: cleanCode,
            room: null,
            roomClosed: true,
            reason: alreadyClosed.reason,
            rooms: this.listActiveRooms(true),
            onlineCount: getPresenceService().getOnlineCount(),
            serverTime: Date.now(),
          };
        }
        return { type: 'ERROR', ok: false, error: 'Room not found on server' };
      }

      if (!this.isCallerHost(room, req)) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'Only the room host can close this room.',
        };
      }

      const reason =
        typeof req.reason === 'string' && req.reason.trim()
          ? req.reason.trim().slice(0, 120)
          : 'The host closed the room.';
      await this.forceCloseRoom(cleanCode, reason);

      return {
        type: 'ROOM_CLOSED',
        ok: true,
        code: cleanCode,
        room: null,
        roomClosed: true,
        reason,
        rooms: this.listActiveRooms(true),
        onlineCount: getPresenceService().getOnlineCount(),
        serverTime: Date.now(),
      };
    });

    this.registerActionHandler('BIND_SESSION', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      const slot: PlayerSlotId =
        req.slot && ALL_PLAYER_SLOTS.includes(req.slot) ? req.slot : 'slot-1';
      if (!cleanCode) {
        return { type: 'ERROR', ok: false, error: 'Missing room code' };
      }
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { type: 'ERROR', ok: false, error: 'Room not found' };
      }
      this.markSlotConnected(cleanCode, slot);
      const engine = this.getOrCreateRoomEngine(cleanCode, room);

      return {
        type: room.status === 'playing' ? 'STATE_DELTA' : 'ROOM_UPDATED',
        ok: true,
        code: cleanCode,
        room: this.decorateRoomMeta(room),
        slot,
        delta: room.status === 'playing' || room.status === 'finished' ? engine.buildStateDelta() : null,
        serverTime: Date.now(),
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      };
    });

    this.registerActionHandler('SWITCH_SLOT', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      const fromSlot = (req.fromSlot || req.slot || 'slot-1') as PlayerSlotId;
      const toSlot = (req.toSlot || req.targetSlot) as PlayerSlotId;
      const room = this.rooms.get(cleanCode);
      if (!room || !ALL_PLAYER_SLOTS.includes(fromSlot) || !ALL_PLAYER_SLOTS.includes(toSlot)) {
        return { type: 'ERROR', ok: false, error: 'Invalid room or slot selection' };
      }
      if (room.status !== 'lobby') {
        return { type: 'ERROR', ok: false, error: 'Cannot switch slots after match launch' };
      }
      const current = room.slots[fromSlot];
      if (!current || current.type !== 'human') {
        return { type: 'ERROR', ok: false, error: 'Source slot is empty' };
      }
      if (room.slots[toSlot]) {
        return { type: 'ERROR', ok: false, error: 'Target slot is already occupied' };
      }

      room.slots[toSlot] = { ...current, slot: toSlot };
      room.slots[fromSlot] = null;
      if (room.hostSlot === fromSlot) {
        room.hostSlot = toSlot;
      }
      room.updatedAt = Date.now();
      await this.repository.saveRoom(room);

      const meta = this.decorateRoomMeta(room);
      this.notifyObservers(room.code, {
        type: 'ROOM_UPDATED',
        ok: true,
        code: room.code,
        room: meta,
        serverTime: Date.now(),
      });

      return {
        type: 'ROOM_UPDATED',
        ok: true,
        code: room.code,
        room: meta,
        slot: toSlot,
        serverTime: Date.now(),
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      };
    });

    this.registerActionHandler('UPDATE_SLOT', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      const room = cleanCode ? this.rooms.get(cleanCode) : null;
      if (!room) {
        return { type: 'ERROR', ok: false, error: 'Room not found' };
      }

      const isHost = this.isCallerHost(room, req);
      const targetSlot: PlayerSlotId =
        req.targetSlot && ALL_PLAYER_SLOTS.includes(req.targetSlot)
          ? req.targetSlot
          : req.slot && ALL_PLAYER_SLOTS.includes(req.slot)
            ? req.slot
            : room.hostSlot;

      const updatingHostSettings =
        typeof req.isPrivate === 'boolean' ||
        typeof req.password === 'string' ||
        typeof req.roomName === 'string' ||
        typeof req.gameType === 'string' ||
        typeof req.mode === 'string' ||
        typeof req.mapId === 'string' ||
        typeof req.worldSeed === 'number' ||
        typeof req.matchDurationSec === 'number' ||
        req.slotType === 'ai' ||
        req.slotType === 'open';

      if (updatingHostSettings && !isHost) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'Only the room host can update room settings or AI bot slots.',
        };
      }

      // Host privacy / password settings
      if (typeof req.isPrivate === 'boolean') {
        if (req.isPrivate) {
          const rawPassword = typeof req.password === 'string' ? req.password.trim() : '';
          if (rawPassword) {
            if (rawPassword.length < MIN_ROOM_PASSWORD_LEN || rawPassword.length > MAX_ROOM_PASSWORD_LEN) {
              return {
                type: 'ERROR',
                ok: false,
                error: `Private rooms require a password (${MIN_ROOM_PASSWORD_LEN}–${MAX_ROOM_PASSWORD_LEN} characters).`,
              };
            }
            room.passwordHash = hashRoomPassword(rawPassword);
          } else if (!room.passwordHash) {
            return {
              type: 'ERROR',
              ok: false,
              error: `Private rooms require a password (${MIN_ROOM_PASSWORD_LEN}–${MAX_ROOM_PASSWORD_LEN} characters).`,
            };
          }
          room.isPrivate = true;
        } else {
          room.isPrivate = false;
          room.passwordHash = undefined;
        }
      }

      if (typeof req.roomName === 'string' && req.roomName.trim()) {
        room.roomName = req.roomName.trim().slice(0, 36);
      }
      if (req.gameType) room.gameType = sanitizeGameType(req.gameType);
      if (req.mode) room.mode = sanitizeMode(req.mode);
      if (req.mapId) room.mapId = resolveWorldPreset(req.mapId).id;
      if (typeof req.worldSeed === 'number' && Number.isFinite(req.worldSeed)) {
        room.worldSeed = sanitizeSeed(req.worldSeed);
      }
      if (typeof req.matchDurationSec === 'number' && Number.isFinite(req.matchDurationSec)) {
        room.matchDurationSec = sanitizeMatchDurationSec(req.matchDurationSec);
      }

      const now = Date.now();

      // Host adding/removing AI bot slots
      if (req.slotType === 'open') {
        if (room.slots[targetSlot]?.type === 'ai') {
          room.slots[targetSlot] = null;
        }
      } else if (req.slotType === 'ai') {
        const current = room.slots[targetSlot];
        if (!current || current.type === 'ai') {
          const slotIndex = ALL_PLAYER_SLOTS.indexOf(targetSlot);
          const colorHex = current?.colorHex || pickAvailableColor(room, req.colorHex);
          const aiName =
            typeof req.name === 'string' && req.name.trim()
              ? req.name.trim().slice(0, 14).toUpperCase()
              : BOT_CALLSIGNS[slotIndex % BOT_CALLSIGNS.length] || `BOT-${slotIndex + 1}`;
          room.slots[targetSlot] = {
            slot: targetSlot,
            type: 'ai',
            name: aiName,
            colorHex,
            difficulty: sanitizeDifficulty(req.difficulty || current?.difficulty),
            ready: true,
            connected: true,
            lastSeenAt: now,
          };
        }
      } else {
        // Human or existing slot property update (color swap, ready toggle, callsign, difficulty)
        const existing = room.slots[targetSlot];
        if (existing) {
          if (existing.type === 'human' && !isHost && targetSlot !== req.slot) {
            return {
              type: 'ERROR',
              ok: false,
              error: 'Cannot modify another commander slot.',
            };
          }
          if (typeof req.name === 'string' && req.name.trim()) {
            existing.name = req.name.trim().slice(0, 14).toUpperCase();
          }
          if (typeof req.ready === 'boolean' && existing.type === 'human') {
            existing.ready = req.ready;
          }
          if (req.difficulty && existing.type === 'ai') {
            existing.difficulty = sanitizeDifficulty(req.difficulty);
          }
          if (typeof req.colorHex === 'string' && req.colorHex.trim()) {
            const nextHex = normalizeHex(req.colorHex, existing.colorHex);
            const conflictSlot = ALL_PLAYER_SLOTS.find(
              (s) => s !== targetSlot && room.slots[s]?.colorHex?.toUpperCase() === nextHex
            );
            if (conflictSlot && room.slots[conflictSlot]) {
              room.slots[conflictSlot]!.colorHex = existing.colorHex;
            }
            existing.colorHex = nextHex;
          }
        }
      }

      room.updatedAt = now;
      const engine = this.getOrCreateRoomEngine(room.code, room);
      engine.syncRoomConfig(room, false);
      await this.repository.saveRoom(room);

      const meta = this.decorateRoomMeta(room);
      this.notifyObservers(room.code, {
        type: 'ROOM_UPDATED',
        ok: true,
        code: room.code,
        room: meta,
        serverTime: now,
      });

      return {
        type: 'ROOM_UPDATED',
        ok: true,
        code: room.code,
        room: meta,
        serverTime: now,
      };
    });

    this.registerActionHandler('LAUNCH_MATCH', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { type: 'ERROR', ok: false, error: 'Room not found' };
      }
      if (!this.isCallerHost(room, req)) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'Only the room host can launch the match.',
        };
      }

      const activeSlots = ALL_PLAYER_SLOTS.filter((s) => room.slots[s] !== null);
      if (activeSlots.length < 2) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'At least 2 commanders (humans or AI bots) are required to deploy.',
        };
      }

      const unreadyHuman = ALL_PLAYER_SLOTS.find((s) => {
        const slot = room.slots[s];
        return slot && slot.type === 'human' && s !== room.hostSlot && !slot.ready;
      });
      if (unreadyHuman) {
        return {
          type: 'ERROR',
          ok: false,
          error: 'Waiting for all connected commanders to mark Ready.',
        };
      }

      if (req.gameType) room.gameType = sanitizeGameType(req.gameType);
      if (req.mode) room.mode = sanitizeMode(req.mode);
      if (req.mapId) room.mapId = resolveWorldPreset(req.mapId).id;
      if (typeof req.matchDurationSec === 'number' && Number.isFinite(req.matchDurationSec)) {
        room.matchDurationSec = sanitizeMatchDurationSec(req.matchDurationSec);
      }
      // Always roll a fresh random world seed on every MP deploy (ignoring stale client seeds)
      room.worldSeed = generateFreshSeed(room.worldSeed);

      room.status = 'playing';
      room.updatedAt = Date.now();

      const engine = this.getOrCreateRoomEngine(room.code, room);
      engine.syncRoomConfig(room, true);
      const delta = engine.buildStateDelta();
      await this.repository.saveRoom(room);

      const meta = this.decorateRoomMeta(room);
      const launchMsg: BackendOutboundMessage = {
        type: 'MATCH_LAUNCHED',
        ok: true,
        code: room.code,
        room: meta,
        delta,
        tick: delta.tick,
        serverTime: Date.now(),
        tickRateHz: this.config.tickRateHz,
        authorityMode: 'server-10hz',
      };

      this.notifyObservers(room.code, launchMsg);
      return launchMsg;
    });

    this.registerActionHandler('SEND_COMMAND', async (req) => {
      const packet: SectorCommandPacket | undefined = req.command;
      if (!packet || !packet.roomCode) {
        return { type: 'ERROR', ok: false, error: 'Missing command payload' };
      }

      const cleanCode = sanitizeRoomCode(packet.roomCode);
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { type: 'ERROR', ok: false, error: 'Room not found' };
      }

      const now = Date.now();
      room.updatedAt = now;
      const engine = this.getOrCreateRoomEngine(cleanCode, room);
      const result = engine.applyCommand({
        ...packet,
        roomCode: cleanCode,
        senderSlot: req.slot || packet.senderSlot,
      });

      return {
        type: 'COMMAND_ACK',
        ok: result.accepted,
        code: cleanCode,
        commandId: packet.id,
        tick: engine.getTick(),
        error: result.error,
        serverTime: now,
        authorityMode: 'server-10hz',
      };
    });

    this.registerActionHandler('PLAYER_LEFT_MATCH', async (req) => {
      const cleanCode = sanitizeRoomCode(req.code);
      const slot = req.slot;
      if (cleanCode && slot) {
        const room = this.rooms.get(cleanCode);
        if (room) {
          if (room.status === 'lobby') {
            if (slot === room.hostSlot || this.isCallerHost(room, req)) {
              await this.forceCloseRoom(cleanCode, 'The host left the lobby.');
            } else if (room.slots[slot]?.type === 'human') {
              room.slots[slot] = null;
              room.updatedAt = Date.now();
              await this.repository.saveRoom(room);
              this.notifyObservers(cleanCode, {
                type: 'ROOM_UPDATED',
                ok: true,
                code: cleanCode,
                room: this.decorateRoomMeta(room),
                serverTime: Date.now(),
              });
            }
          } else {
            this.markSlotDisconnected(cleanCode, slot);
            const engine = this.getOrCreateRoomEngine(cleanCode, room);
            engine.forfeitSlot(slot);
            await this.repository.saveRoom(room);
          }
        }
      }

      return {
        type: 'PEER_DISCONNECTED',
        ok: true,
        code: cleanCode || undefined,
        slot,
        serverTime: Date.now(),
      };
    });
  }
}

declare global {
  var __SECTOR_BACKEND_ROOM_MANAGER__: RoomManagerService | undefined;
}

export function getRoomManagerService(): RoomManagerService {
  if (!globalThis.__SECTOR_BACKEND_ROOM_MANAGER__) {
    globalThis.__SECTOR_BACKEND_ROOM_MANAGER__ = new RoomManagerService();
  }
  return globalThis.__SECTOR_BACKEND_ROOM_MANAGER__;
}
