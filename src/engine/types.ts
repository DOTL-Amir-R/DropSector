import type { AircraftId } from '@/src/config/aircraft';
import type { BuildableStructureId, BuildingId } from '@/src/config/buildings';
import type { MatchDurationSec } from '@/src/config/economyConfig';
import type { CombatantType, DifficultyId, GameFeatures, GameModeId, AccuracyTier } from '@/src/config/gameConfig';
import type { NavalUnitId } from '@/src/config/navalUnits';
import type { AbilityId } from '@/src/config/tacticalRegistry';
import type { GroundUnitId } from '@/src/config/units';
import type { GraphicsPreferences } from '@/src/config/graphicsConfig';
import type { ChunkArchetype } from '@/src/config/worldConfig';

export interface Point {
  x: number;
  y: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface RosterSlot {
  id: string;
  type: CombatantType;
  name: string;
  colorHex: string;
  difficulty: DifficultyId;
}

/**
 * One draggable irregular border line segment sliced from a sub-sector's perimeter.
 */
export interface BorderLineSegment {
  index: number;
  /** Short tactical label e.g. B-01..B-08 */
  code: string;
  /** Parent sub-sector id */
  subSectorId: string;
  /** Ordered vertices forming this border segment along the sub-sector edge */
  points: Point[];
  start: Point;
  end: Point;
  mid: Point;
  centroid: Point;
  /** Outward unit normal at segment midpoint */
  normal: Point;
  arcLength: number;
  bounds: BoundingBox;
  /** Points relative to centroid for crisp drag & tray rendering */
  localPoints: Point[];
}

export interface BuildingInstance {
  id: string;
  chunkIndex: number;
  subSectorId: string;
  buildingId: BuildingId;
  x: number;
  y: number;
  ownerId: string | null;
  shieldCharges: number;
  hp: number;
  maxHp: number;
  armor: number;
  damageFlashTimer: number;
  pulseTimer: number;
}

export interface AirportInstance {
  id: string;
  chunkIndex: number;
  subSectorId: string;
  ownerId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  armor: number;
  pulseTimer: number;
  damageFlashTimer: number;
}

export interface StructureInstance {
  id: string;
  type: Exclude<BuildableStructureId, 'airport'>;
  chunkIndex: number;
  subSectorId: string;
  ownerId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  armor: number;
  fireCooldownSec: number;
  turretAngle: number;
  pulseTimer: number;
  damageFlashTimer: number;
}

export type GroundUnitState = 'IDLE' | 'MOVING' | 'ATTACKING' | 'BOARDING' | 'EMBARKED';

export type GroundTargetRef =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'squad'; squadId: string }
  | { kind: 'structure'; structureId: string }
  | { kind: 'airport'; airportId: string }
  | { kind: 'subSector'; subSectorId: string }
  | { kind: 'ship'; shipId: string };

export interface GroundUnit {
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
  armor: number;
  dotCount: number;
  state: GroundUnitState;
  target: GroundTargetRef | null;
  embarkedShipId: string | null;
  fireCooldownSec: number;
  damageFlashTimer: number;
}

export type NavalUnitState = 'IDLE' | 'MOVING' | 'ENGAGING' | 'UNLOADING';

export type NavalTargetRef =
  | { kind: 'point'; x: number; y: number }
  | { kind: 'ship'; shipId: string }
  | { kind: 'subSector'; subSectorId: string }
  | { kind: 'beach'; x: number; y: number; subSectorId: string; landmassId: string };

export interface NavalUnit {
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
  armor: number;
  state: NavalUnitState;
  target: NavalTargetRef | null;
  waypoints: Point[];
  embarkedSquadIds: string[];
  navalFireCooldownSec: number;
  aaFireCooldownSec: number;
  damageFlashTimer: number;
  pulseTimer: number;
}

export interface AaTracer {
  id: string;
  ownerId: string;
  colorHex: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  ageSec: number;
  durationSec: number;
}

export interface SelectedUnitRef {
  kind: 'ground' | 'naval';
  id: string;
}

