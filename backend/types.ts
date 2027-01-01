import type { BuildableStructureId } from '@/src/config/buildings';
import type { MatchDurationSec } from '@/src/config/economyConfig';
import type { DifficultyId, GameModeId } from '@/src/config/gameConfig';
import type { NavalUnitId } from '@/src/config/navalUnits';
import type { GroundUnitId } from '@/src/config/units';
import type { AircraftId } from '@/src/config/aircraft';
import type { FactionState, MatchSummary } from '@/src/engine/types';

export type PlayerSlotId = 'slot-1' | 'slot-2' | 'slot-3' | 'slot-4';

export const ALL_PLAYER_SLOTS: readonly PlayerSlotId[] = [
  'slot-1',
  'slot-2',
  'slot-3',
  'slot-4',
] as const;

export type SectorRoomStatus = 'lobby' | 'playing' | 'finished';
export type MultiplayerGameType = 'sector_drop' | 'hell_command';
export type SectorAccuracyTier = 'PERFECT' | 'GOOD' | 'MISS';
export type SectorCommandType =
  | 'PLACE_LINE'
  | 'FIRE_ARTILLERY'
  | 'REPAIR_SECTOR'
  | 'USE_EMP'
  | 'BUILD_STRUCTURE'
  | 'PRODUCE_UNIT'
  | 'COMMAND_UNIT';

export interface DetectedNetworkInterface {
  label: string;
  address: string;
  url: string;
}

export interface RoomSlotInfo {
  slot: PlayerSlotId;
  type: 'human' | 'ai';
  name: string;
  colorHex: string;
  difficulty: DifficultyId;
  ready: boolean;
  connected: boolean;
  lastSeenAt: number;
  clientId?: string;
}

export type SerializedRoomSlot = Omit<RoomSlotInfo, 'clientId'>;

export interface SectorRoomState {
  code: string;
  roomName: string;
  isPrivate: boolean;
  passwordHash?: string;
  hostSlot: PlayerSlotId;
  hostClientId?: string;
  status: SectorRoomStatus;
  gameType?: MultiplayerGameType;
  mode: GameModeId;
  mapId: string;
  worldSeed: number;
  matchDurationSec: MatchDurationSec;
  slots: Record<PlayerSlotId, RoomSlotInfo | null>;
  lastAssignedSlot?: PlayerSlotId;
  createdAt: number;
  updatedAt: number;
}

export interface SerializedRoomMeta {
  code: string;
  roomName: string;
  isPrivate: boolean;
  hostSlot: PlayerSlotId;
  status: SectorRoomStatus;
  gameType?: MultiplayerGameType;
  mode: GameModeId;
  mapId: string;
  worldSeed: number;
  matchDurationSec: MatchDurationSec;
  slots: Record<PlayerSlotId, SerializedRoomSlot | null>;
  playerCount: number;
  humanCount: number;
  maxPlayers: number;
  createdAt: number;
  updatedAt: number;
  authorityMode: 'server-10hz';
  tickRateHz: number;
  serverRegion?: string;
}

export interface PlaceLinePayload {
  subSectorId: string;
  segmentId: number | string;
  accuracyTier: SectorAccuracyTier;
  accuracyPct?: number;
}

export interface FireArtilleryPayload {
  targetX: number;
  targetY: number;
  targetSubSectorId: string;
}

export interface RepairSectorPayload {
  subSectorId: string;
}

export interface UseEmpPayload {
  targetFactionId?: string;
}

export interface BuildStructurePayload {
  structureType: BuildableStructureId;
  x: number;
  y: number;
}

export interface ProduceUnitPayload {
  unitDomain: 'air' | 'ground' | 'naval';
  unitId: AircraftId | GroundUnitId | NavalUnitId;
  targetSubSectorId?: string;
}

export interface CommandUnitPayload {
  unitKind: 'ground' | 'naval';
  unitId: string;
  targetX: number;
  targetY: number;
  targetEntityId?: string;
  targetKind?: 'point' | 'ship' | 'subSector' | 'beach' | 'squad' | 'structure' | 'airport';
}

export interface SectorCommandPacket {
  id: string;
  roomCode: string;
  senderSlot: PlayerSlotId;
  type: SectorCommandType;
  payload:
    | PlaceLinePayload
    | FireArtilleryPayload
    | RepairSectorPayload
    | UseEmpPayload
    | BuildStructurePayload
    | ProduceUnitPayload
    | CommandUnitPayload
    | Record<string, unknown>;
  timestamp: number;
}

