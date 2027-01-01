import { getAircraftType, type AircraftId } from '@/src/config/aircraft';
import {
  getBuildingType,
  getStructureMeta,
  type BuildableStructureId,
} from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { sanitizeMatchDurationSec, type MatchDurationSec } from '@/src/config/economyConfig';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import { getNavalUnitType, type NavalUnitId } from '@/src/config/navalUnits';
import { ABILITY_REGISTRY, computeEffectiveAbilityCost } from '@/src/config/tacticalRegistry';
import { getGroundUnitType, type GroundUnitId } from '@/src/config/units';
import { evaluateKnownAccuracy } from '@/src/engine/accuracyEvaluator';
import { AirUnitController } from '@/src/engine/airUnitController';
import { createBotEntity, getBotStrategy } from '@/src/engine/botController';
import { applyDamageToTarget, computeSubSectorMaxStats } from '@/src/engine/combatMath';
import {
  CombatSystem,
  findLandmassAtPoint,
  findNearestOpenWaterPoint,
  isPointInAnyLandmass,
} from '@/src/engine/combatSystem';
import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import { NAVIGATION_CONFIG } from '@/src/config/navigationConfig';
import { ObstacleSpatialGrid, type BuildingCollider } from '@/src/engine/collision/ObstacleCollision';
import {
  buildSectorDropObstacles,
  type WaterObstacle,
} from '@/src/engine/environment/ObstaclePlacer';
import { buildSectorDropNavGrid, NavGrid } from '@/src/engine/navigation/NavGrid';
import { Pathfinder } from '@/src/engine/navigation/Pathfinder';
import { pointInPolygon } from '@/src/engine/geometry';
import { GroundUnitController } from '@/src/engine/groundUnitController';
import { buildMatchStandings } from '@/src/engine/matchStandings';
import { NavalUnitController } from '@/src/engine/navalUnitController';
import { ProjectileSystem } from '@/src/engine/projectileSystem';
import { createSeededRng } from '@/src/engine/rng';
import type {
  AirportInstance,
  BotEntity,
  BotSubSectorCandidate,
  ChunkRuntimeState,
  FactionState,
  MatchSummary,
  Point,
  StructureInstance,
  SubSectorRuntimeState,
  WorldData,
} from '@/src/engine/types';
import { createShuffledOrder, generateWorld } from '@/src/engine/worldGenerator';
import {
  ALL_PLAYER_SLOTS,
  type BuildStructurePayload,
  type CommandUnitPayload,
  type FireArtilleryPayload,
  type ISectorRoomEngine,
  type PlaceLinePayload,
  type PlayerSlotId,
  type ProduceUnitPayload,
  type RepairSectorPayload,
  type SectorAccuracyTier,
  type SectorCommandPacket,
  type SectorRoomState,
  type SectorRoomStatus,
  type SectorStateDelta,
  type SectorStructureDelta,
  type UseEmpPayload,
} from '../types';
import { CommandRegistry, defaultCommandRegistry } from './CommandRegistry';

const TIER_DEFAULT_ACCURACY: Record<SectorAccuracyTier, number> = {
  PERFECT: 96,
  GOOD: 80,
  MISS: 45,
};

function clampAccuracyForTier(tier: SectorAccuracyTier, providedPct?: number): number {
  const { perfect, good } = GAME_CONFIG.scoring.tiers;
  if (typeof providedPct !== 'number' || !Number.isFinite(providedPct)) {
    return TIER_DEFAULT_ACCURACY[tier];
  }
  const rounded = Math.round(providedPct);
  if (tier === 'PERFECT') return Math.max(perfect.minAccuracy, Math.min(100, rounded));
  if (tier === 'GOOD') return Math.max(good.minAccuracy, Math.min(perfect.minAccuracy - 1, rounded));
  return Math.max(0, Math.min(good.minAccuracy - 1, rounded));
}

/**
 * Server-Authoritative 10Hz Simulation Engine for SECTOR DROP.
 * Runs pure TypeScript world state, border-line capture races, AI bot commanders,
 * ballistic artillery projectiles, sector repairs, EMP disruption, and the 5-minute countdown.
 */
export class SectorRoomEngine implements ISectorRoomEngine {
  public readonly roomCode: string;
  private readonly commandRegistry: CommandRegistry;

  private roomSnapshot: SectorRoomState;
  private world!: WorldData;
  private chunks: ChunkRuntimeState[] = [];
  private subSectorMap = new Map<string, SubSectorRuntimeState>();
  private factions: FactionState[] = [];
  private requisitionByFaction = new Map<string, number>();
  private empDisruptedUntilByFaction = new Map<string, number>();
  private bots: BotEntity[] = [];
  private projectileSystem = new ProjectileSystem();
  private airUnits = new AirUnitController();
  private groundUnits = new GroundUnitController();
  private navalUnits = new NavalUnitController();
  private combatSystem = new CombatSystem();
  private obstacleGrid: ObstacleSpatialGrid = new ObstacleSpatialGrid([]);
  private waterObstacles: WaterObstacle[] = [];
  private navGrid: NavGrid = new NavGrid(2048, 2048);
  private pathfinder: Pathfinder = new Pathfinder(this.navGrid);
  private airportSeq = 1;
  private structureSeq = 1;
  private matchDurationSec: MatchDurationSec = sanitizeMatchDurationSec(GAME_CONFIG.matchDurationSec);
  private rng = createSeededRng(GAME_CONFIG.defaults.worldSeed);

  private tick = 0;
  private elapsedSec = 0;
  private phase: SectorRoomStatus = 'lobby';
  private lastEventText: string | null = null;
  private cachedSummary: MatchSummary | undefined;

  constructor(
    roomCode: string,
    room: SectorRoomState,
    commandRegistry: CommandRegistry = defaultCommandRegistry
  ) {
    this.roomCode = roomCode.toUpperCase().trim();
    this.commandRegistry = commandRegistry;
    this.roomSnapshot = room;
    this.syncRoomConfig(room, true);
  }

  public getTick(): number {
    return this.tick;
  }

  public getObstacleGrid(): ObstacleSpatialGrid {
    return this.obstacleGrid;
  }

  public getNavGrid(): NavGrid {
    return this.navGrid;
  }

  public getPathfinder(): Pathfinder {
    return this.pathfinder;
  }

  private buildSolidBuildingList(): BuildingCollider[] {
    const out: BuildingCollider[] = [];
    for (const sub of this.subSectorMap.values()) {
      if (sub.building) {
        out.push({
          id: sub.building.id,
          x: sub.building.x,
          y: sub.building.y,
          radius: NAVIGATION_CONFIG.preplacedBuildingRadiusPx,
        });
      }
    }
    for (const ch of this.chunks) {
      for (const ap of ch.airports) {
        out.push({
          id: ap.id,
          x: ap.x,
          y: ap.y,
          radius: ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport,
        });
      }
      for (const st of ch.structures) {
        out.push({
          id: st.id,
          x: st.x,
          y: st.y,
          radius: ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[st.type],
        });
      }
    }
    return out;
  }