export interface SubSectorData {
  id: string;
  /** Compact code e.g. C1-01 */
  code: string;
  chunkIndex: number;
  landmassId: string;
  /** Clipped irregular Voronoi/polygon boundary (closed loop, CCW/CW ordered) */
  polygon: Point[];
  centroid: Point;
  area: number;
  bounds: BoundingBox;
  /** 4..8 irregular border line segments sliced along this sub-sector's perimeter */
  borderLines: BorderLineSegment[];
  /** Optional strategic building anchored inside this sub-sector */
  building: BuildingInstance | null;
  /** True if this sub-sector borders open water (eligible for Naval Yard construction) */
  isCoastal: boolean;
  /** Representative coastline point for dock/unload alignment */
  coastPoint?: Point | null;
  /** Nearest open water coordinate outside this sub-sector's coastline for ship spawns */
  waterSpawnPoint?: Point | null;
}

export interface LandmassData {
  id: string;
  chunkIndex: number;
  center: Point;
  baseRadius: number;
  /** Outer organic landmass coastline loop */
  outline: Point[];
  /** Subtle static inner elevation contour loop */
  contour: Point[];
  bounds: BoundingBox;
  subSectorIds: string[];
}

export interface ChunkData {
  chunkIndex: number;
  code: string;
  gridCol: number;
  gridRow: number;
  /** Exact world origin (0 or 1024) */
  x: number;
  y: number;
  size: number;
  archetype: ChunkArchetype;
  landmassScale: number;
  bounds: BoundingBox;
  landmasses: LandmassData[];
  subSectors: SubSectorData[];
}

export interface WorldData {
  presetId: string;
  presetName: string;
  seed: number;
  worldWidth: number;
  worldHeight: number;
  chunkSize: number;
  gridCols: number;
  gridRows: number;
  chunks: ChunkData[];
  archetypeCounts: Record<ChunkArchetype, number>;
  totalSubSectors: number;
  totalBuildings: number;
}

export interface FactionLinePlacement {
  lineIndex: number;
  accuracyPct: number;
  tier: AccuracyTier;
  placedAtSec: number;
  flashTimer: number;
}

export interface SubSectorRuntimeState {
  data: SubSectorData;
  trayOrder: number[];
  ownerId: string | null;
  claimedAtSec: number;
  hp: number;
  maxHp: number;
  armor: number;
  damageFlashTimer: number;
  captureFlashTimer: number;
  repairFlashTimer: number;
  scorchTimer: number;
  /** Simultaneous speed-race progress per faction while uncaptured */
  placedByFaction: Record<string, Record<number, FactionLinePlacement>>;
  /** Per-line miss lockout timers (for active human faction) */
  slotLockouts: number[];
  building: BuildingInstance | null;
}

export interface ChunkRuntimeState {
  data: ChunkData;
  subSectors: SubSectorRuntimeState[];
  airports: AirportInstance[];
  structures: StructureInstance[];
}

export interface FactionState {
  id: string;
  callsign: string;
  colorHex: string;
  isPlayer: boolean;
  type: CombatantType;
  difficulty: DifficultyId;
  score: number;
  subSectorsClaimed: number;
  buildingsHeld: number;
  attempts: number;
  hits: number;
  totalAccuracy: number;
  streak: number;
  bestStreak: number;
  perfectCount: number;
  goodCount: number;
  missCount: number;
  racesWon: number;
}

export type AirUnitState =
  | 'LAUNCHING'
  | 'MISSION'
  | 'RTB'
  | 'LANDING'
  | 'REFUELING'
  | 'CRASHING';

export type AircraftAnimName =
  | 'parked_open'
  | 'hover_vtol'
  | 'fly_cruise'
  | 'fly_boost'
  | 'attack_gun'
  | 'attack_missile_run'
  | 'death_crash';

export type AircraftTargetRef =
  | { kind: 'subSector'; subSectorId: string }
  | { kind: 'air'; jetId: string }
  | { kind: 'airport'; airportId: string }
  | { kind: 'building'; subSectorId: string; buildingId: string };

export interface AirUnit {
  id: string;
  aircraftId: AircraftId;
  ownerId: string;
  colorHex: string;
  homeAirportId: string;
  /** Assigned airport parking pad index (0..3 -> P1..P4) */
  padIndex: number;
  state: AirUnitState;
  fuel: number;
  maxFuel: number;
  ammo: number;
  maxAmmo: number;
  isWinchester: boolean;
  animName: AircraftAnimName;
  animTimeSec: number;
  stateTimerSec: number;
  attackAnimTimerSec: number;
  crashReason?: 'combat' | 'fuel';
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  armor: number;
  fireCooldownSec: number;
  damageFlashTimer: number;
  target: AircraftTargetRef | null;
  manualTarget: boolean;
  orbitDir: 1 | -1;
  trail: Point[];
  originChunkIndex: number;
  /** True when the jet is home-based on a friendly Aircraft Carrier */
  homeCarrierId?: string | null;
}