export interface SectorSubSectorDelta {
  id: string;
  ownerId: string | null;
  hp: number;
  maxHp: number;
  armor: number;
  shieldCharges: number;
  placedByFaction: Record<
    string,
    Record<
      number,
      {
        lineIndex: number;
        accuracyPct: number;
        tier: 'perfect' | 'good' | 'miss';
        placedAtSec: number;
      }
    >
  >;
}

export interface SectorArtilleryShellDelta {
  id: string;
  attackerId: string;
  colorHex: string;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  targetSubSectorId: string;
  rawDamage: number;
  armorPiercing: number;
  progress: number;
  durationSec: number;
  arcHeightPx: number;
}

export interface SectorBotDelta {
  factionId: string;
  cursorX: number;
  cursorY: number;
  state: 'thinking' | 'moving' | 'locking' | 'jammed';
  stunTimerSec: number;
}

export interface SectorStructureDelta {
  id: string;
  type: BuildableStructureId;
  chunkIndex: number;
  subSectorId: string;
  ownerId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  armor: number;
  turretAngle?: number;
}

export interface SectorGroundUnitDelta {
  id: string;
  unitId: GroundUnitId;
  ownerId: string;
  colorHex: string;
  homeBarracksId: string;
  landmassId: string;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  state: 'IDLE' | 'MOVING' | 'ATTACKING' | 'BOARDING' | 'EMBARKED';
  embarkedShipId: string | null;
}

export interface SectorNavalUnitDelta {
  id: string;
  unitId: NavalUnitId;
  ownerId: string;
  colorHex: string;
  homeYardId: string;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  state: 'IDLE' | 'MOVING' | 'ENGAGING' | 'UNLOADING';
  embarkedSquadIds: string[];
}

export interface SectorAirUnitDelta {
  id: string;
  aircraftId: AircraftId;
  ownerId: string;
  colorHex: string;
  homeAirportId: string;
  padIndex: number;
  state: 'LAUNCHING' | 'MISSION' | 'RTB' | 'LANDING' | 'REFUELING' | 'CRASHING';
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  fuel: number;
  maxFuel: number;
  ammo: number;
  maxAmmo: number;
  homeCarrierId?: string | null;
}