  public syncRoomConfig(room: SectorRoomState, resetMatch: boolean = false): void {
    this.roomSnapshot = room;
    if (!resetMatch && this.phase === 'playing') {
      // Update display metadata for connected/active factions while match is live
      for (const slotId of ALL_PLAYER_SLOTS) {
        const slot = room.slots[slotId];
        const f = this.factions.find((fac) => fac.id === slotId);
        if (slot && f) {
          f.callsign = slot.name;
          f.colorHex = slot.colorHex;
        }
      }
      return;
    }

    this.matchDurationSec = sanitizeMatchDurationSec(room.matchDurationSec);
    this.rng = createSeededRng((room.worldSeed ^ 0x9e3779b1) >>> 0);
    this.world = generateWorld(room.mapId, room.mode, room.worldSeed);
    const { land: landObstacles, water: waterObstacles } = buildSectorDropObstacles(
      this.world,
      NAVIGATION_CONFIG.seaRockCollisionRadiusPx,
    );
    this.obstacleGrid = new ObstacleSpatialGrid(landObstacles);
    this.waterObstacles = waterObstacles;
    const preplacedBuildings: { x: number; y: number; radius: number }[] = [];
    for (const ch of this.world.chunks) {
      for (const s of ch.subSectors) {
        if (s.building) {
          preplacedBuildings.push({
            x: s.building.x,
            y: s.building.y,
            radius: NAVIGATION_CONFIG.preplacedBuildingRadiusPx,
          });
        }
      }
    }
    this.navGrid = buildSectorDropNavGrid(
      this.world,
      landObstacles,
      waterObstacles,
      preplacedBuildings,
    );
    this.pathfinder = new Pathfinder(this.navGrid);
    this.subSectorMap.clear();
    this.chunks = this.world.chunks.map((chunkData) => {
      const subSectors: SubSectorRuntimeState[] = chunkData.subSectors.map((data, si) => {
        const state: SubSectorRuntimeState = {
          data,
          trayOrder: createShuffledOrder(
            data.borderLines.length,
            room.worldSeed + chunkData.chunkIndex * 97 + si * 31
          ),
          ownerId: null,
          claimedAtSec: 0,
          hp: 0,
          maxHp: COMBAT_CONFIG.subSector.baseHp,
          armor: COMBAT_CONFIG.subSector.baseArmor,
          damageFlashTimer: 0,
          captureFlashTimer: 0,
          repairFlashTimer: 0,
          scorchTimer: 0,
          placedByFaction: {},
          slotLockouts: data.borderLines.map(() => 0),
          building: data.building
            ? { ...data.building, ownerId: null, shieldCharges: 0 }
            : null,
        };
        this.subSectorMap.set(data.id, state);
        return state;
      });
      return { data: chunkData, subSectors, airports: [], structures: [] };
    });

    this.factions = [];
    this.requisitionByFaction.clear();
    this.empDisruptedUntilByFaction.clear();

    for (const slotId of ALL_PLAYER_SLOTS) {
      const slot = room.slots[slotId];
      if (!slot) continue;
      this.factions.push({
        id: slot.slot,
        callsign: slot.name,
        colorHex: slot.colorHex,
        isPlayer: slot.type === 'human',
        type: slot.type,
        difficulty: slot.difficulty,
        score: 0,
        subSectorsClaimed: 0,
        buildingsHeld: 0,
        attempts: 0,
        hits: 0,
        totalAccuracy: 0,
        streak: 0,
        bestStreak: 0,
        perfectCount: 0,
        goodCount: 0,
        missCount: 0,
        racesWon: 0,
      });
      this.requisitionByFaction.set(
        slot.slot,
        room.mode === 'tactical' ? GAME_CONFIG.tactical.startingRequisition : 0
      );
    }

    this.bots = this.factions
      .filter((f) => f.type === 'ai')
      .map((f, idx) => {
        const ch = this.chunks[idx % this.chunks.length];
        const spawn = ch
          ? { x: ch.data.x + ch.data.size * 0.5, y: ch.data.y + ch.data.size * 0.5 }
          : { x: 1024, y: 1024 };
        return createBotEntity({
          factionId: f.id,
          difficulty: f.difficulty,
          spawnX: spawn.x,
          spawnY: spawn.y,
          initialDelaySec: 0.7 + idx * 0.55,
        });
      });

    this.projectileSystem.clear();
    this.airUnits.clear();
    this.groundUnits.clear();
    this.navalUnits.clear();
    this.combatSystem.clear();
    this.airportSeq = 1;
    this.structureSeq = 1;
    this.tick = 0;
    this.elapsedSec = 0;
    this.phase = room.status;
    this.cachedSummary = undefined;
    this.lastEventText =
      room.status === 'playing'
        ? 'Multiplayer theatre active — claim borders!'
        : 'Staging in multiplayer lobby';
  }

  public applyCommand(packet: SectorCommandPacket): { accepted: boolean; error?: string } {
    if (this.phase !== 'playing') {
      return { accepted: false, error: 'Match is not currently active.' };
    }
    const faction = this.getFaction(packet.senderSlot);
    if (!faction || faction.type !== 'human') {
      return { accepted: false, error: 'Sender slot is not an active human commander.' };
    }
    return this.commandRegistry.executePacket(packet, this);
  }

  public placeBorderLineFromCommand(
    senderSlot: PlayerSlotId,
    payload: PlaceLinePayload
  ): { accepted: boolean; error?: string } {
    const sub = this.subSectorMap.get(payload.subSectorId);
    const faction = this.getFaction(senderSlot);
    if (!sub || !faction) {
      return { accepted: false, error: 'Sub-sector or faction not found.' };
    }
    if (sub.ownerId !== null) {
      return { accepted: false, error: 'Sub-sector already captured.' };
    }

    const lineIndex = this.resolveSegmentIndex(sub, payload.segmentId);
    if (lineIndex < 0 || lineIndex >= sub.data.borderLines.length) {
      return { accepted: false, error: 'Invalid border segment.' };
    }

    const accuracyPct = clampAccuracyForTier(payload.accuracyTier, payload.accuracyPct);
    const res = this.attemptPlaceBorderLine(senderSlot, sub.data.id, lineIndex, accuracyPct);
    return {
      accepted: res.ok || res.tier === 'miss',
      error: res.ok || res.tier === 'miss' ? undefined : 'Segment unavailable or locked out.',
    };
  }

  public fireArtilleryFromCommand(
    senderSlot: PlayerSlotId,
    payload: FireArtilleryPayload
  ): { accepted: boolean; error?: string } {
    if (this.roomSnapshot.mode !== 'tactical') {
      return { accepted: false, error: 'Artillery is available in Tactical mode only.' };
    }
    if (this.isEmpDisrupted(senderSlot)) {
      return { accepted: false, error: 'Command link jammed by EMP!' };
    }

    const ability = ABILITY_REGISTRY['artillery-strike'];
    const mods = this.getFactionModifiers(senderSlot);
    const cost = computeEffectiveAbilityCost(ability.cost, mods.supportCostMultiplier);
    if (this.getFactionRequisition(senderSlot) < cost) {
      return { accepted: false, error: 'Insufficient Requisition for Artillery Strike.' };
    }

    const targetSub = this.subSectorMap.get(payload.targetSubSectorId);
    if (!targetSub || !targetSub.ownerId || targetSub.ownerId === senderSlot) {
      return { accepted: false, error: 'Artillery requires an enemy-owned sub-sector.' };
    }

    const clickPt: Point = { x: payload.targetX, y: payload.targetY };
    const destPt = pointInPolygon(clickPt, targetSub.data.polygon)
      ? clickPt
      : targetSub.data.centroid;
    const originSub = this.findNearestFriendlySubSector(senderSlot, destPt);
    if (!originSub) {
      return { accepted: false, error: 'Capture at least one sub-sector before firing Artillery.' };
    }

    this.addFactionRequisition(senderSlot, -cost);
    const attackerColor = this.getFaction(senderSlot)?.colorHex ?? '#F59E0B';
    this.projectileSystem.launchShell({
      attackerId: senderSlot,
      colorHex: attackerColor,
      origin: originSub.data.centroid,
      target: destPt,
      targetSubSectorId: targetSub.data.id,
    });
    this.lastEventText = `${this.getFaction(senderSlot)?.callsign ?? senderSlot} fired Artillery (${originSub.data.code} → ${targetSub.data.code})`;
    return { accepted: true };
  }

  public repairSectorFromCommand(
    senderSlot: PlayerSlotId,
    payload: RepairSectorPayload
  ): { accepted: boolean; error?: string } {
    if (this.roomSnapshot.mode !== 'tactical') {
      return { accepted: false, error: 'Repair is available in Tactical mode only.' };
    }
    if (this.isEmpDisrupted(senderSlot)) {
      return { accepted: false, error: 'Command link jammed by EMP!' };
    }

    const sub = this.subSectorMap.get(payload.subSectorId);
    if (!sub || sub.ownerId !== senderSlot || sub.hp >= sub.maxHp - 0.01) {
      return { accepted: false, error: 'Target must be a damaged friendly sub-sector.' };
    }
    if (this.getFactionRequisition(senderSlot) < COMBAT_CONFIG.repair.cost) {
      return { accepted: false, error: 'Insufficient Requisition for Repair.' };
    }

    this.addFactionRequisition(senderSlot, -COMBAT_CONFIG.repair.cost);
    const healAmount = Math.round(sub.maxHp * COMBAT_CONFIG.repair.healFraction);
    sub.hp = Math.min(sub.maxHp, sub.hp + healAmount);
    this.lastEventText = `${this.getFaction(senderSlot)?.callsign ?? senderSlot} repaired ${sub.data.code} (+${healAmount} HP)`;
    return { accepted: true };
  }

