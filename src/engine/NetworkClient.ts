import {
  MULTIPLAYER_API_PATH,
  PRESENCE_API_PATH,
  resolveApiUrl,
  resolveBackendEndpoints,
  SERVER_DOWN_ERROR_MESSAGE,
} from '@/backend/clientConfig';
import type {
  BackendOutboundMessage,
  PlayerSlotId,
  SectorAccuracyTier,
  SectorCommandPacket,
  SectorRoomStatus,
  SectorStateDelta,
  SerializedRoomMeta,
} from '@/backend/types';
import type { AircraftId } from '@/src/config/aircraft';
import type { BuildableStructureId } from '@/src/config/buildings';
import type { MatchDurationSec } from '@/src/config/economyConfig';
import type { DifficultyId, GameModeId } from '@/src/config/gameConfig';
import type { NavalUnitId } from '@/src/config/navalUnits';
import type { GroundUnitId } from '@/src/config/units';
import type { MatchSummary } from './types';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

export interface NetworkSnapshot {
  connectionStatus: ConnectionStatus;
  pingMs: number | null;
  onlineCount: number;
  clientId: string;
  rooms: SerializedRoomMeta[];
  activeRoom: SerializedRoomMeta | null;
  localSlot: PlayerSlotId | null;
  lastDelta: SectorStateDelta | null;
  lastMatchSummary: MatchSummary | null;
  lastError: string | null;
  roomClosedReason: string | null;
  busy: boolean;
}

export type NetworkGameEvent =
  | { type: 'MATCH_LAUNCHED'; room: SerializedRoomMeta; delta: SectorStateDelta | null }
  | { type: 'STATE_DELTA'; delta: SectorStateDelta }
  | { type: 'MATCH_ENDED'; summary?: MatchSummary; delta?: SectorStateDelta | null }
  | { type: 'ROOM_CLOSED'; reason: string };

const CLIENT_ID_STORAGE_KEY = 'sector_drop_client_id_v1';
const ACTIVE_MP_SESSION_KEY = 'sector_drop_active_mp_session_v1';

const SERVER_SNAPSHOT: NetworkSnapshot = {
  connectionStatus: 'disconnected',
  pingMs: null,
  onlineCount: 0,
  clientId: 'ssr',
  rooms: [],
  activeRoom: null,
  localSlot: null,
  lastDelta: null,
  lastMatchSummary: null,
  lastError: null,
  roomClosedReason: null,
  busy: false,
};

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sd-${crypto.randomUUID()}`;
  }
  return `sd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * External pure-TypeScript Multiplayer Network Client (outside React state).
 *
 * - Manages WebSocket lifecycle (`/ws/sector`), ping telemetry, and reconnection.
 * - Coordinates lobby room lifecycle (`/api/multiplayer`) and real-time `SEND_COMMAND` packets.
 * - Dispatches authoritative `STATE_DELTA`, `MATCH_LAUNCHED`, `MATCH_ENDED`, and `ROOM_CLOSED` events.
 */
export class NetworkClient {
  private snapshot: NetworkSnapshot = SERVER_SNAPSHOT;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(evt: NetworkGameEvent) => void>();
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private shouldStayConnected = false;
  private clientIdLoaded = false;
  private lastPingSentMs = 0;
  private commandSeq = 1;