export interface SectorAaTracerDelta {
  id: string;
  ownerId: string;
  colorHex: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SectorStateDelta {
  tick: number;
  elapsedSec: number;
  remainingSec: number;
  matchDurationSec?: MatchDurationSec;
  phase: SectorRoomStatus;
  factions: FactionState[];
  requisitionByFaction: Record<string, number>;
  subSectors: SectorSubSectorDelta[];
  artilleryShells: SectorArtilleryShellDelta[];
  structures?: SectorStructureDelta[];
  groundUnits?: SectorGroundUnitDelta[];
  navalUnits?: SectorNavalUnitDelta[];
  airUnits?: SectorAirUnitDelta[];
  aaTracers?: SectorAaTracerDelta[];
  bots: SectorBotDelta[];
  empRemainingSec: number;
  lastEventText: string | null;
  summary?: MatchSummary;
}

export interface MatchStatsRecord {
  matchId: string;
  roomCode: string;
  mapId: string;
  mode: GameModeId;
  winnerSlot: PlayerSlotId | 'draw' | null;
  durationSeconds: number;
  totalTicks: number;
  participants: Array<{
    slot: PlayerSlotId;
    name: string;
    colorHex: string;
    type: 'human' | 'ai';
    score: number;
  }>;
  finishedAt: number;
}

/**
 * GoF Command Pattern Contract for SECTOR DROP discrete tactical commands.
 */
export interface ICommandHandler {
  readonly commandType: SectorCommandType;
  validate(packet: SectorCommandPacket): SectorCommandPacket | null;
  execute(
    packet: SectorCommandPacket,
    engine: ISectorRoomEngine
  ): { accepted: boolean; error?: string };
}

/**
 * GoF Strategy Contract for Server-Side 10Hz Simulation Engine.
 */
export interface ISectorRoomEngine {
  readonly roomCode: string;
  getTick(): number;
  syncRoomConfig(room: SectorRoomState, resetMatch?: boolean): void;
  applyCommand(packet: SectorCommandPacket): {
    accepted: boolean;
    error?: string;
  };
  placeBorderLineFromCommand(
    senderSlot: PlayerSlotId,
    payload: PlaceLinePayload
  ): { accepted: boolean; error?: string };
  fireArtilleryFromCommand(
    senderSlot: PlayerSlotId,
    payload: FireArtilleryPayload
  ): { accepted: boolean; error?: string };
  repairSectorFromCommand(
    senderSlot: PlayerSlotId,
    payload: RepairSectorPayload
  ): { accepted: boolean; error?: string };
  useEmpFromCommand(
    senderSlot: PlayerSlotId,
    payload: UseEmpPayload
  ): { accepted: boolean; error?: string };
  buildStructureFromCommand(
    senderSlot: PlayerSlotId,
    payload: BuildStructurePayload
  ): { accepted: boolean; error?: string };
  produceUnitFromCommand(
    senderSlot: PlayerSlotId,
    payload: ProduceUnitPayload
  ): { accepted: boolean; error?: string };
  commandUnitFromCommand(
    senderSlot: PlayerSlotId,
    payload: CommandUnitPayload
  ): { accepted: boolean; error?: string };
  stepTick(dtSeconds: number): {
    delta: SectorStateDelta;
    ended: boolean;
    summary?: MatchSummary;
  };
  buildStateDelta(): SectorStateDelta;
  forfeitSlot(slot: PlayerSlotId): void;
}

/**
 * GoF Repository Pattern Contract:
 * Decouples RoomManagerService from underlying storage.
 */
export interface IRoomRepository {
  readonly providerName:
    | 'memory'
    | 'sqlite'
    | 'postgres'
    | 'mongodb'
    | 'cloudflare-do'
    | 'hybrid-cache';
  getRoom(code: string): Promise<SectorRoomState | null>;
  saveRoom(room: SectorRoomState): Promise<void>;
  deleteRoom(code: string): Promise<void>;
  listRooms(lobbyOnly?: boolean): Promise<SectorRoomState[]>;
  recordMatchStats(stats: MatchStatsRecord): Promise<void>;
  getRecentMatchStats(limit?: number): Promise<MatchStatsRecord[]>;
  isHealthy?(): boolean;
  close?(): void;
}

/**
 * GoF Observer Pattern Contract:
 * Transport adapters subscribe to room events emitted by RoomManagerService.
 */
export interface IRoomEventObserver {
  onRoomEvent(
    roomCode: string,
    event: BackendOutboundMessage,
    excludeSlot?: PlayerSlotId,
    targetSlot?: PlayerSlotId
  ): void;
}

export type BackendInboundActionType =
  | 'HELLO'
  | 'CREATE_ROOM'
  | 'JOIN_ROOM'
  | 'CLOSE_ROOM'
  | 'UPDATE_SLOT'
  | 'SWITCH_SLOT'
  | 'BIND_SESSION'
  | 'LAUNCH_MATCH'
  | 'SEND_COMMAND'
  | 'PLAYER_LEFT_MATCH'
  | 'PING';

export interface BackendInboundRequest {
  action?: BackendInboundActionType | string;
  type?: BackendInboundActionType | string;
  code?: string;
  slot?: PlayerSlotId;
  fromSlot?: PlayerSlotId;
  toSlot?: PlayerSlotId;
  targetSlot?: PlayerSlotId;
  preferredSlot?: PlayerSlotId;
  clientId?: string;
  hostName?: string;
  guestName?: string;
  name?: string;
  roomName?: string;
  isPrivate?: boolean;
  password?: string;
  reason?: string;
  colorHex?: string;
  ready?: boolean;
  slotType?: 'human' | 'ai' | 'open';
  difficulty?: DifficultyId;
  gameType?: MultiplayerGameType;
  mode?: GameModeId;
  mapId?: string;
  worldSeed?: number;
  matchDurationSec?: MatchDurationSec;
  command?: SectorCommandPacket;
  clientTime?: number;
}

export interface BackendOutboundMessage {
  type:
    | 'HELLO'
    | 'ROOM_CREATED'
    | 'ROOM_JOINED'
    | 'ROOM_UPDATED'
    | 'ROOM_CLOSED'
    | 'PRESENCE_UPDATE'
    | 'MATCH_LAUNCHED'
    | 'STATE_DELTA'
    | 'MATCH_ENDED'
    | 'COMMAND_ACK'
    | 'PEER_RECONNECTED'
    | 'PEER_DISCONNECTED'
    | 'PONG'
    | 'ERROR';
  ok?: boolean;
  code?: string;
  room?: SerializedRoomMeta | null;
  rooms?: SerializedRoomMeta[];
  slot?: PlayerSlotId;
  delta?: SectorStateDelta | null;
  summary?: MatchSummary;
  tick?: number;
  commandId?: string;
  interfaces?: DetectedNetworkInterface[];
  onlineCount?: number;
  roomClosed?: boolean;
  requiresPassword?: boolean;
  reason?: string;
  serverTime?: number;
  clientTime?: number;
  tickRateHz?: number;
  authorityMode?: 'server-10hz';
  persistenceProvider?: string;
  error?: string;
}

export interface BackendRuntimeConfig {
  tickRateHz: number;
  port: number;
  databaseUrl?: string;
  mongoUri?: string;
  serverRegion?: string;
  enableAuthoritativeSimulation: boolean;
}