export interface AirProjectile {
  id: string;
  kind: 'missile' | 'tracer' | 'precision';
  ownerId: string;
  colorHex: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  target: AircraftTargetRef;
  rawDamage: number;
  armorPiercing: number;
  structureBonusMultiplier: number;
  lifeSec: number;
  maxLifeSec: number;
}

export interface BotEntity {
  factionId: string;
  difficulty: DifficultyId;
  cursor: Point;
  trail: Point[];
  targetSubSectorId: string | null;
  targetLineIndex: number | null;
  state: 'thinking' | 'moving' | 'locking' | 'jammed';
  timerSec: number;
  lockTotalSec: number;
  stunTimerSec: number;
  targetOffset: Point;
  plannedAccuracyPct: number;
  willMiss: boolean;
}

export interface FloatingPopup {
  id: number;
  text: string;
  subText?: string;
  x: number;
  y: number;
  color: string;
  ageSec: number;
  durationSec: number;
  scale: number;
}

export interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

export interface DragState {
  subSectorId: string;
  lineIndex: number;
  pointerWorld: Point;
  isDragging: boolean;
  isTouch?: boolean;
  touchFingerWorld?: Point | null;
}

export type GamePhase = 'idle' | 'playing' | 'paused' | 'finished';

export interface AccuracyEvalResult {
  rawAccuracyPct: number;
  effectiveAccuracyPct: number;
  bonusPct: number;
  tier: AccuracyTier;
  label: string;
  pointsAwarded: number;
  requisitionAwarded: number;
  streakAfter: number;
  multiplier: number;
  centroidErrorPx: number;
  endpointErrorPx: number;
}

export interface TrayLineSlotSnapshot {
  trayOrder: number;
  subSectorId: string;
  lineIndex: number;
  code: string;
  /** True when the active human faction has placed this line */
  placedByActiveHuman: boolean;
  /** All rival factions that currently have this line placed in the speed-race */
  rivalColorHexes: string[];
  /** Owner of the entire sub-sector if already captured */
  subSectorOwnerColorHex: string | null;
  lockoutRemainingSec: number;
  isSelected: boolean;
}

export interface RaceProgressEntry {
  factionId: string;
  callsign: string;
  colorHex: string;
  placed: number;
  total: number;
  isHuman: boolean;
}

export interface ChunkTabSnapshot {
  chunkIndex: number;
  code: string;
  archetype: ChunkArchetype;
  totalSubSectors: number;
  capturedSubSectors: number;
  factionCounts: { factionId: string; colorHex: string; count: number }[];
}

export interface SelectedSubSectorSnapshot {
  id: string;
  code: string;
  chunkIndex: number;
  chunkCode: string;
  ownerId: string | null;
  ownerCallsign: string | null;
  ownerColorHex: string | null;
  hp: number;
  maxHp: number;
  armor: number;
  borderCount: number;
  buildingCode: string | null;
  buildingName: string | null;
  buildingAccentHex: string | null;
  hasAirport: boolean;
  raceProgress: RaceProgressEntry[];
  trayLines: TrayLineSlotSnapshot[];
  borderLineData: BorderLineSegment[];
}

export interface AbilitySnapshot {
  id: AbilityId;
  label: string;
  shortLabel: string;
  baseCost: number;
  cost: number;
  discounted: boolean;
  hotkey: string;
  description: string;
  requiresTarget: boolean;
  isArmed: boolean;
  canAfford: boolean;
  canUse: boolean;
}

export interface AircraftSnapshot {
  id: AircraftId;
  name: string;
  shortCode: string;
  roleLabel: string;
  description: string;
  hotkey: string;
  cost: number;
  canAfford: boolean;
  canDeploy: boolean;
  activeCount: number;
  refuelingCount: number;
  isAiming: boolean;
  accentHex: string;
}