  public useEmpFromCommand(
    senderSlot: PlayerSlotId,
    payload: UseEmpPayload
  ): { accepted: boolean; error?: string } {
    if (this.roomSnapshot.mode !== 'tactical') {
      return { accepted: false, error: 'EMP Jammer is available in Tactical mode only.' };
    }
    if (this.isEmpDisrupted(senderSlot)) {
      return { accepted: false, error: 'Command link jammed by EMP!' };
    }

    const ability = ABILITY_REGISTRY['emp-jammer'];
    const mods = this.getFactionModifiers(senderSlot);
    const cost = computeEffectiveAbilityCost(ability.cost, mods.supportCostMultiplier);
    if (this.getFactionRequisition(senderSlot) < cost) {
      return { accepted: false, error: 'Insufficient Requisition for EMP Jammer.' };
    }

    const hasTargets = this.factions.some((f) => f.id !== senderSlot);
    if (!hasTargets) {
      return { accepted: false, error: 'No opposing factions to jam.' };
    }

    this.addFactionRequisition(senderSlot, -cost);
    const empDuration = 4;

    // Stun matching or all opposing AI bots
    for (const bot of this.bots) {
      if (payload.targetFactionId && bot.factionId !== payload.targetFactionId) continue;
      if (bot.factionId === senderSlot) continue;
      bot.stunTimerSec = Math.max(bot.stunTimerSec, empDuration);
      bot.state = 'jammed';
    }

    // Apply ability/support disruption timer to opposing human factions
    const untilSec = this.elapsedSec + empDuration;
    for (const f of this.factions) {
      if (f.id === senderSlot) continue;
      if (payload.targetFactionId && f.id !== payload.targetFactionId) continue;
      const prev = this.empDisruptedUntilByFaction.get(f.id) ?? 0;
      this.empDisruptedUntilByFaction.set(f.id, Math.max(prev, untilSec));
    }

    this.lastEventText = `${this.getFaction(senderSlot)?.callsign ?? senderSlot} deployed EMP Jammer (${empDuration}s)`;
    return { accepted: true };
  }

  private getStructureCombatConfig(type: BuildableStructureId) {
    switch (type) {
      case 'airport':
        return {
          cost: COMBAT_CONFIG.airport.cost,
          maxHp: COMBAT_CONFIG.airport.maxHp,
          armor: COMBAT_CONFIG.airport.armor,
          maxPerChunkPerFaction: COMBAT_CONFIG.airport.maxPerChunkPerFaction,
          minPlacementClearancePx: COMBAT_CONFIG.airport.minPlacementClearancePx,
          requiresCoastline: false,
        };
      case 'aa-turret':
        return COMBAT_CONFIG.aaTurret;
      case 'barracks':
        return COMBAT_CONFIG.barracks;
      case 'naval-yard':
        return COMBAT_CONFIG.navalYard;
    }
  }

  private findSubSectorAtPoint(pt: Point): SubSectorRuntimeState | null {
    for (const ch of this.chunks) {
      if (
        pt.x < ch.data.bounds.minX ||
        pt.x > ch.data.bounds.maxX ||
        pt.y < ch.data.bounds.minY ||
        pt.y > ch.data.bounds.maxY
      ) {
        continue;
      }
      for (const sub of ch.subSectors) {
        if (
          pt.x < sub.data.bounds.minX ||
          pt.x > sub.data.bounds.maxX ||
          pt.y < sub.data.bounds.minY ||
          pt.y > sub.data.bounds.maxY
        ) {
          continue;
        }
        if (pointInPolygon(pt, sub.data.polygon)) return sub;
      }
    }
    return null;
  }

  public buildStructureFromCommand(
    senderSlot: PlayerSlotId,
    payload: BuildStructurePayload
  ): { accepted: boolean; error?: string } {
    if (this.roomSnapshot.mode !== 'tactical') {
      return { accepted: false, error: 'Structures are available in Tactical mode only.' };
    }
    if (this.isEmpDisrupted(senderSlot)) {
      return { accepted: false, error: 'Command link jammed by EMP!' };
    }
    if (payload.structureType === 'airport' && !GAME_CONFIG.features.enableAirportsAndJets) {
      return { accepted: false, error: 'Airbases are disabled in this theatre.' };
    }

    const cfg = this.getStructureCombatConfig(payload.structureType);
    if (!cfg) {
      return { accepted: false, error: 'Unknown structure type.' };
    }
    if (this.getFactionRequisition(senderSlot) < cfg.cost) {
      return { accepted: false, error: `Insufficient Requisition for ${getStructureMeta(payload.structureType).name}.` };
    }

    const pt: Point = { x: payload.x, y: payload.y };
    const sub = this.findSubSectorAtPoint(pt);
    if (!sub || sub.ownerId !== senderSlot) {
      return { accepted: false, error: 'Must build inside a friendly sub-sector.' };
    }

    const ch = this.chunks[sub.data.chunkIndex];
    if (!ch) {
      return { accepted: false, error: 'Invalid sector chunk.' };
    }

    if (cfg.requiresCoastline && !sub.data.isCoastal) {
      return { accepted: false, error: 'Naval Yard must be built on a coastal sub-sector.' };
    }

    const countInChunk =
      payload.structureType === 'airport'
        ? ch.airports.filter((a) => a.ownerId === senderSlot).length
        : ch.structures.filter((s) => s.ownerId === senderSlot && s.type === payload.structureType).length;
    if (countInChunk >= cfg.maxPerChunkPerFaction) {
      return { accepted: false, error: `Sector limit reached for ${getStructureMeta(payload.structureType).name}.` };
    }

    const tooCloseAirport = ch.airports.some(
      (a) => Math.hypot(a.x - pt.x, a.y - pt.y) < cfg.minPlacementClearancePx
    );
    const tooCloseStruct = ch.structures.some(
      (s) => Math.hypot(s.x - pt.x, s.y - pt.y) < cfg.minPlacementClearancePx
    );
    const tooCloseBuilding =
      sub.building !== null && Math.hypot(sub.building.x - pt.x, sub.building.y - pt.y) < cfg.minPlacementClearancePx;
    if (tooCloseAirport || tooCloseStruct || tooCloseBuilding) {
      return { accepted: false, error: 'Insufficient clearance from existing structures.' };
    }

    const footprintRadius = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[payload.structureType];
    if (
      this.obstacleGrid.overlapsBlockingObstacle(pt.x, pt.y, footprintRadius) ||
      !this.navGrid.isFootprintClearForBuilding(pt.x, pt.y, footprintRadius)
    ) {
      return { accepted: false, error: 'Blocked by terrain obstacle, water, or existing building.' };
    }

    this.addFactionRequisition(senderSlot, -cfg.cost);
    const meta = getStructureMeta(payload.structureType);

    if (payload.structureType === 'airport') {
      const airport: AirportInstance = {
        id: `ap-${this.airportSeq++}`,
        chunkIndex: ch.data.chunkIndex,
        subSectorId: sub.data.id,
        ownerId: senderSlot,
        x: pt.x,
        y: pt.y,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        armor: cfg.armor,
        pulseTimer: 0.7,
        damageFlashTimer: 0,
      };
      ch.airports.push(airport);
    } else {
      const structure: StructureInstance = {
        id: `st-${this.structureSeq++}`,
        type: payload.structureType,
        chunkIndex: ch.data.chunkIndex,
        subSectorId: sub.data.id,
        ownerId: senderSlot,
        x: pt.x,
        y: pt.y,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        armor: cfg.armor,
        fireCooldownSec: 0.25,
        turretAngle: -Math.PI / 2,
        pulseTimer: 0.7,
        damageFlashTimer: 0,
      };
      ch.structures.push(structure);
    }
    this.navGrid.setFootprintBlocked(pt.x, pt.y, footprintRadius, true);
    this.pathfinder.invalidateIntersectingPaths(pt.x, pt.y, footprintRadius);

    this.lastEventText = `${this.getFaction(senderSlot)?.callsign ?? senderSlot} built ${meta.shortCode} in ${sub.data.code}`;
    return { accepted: true };
  }