  private ensureClientId(): string {
    if (this.clientIdLoaded && this.snapshot.clientId !== 'ssr') {
      return this.snapshot.clientId;
    }
    if (typeof window === 'undefined') {
      return 'ssr';
    }
    this.clientIdLoaded = true;
    let id = '';
    try {
      id = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY)?.trim() || '';
      if (!id) {
        id = generateClientId();
        window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, id);
      }
    } catch {
      id = generateClientId();
    }
    this.snapshot = { ...this.snapshot, clientId: id };
    return id;
  }

  private persistActiveSession(roomCode: string | null, slot: PlayerSlotId | null): void {
    if (typeof window === 'undefined') return;
    try {
      if (roomCode && slot) {
        window.sessionStorage.setItem(
          ACTIVE_MP_SESSION_KEY,
          JSON.stringify({ code: roomCode, slot })
        );
      } else {
        window.sessionStorage.removeItem(ACTIVE_MP_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private loadPersistedSession(): { code: string; slot: PlayerSlotId } | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem(ACTIVE_MP_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { code?: string; slot?: PlayerSlotId };
      if (parsed.code && parsed.slot) {
        return { code: parsed.code, slot: parsed.slot };
      }
    } catch {
      // Ignore storage errors
    }
    return null;
  }

  private emitSnapshot(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private emitEvent(event: NetworkGameEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
  }

  private updateSnapshot(patch: Partial<NetworkSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.emitSnapshot();
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): NetworkSnapshot => this.snapshot;

  public getServerSnapshot = (): NetworkSnapshot => SERVER_SNAPSHOT;

  public hydrate(): void {
    const prev = this.snapshot.clientId;
    const next = this.ensureClientId();
    if (next !== prev) {
      this.emitSnapshot();
    }
  }

  public subscribeEvents(listener: (evt: NetworkGameEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public clearError(): void {
    if (this.snapshot.lastError || this.snapshot.roomClosedReason) {
      this.updateSnapshot({ lastError: null, roomClosedReason: null });
    }
  }

  public connect(): void {
    if (typeof window === 'undefined') return;
    this.ensureClientId();
    this.shouldStayConnected = true;

    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const { wsUrl } = resolveBackendEndpoints();
    if (!wsUrl) return;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.updateSnapshot({ connectionStatus: 'connecting' });

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempt = 0;
        this.updateSnapshot({ connectionStatus: 'connected', lastError: null });
        this.startPingLoop();

        const clientId = this.ensureClientId();
        if (this.snapshot.activeRoom && this.snapshot.localSlot) {
          this.sendWsFrame({
            action: 'BIND_SESSION',
            code: this.snapshot.activeRoom.code,
            slot: this.snapshot.localSlot,
            clientId,
          });
        } else {
          this.sendWsFrame({
            action: 'HELLO',
            clientId,
          });
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(String(event.data)) as BackendOutboundMessage;
          this.handleServerMessage(msg);
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.stopPingLoop();
        this.updateSnapshot({ connectionStatus: 'disconnected', pingMs: null });
        if (this.shouldStayConnected) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // Error leads cleanly into close + reconnect backoff
      };
    } catch {
      this.updateSnapshot({ connectionStatus: 'disconnected', pingMs: null });
      if (this.shouldStayConnected) {
        this.scheduleReconnect();
      }
    }
  }

  public disconnect(): void {
    this.shouldStayConnected = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPingLoop();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close();
      } catch {
        // Ignore close errors
      }
    }
    this.updateSnapshot({ connectionStatus: 'disconnected', pingMs: null });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || typeof window === 'undefined') return;
    const delayMs = Math.min(5000, 900 * Math.pow(1.6, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldStayConnected) {
        this.connect();
      }
    }, delayMs);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    const sendPing = () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this.lastPingSentMs = performance.now();
      this.sendWsFrame({
        action: 'PING',
        clientTime: Date.now(),
        clientId: this.ensureClientId(),
      });
    };
    sendPing();
    this.pingTimer = setInterval(sendPing, 5000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendWsFrame(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  private handleServerMessage(msg: BackendOutboundMessage): void {
    if (msg.type === 'PONG') {
      if (this.lastPingSentMs > 0) {
        const rtt = Math.max(1, Math.round(performance.now() - this.lastPingSentMs));
        this.updateSnapshot({ pingMs: rtt });
      }
      return;
    }

    if (msg.type === 'PRESENCE_UPDATE') {
      if (typeof msg.onlineCount === 'number') {
        this.updateSnapshot({ onlineCount: msg.onlineCount });
      }
      return;
    }

    if (msg.type === 'HELLO') {
      this.updateSnapshot({
        rooms: Array.isArray(msg.rooms) ? msg.rooms : this.snapshot.rooms,
        onlineCount:
          typeof msg.onlineCount === 'number' ? msg.onlineCount : this.snapshot.onlineCount,
      });
      return;
    }

    if (msg.type === 'ROOM_UPDATED' || msg.type === 'ROOM_CREATED' || msg.type === 'ROOM_JOINED') {
      const nextRooms = Array.isArray(msg.rooms) ? msg.rooms : this.snapshot.rooms;
      const patch: Partial<NetworkSnapshot> = {
        rooms: nextRooms,
        onlineCount:
          typeof msg.onlineCount === 'number' ? msg.onlineCount : this.snapshot.onlineCount,
      };
      if (msg.room) {
        patch.activeRoom = msg.room;
      }
      if (msg.slot) {
        patch.localSlot = msg.slot;
      }
      if (msg.delta) {
        patch.lastDelta = msg.delta;
      }
      this.updateSnapshot(patch);
      return;
    }

    if (msg.type === 'MATCH_LAUNCHED') {
      if (msg.room && this.snapshot.localSlot) {
        this.persistActiveSession(msg.room.code, this.snapshot.localSlot);
      }
      this.updateSnapshot({
        activeRoom: msg.room ?? this.snapshot.activeRoom,
        lastDelta: msg.delta ?? this.snapshot.lastDelta,
        lastMatchSummary: null,
        roomClosedReason: null,
      });
      if (msg.room) {
        this.emitEvent({
          type: 'MATCH_LAUNCHED',
          room: msg.room,
          delta: msg.delta ?? null,
        });
      }
      return;
    }

    if (msg.type === 'STATE_DELTA' && msg.delta) {
      this.updateSnapshot({
        lastDelta: msg.delta,
      });
      this.emitEvent({
        type: 'STATE_DELTA',
        delta: msg.delta,
      });
      return;
    }

    if (msg.type === 'MATCH_ENDED') {
      this.updateSnapshot({
        activeRoom: msg.room ?? this.snapshot.activeRoom,
        lastDelta: msg.delta ?? this.snapshot.lastDelta,
        lastMatchSummary: msg.summary ?? this.snapshot.lastMatchSummary,
      });
      this.emitEvent({
        type: 'MATCH_ENDED',
        summary: msg.summary,
        delta: msg.delta ?? null,
      });
      return;
    }

    if (msg.type === 'ROOM_CLOSED') {
      const reason = msg.reason || 'Room closed by host.';
      this.persistActiveSession(null, null);
      this.updateSnapshot({
        activeRoom: null,
        localSlot: null,
        lastDelta: null,
        rooms: Array.isArray(msg.rooms) ? msg.rooms : this.snapshot.rooms,
        roomClosedReason: reason,
      });
      this.emitEvent({
        type: 'ROOM_CLOSED',
        reason,
      });
      return;
    }

    if (msg.type === 'ERROR' && msg.error) {
      this.updateSnapshot({ lastError: msg.error });
    }
  }

  private async postAction(payload: Record<string, unknown>): Promise<BackendOutboundMessage> {
    const clientId = this.ensureClientId();
    const res = await fetch(resolveApiUrl(MULTIPLAYER_API_PATH), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, clientId }),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as BackendOutboundMessage | null;
    if (!data) {
      throw new Error(SERVER_DOWN_ERROR_MESSAGE);
    }
    return data;
  }

  public async refreshRooms(): Promise<void> {
    this.ensureClientId();
    try {
      const res = await fetch(resolveApiUrl(MULTIPLAYER_API_PATH), {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as BackendOutboundMessage | null;
      if (data && data.ok !== false) {
        this.updateSnapshot({
          rooms: Array.isArray(data.rooms) ? data.rooms : [],
          onlineCount:
            typeof data.onlineCount === 'number' ? data.onlineCount : this.snapshot.onlineCount,
        });
      }
    } catch {
      // Ignore transient refresh failure
    }
  }

  public async pingPresence(username?: string): Promise<void> {
    const clientId = this.ensureClientId();
    try {
      const res = await fetch(resolveApiUrl(PRESENCE_API_PATH), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, action: 'heartbeat', username }),
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as { onlineCount?: number } | null;
      if (typeof data?.onlineCount === 'number') {
        this.updateSnapshot({ onlineCount: data.onlineCount });
      }
    } catch {
      // Ignore transient presence error
    }
  }

  public async restoreActiveRoomIfNeeded(): Promise<{
    room: SerializedRoomMeta;
    slot: PlayerSlotId;
    delta: SectorStateDelta | null;
  } | null> {
    if (this.snapshot.activeRoom && this.snapshot.localSlot) {
      this.connect();
      this.sendWsFrame({
        action: 'BIND_SESSION',
        code: this.snapshot.activeRoom.code,
        slot: this.snapshot.localSlot,
        clientId: this.ensureClientId(),
      });
      return {
        room: this.snapshot.activeRoom,
        slot: this.snapshot.localSlot,
        delta: this.snapshot.lastDelta,
      };
    }

    const stored = this.loadPersistedSession();
    if (!stored) return null;

    try {
      const query = `?code=${encodeURIComponent(stored.code)}&slot=${encodeURIComponent(stored.slot)}`;
      const res = await fetch(`${resolveApiUrl(MULTIPLAYER_API_PATH)}${query}`, {
        method: 'GET',
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as BackendOutboundMessage | null;
      if (!data || data.ok === false || !data.room) {
        this.persistActiveSession(null, null);
        return null;
      }
      this.updateSnapshot({
        activeRoom: data.room,
        localSlot: stored.slot,
        lastDelta: data.delta ?? null,
      });
      this.connect();
      this.sendWsFrame({
        action: 'BIND_SESSION',
        code: data.room.code,
        slot: stored.slot,
        clientId: this.ensureClientId(),
      });
      return {
        room: data.room,
        slot: stored.slot,
        delta: data.delta ?? null,
      };
    } catch {
      return null;
    }
  }

  public async createRoom(params: {
    hostName: string;
    colorHex: string;
    roomName: string;
    isPrivate: boolean;
    password?: string;
    gameType?: 'sector_drop' | 'hell_command';
    mode: GameModeId;
    mapId: string;
    worldSeed: number;
    matchDurationSec?: MatchDurationSec;
  }): Promise<{ ok: boolean; error?: string }> {
    this.updateSnapshot({ busy: true, lastError: null, roomClosedReason: null });
    try {
      const res = await this.postAction({
        action: 'CREATE_ROOM',
        ...params,
      });
      if (res.ok === false || !res.room || !res.slot) {
        const error = res.error || 'Could not create room.';
        this.updateSnapshot({ busy: false, lastError: error });
        return { ok: false, error };
      }

      this.persistActiveSession(res.room.code, res.slot);
      this.updateSnapshot({
        busy: false,
        activeRoom: res.room,
        localSlot: res.slot,
        rooms: Array.isArray(res.rooms) ? res.rooms : this.snapshot.rooms,
        lastDelta: null,
        lastMatchSummary: null,
        lastError: null,
      });
      this.connect();
      this.sendWsFrame({
        action: 'BIND_SESSION',
        code: res.room.code,
        slot: res.slot,
        clientId: this.ensureClientId(),
      });
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : SERVER_DOWN_ERROR_MESSAGE;
      this.updateSnapshot({ busy: false, lastError: error });
      return { ok: false, error };
    }
  }

  public async joinRoom(params: {
    code: string;
    guestName: string;
    colorHex: string;
    password?: string;
  }): Promise<{ ok: boolean; requiresPassword?: boolean; error?: string }> {
    this.updateSnapshot({ busy: true, lastError: null, roomClosedReason: null });
    try {
      const res = await this.postAction({
        action: 'JOIN_ROOM',
        ...params,
      });
      if (res.ok === false || !res.room || !res.slot) {
        const error = res.error || 'Could not join room.';
        this.updateSnapshot({ busy: false, lastError: error });
        return { ok: false, requiresPassword: res.requiresPassword, error };
      }

      this.persistActiveSession(res.room.code, res.slot);
      this.updateSnapshot({
        busy: false,
        activeRoom: res.room,
        localSlot: res.slot,
        lastDelta: res.delta ?? null,
        lastError: null,
      });
      this.connect();
      this.sendWsFrame({
        action: 'BIND_SESSION',
        code: res.room.code,
        slot: res.slot,
        clientId: this.ensureClientId(),
      });
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : SERVER_DOWN_ERROR_MESSAGE;
      this.updateSnapshot({ busy: false, lastError: error });
      return { ok: false, error };
    }
  }

  public async updateSlot(patch: {
    targetSlot?: PlayerSlotId;
    slotType?: 'ai' | 'open';
    name?: string;
    colorHex?: string;
    ready?: boolean;
    difficulty?: DifficultyId;
    gameType?: 'sector_drop' | 'hell_command';
    mode?: GameModeId;
    mapId?: string;
    worldSeed?: number;
    matchDurationSec?: MatchDurationSec;
    roomName?: string;
    isPrivate?: boolean;
    password?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const room = this.snapshot.activeRoom;
    const slot = this.snapshot.localSlot;
    if (!room || !slot) return { ok: false, error: 'Not in a room.' };

    this.updateSnapshot({ lastError: null });
    try {
      const res = await this.postAction({
        action: 'UPDATE_SLOT',
        code: room.code,
        slot,
        ...patch,
      });
      if (res.ok === false) {
        const error = res.error || 'Failed to update room slot.';
        this.updateSnapshot({ lastError: error });
        return { ok: false, error };
      }
      if (res.room) {
        this.updateSnapshot({ activeRoom: res.room });
      }
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : SERVER_DOWN_ERROR_MESSAGE;
      this.updateSnapshot({ lastError: error });
      return { ok: false, error };
    }
  }

  public async launchMatch(): Promise<{ ok: boolean; error?: string }> {
    const room = this.snapshot.activeRoom;
    const slot = this.snapshot.localSlot;
    if (!room || !slot) return { ok: false, error: 'Not in a room.' };

    this.updateSnapshot({ busy: true, lastError: null });
    try {
      const res = await this.postAction({
        action: 'LAUNCH_MATCH',
        code: room.code,
        slot,
        gameType: room.gameType,
        mode: room.mode,
        mapId: room.mapId,
        matchDurationSec: room.matchDurationSec,
      });
      if (res.ok === false) {
        const error = res.error || 'Could not launch match.';
        this.updateSnapshot({ busy: false, lastError: error });
        return { ok: false, error };
      }
      if (res.room) {
        this.updateSnapshot({
          busy: false,
          activeRoom: res.room,
          lastDelta: res.delta ?? null,
        });
      } else {
        this.updateSnapshot({ busy: false });
      }
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : SERVER_DOWN_ERROR_MESSAGE;
      this.updateSnapshot({ busy: false, lastError: error });
      return { ok: false, error };
    }
  }

  public async closeRoom(): Promise<void> {
    const room = this.snapshot.activeRoom;
    const slot = this.snapshot.localSlot;
    if (!room || !slot) return;

    try {
      await this.postAction({
        action: 'CLOSE_ROOM',
        code: room.code,
        slot,
      });
    } catch {
      // Ignore errors
    } finally {
      this.persistActiveSession(null, null);
      this.updateSnapshot({
        activeRoom: null,
        localSlot: null,
        lastDelta: null,
      });
      void this.refreshRooms();
    }
  }

  public async leaveRoom(): Promise<void> {
    const room = this.snapshot.activeRoom;
    const slot = this.snapshot.localSlot;
    this.persistActiveSession(null, null);
    this.updateSnapshot({
      activeRoom: null,
      localSlot: null,
      lastDelta: null,
      lastMatchSummary: null,
    });
    if (!room || !slot) return;

    try {
      await this.postAction({
        action: 'PLAYER_LEFT_MATCH',
        code: room.code,
        slot,
      });
    } catch {
      // Ignore errors
    } finally {
      void this.refreshRooms();
    }
  }

  private sendMatchCommand(command: Omit<SectorCommandPacket, 'id' | 'roomCode' | 'senderSlot' | 'timestamp'>): boolean {
    const room = this.snapshot.activeRoom;
    const slot = this.snapshot.localSlot;
    if (!room || !slot) return false;

    const packet: SectorCommandPacket = {
      ...command,
      id: `cmd-${this.commandSeq++}-${Date.now().toString(36)}`,
      roomCode: room.code,
      senderSlot: slot,
      timestamp: Date.now(),
    } as SectorCommandPacket;

    const sent = this.sendWsFrame({
      type: 'SEND_COMMAND',
      action: 'SEND_COMMAND',
      code: room.code,
      slot,
      clientId: this.ensureClientId(),
      command: packet,
    });
    if (!sent) {
      void this.postAction({
        action: 'SEND_COMMAND',
        code: room.code,
        slot,
        command: packet,
      }).catch(() => {});
    }
    return true;
  }

  public sendPlaceLine(
    subSectorId: string,
    segmentId: number,
    accuracyTier: SectorAccuracyTier,
    accuracyPct: number
  ): boolean {
    return this.sendMatchCommand({
      type: 'PLACE_LINE',
      payload: {
        subSectorId,
        segmentId,
        accuracyTier,
        accuracyPct,
      },
    });
  }

  public sendFireArtillery(targetSubSectorId: string, targetX: number, targetY: number): boolean {
    return this.sendMatchCommand({
      type: 'FIRE_ARTILLERY',
      payload: {
        targetSubSectorId,
        targetX,
        targetY,
      },
    });
  }

  public sendRepairSector(subSectorId: string): boolean {
    return this.sendMatchCommand({
      type: 'REPAIR_SECTOR',
      payload: {
        subSectorId,
      },
    });
  }

  public sendUseEmp(targetFactionId?: string): boolean {
    return this.sendMatchCommand({
      type: 'USE_EMP',
      payload: targetFactionId ? { targetFactionId } : {},
    });
  }

  public sendBuildStructure(structureType: BuildableStructureId, x: number, y: number): boolean {
    return this.sendMatchCommand({
      type: 'BUILD_STRUCTURE',
      payload: { structureType, x, y },
    });
  }

  public sendProduceUnit(
    unitDomain: 'air' | 'ground' | 'naval',
    unitId: AircraftId | GroundUnitId | NavalUnitId,
    targetSubSectorId?: string,
  ): boolean {
    return this.sendMatchCommand({
      type: 'PRODUCE_UNIT',
      payload: targetSubSectorId
        ? { unitDomain, unitId, targetSubSectorId }
        : { unitDomain, unitId },
    });
  }

  public sendCommandUnit(params: {
    unitKind: 'ground' | 'naval';
    unitId: string;
    targetX: number;
    targetY: number;
    targetEntityId?: string;
    targetKind?: 'point' | 'ship' | 'subSector' | 'beach' | 'squad' | 'structure' | 'airport';
  }): boolean {
    return this.sendMatchCommand({
      type: 'COMMAND_UNIT',
      payload: params,
    });
  }

  public getRoomStatus(): SectorRoomStatus | null {
    return this.snapshot.activeRoom?.status ?? null;
  }
}

export const networkClient = new NetworkClient();