export interface EngineSnapshot {
  phase: GamePhase;
  mode: GameModeId;
  mapId: string;
  mapName: string;
  worldSeed: number;
  worldWidth: number;
  worldHeight: number;
  zoomPct: number;
  elapsedSec: number;
  remainingSec: number;
  capturedCount: number;
  totalSubSectors: number;
  activeHumanFactionId: string;
  humanFactions: { id: string; callsign: string; colorHex: string }[];
  requisition: number;
  maxRequisition: number;
  reqPerSec: number;
  playerAccuracyBonusPct: number;
  playerScorePerSec: number;
  supportCostMultiplier: number;
  activeAbility: AbilityId | null;
  repairArmed: boolean;
  canRepair: boolean;
  repairCost: number;
  airportsAndJetsEnabled: boolean;
  airportPlacementArmed: boolean;
  aimingAircraftId: AircraftId | null;
  playerAirportCount: number;
  playerHangarUsed: number;
  playerHangarCap: number;
  maxJetsPerAirport: number;
  airportCost: number;
  canBuildAirport: boolean;
  activeEnemyJetCount: number;
  aircraft: AircraftSnapshot[];
  activeBuildStructure: BuildableStructureId | null;
  buildStructureCosts: Record<BuildableStructureId, number>;
  playerBarracksCount: number;
  playerNavalYardCount: number;
  playerAaTurretCount: number;
  playerSquadCount: number;
  playerSquadCap: number;
  playerShipCount: number;
  playerShipCap: number;
  selectedUnit: SelectedUnitRef | null;
  selectedUnitLabel: string | null;
  selectedUnitDetail: string | null;
  selectedSubSector: SelectedSubSectorSnapshot | null;
  selectedLine: { subSectorId: string; lineIndex: number } | null;
  cameraFocusLevel: 'overview' | 'island' | 'subSector';
  focusedLandmassId: string | null;
  focusedLandmassLabel: string | null;
  botsJammedRemainingSec: number;
  isMultiplayer: boolean;
  mpRoomCode: string | null;
  mpConnectionStatus: 'disconnected' | 'connecting' | 'connected';
  mpPingMs: number | null;
  empDisruptedRemainingSec: number;
  factions: FactionState[];
  chunks: ChunkTabSnapshot[];
  abilities: AbilitySnapshot[];
  lastEventText: string | null;
  matchFinished: boolean;
  playerWon: boolean;
  streakMultiplier: number;
  matchDurationSec: number;
}

export interface MatchConfig {
  mode: GameModeId;
  mapId: string;
  worldSeed: number;
  themeId: string;
  matchDurationSec?: MatchDurationSec;
  graphics?: GraphicsPreferences;
  features?: Partial<GameFeatures>;
  roster: RosterSlot[];
  multiplayer?: {
    roomCode: string;
    localSlot: string;
  };
}

export interface MatchStanding {
  id: string;
  callsign: string;
  colorHex: string;
  isPlayer: boolean;
  type: CombatantType;
  score: number;
  subSectorsClaimed: number;
  buildingsHeld: number;
  racesWon: number;
  accuracyPct: number;
  perfectCount: number;
  goodCount: number;
  missCount: number;
  bestStreak: number;
  rank: number;
}

export interface MatchSummary {
  result: 'victory' | 'defeat' | 'draw';
  mode: GameModeId;
  mapId: string;
  mapName: string;
  worldSeed: number;
  themeId: string;
  durationSec: number;
  standings: MatchStanding[];
  playerScore: number;
  playerAccuracyPct: number;
  playerSubSectors: number;
  playerBuildings: number;
  totalSubSectors: number;
  timestamp: number;
}

export interface BotSubSectorCandidate {
  subSector: SubSectorRuntimeState;
  availableLineIndices: number[];
  botPlacedCount: number;
  rivalMaxPlacedCount: number;
  hasBuilding: boolean;
}

export interface IBotStrategy {
  readonly difficulty: DifficultyId;
  selectTarget: (
    candidates: BotSubSectorCandidate[],
    bot: BotEntity,
    mode: GameModeId,
    rng: () => number,
  ) => { subSector: SubSectorRuntimeState; lineIndex: number } | null;
  getThinkDelaySec: (rng: () => number) => number;
  getMoveSpeedPxPerSec: () => number;
  getLockDurationSec: (rng: () => number) => number;
  rollPlacementOutcome: (rng: () => number) => { accuracyPct: number; willMiss: boolean };
}