  public produceUnitFromCommand(
    senderSlot: PlayerSlotId,
    payload: ProduceUnitPayload
  ): { accepted: boolean; error?: string } {
    if (this.roomSnapshot.mode !== 'tactical') {
      return { accepted: false, error: 'Unit production is available in Tactical mode only.' };
    }
    if (this.isEmpDisrupted(senderSlot)) {
      return { accepted: false, error: 'Command link jammed by EMP!' };
    }
    const faction = this.getFaction(senderSlot);
    if (!faction) {
      return { accepted: false, error: 'Faction not found.' };
    }

    if (payload.unitDomain === 'air') {
      if (!GAME_CONFIG.features.enableAirportsAndJets) {
        return { accepted: false, error: 'Air Wing is disabled in this theatre.' };
      }
      const aircraftId = payload.unitId as AircraftId;
      const spec = getAircraftType(aircraftId);
      if (this.getFactionRequisition(senderSlot) < spec.cost) {
        return { accepted: false, error: `Insufficient Requisition for ${spec.shortCode}.` };
      }
      if (this.airUnits.countByFaction(senderSlot) >= COMBAT_CONFIG.airCombat.maxActiveJetsPerFaction) {
        return { accepted: false, error: 'Faction air fleet cap reached.' };
      }
      const openAirport = this.chunks
        .flatMap((c) => c.airports)
        .find(
          (a) =>
            a.ownerId === senderSlot &&
            this.airUnits.countByAirport(a.id) < GAME_CONFIG.airWing.maxJetsPerAirport
        );
      if (!openAirport) {
        return { accepted: false, error: 'No Airbase with an open parking pad.' };
      }

      this.addFactionRequisition(senderSlot, -spec.cost);
      const targetSub = payload.targetSubSectorId
        ? this.subSectorMap.get(payload.targetSubSectorId)
        : undefined;
      const initialTarget =
        targetSub && targetSub.ownerId && targetSub.ownerId !== senderSlot
          ? { kind: 'subSector' as const, subSectorId: targetSub.data.id }
          : null;
      const spawned = this.airUnits.spawnJet({
        aircraftId,
        ownerId: senderSlot,
        colorHex: faction.colorHex,
        airport: openAirport,
        initialTarget,
      });
      if (!spawned) {
        this.addFactionRequisition(senderSlot, spec.cost);
        return { accepted: false, error: 'Could not launch jet from Airbase.' };
      }
      this.lastEventText = `${faction.callsign} launched ${spec.shortCode}`;
      return { accepted: true };
    }

    if (payload.unitDomain === 'ground') {
      const unitId = payload.unitId as GroundUnitId;
      const spec = getGroundUnitType(unitId);
      if (this.getFactionRequisition(senderSlot) < spec.cost) {
        return { accepted: false, error: `Insufficient Requisition for ${spec.shortCode}.` };
      }
      const openBarracks = this.chunks
        .flatMap((c) => c.structures)
        .find(
          (s) =>
            s.ownerId === senderSlot &&
            s.type === 'barracks' &&
            this.groundUnits.countByBarracks(s.id) < COMBAT_CONFIG.barracks.maxSquadsPerBarracks
        );
      if (!openBarracks) {
        return { accepted: false, error: 'No Barracks with open squad capacity.' };
      }
      const sub = this.subSectorMap.get(openBarracks.subSectorId);
      if (!sub) {
        return { accepted: false, error: 'Barracks sub-sector missing.' };
      }
      this.addFactionRequisition(senderSlot, -spec.cost);
      const lm = this.chunks[sub.data.chunkIndex]?.data.landmasses.find(
        (l) => l.id === sub.data.landmassId,
      );
      this.groundUnits.spawnSquad({
        unitId,
        ownerId: senderSlot,
        colorHex: faction.colorHex,
        barracks: openBarracks,
        landmassId: sub.data.landmassId,
        navGrid: this.navGrid,
        landmassOutline: lm?.outline,
      });
      this.lastEventText = `${faction.callsign} deployed ${spec.shortCode}`;
      return { accepted: true };
    }

    if (payload.unitDomain === 'naval') {
      const unitId = payload.unitId as NavalUnitId;
      const spec = getNavalUnitType(unitId);
      if (this.getFactionRequisition(senderSlot) < spec.cost) {
        return { accepted: false, error: `Insufficient Requisition for ${spec.shortCode}.` };
      }
      const openYard = this.chunks
        .flatMap((c) => c.structures)
        .find(
          (s) =>
            s.ownerId === senderSlot &&
            s.type === 'naval-yard' &&
            this.navalUnits.countByYard(s.id) < COMBAT_CONFIG.navalYard.maxShipsPerYard
        );
      if (!openYard) {
        return { accepted: false, error: 'No Naval Yard with open slipway capacity.' };
      }
      const sub = this.subSectorMap.get(openYard.subSectorId);
      const spawnPt = sub?.data.waterSpawnPoint
        ? sub.data.waterSpawnPoint
        : findNearestOpenWaterPoint({ x: openYard.x, y: openYard.y }, this.chunks);
      this.addFactionRequisition(senderSlot, -spec.cost);
      this.navalUnits.spawnShip({
        unitId,
        ownerId: senderSlot,
        colorHex: faction.colorHex,
        yardId: openYard.id,
        spawnPt,
        chunks: this.chunks,
        navGrid: this.navGrid,
      });
      this.lastEventText = `${faction.callsign} launched ${spec.shortCode}`;
      return { accepted: true };
    }

    return { accepted: false, error: 'Unsupported unit domain.' };
  }

  public commandUnitFromCommand(
    senderSlot: PlayerSlotId,
    payload: CommandUnitPayload
  ): { accepted: boolean; error?: string } {
    if (payload.unitKind === 'ground') {
      const sq = this.groundUnits.getSquadById(payload.unitId);
      if (!sq || sq.ownerId !== senderSlot) {
        return { accepted: false, error: 'Ground squad not found or not owned.' };
      }
      let ok = false;
      if (payload.targetKind === 'ship' && payload.targetEntityId) {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'ship', shipId: payload.targetEntityId },
          this.pathfinder,
        );
      } else if (payload.targetKind === 'squad' && payload.targetEntityId) {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'squad', squadId: payload.targetEntityId },
          this.pathfinder,
        );
      } else if (payload.targetKind === 'structure' && payload.targetEntityId) {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'structure', structureId: payload.targetEntityId },
          this.pathfinder,
        );
      } else if (payload.targetKind === 'airport' && payload.targetEntityId) {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'airport', airportId: payload.targetEntityId },
          this.pathfinder,
        );
      } else if (payload.targetKind === 'subSector' && payload.targetEntityId) {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'subSector', subSectorId: payload.targetEntityId },
          this.pathfinder,
        );
      } else {
        ok = this.groundUnits.commandSquad(
          sq.id,
          senderSlot,
          { kind: 'point', x: payload.targetX, y: payload.targetY },
          this.pathfinder,
        );
      }
      return ok
        ? { accepted: true }
        : { accepted: false, error: 'Unable to issue squad order.' };
    }

    if (payload.unitKind === 'naval') {
      const ship = this.navalUnits.getShipById(payload.unitId);
      if (!ship || ship.ownerId !== senderSlot) {
        return { accepted: false, error: 'Naval unit not found or not owned.' };
      }
      let ok = false;
      if (payload.targetKind === 'ship' && payload.targetEntityId) {
        ok = this.navalUnits.commandShip(
          ship.id,
          senderSlot,
          { kind: 'ship', shipId: payload.targetEntityId },
          this.chunks,
          this.pathfinder,
        );
      } else if (payload.targetKind === 'subSector' && payload.targetEntityId) {
        ok = this.navalUnits.commandShip(
          ship.id,
          senderSlot,
          { kind: 'subSector', subSectorId: payload.targetEntityId },
          this.chunks,
          this.pathfinder,
        );
      } else if (payload.targetKind === 'beach') {
        const sub = payload.targetEntityId
          ? this.subSectorMap.get(payload.targetEntityId)
          : this.findSubSectorAtPoint({ x: payload.targetX, y: payload.targetY });
        const lm =
          sub
            ? this.chunks[sub.data.chunkIndex]?.data.landmasses.find((l) => l.id === sub.data.landmassId)
            : findLandmassAtPoint({ x: payload.targetX, y: payload.targetY }, this.chunks);
        if (!lm) {
          return { accepted: false, error: 'No coastal landmass found at unload target.' };
        }
        const subId = sub?.data.id ?? lm.subSectorIds[0] ?? '';
        ok = this.navalUnits.commandShip(
          ship.id,
          senderSlot,
          {
            kind: 'beach',
            x: payload.targetX,
            y: payload.targetY,
            subSectorId: subId,
            landmassId: lm.id,
          },
          this.chunks,
          this.pathfinder,
        );
      } else if (
        ship.unitId === 'transporter' &&
        ship.embarkedSquadIds.length > 0 &&
        isPointInAnyLandmass({ x: payload.targetX, y: payload.targetY }, this.chunks)
      ) {
        const sub = this.findSubSectorAtPoint({ x: payload.targetX, y: payload.targetY });
        const lm = findLandmassAtPoint({ x: payload.targetX, y: payload.targetY }, this.chunks);
        if (!lm) {
          return { accepted: false, error: 'No coastal landmass found at unload target.' };
        }
        ok = this.navalUnits.commandShip(
          ship.id,
          senderSlot,
          {
            kind: 'beach',
            x: payload.targetX,
            y: payload.targetY,
            subSectorId: sub?.data.id ?? lm.subSectorIds[0] ?? '',
            landmassId: lm.id,
          },
          this.chunks,
          this.pathfinder,
        );
      } else {
        ok = this.navalUnits.commandShip(
          ship.id,
          senderSlot,
          { kind: 'point', x: payload.targetX, y: payload.targetY },
          this.chunks,
          this.pathfinder,
        );
      }
      return ok
        ? { accepted: true }
        : { accepted: false, error: 'Unable to issue naval order.' };
    }

    return { accepted: false, error: 'Unsupported unit kind.' };
  }

  public forfeitSlot(slot: PlayerSlotId): void {
    const f = this.getFaction(slot);
    if (!f) return;
    this.lastEventText = `${f.callsign} disconnected from the sector`;
  }

  public stepTick(dtSeconds: number): {
    delta: SectorStateDelta;
    ended: boolean;
    summary?: MatchSummary;
  } {
    if (this.phase !== 'playing') {
      return {
        delta: this.buildStateDelta(),
        ended: this.phase === 'finished',
        summary: this.cachedSummary,
      };
    }

    const dt = Math.max(0.01, Math.min(0.25, dtSeconds));
    this.tick += 1;
    this.elapsedSec += dt;

    // Tick passive Requisition & Citadel score income
    if (this.roomSnapshot.mode === 'tactical') {
      for (const f of this.factions) {
        const mods = this.getFactionModifiers(f.id);
        this.addFactionRequisition(f.id, mods.reqPerSec * dt);
        if (mods.scorePerSec > 0) {
          f.score += mods.scorePerSec * dt;
        }
      }
    }

    // Decrement miss lockouts
    for (const sub of this.subSectorMap.values()) {
      for (let i = 0; i < sub.slotLockouts.length; i++) {
        if (sub.slotLockouts[i] > 0) {
          sub.slotLockouts[i] = Math.max(0, sub.slotLockouts[i] - dt);
        }
      }
    }

    // Update AI bots, ballistic shells, and combined-arms combat units
    this.updateBots(dt);
    this.updateProjectiles(dt);
    this.combatSystem.updateTracers(dt);

    if (this.roomSnapshot.mode === 'tactical') {
      const getFactionColor = (fid: string) => this.getFaction(fid)?.colorHex ?? '#F59E0B';
      this.pathfinder.beginTick();
      const buildingColliders = this.buildSolidBuildingList();

      this.groundUnits.update(
        dt,
        this.chunks,
        this.subSectorMap,
        this.navalUnits.ships,
        {
          onDamageSubSector: (subId, attackerId, raw, ap) => {
            this.damageSubSector(subId, attackerId, raw, ap);
          },
          onDamageStructure: (structureId, attackerId, raw, ap) => {
            this.damageStructure(structureId, attackerId, raw, ap);
          },
          onDamageAirport: (airportId, attackerId, raw, ap) => {
            this.damageAirport(airportId, attackerId, raw, ap, 1);
          },
          onFireTracer: (ownerId, colorHex, x1, y1, x2, y2) => {
            this.combatSystem.emitTracer(ownerId, colorHex, x1, y1, x2, y2, 0.16);
          },
        },
        this.obstacleGrid,
        this.pathfinder,
        buildingColliders,
        this.elapsedSec,
      );

      this.navalUnits.update(
        dt,
        this.chunks,
        this.subSectorMap,
        this.airUnits.jets,
        this.groundUnits.squads,
        {
          onDamageSubSector: (subId, attackerId, raw, ap) => {
            this.damageSubSector(subId, attackerId, raw, ap);
          },
          onDamageJet: (jetId, attackerId, raw, ap) => {
            this.airUnits.damageJet(jetId, attackerId, raw, ap);
          },
          onFireTracer: (ownerId, colorHex, x1, y1, x2, y2) => {
            this.combatSystem.emitTracer(ownerId, colorHex, x1, y1, x2, y2, 0.2);
          },
        },
        this.pathfinder,
        this.waterObstacles,
      );

      if (GAME_CONFIG.features.enableAirportsAndJets) {
        this.combatSystem.updateAaTurrets(dt, this.chunks, this.airUnits.jets, {
          getFactionColor,
          onDamageJet: (jetId, attackerId, raw, ap) => {
            this.airUnits.damageJet(jetId, attackerId, raw, ap);
          },
        });

        this.airUnits.update(
          dt,
          this.chunks,
          this.subSectorMap,
          {
            onDamageSubSector: (subId, attackerId, raw, ap) => {
              this.damageSubSector(subId, attackerId, raw, ap);
            },
            onDamageAirport: (airportId, attackerId, raw, ap, mult) => {
              this.damageAirport(airportId, attackerId, raw, ap, mult);
            },
            onDamageBuilding: (subId, buildingId, attackerId, raw, ap, mult) => {
              this.damageBuilding(subId, buildingId, attackerId, raw, ap, mult);
            },
            onJetDestroyed: () => {},
            onImpactVfx: () => {},
            onFireSfx: () => {},
          },
          this.navalUnits.ships
        );
      }
    }

    // Check configurable match countdown or 100% map capture
    const allCaptured = Array.from(this.subSectorMap.values()).every((s) => s.ownerId !== null);
    const timeExpired = this.elapsedSec >= this.matchDurationSec;
    let ended = false;
    if (allCaptured || timeExpired) {
      if (timeExpired) {
        this.elapsedSec = this.matchDurationSec;
      }
      this.phase = 'finished';
      ended = true;
      this.cachedSummary = buildMatchStandings(
        this.factions,
        this.world.totalSubSectors,
        this.roomSnapshot.mode,
        this.world.presetId,
        this.world.presetName,
        this.world.seed,
        'war-table',
        Math.round(this.elapsedSec * 10) / 10
      );
    }

    return {
      delta: this.buildStateDelta(),
      ended,
      summary: this.cachedSummary,
    };
  }

  public buildStateDelta(): SectorStateDelta {
    const reqObj: Record<string, number> = {};
    for (const [k, v] of this.requisitionByFaction.entries()) {
      reqObj[k] = Math.floor(v);
    }

    const subSectors: SectorStateDelta['subSectors'] = [];
    for (const ch of this.chunks) {
      for (const sub of ch.subSectors) {
        const placedCopy: SectorStateDelta['subSectors'][number]['placedByFaction'] = {};
        for (const [fid, lineMap] of Object.entries(sub.placedByFaction)) {
          placedCopy[fid] = {};
          for (const [idxStr, entry] of Object.entries(lineMap)) {
            placedCopy[fid][Number(idxStr)] = {
              lineIndex: entry.lineIndex,
              accuracyPct: entry.accuracyPct,
              tier: entry.tier,
              placedAtSec: entry.placedAtSec,
            };
          }
        }
        subSectors.push({
          id: sub.data.id,
          ownerId: sub.ownerId,
          hp: sub.hp,
          maxHp: sub.maxHp,
          armor: sub.armor,
          shieldCharges: sub.building?.shieldCharges ?? 0,
          placedByFaction: placedCopy,
        });
      }
    }

    let maxEmp = 0;
    for (const b of this.bots) {
      if (b.stunTimerSec > maxEmp) maxEmp = b.stunTimerSec;
    }
    for (const until of this.empDisruptedUntilByFaction.values()) {
      const rem = Math.max(0, until - this.elapsedSec);
      if (rem > maxEmp) maxEmp = rem;
    }

    const structures: SectorStructureDelta[] = [];
    for (const ch of this.chunks) {
      for (const ap of ch.airports) {
        structures.push({
          id: ap.id,
          type: 'airport',
          chunkIndex: ap.chunkIndex,
          subSectorId: ap.subSectorId,
          ownerId: ap.ownerId,
          x: Math.round(ap.x * 10) / 10,
          y: Math.round(ap.y * 10) / 10,
          hp: Math.round(ap.hp * 10) / 10,
          maxHp: ap.maxHp,
          armor: ap.armor,
        });
      }
      for (const st of ch.structures) {
        structures.push({
          id: st.id,
          type: st.type,
          chunkIndex: st.chunkIndex,
          subSectorId: st.subSectorId,
          ownerId: st.ownerId,
          x: Math.round(st.x * 10) / 10,
          y: Math.round(st.y * 10) / 10,
          hp: Math.round(st.hp * 10) / 10,
          maxHp: st.maxHp,
          armor: st.armor,
          turretAngle: st.turretAngle,
        });
      }
    }

    return {
      tick: this.tick,
      elapsedSec: Math.round(this.elapsedSec * 10) / 10,
      remainingSec: Math.max(0, Math.ceil(this.matchDurationSec - this.elapsedSec)),
      matchDurationSec: this.matchDurationSec,
      phase: this.phase,
      factions: this.factions.map((f) => ({ ...f })),
      requisitionByFaction: reqObj,
      subSectors,
      artilleryShells: this.projectileSystem.shells.map((s) => ({
        id: s.id,
        attackerId: s.attackerId,
        colorHex: s.colorHex,
        originX: s.originX,
        originY: s.originY,
        targetX: s.targetX,
        targetY: s.targetY,
        targetSubSectorId: s.targetSubSectorId,
        rawDamage: s.rawDamage,
        armorPiercing: s.armorPiercing,
        progress: s.progress,
        durationSec: s.durationSec,
        arcHeightPx: s.arcHeightPx,
      })),
      structures,
      groundUnits: this.groundUnits.squads.map((sq) => ({
        id: sq.id,
        unitId: sq.unitId,
        ownerId: sq.ownerId,
        colorHex: sq.colorHex,
        homeBarracksId: sq.homeBarracksId,
        landmassId: sq.landmassId,
        x: Math.round(sq.x * 10) / 10,
        y: Math.round(sq.y * 10) / 10,
        angle: sq.angle,
        hp: Math.round(sq.hp * 10) / 10,
        maxHp: sq.maxHp,
        state: sq.state,
        embarkedShipId: sq.embarkedShipId,
      })),
      navalUnits: this.navalUnits.ships.map((sh) => ({
        id: sh.id,
        unitId: sh.unitId,
        ownerId: sh.ownerId,
        colorHex: sh.colorHex,
        homeYardId: sh.homeYardId,
        x: Math.round(sh.x * 10) / 10,
        y: Math.round(sh.y * 10) / 10,
        angle: sh.angle,
        hp: Math.round(sh.hp * 10) / 10,
        maxHp: sh.maxHp,
        state: sh.state,
        embarkedSquadIds: [...sh.embarkedSquadIds],
      })),
      airUnits: this.airUnits.jets.map((j) => ({
        id: j.id,
        aircraftId: j.aircraftId,
        ownerId: j.ownerId,
        colorHex: j.colorHex,
        homeAirportId: j.homeAirportId,
        padIndex: j.padIndex,
        state: j.state,
        x: Math.round(j.x * 10) / 10,
        y: Math.round(j.y * 10) / 10,
        angle: j.angle,
        hp: Math.round(j.hp * 10) / 10,
        maxHp: j.maxHp,
        fuel: Math.round(j.fuel * 10) / 10,
        maxFuel: j.maxFuel,
        ammo: j.ammo,
        maxAmmo: j.maxAmmo,
        homeCarrierId: j.homeCarrierId ?? null,
      })),
      aaTracers: this.combatSystem.tracers.map((t) => ({
        id: t.id,
        ownerId: t.ownerId,
        colorHex: t.colorHex,
        x1: Math.round(t.x1 * 10) / 10,
        y1: Math.round(t.y1 * 10) / 10,
        x2: Math.round(t.x2 * 10) / 10,
        y2: Math.round(t.y2 * 10) / 10,
      })),
      bots: this.bots.map((b) => ({
        factionId: b.factionId,
        cursorX: Math.round(b.cursor.x * 10) / 10,
        cursorY: Math.round(b.cursor.y * 10) / 10,
        state: b.state,
        stunTimerSec: Math.round(b.stunTimerSec * 10) / 10,
      })),
      empRemainingSec: Math.round(maxEmp * 10) / 10,
      lastEventText: this.lastEventText,
      summary: this.cachedSummary,
    };
  }

  private isEmpDisrupted(factionId: string): boolean {
    const until = this.empDisruptedUntilByFaction.get(factionId) ?? 0;
    return until > this.elapsedSec;
  }

  private resolveSegmentIndex(sub: SubSectorRuntimeState, segmentId: number | string): number {
    if (typeof segmentId === 'number' && Number.isInteger(segmentId)) {
      return segmentId;
    }
    const asNum = Number(segmentId);
    if (Number.isInteger(asNum) && String(asNum) === String(segmentId).trim()) {
      return asNum;
    }
    const clean = String(segmentId).trim().toUpperCase();
    return sub.data.borderLines.findIndex((b) => b.code.toUpperCase() === clean);
  }

  private getFaction(factionId: string | null): FactionState | undefined {
    if (!factionId) return undefined;
    return this.factions.find((f) => f.id === factionId);
  }

  private getFactionRequisition(factionId: string): number {
    return this.requisitionByFaction.get(factionId) ?? 0;
  }

  private addFactionRequisition(factionId: string, delta: number): void {
    const next = Math.max(
      0,
      Math.min(GAME_CONFIG.tactical.maxRequisition, this.getFactionRequisition(factionId) + delta)
    );
    this.requisitionByFaction.set(factionId, next);
  }

  private getFactionModifiers(factionId: string) {
    let reqPerSec =
      this.roomSnapshot.mode === 'tactical' ? GAME_CONFIG.tactical.passiveRequisitionPerSec : 0;
    let scorePerSec = 0;
    let accuracyBonusPct = 0;
    let supportCostMultiplier = 1;

    if (this.roomSnapshot.mode === 'tactical') {
      for (const ch of this.chunks) {
        for (const sub of ch.subSectors) {
          if (sub.ownerId === factionId) {
            reqPerSec += GAME_CONFIG.tactical.passiveRequisitionPerSubSectorPerSec;
          }
          const b = sub.building;
          if (!b || b.ownerId !== factionId) continue;
          const def = getBuildingType(b.buildingId);
          reqPerSec += def.reqPerSec;
          scorePerSec += def.scorePerSec;
          accuracyBonusPct += def.accuracyBonusPct;
          supportCostMultiplier = Math.min(supportCostMultiplier, def.supportCostMultiplier);
        }
      }
    }
    return { reqPerSec, scorePerSec, accuracyBonusPct, supportCostMultiplier };
  }

  private hasAegisInChunk(chunkIndex: number, factionId: string): boolean {
    const ch = this.chunks[chunkIndex];
    if (!ch) return false;
    return ch.subSectors.some(
      (s) => s.building?.buildingId === 'aegis-shield' && s.building.ownerId === factionId
    );
  }

  private findChunkAegis(chunkIndex: number, ownerId: string) {
    const ch = this.chunks[chunkIndex];
    if (!ch) return null;
    for (const sub of ch.subSectors) {
      const b = sub.building;
      if (b && b.buildingId === 'aegis-shield' && b.ownerId === ownerId && b.shieldCharges > 0) {
        return b;
      }
    }
    return null;
  }

  private findNearestFriendlySubSector(factionId: string, targetPt: Point): SubSectorRuntimeState | null {
    let best: SubSectorRuntimeState | null = null;
    let bestDist = Infinity;
    for (const sub of this.subSectorMap.values()) {
      if (sub.ownerId !== factionId) continue;
      const d = Math.hypot(sub.data.centroid.x - targetPt.x, sub.data.centroid.y - targetPt.y);
      if (d < bestDist) {
        bestDist = d;
        best = sub;
      }
    }
    return best;
  }

  private recountFactionTotals(): void {
    for (const f of this.factions) {
      f.subSectorsClaimed = 0;
      f.buildingsHeld = 0;
    }
    for (const ch of this.chunks) {
      for (const sub of ch.subSectors) {
        if (sub.ownerId) {
          const f = this.getFaction(sub.ownerId);
          if (f) f.subSectorsClaimed += 1;
        }
        if (sub.building?.ownerId) {
          const f = this.getFaction(sub.building.ownerId);
          if (f) f.buildingsHeld += 1;
        }
      }
    }
  }

  private syncChunkSubSectorStats(chunkIndex: number): void {
    const ch = this.chunks[chunkIndex];
    if (!ch) return;
    for (const sub of ch.subSectors) {
      if (!sub.ownerId) {
        sub.hp = 0;
        sub.maxHp = COMBAT_CONFIG.subSector.baseHp;
        sub.armor = COMBAT_CONFIG.subSector.baseArmor;
        continue;
      }
      const stats = computeSubSectorMaxStats(this.hasAegisInChunk(chunkIndex, sub.ownerId));
      const deltaMax = stats.maxHp - sub.maxHp;
      sub.maxHp = stats.maxHp;
      sub.armor = stats.armor;
      if (deltaMax > 0) sub.hp = Math.min(sub.maxHp, Math.round((sub.hp + deltaMax) * 10) / 10);
      else sub.hp = Math.min(sub.maxHp, sub.hp);
    }
  }

  private attemptPlaceBorderLine(
    factionId: string,
    subSectorId: string,
    lineIndex: number,
    accuracyPct: number
  ): { ok: boolean; captured: boolean; tier?: 'perfect' | 'good' | 'miss' } {
    const sub = this.subSectorMap.get(subSectorId);
    const faction = this.getFaction(factionId);
    if (!sub || !faction) return { ok: false, captured: false };
    if (sub.ownerId !== null) return { ok: false, captured: false };
    const line = sub.data.borderLines[lineIndex];
    if (!line) return { ok: false, captured: false };

    const factionLines = (sub.placedByFaction[factionId] ??= {});
    if (factionLines[lineIndex]) return { ok: false, captured: false };

    const mods = this.getFactionModifiers(factionId);
    const evalRes = evaluateKnownAccuracy({
      accuracyPct,
      currentStreak: faction.streak,
      mode: this.roomSnapshot.mode,
      accuracyBonusPct: mods.accuracyBonusPct,
    });

    faction.attempts += 1;
    faction.totalAccuracy += evalRes.effectiveAccuracyPct;

    if (evalRes.tier === 'miss') {
      faction.streak = 0;
      faction.missCount += 1;
      return { ok: false, captured: false, tier: 'miss' };
    }

    factionLines[lineIndex] = {
      lineIndex,
      accuracyPct: evalRes.effectiveAccuracyPct,
      tier: evalRes.tier,
      placedAtSec: this.elapsedSec,
      flashTimer: 1,
    };

    faction.hits += 1;
    faction.score += evalRes.pointsAwarded;
    faction.streak = evalRes.streakAfter;
    faction.bestStreak = Math.max(faction.bestStreak, faction.streak);
    if (evalRes.tier === 'perfect') faction.perfectCount += 1;
    else faction.goodCount += 1;
    if (this.roomSnapshot.mode === 'tactical') {
      this.addFactionRequisition(factionId, evalRes.requisitionAwarded);
    }

    const placedCount = Object.keys(factionLines).length;
    const totalCount = sub.data.borderLines.length;
    let captured = false;
    if (placedCount >= totalCount) {
      this.finalizeSubSectorCapture(sub, faction);
      captured = true;
    }
    return { ok: true, captured, tier: evalRes.tier };
  }

  private finalizeSubSectorCapture(sub: SubSectorRuntimeState, winner: FactionState): void {
    const winnerPlacements = Object.values(sub.placedByFaction[winner.id] ?? {});
    const avgPlacementAccuracy =
      winnerPlacements.length > 0
        ? winnerPlacements.reduce((sum, entry) => sum + entry.accuracyPct, 0) / winnerPlacements.length
        : 0;
    const hasPerfectStreakBonus =
      winnerPlacements.length > 0 &&
      (winnerPlacements.every((entry) => entry.tier === 'perfect') ||
        (winner.streak >= GAME_CONFIG.tactical.perfectCaptureMinStreak &&
          avgPlacementAccuracy >= GAME_CONFIG.scoring.tiers.perfect.minAccuracy));
    const captureRequisition =
      this.roomSnapshot.mode === 'tactical'
        ? GAME_CONFIG.tactical.subSectorCaptureRequisition +
          (hasPerfectStreakBonus ? GAME_CONFIG.tactical.perfectCaptureRequisitionBonus : 0)
        : 0;
    if (captureRequisition > 0) {
      this.addFactionRequisition(winner.id, captureRequisition);
    }

    sub.ownerId = winner.id;
    sub.claimedAtSec = this.elapsedSec;
    sub.placedByFaction = {};
    for (let i = 0; i < sub.slotLockouts.length; i++) sub.slotLockouts[i] = 0;

    winner.racesWon += 1;
    winner.score += GAME_CONFIG.scoring.subSectorCaptureBonus;

    let bldgBonusLabel = '';
    if (sub.building) {
      const bDef = getBuildingType(sub.building.buildingId);
      sub.building.ownerId = winner.id;
      sub.building.hp = sub.building.maxHp;
      sub.building.shieldCharges = bDef.artilleryShieldCharges;
      winner.score += GAME_CONFIG.scoring.buildingCaptureBonus;
      bldgBonusLabel = ` · ${bDef.shortCode}`;
    }

    const stats = computeSubSectorMaxStats(this.hasAegisInChunk(sub.data.chunkIndex, winner.id));
    sub.maxHp = stats.maxHp;
    sub.hp = stats.maxHp;
    sub.armor = stats.armor;
    this.syncChunkSubSectorStats(sub.data.chunkIndex);
    this.recountFactionTotals();

    for (const bot of this.bots) {
      if (bot.targetSubSectorId === sub.data.id) {
        bot.targetSubSectorId = null;
        bot.targetLineIndex = null;
        bot.state = 'thinking';
        bot.timerSec = 0.35;
      }
    }

    this.lastEventText = `${winner.callsign} captured ${sub.data.code}${bldgBonusLabel}`;
  }

  private damageSubSector(
    subSectorId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number
  ): void {
    const sub = this.subSectorMap.get(subSectorId);
    if (!sub || !sub.ownerId || sub.ownerId === attackerId) return;

    const ownerId = sub.ownerId;
    const shield = this.findChunkAegis(sub.data.chunkIndex, ownerId);
    if (shield) {
      shield.shieldCharges = Math.max(0, shield.shieldCharges - 1);
      this.lastEventText = `Aegis Shield absorbed artillery hit on ${sub.data.code}`;
      return;
    }

    const dmg = applyDamageToTarget(sub.hp, sub.armor, rawDamage, armorPiercing);
    sub.hp = dmg.nextHp;

    if (!dmg.destroyed) {
      this.lastEventText = `Artillery damaged ${sub.data.code} (${Math.ceil(sub.hp)}/${sub.maxHp} HP)`;
      return;
    }

    // Penalize previous owner's score (clamped at 0) when a sub-sector is lost/neutralized
    const prevOwner = this.getFaction(ownerId);
    if (prevOwner) {
      prevOwner.score = Math.max(0, prevOwner.score - GAME_CONFIG.scoring.subSectorCaptureBonus);
    }

    // Remove airports & placed structures standing inside the neutralized sub-sector
    const ch = this.chunks[sub.data.chunkIndex];
    if (ch) {
      for (let i = ch.airports.length - 1; i >= 0; i--) {
        if (ch.airports[i].subSectorId === sub.data.id) {
          const ap = ch.airports[i];
          ch.airports.splice(i, 1);
          const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
          this.navGrid.setFootprintBlocked(ap.x, ap.y, r, false);
          this.pathfinder.invalidateIntersectingPaths(ap.x, ap.y, r);
          this.airUnits.reassignJetsFromAirport(ap.id, ap.ownerId, this.chunks);
        }
      }
      for (let i = ch.structures.length - 1; i >= 0; i--) {
        if (ch.structures[i].subSectorId === sub.data.id) {
          const st = ch.structures[i];
          ch.structures.splice(i, 1);
          const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[st.type];
          this.navGrid.setFootprintBlocked(st.x, st.y, r, false);
          this.pathfinder.invalidateIntersectingPaths(st.x, st.y, r);
        }
      }
    }

    sub.ownerId = null;
    sub.hp = 0;
    sub.maxHp = COMBAT_CONFIG.subSector.baseHp;
    sub.armor = COMBAT_CONFIG.subSector.baseArmor;
    sub.placedByFaction = {};
    for (let i = 0; i < sub.slotLockouts.length; i++) sub.slotLockouts[i] = 0;

    if (sub.building) {
      sub.building.ownerId = null;
      sub.building.shieldCharges = 0;
      sub.building.hp = sub.building.maxHp;
    }

    this.syncChunkSubSectorStats(sub.data.chunkIndex);
    this.recountFactionTotals();
    this.lastEventText = `${sub.data.code} neutralized — border lines re-opened!`;
  }

  private damageAirport(
    airportId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number = 1
  ): void {
    for (const ch of this.chunks) {
      const idx = ch.airports.findIndex((a) => a.id === airportId);
      if (idx === -1) continue;
      const ap = ch.airports[idx];
      if (ap.ownerId === attackerId) return;
      const res = applyDamageToTarget(ap.hp, ap.armor, rawDamage, armorPiercing, structureMultiplier);
      ap.hp = res.nextHp;
      ap.damageFlashTimer = 1;
      if (res.destroyed) {
        ch.airports.splice(idx, 1);
        const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
        this.navGrid.setFootprintBlocked(ap.x, ap.y, r, false);
        this.pathfinder.invalidateIntersectingPaths(ap.x, ap.y, r);
        this.airUnits.reassignJetsFromAirport(ap.id, ap.ownerId, this.chunks);
        this.lastEventText = `Airbase destroyed in sector ${ch.data.code}`;
      }
      return;
    }
  }

  private damageStructure(
    structureId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number = 1
  ): void {
    for (const ch of this.chunks) {
      const idx = ch.structures.findIndex((s) => s.id === structureId);
      if (idx === -1) continue;
      const st = ch.structures[idx];
      if (st.ownerId === attackerId) return;
      const res = applyDamageToTarget(st.hp, st.armor, rawDamage, armorPiercing, structureMultiplier);
      st.hp = res.nextHp;
      st.damageFlashTimer = 1;
      if (res.destroyed) {
        ch.structures.splice(idx, 1);
        const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[st.type];
        this.navGrid.setFootprintBlocked(st.x, st.y, r, false);
        this.pathfinder.invalidateIntersectingPaths(st.x, st.y, r);
        this.lastEventText = `${getStructureMeta(st.type).shortCode} destroyed`;
      }
      return;
    }
  }

  private damageBuilding(
    subSectorId: string,
    buildingId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number = 1
  ): void {
    const sub = this.subSectorMap.get(subSectorId);
    const b = sub?.building;
    if (!sub || !b || b.id !== buildingId || !b.ownerId || b.ownerId === attackerId) return;
    const res = applyDamageToTarget(b.hp, b.armor, rawDamage, armorPiercing, structureMultiplier);
    b.hp = res.nextHp;
    b.damageFlashTimer = 1;
    if (res.destroyed) {
      b.ownerId = null;
      b.shieldCharges = 0;
      b.hp = b.maxHp;
      this.syncChunkSubSectorStats(sub.data.chunkIndex);
      this.recountFactionTotals();
      this.lastEventText = `${getBuildingType(b.buildingId).shortCode} neutralized in ${sub.data.code}`;
    }
  }

  private updateProjectiles(dt: number): void {
    this.projectileSystem.update(dt, (shell) => {
      this.damageSubSector(
        shell.targetSubSectorId,
        shell.attackerId,
        shell.rawDamage,
        shell.armorPiercing
      );
    });
  }

  private buildBotCandidates(botFactionId: string): BotSubSectorCandidate[] {
    const out: BotSubSectorCandidate[] = [];
    for (const ch of this.chunks) {
      for (const sub of ch.subSectors) {
        if (sub.ownerId !== null) continue;
        const ownPlaced = sub.placedByFaction[botFactionId] ?? {};
        const available: number[] = [];
        for (let i = 0; i < sub.data.borderLines.length; i++) {
          if (!ownPlaced[i]) available.push(i);
        }
        if (available.length === 0) continue;

        let rivalMax = 0;
        for (const [fid, map] of Object.entries(sub.placedByFaction)) {
          if (fid === botFactionId) continue;
          const cnt = Object.keys(map).length;
          if (cnt > rivalMax) rivalMax = cnt;
        }
        out.push({
          subSector: sub,
          availableLineIndices: available,
          botPlacedCount: Object.keys(ownPlaced).length,
          rivalMaxPlacedCount: rivalMax,
          hasBuilding: sub.building !== null,
        });
      }
    }
    return out;
  }

  private updateBots(dt: number): void {
    for (const bot of this.bots) {
      const faction = this.getFaction(bot.factionId);
      if (!faction) continue;

      if (bot.stunTimerSec > 0) {
        bot.stunTimerSec = Math.max(0, bot.stunTimerSec - dt);
        bot.state = 'jammed';
        if (bot.stunTimerSec === 0) {
          bot.state = bot.targetSubSectorId ? 'moving' : 'thinking';
          bot.timerSec = Math.max(0.25, bot.timerSec);
        }
        continue;
      }

      const strategy = getBotStrategy(bot.difficulty);

      if (bot.targetSubSectorId && bot.targetLineIndex !== null) {
        const sub = this.subSectorMap.get(bot.targetSubSectorId);
        if (!sub || sub.ownerId !== null || sub.placedByFaction[bot.factionId]?.[bot.targetLineIndex]) {
          bot.targetSubSectorId = null;
          bot.targetLineIndex = null;
          bot.state = 'thinking';
          bot.timerSec = strategy.getThinkDelaySec(this.rng) * 0.45;
        }
      }

      if (bot.state === 'thinking') {
        bot.timerSec -= dt;
        if (bot.timerSec <= 0) {
          const pick = strategy.selectTarget(
            this.buildBotCandidates(bot.factionId),
            bot,
            this.roomSnapshot.mode,
            this.rng
          );
          if (pick) {
            bot.targetSubSectorId = pick.subSector.data.id;
            bot.targetLineIndex = pick.lineIndex;
            bot.state = 'moving';
            const outcome = strategy.rollPlacementOutcome(this.rng);
            bot.plannedAccuracyPct = outcome.accuracyPct;
            bot.willMiss = outcome.willMiss;
            bot.targetOffset = { x: (this.rng() - 0.5) * 14, y: (this.rng() - 0.5) * 14 };
          } else {
            bot.timerSec = 0.5;
          }
        }
        continue;
      }

      if (bot.state === 'moving' && bot.targetSubSectorId && bot.targetLineIndex !== null) {
        const sub = this.subSectorMap.get(bot.targetSubSectorId);
        const line = sub?.data.borderLines[bot.targetLineIndex];
        if (!sub || !line) {
          bot.state = 'thinking';
          continue;
        }
        const destX = line.mid.x + bot.targetOffset.x;
        const destY = line.mid.y + bot.targetOffset.y;
        const dx = destX - bot.cursor.x;
        const dy = destY - bot.cursor.y;
        const dist = Math.hypot(dx, dy);
        const step = strategy.getMoveSpeedPxPerSec() * dt;
        if (dist <= Math.max(8, step)) {
          bot.cursor.x = destX;
          bot.cursor.y = destY;
          bot.state = 'locking';
          const dur = strategy.getLockDurationSec(this.rng);
          bot.lockTotalSec = dur;
          bot.timerSec = dur;
        } else {
          bot.cursor.x += (dx / dist) * step;
          bot.cursor.y += (dy / dist) * step;
        }
        continue;
      }

      if (bot.state === 'locking' && bot.targetSubSectorId && bot.targetLineIndex !== null) {
        bot.timerSec -= dt;
        if (bot.timerSec <= 0) {
          const sub = this.subSectorMap.get(bot.targetSubSectorId);
          const line = sub?.data.borderLines[bot.targetLineIndex];
          if (sub && line && sub.ownerId === null) {
            this.attemptPlaceBorderLine(
              bot.factionId,
              sub.data.id,
              bot.targetLineIndex,
              bot.willMiss ? 50 : bot.plannedAccuracyPct
            );
          }
          bot.targetLineIndex = null;
          bot.state = 'thinking';
          bot.timerSec = strategy.getThinkDelaySec(this.rng);
        }
      }
    }
  }
}
