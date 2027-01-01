import { AIRCRAFT_LIST, getAircraftType, type AircraftId } from '@/src/config/aircraft';
import { getBuildingType, getStructureMeta, type BuildableStructureId } from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { sanitizeMatchDurationSec, type MatchDurationSec } from '@/src/config/economyConfig';
import { GAME_CONFIG, getStreakMultiplier, type GameFeatures } from '@/src/config/gameConfig';
import {
  DEFAULT_GRAPHICS_PREFERENCES,
  getEffectiveJetGraphicsMode,
  sanitizeGraphicsPreferences,
  type GraphicsPreferences,
} from '@/src/config/graphicsConfig';
import { getNavalUnitType, type NavalUnitId } from '@/src/config/navalUnits';
import {
  ABILITY_LIST,
  ABILITY_REGISTRY,
  computeEffectiveAbilityCost,
  type AbilityId,
  type IAbilityContext,
} from '@/src/config/tacticalRegistry';
import { resolveTheme, type IThemeConfig } from '@/src/config/theme';
import { getGroundUnitType, type GroundUnitId } from '@/src/config/units';
import { WORLD_CONFIG } from '@/src/config/worldConfig';
import { evaluateBorderLinePlacement, evaluateKnownAccuracy } from './accuracyEvaluator';
import { AirUnitController } from './airUnitController';
import { createBotEntity, getBotStrategy, isBotAirDoctrineEnabled } from './botController';
import { CameraController } from './camera';
import { applyDamageToTarget, computeSubSectorMaxStats } from './combatMath';
import {
  CombatSystem,
  findLandmassAtPoint,
  findNearestOpenWaterPoint,
  isPointInAnyLandmass,
} from './combatSystem';
import { pointInPolygon } from './geometry';
import { GroundUnitController } from './groundUnitController';
import { NavalUnitController } from './navalUnitController';
import { ProjectileSystem, type ArtilleryShell } from './projectileSystem';
import { tacticalRenderer } from './renderer';
import { createSeededRng } from './rng';
import { soundEngine } from './sound';
import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import { NAVIGATION_CONFIG } from '@/src/config/navigationConfig';
import { ObstacleSpatialGrid, type BuildingCollider } from './collision/ObstacleCollision';
import {
  buildChunkExclusionZones,
  buildSectorDropObstacles,
  placeRegionProps,
  type WaterObstacle,
} from './environment/ObstaclePlacer';
import { buildSectorDropNavGrid, NavGrid } from './navigation/NavGrid';
import { Pathfinder } from './navigation/Pathfinder';
import { VoxelWorldRenderer } from './environment/VoxelWorldRenderer';
import { spriteManager } from './spriteManager';
import { createShuffledOrder, generateWorld } from './worldGenerator';
import type { SectorStateDelta } from '@/backend/types';
import { buildMatchStandings } from './matchStandings';
import type { NetworkClient } from './NetworkClient';
import type {
  AaTracer,
  AircraftSnapshot,
  AircraftTargetRef,
  AirportInstance,
  BotEntity,
  BotSubSectorCandidate,
  ChunkRuntimeState,
  ChunkTabSnapshot,
  DragState,
  EngineSnapshot,
  FactionState,
  FloatingPopup,
  GamePhase,
  GroundUnit,
  MatchConfig,
  MatchSummary,
  NavalUnit,
  Particle,
  Point,
  RaceProgressEntry,
  SelectedSubSectorSnapshot,
  SelectedUnitRef,
  StructureInstance,
  SubSectorRuntimeState,
  TrayLineSlotSnapshot,
  WorldData,
} from './types';

export { buildMatchStandings };

type SnapshotListener = () => void;

/**
 * External pure-TypeScript 60fps simulation engine for the chunked 2048x2048 world.
 * Holds all canvas rendering, drag/pan/zoom physics, speed-race capture state, AI bots,
 * and air combat completely outside React state.
 */
export class GameEngine {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private viewportW = 1100;
  private viewportH = 820;
  private dpr = 1;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private resizeObserver: ResizeObserver | null = null;

  private config: MatchConfig;
  private features: GameFeatures;
  private theme: IThemeConfig;
  private graphics: GraphicsPreferences = DEFAULT_GRAPHICS_PREFERENCES;
  private world: WorldData;
  private chunks: ChunkRuntimeState[] = [];
  private subSectorMap = new Map<string, SubSectorRuntimeState>();
  private camera = new CameraController();
  private rng: () => number;

  private phase: GamePhase = 'idle';
  private elapsedSec = 0;
  private animTimeSec = 0;
  private hitstopTimer = 0;
  private shakeIntensity = 0;
  private finishedDelayTimer = 0;
  private summaryDispatched = false;

  private factions: FactionState[] = [];
  private requisitionByFaction = new Map<string, number>();
  private activeHumanFactionId = '';
  private bots: BotEntity[] = [];
  private botAirCooldownByFaction = new Map<string, number>();
  private airUnits = new AirUnitController();
  private groundUnits = new GroundUnitController();
  private navalUnits = new NavalUnitController();
  private combatSystem = new CombatSystem();
  private projectileSystem = new ProjectileSystem();
  private obstacleGrid: ObstacleSpatialGrid = new ObstacleSpatialGrid([]);
  private waterObstacles: WaterObstacle[] = [];
  private navGrid: NavGrid = new NavGrid(2048, 2048);
  private pathfinder: Pathfinder = new Pathfinder(this.navGrid);
  private airportSeq = 1;
  private structureSeq = 1;
  private matchDurationSec: MatchDurationSec = sanitizeMatchDurationSec(GAME_CONFIG.matchDurationSec);

  private focusedLandmassId: string | null = null;
  private selectedSubSectorId: string | null = null;
  private hoveredSubSectorId: string | null = null;
  private selectedUnit: SelectedUnitRef | null = null;
  private drag: DragState | null = null;
  private pointerScreen: Point | null = null;
  private pointerWorld: Point | null = null;

  private isCameraPanning = false;
  private panLastClient: Point | null = null;
  private panKeys = new Set<string>();
  private voxelCanvas: HTMLCanvasElement | null = null;
  private voxelRenderer: VoxelWorldRenderer | null = null;

  private activeAbility: AbilityId | null = null;
  private repairArmed = false;
  private airportPlacementArmed = false;
  private activeBuildStructure: BuildableStructureId | null = null;
  private aimingAircraftId: AircraftId | null = null;

  private popups: FloatingPopup[] = [];
  private popupSeq = 1;
  private particles: Particle[] = [];
  private lastEventText: string | null = null;

  private networkClient: NetworkClient | null = null;
  private mpBotTargets = new Map<string, Point>();
  private mpEmpDisruptedRemainingSec = 0;

  private listeners = new Set<SnapshotListener>();
  private lastSnapshotEmitMs = 0;
  private cachedSnapshot: EngineSnapshot;
  private onMatchComplete: ((summary: MatchSummary) => void) | null = null;

  constructor(initialConfig: MatchConfig) {
    this.config = initialConfig;
    this.features = { ...GAME_CONFIG.features, ...initialConfig.features };
    this.theme = resolveTheme(initialConfig.themeId);
    this.graphics = sanitizeGraphicsPreferences(initialConfig.graphics);
    this.camera.setIsometric(this.graphics.mode === 'voxel_3d');
    this.rng = createSeededRng(initialConfig.worldSeed);
    this.world = generateWorld(initialConfig.mapId, initialConfig.mode, initialConfig.worldSeed);
    this.initParticlePool();
    this.resetMatchState(false);
    this.cachedSnapshot = this.buildSnapshot();
  }

  private preloadActiveSpritePacks() {
    if (typeof window === 'undefined') return;
    if (!this.features.enableAirportsAndJets) return;
    if (getEffectiveJetGraphicsMode(this.graphics) === 'pixel_2d') {
      const uniquePacks = new Set(AIRCRAFT_LIST.map((a) => a.spritePackId));
      for (const packId of uniquePacks) {
        spriteManager.preloadPack(packId);
      }
    }
  }

  private initParticlePool() {
    this.particles = Array.from({ length: GAME_CONFIG.juice.particlePoolSize }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 3,
      color: '#FFFFFF',
    }));
  }

  subscribe = (listener: SnapshotListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): EngineSnapshot => this.cachedSnapshot;

  setOnMatchComplete(cb: (summary: MatchSummary) => void) {
    this.onMatchComplete = cb;
  }

  getObstacleGrid(): ObstacleSpatialGrid {
    return this.obstacleGrid;
  }

  private emitSnapshot(force = false) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this.lastSnapshotEmitMs < GAME_CONFIG.juice.uiSnapshotIntervalMs) return;
    this.lastSnapshotEmitMs = now;
    this.cachedSnapshot = this.buildSnapshot();
    for (const l of this.listeners) l();
  }

  private getFaction(factionId: string | null): FactionState | undefined {
    if (!factionId) return undefined;
    return this.factions.find((f) => f.id === factionId);
  }

  private getActiveHuman(): FactionState {
    return (
      this.factions.find((f) => f.id === this.activeHumanFactionId && f.isPlayer) ??
      this.factions.find((f) => f.isPlayer) ??
      this.factions[0]
    );
  }

  private getFactionRequisition(factionId: string): number {
    return this.requisitionByFaction.get(factionId) ?? 0;
  }

  private addFactionRequisition(factionId: string, delta: number) {
    const next = Math.max(
      0,
      Math.min(GAME_CONFIG.tactical.maxRequisition, this.getFactionRequisition(factionId) + delta),
    );
    this.requisitionByFaction.set(factionId, next);
  }

  private resetMatchState(startPlaying: boolean) {
    this.matchDurationSec = sanitizeMatchDurationSec(
      this.config.matchDurationSec ?? GAME_CONFIG.matchDurationSec,
    );
    this.rng = createSeededRng((this.config.worldSeed ^ 0x9e3779b1) >>> 0);
    this.world = generateWorld(this.config.mapId, this.config.mode, this.config.worldSeed);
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
            this.config.worldSeed + chunkData.chunkIndex * 97 + si * 31,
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
          building: data.building ? { ...data.building, ownerId: null, shieldCharges: 0 } : null,
        };
        this.subSectorMap.set(data.id, state);
        return state;
      });
      return { data: chunkData, subSectors, airports: [], structures: [] };
    });

    const mpLocalSlot = this.config.multiplayer?.localSlot;
    this.factions = this.config.roster.map((slot) => ({
      id: slot.id,
      callsign: slot.name,
      colorHex: slot.colorHex,
      isPlayer: mpLocalSlot ? slot.id === mpLocalSlot : slot.type === 'human',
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
    }));

    this.requisitionByFaction.clear();
    this.botAirCooldownByFaction.clear();
    for (const f of this.factions) {
      this.requisitionByFaction.set(
        f.id,
        this.config.mode === 'tactical' ? GAME_CONFIG.tactical.startingRequisition : 0,
      );
      if (!f.isPlayer) this.botAirCooldownByFaction.set(f.id, 3.0 + this.rng() * 2.5);
    }

    const firstHuman = this.factions.find((f) => f.isPlayer) ?? this.factions[0];
    this.activeHumanFactionId = firstHuman?.id ?? '';

    this.bots = this.factions
      .filter((f) => f.type === 'ai')
      .map((f, idx) => {
        const ch = this.chunks[idx % this.chunks.length];
        const spawn = ch ? { x: ch.data.x + ch.data.size * 0.5, y: ch.data.y + ch.data.size * 0.5 } : { x: 1024, y: 1024 };
        return createBotEntity({
          factionId: f.id,
          difficulty: f.difficulty,
          spawnX: spawn.x,
          spawnY: spawn.y,
          initialDelaySec: 0.7 + idx * 0.55,
        });
      });

    this.airUnits.clear();
    this.groundUnits.clear();
    this.navalUnits.clear();
    this.combatSystem.clear();
    this.projectileSystem.clear();
    this.airportSeq = 1;
    this.structureSeq = 1;
    this.selectedSubSectorId = null;
    this.hoveredSubSectorId = null;
    this.selectedUnit = null;
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.activeBuildStructure = null;
    this.aimingAircraftId = null;
    this.popups = [];
    for (const p of this.particles) p.active = false;

    this.elapsedSec = 0;
    this.hitstopTimer = 0;
    this.shakeIntensity = 0;
    this.finishedDelayTimer = 0;
    this.summaryDispatched = false;
    this.lastEventText = 'Click any landmass to focus, then claim sub-sector borders';
    this.phase = startPlaying ? 'playing' : 'idle';
    if (typeof document !== 'undefined') {
      document.body.dataset.state = startPlaying ? 'playing' : 'title';
    }

    tacticalRenderer.clearCaches();
    this.snapCameraOverview();
  }

  configureAndStart(nextConfig: MatchConfig) {
    this.config = nextConfig;
    this.features = { ...GAME_CONFIG.features, ...nextConfig.features };
    this.theme = resolveTheme(nextConfig.themeId);
    this.graphics = sanitizeGraphicsPreferences(nextConfig.graphics);
    this.camera.setIsometric(this.graphics.mode === 'voxel_3d');
    this.preloadActiveSpritePacks();
    this.resetMatchState(true);
    this.emitSnapshot(true);
  }

  startMatch() {
    this.phase = 'playing';
    if (typeof document !== 'undefined') document.body.dataset.state = 'playing';
    this.emitSnapshot(true);
  }

  attachMultiplayer(client: NetworkClient, localSlot: string) {
    this.networkClient = client;
    this.activeHumanFactionId = localSlot;
    this.mpBotTargets.clear();
    this.mpEmpDisruptedRemainingSec = 0;
    for (const f of this.factions) {
      f.isPlayer = f.id === localSlot;
    }
    this.emitSnapshot(true);
  }

  detachMultiplayer() {
    this.networkClient = null;
    this.mpBotTargets.clear();
    this.mpEmpDisruptedRemainingSec = 0;
  }

  private isMultiplayer(): boolean {
    return this.networkClient !== null || Boolean(this.config.multiplayer);
  }

  restartMatch() {
    if (this.isMultiplayer()) return;
    this.resetMatchState(true);
    this.emitSnapshot(true);
  }

  setTheme(themeId: string) {
    this.theme = resolveTheme(themeId);
    tacticalRenderer.clearCaches();
  }

  setGraphics(graphics: GraphicsPreferences) {
    this.graphics = sanitizeGraphicsPreferences(graphics);
    this.camera.setIsometric(this.graphics.mode === 'voxel_3d');
    this.preloadActiveSpritePacks();
  }

  setMuted(muted: boolean) {
    soundEngine.setMuted(muted);
  }

  setActiveHumanFaction(factionId: string) {
    if (this.isMultiplayer()) return;
    const f = this.factions.find((x) => x.id === factionId && x.isPlayer);
    if (!f) return;
    this.activeHumanFactionId = f.id;
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.aimingAircraftId = null;
    this.emitSnapshot(true);
  }

  togglePause() {
    if (this.isMultiplayer()) return;
    if (this.phase === 'playing') {
      this.phase = 'paused';
      this.drag = null;
      if (typeof document !== 'undefined') document.body.dataset.state = 'paused';
      this.emitSnapshot(true);
    } else if (this.phase === 'paused') {
      this.phase = 'playing';
      this.lastFrameMs = performance.now();
      if (typeof document !== 'undefined') document.body.dataset.state = 'playing';
      this.emitSnapshot(true);
    }
  }

  attachCanvas(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    this.snapCameraOverview();
    this.preloadActiveSpritePacks();
    window.addEventListener('resize', this.resize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    }
    this.lastFrameMs = performance.now();
    if (this.rafId === null) this.rafId = requestAnimationFrame(this.loop);
  }

  attachVoxelCanvas(canvas: HTMLCanvasElement | null) {
    if (!canvas) {
      this.detachVoxelCanvas();
      return;
    }
    if (this.voxelCanvas === canvas && this.voxelRenderer) return;
    this.detachVoxelCanvas();
    this.voxelCanvas = canvas;
    this.voxelRenderer = new VoxelWorldRenderer();
    this.voxelRenderer.attachCanvas(canvas);
  }

  detachVoxelCanvas() {
    if (this.voxelRenderer) {
      this.voxelRenderer.dispose();
      this.voxelRenderer = null;
    }
    this.voxelCanvas = null;
  }

  rotateCameraBy(deltaYawDeg: number, deltaPitchDeg = 0) {
    this.camera.rotateBy(deltaYawDeg, deltaPitchDeg);
  }

  rotateCameraStep(dir: -1 | 1) {
    this.camera.rotateStep45(dir);
  }

  resetCameraView() {
    this.camera.resetOrientation();
    this.showOverview();
  }

  detachCanvas() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.resize);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.detachVoxelCanvas();
    this.canvas = null;
    this.ctx = null;
  }

  resize = () => {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    this.viewportW = Math.round(rect.width);
    this.viewportH = Math.round(rect.height);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.viewportW * this.dpr);
    this.canvas.height = Math.round(this.viewportH * this.dpr);
    if (this.ctx) this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.camera.updateBounds(this.viewportW, this.viewportH);
  };

  private snapCameraOverview() {
    this.camera.updateBounds(this.viewportW, this.viewportH);
    const fit = this.camera.computeFitZoom(
      this.world.worldWidth,
      this.world.worldHeight,
      this.viewportW,
      this.viewportH,
      WORLD_CONFIG.camera.overviewPadding,
    );
    this.camera.snapTo({
      x: this.world.worldWidth * 0.5,
      y: this.world.worldHeight * 0.5,
      zoom: fit,
    });
  }

  showOverview() {
    this.focusedLandmassId = null;
    this.selectedSubSectorId = null;
    this.drag = null;
    const fit = this.camera.computeFitZoom(
      this.world.worldWidth,
      this.world.worldHeight,
      this.viewportW,
      this.viewportH,
      WORLD_CONFIG.camera.overviewPadding,
    );
    this.camera.setTarget({
      x: this.world.worldWidth * 0.5,
      y: this.world.worldHeight * 0.5,
      zoom: fit,
    });
    this.emitSnapshot(true);
  }

  focusChunk(chunkIndex: number) {
    const ch = this.chunks[chunkIndex];
    if (!ch) return;
    this.focusedLandmassId = null;
    this.selectedSubSectorId = null;
    this.drag = null;
    const fit = this.camera.computeFitZoom(
      ch.data.size,
      ch.data.size,
      this.viewportW,
      this.viewportH,
      WORLD_CONFIG.camera.chunkFocusPadding,
    );
    this.camera.setTarget({
      x: ch.data.x + ch.data.size * 0.5,
      y: ch.data.y + ch.data.size * 0.5,
      zoom: fit,
    });
    this.emitSnapshot(true);
  }

  private findLandmassById(landmassId: string | null) {
    if (!landmassId) return null;
    for (const ch of this.chunks) {
      const found = ch.data.landmasses.find((lm) => lm.id === landmassId);
      if (found) return { chunk: ch, landmass: found };
    }
    return null;
  }

  private findLandmassAt(worldPt: Point) {
    for (const ch of this.chunks) {
      if (
        worldPt.x < ch.data.bounds.minX ||
        worldPt.x > ch.data.bounds.maxX ||
        worldPt.y < ch.data.bounds.minY ||
        worldPt.y > ch.data.bounds.maxY
      ) {
        continue;
      }
      for (const lm of ch.data.landmasses) {
        if (
          worldPt.x < lm.bounds.minX ||
          worldPt.x > lm.bounds.maxX ||
          worldPt.y < lm.bounds.minY ||
          worldPt.y > lm.bounds.maxY
        ) {
          continue;
        }
        if (pointInPolygon(worldPt, lm.outline)) {
          return { chunk: ch, landmass: lm };
        }
      }
    }
    return null;
  }

  focusLandmass(landmassId: string) {
    const entry = this.findLandmassById(landmassId);
    if (!entry) return;
    const { landmass } = entry;
    this.focusedLandmassId = landmass.id;
    this.selectedSubSectorId = null;
    this.drag = null;

    const boxW = Math.max(260, landmass.bounds.width * 1.18);
    const boxH = Math.max(260, landmass.bounds.height * 1.18);
    const fit = this.camera.computeFitZoom(
      boxW,
      boxH,
      this.viewportW,
      this.viewportH,
      0.86,
    );
    this.camera.setTarget({
      x: landmass.center.x,
      y: landmass.center.y,
      zoom: Math.min(WORLD_CONFIG.camera.maxZoom * 0.88, fit),
    });
    this.emitSnapshot(true);
  }

  backToIsland() {
    if (this.drag) {
      this.drag = null;
      this.emitSnapshot(true);
      return;
    }
    if (this.selectedSubSectorId && this.focusedLandmassId) {
      this.focusLandmass(this.focusedLandmassId);
      return;
    }
    if (this.focusedLandmassId) {
      this.showOverview();
    }
  }

  selectSubSector(subSectorId: string | null, focusCamera = false) {
    if (subSectorId === null) {
      this.selectedSubSectorId = null;
      this.drag = null;
      this.emitSnapshot(true);
      return;
    }
    const sub = this.subSectorMap.get(subSectorId);
    if (!sub) return;
    if (this.selectedSubSectorId !== subSectorId) {
      this.drag = null;
    }
    this.focusedLandmassId = sub.data.landmassId;
    this.selectedSubSectorId = subSectorId;

    if (focusCamera) {
      const boxW = Math.max(210, sub.data.bounds.width * 1.38);
      const boxH = Math.max(210, sub.data.bounds.height * 1.38);
      const fit = this.camera.computeFitZoom(
        boxW,
        boxH,
        this.viewportW,
        this.viewportH,
        WORLD_CONFIG.camera.subSectorFocusPadding,
      );
      this.camera.setTarget({
        x: sub.data.centroid.x,
        y: sub.data.centroid.y,
        zoom: Math.min(WORLD_CONFIG.camera.maxZoom, Math.max(this.camera.zoom, fit)),
      });
    }
    this.emitSnapshot(true);
  }

  zoomIn() {
    this.camera.zoomByStep(1, this.viewportW, this.viewportH);
    this.emitSnapshot(true);
  }

  zoomOut() {
    this.camera.zoomByStep(-1, this.viewportW, this.viewportH);
    this.emitSnapshot(true);
  }

  handleWheel(clientX: number, clientY: number, deltaY: number) {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const step = WORLD_CONFIG.camera.wheelZoomStep;
    const factor = deltaY < 0 ? 1 + step : 1 / (1 + step);
    this.camera.zoomAt(factor, sx, sy, this.viewportW, this.viewportH);
    this.emitSnapshot(false);
  }

  handlePinchZoom(
    factor: number,
    midClientX: number,
    midClientY: number,
    panDxPx: number,
    panDyPx: number,
  ) {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.camera.pinchZoomAt(
      factor,
      midClientX - rect.left,
      midClientY - rect.top,
      panDxPx,
      panDyPx,
      this.viewportW,
      this.viewportH,
    );
    this.emitSnapshot(false);
  }

  clearPointer() {
    this.pointerScreen = null;
    this.pointerWorld = null;
  }

  hasSelectedLine(): boolean {
    return this.drag !== null;
  }

  setPanKey(key: string, pressed: boolean) {
    const k = key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      if (pressed) this.panKeys.add(k);
      else this.panKeys.delete(k);
    }
  }

  beginCameraPan(clientX: number, clientY: number) {
    this.isCameraPanning = true;
    this.panLastClient = { x: clientX, y: clientY };
  }

  endCameraPan() {
    this.isCameraPanning = false;
    this.panLastClient = null;
  }

  private screenClientToWorld(clientX: number, clientY: number): Point | null {
    if (!this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    return this.camera.screenToWorld(
      clientX - rect.left,
      clientY - rect.top,
      this.viewportW,
      this.viewportH,
    );
  }

  private findSubSectorAt(worldPt: Point): SubSectorRuntimeState | null {
    for (const ch of this.chunks) {
      if (
        worldPt.x < ch.data.bounds.minX ||
        worldPt.x > ch.data.bounds.maxX ||
        worldPt.y < ch.data.bounds.minY ||
        worldPt.y > ch.data.bounds.maxY
      ) {
        continue;
      }
      for (const sub of ch.subSectors) {
        if (
          worldPt.x < sub.data.bounds.minX ||
          worldPt.x > sub.data.bounds.maxX ||
          worldPt.y < sub.data.bounds.minY ||
          worldPt.y > sub.data.bounds.maxY
        ) {
          continue;
        }
        if (pointInPolygon(worldPt, sub.data.polygon)) {
          return sub;
        }
      }
    }
    return null;
  }

  private getFactionModifiers(factionId: string) {
    let reqPerSec = this.config.mode === 'tactical' ? GAME_CONFIG.tactical.passiveRequisitionPerSec : 0;
    let scorePerSec = 0;
    let accuracyBonusPct = 0;
    let supportCostMultiplier = 1;

    if (this.config.mode === 'tactical') {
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
      (s) => s.building?.buildingId === 'aegis-shield' && s.building.ownerId === factionId,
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

  private recountFactionTotals() {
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

  private syncChunkSubSectorStats(chunkIndex: number) {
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

  /**
   * Simultaneous speed-race border line placement.
   * Partial lines NEVER fill the sub-sector interior. The FIRST faction to place all
   * border lines wins the entire sub-sector immediately and clears rivals' partial lines.
   */
  attemptPlaceBorderLine(
    factionId: string,
    subSectorId: string,
    lineIndex: number,
    dropWorldPt: Point,
    knownAccuracyPct?: number,
  ): { ok: boolean; captured: boolean; tier?: 'perfect' | 'good' | 'miss' } {
    const sub = this.subSectorMap.get(subSectorId);
    const faction = this.getFaction(factionId);
    if (!sub || !faction) return { ok: false, captured: false };
    if (sub.ownerId !== null) return { ok: false, captured: false };
    const line = sub.data.borderLines[lineIndex];
    if (!line) return { ok: false, captured: false };

    const factionLines = (sub.placedByFaction[factionId] ??= {});
    if (factionLines[lineIndex]) return { ok: false, captured: false };

    if (faction.isPlayer && sub.slotLockouts[lineIndex] > 0) {
      return { ok: false, captured: false };
    }

    const mods = this.getFactionModifiers(factionId);
    const evalRes =
      knownAccuracyPct !== undefined
        ? evaluateKnownAccuracy({
            accuracyPct: knownAccuracyPct,
            currentStreak: faction.streak,
            mode: this.config.mode,
            accuracyBonusPct: mods.accuracyBonusPct,
          })
        : evaluateBorderLinePlacement({
            line,
            dropWorldCenter: dropWorldPt,
            currentStreak: faction.streak,
            mode: this.config.mode,
            accuracyBonusPct: mods.accuracyBonusPct,
          });

    // Remote multiplayer: evaluate locally for responsive VFX/feedback, then forward to authoritative server
    if (this.networkClient && factionId === this.activeHumanFactionId) {
      faction.attempts += 1;
      faction.totalAccuracy += evalRes.effectiveAccuracyPct;
      const tierUpper =
        evalRes.tier === 'perfect' ? 'PERFECT' : evalRes.tier === 'good' ? 'GOOD' : 'MISS';

      if (evalRes.tier === 'miss') {
        faction.streak = 0;
        faction.missCount += 1;
        sub.slotLockouts[lineIndex] = GAME_CONFIG.scoring.missLockoutSeconds;
        soundEngine.playMiss();
        this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeMiss);
        this.spawnPopup('MISS', line.code, dropWorldPt.x, dropWorldPt.y, this.theme.ui.danger, 0.85);
      } else {
        if (evalRes.tier === 'perfect') {
          soundEngine.playPerfect();
          this.hitstopTimer = GAME_CONFIG.juice.hitstopPerfectSec;
          this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakePerfect);
        } else {
          soundEngine.playGood();
          this.hitstopTimer = GAME_CONFIG.juice.hitstopGoodSec;
        }
        this.spawnParticles(line.mid.x, line.mid.y, 14, faction.colorHex, 155);
        this.spawnPopup(
          line.code,
          evalRes.label,
          line.mid.x,
          line.mid.y - 10,
          faction.colorHex,
          0.85,
        );
      }

      this.networkClient.sendPlaceLine(
        subSectorId,
        lineIndex,
        tierUpper,
        evalRes.effectiveAccuracyPct,
      );
      this.emitSnapshot(true);
      return {
        ok: evalRes.tier !== 'miss',
        captured: false,
        tier: evalRes.tier,
      };
    }

    faction.attempts += 1;
    faction.totalAccuracy += evalRes.effectiveAccuracyPct;

    if (evalRes.tier === 'miss') {
      faction.streak = 0;
      faction.missCount += 1;
      if (faction.isPlayer) {
        sub.slotLockouts[lineIndex] = GAME_CONFIG.scoring.missLockoutSeconds;
        soundEngine.playMiss();
        this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeMiss);
        this.spawnPopup('MISS', line.code, dropWorldPt.x, dropWorldPt.y, this.theme.ui.danger, 0.85);
      }
      this.emitSnapshot(true);
      return { ok: false, captured: false, tier: 'miss' };
    }

    // Record placed line for this faction ONLY (interior stays uncolored until 100% done!)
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
    if (this.config.mode === 'tactical') {
      this.addFactionRequisition(factionId, evalRes.requisitionAwarded);
    }

    const placedCount = Object.keys(factionLines).length;
    const totalCount = sub.data.borderLines.length;

    if (faction.isPlayer) {
      if (evalRes.tier === 'perfect') {
        soundEngine.playPerfect();
        this.hitstopTimer = GAME_CONFIG.juice.hitstopPerfectSec;
        this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakePerfect);
      } else {
        soundEngine.playGood();
        this.hitstopTimer = GAME_CONFIG.juice.hitstopGoodSec;
      }
      this.spawnParticles(line.mid.x, line.mid.y, 14, faction.colorHex, 155);
      this.spawnPopup(
        `${line.code} · ${placedCount}/${totalCount}`,
        evalRes.label,
        line.mid.x,
        line.mid.y - 10,
        faction.colorHex,
        0.85,
      );
    } else {
      soundEngine.playBotClaim();
      this.spawnParticles(line.mid.x, line.mid.y, 8, faction.colorHex, 120);
    }

    // WINNER TAKES ALL when all border lines are snapped!
    let captured = false;
    if (placedCount >= totalCount) {
      this.finalizeSubSectorCapture(sub, faction);
      captured = true;
    }

    this.emitSnapshot(true);
    return { ok: true, captured, tier: evalRes.tier };
  }

  private finalizeSubSectorCapture(sub: SubSectorRuntimeState, winner: FactionState) {
    // Evaluate capture Requisition burst & PERFECT streak bonus before clearing race placements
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
      this.config.mode === 'tactical'
        ? GAME_CONFIG.tactical.subSectorCaptureRequisition +
          (hasPerfectStreakBonus ? GAME_CONFIG.tactical.perfectCaptureRequisitionBonus : 0)
        : 0;
    if (captureRequisition > 0) {
      this.addFactionRequisition(winner.id, captureRequisition);
    }

    sub.ownerId = winner.id;
    sub.claimedAtSec = this.elapsedSec;
    sub.captureFlashTimer = 1;
    sub.placedByFaction = {}; // Clear every rival's incomplete lines immediately!
    for (let i = 0; i < sub.slotLockouts.length; i++) sub.slotLockouts[i] = 0;

    // Award race win bonus
    winner.racesWon += 1;
    winner.score += GAME_CONFIG.scoring.subSectorCaptureBonus;

    // Grant control of interior strategic building if present
    let bldgBonusLabel = '';
    if (sub.building) {
      const bDef = getBuildingType(sub.building.buildingId);
      sub.building.ownerId = winner.id;
      sub.building.hp = sub.building.maxHp;
      sub.building.shieldCharges = bDef.artilleryShieldCharges;
      sub.building.pulseTimer = 1;
      winner.score += GAME_CONFIG.scoring.buildingCaptureBonus;
      bldgBonusLabel = ` · ${bDef.shortCode}`;
    }

    // Initialize fortified HP & Armor (boosted by Aegis Shield in same chunk)
    const stats = computeSubSectorMaxStats(this.hasAegisInChunk(sub.data.chunkIndex, winner.id));
    sub.maxHp = stats.maxHp;
    sub.hp = stats.maxHp;
    sub.armor = stats.armor;
    this.syncChunkSubSectorStats(sub.data.chunkIndex);
    this.recountFactionTotals();

    // Cancel drag if player was dragging a line for the newly captured sub-sector
    if (this.drag?.subSectorId === sub.data.id) {
      this.drag = null;
    }

    // Cancel any AI bot currently racing this sub-sector
    for (const bot of this.bots) {
      if (bot.targetSubSectorId === sub.data.id) {
        bot.targetSubSectorId = null;
        bot.targetLineIndex = null;
        bot.state = 'thinking';
        bot.timerSec = 0.35;
      }
    }

    this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 28, winner.colorHex, 235);
    if (winner.isPlayer && captureRequisition > 0) {
      this.spawnPopup(
        `+${captureRequisition} REQ`,
        hasPerfectStreakBonus ? 'PERFECT STREAK' : undefined,
        sub.data.centroid.x,
        sub.data.centroid.y - 16,
        this.theme.ui.warning,
        1.05,
      );
    }
    this.spawnPopup(
      `${winner.callsign} CAPTURED!`,
      `${sub.data.code}${bldgBonusLabel} · +${GAME_CONFIG.scoring.subSectorCaptureBonus}`,
      sub.data.centroid.x,
      winner.isPlayer && captureRequisition > 0 ? sub.data.centroid.y + 12 : sub.data.centroid.y,
      winner.colorHex,
      1.05,
    );
    if (winner.isPlayer) {
      soundEngine.playLiberation();
      this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakePerfect + 3);
    }
    this.lastEventText = `${winner.callsign} captured ${sub.data.code}${bldgBonusLabel}`;
    this.checkMatchCompletion();
  }

  /**
   * Damages a captured sub-sector with armor mitigation; neutralizes at 0 HP
   * so color clears, buildings release, airports drop, and border lines re-open for racing!
   */
  damageSubSector(
    subSectorId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    sourceLabel: string,
  ): 'destroyed' | 'damaged' | 'shielded' | 'invalid' {
    const sub = this.subSectorMap.get(subSectorId);
    if (!sub || !sub.ownerId || sub.ownerId === attackerId) return 'invalid';

    const ownerId = sub.ownerId;
    if (sourceLabel === 'ARTILLERY') {
      const shield = this.findChunkAegis(sub.data.chunkIndex, ownerId);
      if (shield) {
        shield.shieldCharges = Math.max(0, shield.shieldCharges - 1);
        shield.pulseTimer = 1;
        soundEngine.playGood();
        this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 22, '#A855F7', 190);
        this.spawnPopup(
          'SHIELD BLOCKED!',
          'Aegis absorbed shell',
          sub.data.centroid.x,
          sub.data.centroid.y,
          '#A855F7',
          1.0,
        );
        this.lastEventText = `Aegis Shield absorbed artillery hit on ${sub.data.code}`;
        this.emitSnapshot(true);
        return 'shielded';
      }
    }

    const dmg = applyDamageToTarget(sub.hp, sub.armor, rawDamage, armorPiercing);
    sub.hp = dmg.nextHp;
    sub.damageFlashTimer = 1;

    if (sourceLabel === 'ARTILLERY') {
      soundEngine.playExplosion();
      this.hitstopTimer = GAME_CONFIG.juice.hitstopArtillerySec;
      this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeArtillery);
    }

    if (!dmg.destroyed) {
      this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 12, this.theme.ui.danger, 155);
      if (sourceLabel === 'ARTILLERY') {
        this.spawnPopup(
          `-${Math.round(dmg.damageDealt)} HP`,
          `${sub.data.code} · ${Math.ceil(sub.hp)}/${sub.maxHp}`,
          sub.data.centroid.x,
          sub.data.centroid.y,
          this.theme.ui.warning,
          0.95,
        );
      }
      this.emitSnapshot(true);
      return 'damaged';
    }

    // 0 HP -> NEUTRALIZE SUB-SECTOR & RE-OPEN FOR SPEED-RACE!
    sub.ownerId = null;
    sub.hp = 0;
    sub.maxHp = COMBAT_CONFIG.subSector.baseHp;
    sub.armor = COMBAT_CONFIG.subSector.baseArmor;
    sub.placedByFaction = {};
    sub.scorchTimer = 1;
    for (let i = 0; i < sub.slotLockouts.length; i++) sub.slotLockouts[i] = 0;

    if (sub.building) {
      sub.building.ownerId = null;
      sub.building.shieldCharges = 0;
      sub.building.hp = sub.building.maxHp;
      sub.building.pulseTimer = 1;
    }

    // Score penalty on sector loss (clamped to minimum 0)
    const prevOwner = this.getFaction(ownerId);
    if (prevOwner) {
      prevOwner.score = Math.max(0, prevOwner.score - GAME_CONFIG.scoring.subSectorCaptureBonus);
    }

    // Destroy any Airport and combined-arms Structures stationed inside this neutralized sub-sector
    const ch = this.chunks[sub.data.chunkIndex];
    if (ch) {
      for (let i = ch.airports.length - 1; i >= 0; i--) {
        const ap = ch.airports[i];
        if (ap.subSectorId === sub.data.id) {
          ch.airports.splice(i, 1);
          const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
          this.navGrid.setFootprintBlocked(ap.x, ap.y, r, false);
          this.pathfinder.invalidateIntersectingPaths(ap.x, ap.y, r);
          this.airUnits.reassignJetsFromAirport(ap.id, ap.ownerId, this.chunks);
        }
      }
      for (let i = ch.structures.length - 1; i >= 0; i--) {
        const st = ch.structures[i];
        if (st.subSectorId === sub.data.id) {
          ch.structures.splice(i, 1);
          const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[st.type];
          this.navGrid.setFootprintBlocked(st.x, st.y, r, false);
          this.pathfinder.invalidateIntersectingPaths(st.x, st.y, r);
        }
      }
    }

    this.syncChunkSubSectorStats(sub.data.chunkIndex);
    this.recountFactionTotals();

    soundEngine.playExplosion();
    this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeArtillery);
    this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 40, this.theme.ui.danger, 270);
    this.spawnPopup(
      'NEUTRALIZED!',
      `${sub.data.code} open for capture`,
      sub.data.centroid.x,
      sub.data.centroid.y,
      this.theme.ui.danger,
      1.15,
    );
    this.lastEventText = `${sub.data.code} neutralized — border lines re-opened!`;
    this.emitSnapshot(true);
    return 'destroyed';
  }

  private damageAirport(
    airportId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number,
  ) {
    for (const ch of this.chunks) {
      const idx = ch.airports.findIndex((a) => a.id === airportId);
      if (idx === -1) continue;
      const ap = ch.airports[idx];
      if (ap.ownerId === attackerId) return;
      const dmg = applyDamageToTarget(ap.hp, ap.armor, rawDamage, armorPiercing, structureMultiplier);
      ap.hp = dmg.nextHp;
      ap.damageFlashTimer = 1;
      if (dmg.destroyed) {
        ch.airports.splice(idx, 1);
        const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
        this.navGrid.setFootprintBlocked(ap.x, ap.y, r, false);
        this.pathfinder.invalidateIntersectingPaths(ap.x, ap.y, r);
        this.airUnits.reassignJetsFromAirport(ap.id, ap.ownerId, this.chunks);
        soundEngine.playExplosion();
        this.spawnParticles(ap.x, ap.y, 32, this.theme.ui.danger, 240);
        this.spawnPopup('AIRPORT DESTROYED!', ch.data.code, ap.x, ap.y - 14, this.theme.ui.danger, 1.1);
        this.lastEventText = `Enemy Airport destroyed in ${ch.data.code}`;
      }
      this.emitSnapshot(true);
      return;
    }
  }

  private damageBuilding(
    subSectorId: string,
    buildingId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number,
  ) {
    const sub = this.subSectorMap.get(subSectorId);
    const b = sub?.building;
    if (!sub || !b || b.id !== buildingId || !b.ownerId || b.ownerId === attackerId) return;
    const dmg = applyDamageToTarget(b.hp, b.armor, rawDamage, armorPiercing, structureMultiplier);
    b.hp = dmg.nextHp;
    b.damageFlashTimer = 1;
    if (dmg.destroyed) {
      const def = getBuildingType(b.buildingId);
      b.ownerId = null;
      b.shieldCharges = 0;
      b.hp = b.maxHp;
      b.pulseTimer = 1;
      soundEngine.playExplosion();
      this.spawnParticles(b.x, b.y, 24, this.theme.ui.danger, 220);
      this.spawnPopup('BUILDING DISABLED!', def.name, b.x, b.y - 14, this.theme.ui.danger, 1.0);
      this.lastEventText = `${def.name} disabled in ${sub.data.code}`;
      this.syncChunkSubSectorStats(sub.data.chunkIndex);
      this.recountFactionTotals();
    }
    this.emitSnapshot(true);
  }

  private damageStructure(
    structureId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier = 1,
  ) {
    for (const ch of this.chunks) {
      const idx = ch.structures.findIndex((s) => s.id === structureId);
      if (idx === -1) continue;
      const st = ch.structures[idx];
      if (st.ownerId === attackerId) return;
      const dmg = applyDamageToTarget(st.hp, st.armor, rawDamage, armorPiercing, structureMultiplier);
      st.hp = dmg.nextHp;
      st.damageFlashTimer = 1;
      if (dmg.destroyed) {
        const meta = getStructureMeta(st.type);
        ch.structures.splice(idx, 1);
        const r = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[st.type];
        this.navGrid.setFootprintBlocked(st.x, st.y, r, false);
        this.pathfinder.invalidateIntersectingPaths(st.x, st.y, r);
        soundEngine.playExplosion();
        this.spawnParticles(st.x, st.y, 26, this.theme.ui.danger, 210);
        this.spawnPopup(`${meta.shortCode} DESTROYED!`, ch.data.code, st.x, st.y - 12, this.theme.ui.danger, 1.0);
        this.lastEventText = `${meta.name} destroyed in ${ch.data.code}`;
      }
      this.emitSnapshot(true);
      return;
    }
  }

  private getStructureCombatConfig(type: Exclude<BuildableStructureId, 'airport'>) {
    if (type === 'barracks') return COMBAT_CONFIG.barracks;
    if (type === 'naval-yard') return COMBAT_CONFIG.navalYard;
    return COMBAT_CONFIG.aaTurret;
  }

  canPlaceStructureAt(
    factionId: string,
    type: BuildableStructureId,
    worldPt: Point,
  ): { valid: boolean; subSector: SubSectorRuntimeState | null } {
    if (type === 'airport') {
      if (!this.features.enableAirportsAndJets) return { valid: false, subSector: null };
      return this.canPlaceAirportAt(factionId, worldPt);
    }
    const sub = this.findSubSectorAt(worldPt);
    if (!sub || sub.ownerId !== factionId) return { valid: false, subSector: null };
    const cfg = this.getStructureCombatConfig(type);
    if (cfg.requiresCoastline && !sub.data.isCoastal) return { valid: false, subSector: null };

    const ch = this.chunks[sub.data.chunkIndex];
    if (!ch) return { valid: false, subSector: null };
    const countInChunk = ch.structures.filter((s) => s.ownerId === factionId && s.type === type).length;
    if (countInChunk >= cfg.maxPerChunkPerFaction) return { valid: false, subSector: null };

    if (
      sub.building &&
      Math.hypot(worldPt.x - sub.building.x, worldPt.y - sub.building.y) < cfg.minPlacementClearancePx
    ) {
      return { valid: false, subSector: null };
    }
    if (ch.structures.some((s) => Math.hypot(worldPt.x - s.x, worldPt.y - s.y) < 22)) {
      return { valid: false, subSector: null };
    }
    if (ch.airports.some((a) => Math.hypot(worldPt.x - a.x, worldPt.y - a.y) < 30)) {
      return { valid: false, subSector: null };
    }
    const footprintRadius = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[type];
    if (
      this.obstacleGrid.overlapsBlockingObstacle(worldPt.x, worldPt.y, footprintRadius) ||
      !this.navGrid.isFootprintClearForBuilding(worldPt.x, worldPt.y, footprintRadius)
    ) {
      return { valid: false, subSector: null };
    }
    return { valid: true, subSector: sub };
  }

  buildStructureAt(factionId: string, type: BuildableStructureId, worldPt: Point): boolean {
    if (type === 'airport') return this.buildAirportAt(factionId, worldPt);
    if (this.config.mode !== 'tactical') return false;
    const cfg = this.getStructureCombatConfig(type);
    if (this.getFactionRequisition(factionId) < cfg.cost) return false;
    const check = this.canPlaceStructureAt(factionId, type, worldPt);
    if (!check.valid || !check.subSector) return false;

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendBuildStructure(type, worldPt.x, worldPt.y);
      soundEngine.playPerfect();
      this.emitSnapshot(true);
      return true;
    }

    const sub = check.subSector;
    const ch = this.chunks[sub.data.chunkIndex];
    const faction = this.getFaction(factionId);
    if (!ch || !faction) return false;

    const meta = getStructureMeta(type);
    this.addFactionRequisition(factionId, -cfg.cost);
    const st: StructureInstance = {
      id: `${meta.shortCode.toLowerCase()}-${this.structureSeq++}`,
      type,
      chunkIndex: ch.data.chunkIndex,
      subSectorId: sub.data.id,
      ownerId: factionId,
      x: worldPt.x,
      y: worldPt.y,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      armor: cfg.armor,
      fireCooldownSec: 0,
      turretAngle: -Math.PI / 2,
      pulseTimer: 1,
      damageFlashTimer: 0,
    };
    ch.structures.push(st);
    const stRadius = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii[type];
    this.navGrid.setFootprintBlocked(st.x, st.y, stRadius, true);
    this.pathfinder.invalidateIntersectingPaths(st.x, st.y, stRadius);
    soundEngine.playPerfect();
    this.spawnParticles(st.x, st.y, 16, meta.accentHex, 165);
    this.spawnPopup(`${meta.shortCode} ONLINE`, sub.data.code, st.x, st.y - 14, faction.colorHex, 0.9);
    this.lastEventText = `${faction.callsign} built ${meta.name} in ${sub.data.code}`;
    this.emitSnapshot(true);
    return true;
  }

  toggleStructurePlacement(type: BuildableStructureId) {
    if (this.phase !== 'playing' || this.config.mode !== 'tactical') return;
    if (type === 'airport') {
      this.toggleAirportPlacement();
      this.activeBuildStructure = this.airportPlacementArmed ? 'airport' : null;
      this.emitSnapshot(true);
      return;
    }
    if (this.activeBuildStructure === type) {
      this.activeBuildStructure = null;
      this.emitSnapshot(true);
      return;
    }
    const cfg = this.getStructureCombatConfig(type);
    if (this.getFactionRequisition(this.activeHumanFactionId) < cfg.cost) return;
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.aimingAircraftId = null;
    this.activeBuildStructure = type;
    const meta = getStructureMeta(type);
    this.lastEventText = meta.requiresCoastline
      ? `Click inside a captured COASTAL sub-sector to build ${meta.name}`
      : `Click inside any captured sub-sector to build ${meta.name}`;
    this.emitSnapshot(true);
  }

  getFactionStructures(
    factionId: string,
    type?: Exclude<BuildableStructureId, 'airport'>,
  ): StructureInstance[] {
    const out: StructureInstance[] = [];
    for (const ch of this.chunks) {
      for (const st of ch.structures) {
        if (st.ownerId === factionId && (!type || st.type === type)) {
          out.push(st);
        }
      }
    }
    return out;
  }

  produceGroundUnit(unitId: GroundUnitId, factionId = this.activeHumanFactionId): boolean {
    if (this.config.mode !== 'tactical') return false;
    const spec = getGroundUnitType(unitId);
    const faction = this.getFaction(factionId);
    const barracksList = this.getFactionStructures(factionId, 'barracks');
    if (!faction || barracksList.length === 0) return false;
    if (this.getFactionRequisition(factionId) < spec.cost) return false;

    const cap = COMBAT_CONFIG.barracks.maxSquadsPerBarracks;
    const open = barracksList.filter((b) => this.groundUnits.countByBarracks(b.id) < cap);
    if (open.length === 0) return false;

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendProduceUnit('ground', unitId);
      soundEngine.playPickup();
      this.emitSnapshot(true);
      return true;
    }

    const selectedSub = this.selectedSubSectorId ? this.subSectorMap.get(this.selectedSubSectorId) : null;
    const chosen = (selectedSub ? open.find((b) => b.chunkIndex === selectedSub.data.chunkIndex) : null) ?? open[0];
    const sub = this.subSectorMap.get(chosen.subSectorId);
    if (!sub) return false;

    const lm = this.chunks[sub.data.chunkIndex]?.data.landmasses.find(
      (l) => l.id === sub.data.landmassId,
    );
    const squad = this.groundUnits.spawnSquad({
      unitId,
      ownerId: factionId,
      colorHex: faction.colorHex,
      barracks: chosen,
      landmassId: sub.data.landmassId,
      navGrid: this.navGrid,
      landmassOutline: lm?.outline,
    });
    this.addFactionRequisition(factionId, -spec.cost);
    chosen.pulseTimer = 0.85;
    soundEngine.playPickup();
    this.spawnParticles(squad.x, squad.y, 10, spec.accentHex, 125);
    this.spawnPopup(`${spec.shortCode} READY`, '10-Dot Squad', squad.x, squad.y - 12, faction.colorHex, 0.8);
    this.lastEventText = `${faction.callsign} deployed ${spec.name}`;
    this.emitSnapshot(true);
    return true;
  }

  produceNavalUnit(unitId: NavalUnitId, factionId = this.activeHumanFactionId): boolean {
    if (this.config.mode !== 'tactical') return false;
    const spec = getNavalUnitType(unitId);
    const faction = this.getFaction(factionId);
    const yards = this.getFactionStructures(factionId, 'naval-yard');
    if (!faction || yards.length === 0) return false;
    if (this.getFactionRequisition(factionId) < spec.cost) return false;

    const cap = COMBAT_CONFIG.navalYard.maxShipsPerYard;
    const open = yards.filter((y) => this.navalUnits.countByYard(y.id) < cap);
    if (open.length === 0) return false;

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendProduceUnit('naval', unitId);
      soundEngine.playPickup();
      this.emitSnapshot(true);
      return true;
    }

    const selectedSub = this.selectedSubSectorId ? this.subSectorMap.get(this.selectedSubSectorId) : null;
    const chosen = (selectedSub ? open.find((y) => y.chunkIndex === selectedSub.data.chunkIndex) : null) ?? open[0];
    const sub = this.subSectorMap.get(chosen.subSectorId);
    const spawnPt = sub?.data.waterSpawnPoint ?? findNearestOpenWaterPoint({ x: chosen.x, y: chosen.y }, this.chunks);

    const ship = this.navalUnits.spawnShip({
      unitId,
      ownerId: factionId,
      colorHex: faction.colorHex,
      yardId: chosen.id,
      spawnPt,
      chunks: this.chunks,
      navGrid: this.navGrid,
    });
    this.addFactionRequisition(factionId, -spec.cost);
    chosen.pulseTimer = 0.85;
    soundEngine.playPickup();
    this.spawnParticles(ship.x, ship.y, 12, spec.accentHex, 130);
    this.spawnPopup(`${spec.shortCode} LAUNCHED`, spec.roleLabel, ship.x, ship.y - 12, faction.colorHex, 0.85);
    this.lastEventText = `${faction.callsign} launched ${spec.name}`;
    this.emitSnapshot(true);
    return true;
  }

  selectUnit(ref: SelectedUnitRef | null) {
    this.selectedUnit = ref;
    this.emitSnapshot(true);
  }

  commandSelectedUnit(worldPt: Point): boolean {
    if (!this.selectedUnit) return false;
    const humanId = this.activeHumanFactionId;

    if (this.selectedUnit.kind === 'ground') {
      const sq = this.groundUnits.getSquadById(this.selectedUnit.id);
      if (!sq || sq.ownerId !== humanId || sq.state === 'EMBARKED') {
        this.selectedUnit = null;
        return false;
      }

      // 1. Friendly Transporter boarding?
      const friendlyTransporter = this.navalUnits.ships.find(
        (s) =>
          s.ownerId === humanId &&
          s.unitId === 'transporter' &&
          s.embarkedSquadIds.length < 2 &&
          Math.hypot(s.x - worldPt.x, s.y - worldPt.y) <= 34,
      );
      if (friendlyTransporter) {
        if (this.networkClient) {
          this.networkClient.sendCommandUnit({
            unitKind: 'ground',
            unitId: sq.id,
            targetX: friendlyTransporter.x,
            targetY: friendlyTransporter.y,
            targetEntityId: friendlyTransporter.id,
            targetKind: 'ship',
          });
        } else {
          this.groundUnits.commandSquad(
            sq.id,
            humanId,
            { kind: 'ship', shipId: friendlyTransporter.id },
            this.pathfinder,
          );
        }
        this.lastEventText = 'Infantry ordered to board Transporter';
        return true;
      }

      // 2. Enemy squad?
      const enemySq = this.groundUnits.squads.find(
        (s) => s.ownerId !== humanId && s.state !== 'EMBARKED' && Math.hypot(s.x - worldPt.x, s.y - worldPt.y) <= 28,
      );
      if (enemySq) {
        if (this.networkClient) {
          this.networkClient.sendCommandUnit({
            unitKind: 'ground',
            unitId: sq.id,
            targetX: enemySq.x,
            targetY: enemySq.y,
            targetEntityId: enemySq.id,
            targetKind: 'squad',
          });
        } else {
          this.groundUnits.commandSquad(
            sq.id,
            humanId,
            { kind: 'squad', squadId: enemySq.id },
            this.pathfinder,
          );
        }
        return true;
      }

      // 3. Enemy sub-sector / structure / airport on click?
      const hitSub = this.findSubSectorAt(worldPt);
      if (hitSub && hitSub.ownerId && hitSub.ownerId !== humanId) {
        if (this.networkClient) {
          this.networkClient.sendCommandUnit({
            unitKind: 'ground',
            unitId: sq.id,
            targetX: worldPt.x,
            targetY: worldPt.y,
            targetEntityId: hitSub.data.id,
            targetKind: 'subSector',
          });
        } else {
          this.groundUnits.commandSquad(
            sq.id,
            humanId,
            { kind: 'subSector', subSectorId: hitSub.data.id },
            this.pathfinder,
          );
        }
        return true;
      }

      // 4. Move to point on same landmass
      const hitLm = findLandmassAtPoint(worldPt, this.chunks);
      if (hitLm && hitLm.id === sq.landmassId) {
        if (this.networkClient) {
          this.networkClient.sendCommandUnit({
            unitKind: 'ground',
            unitId: sq.id,
            targetX: worldPt.x,
            targetY: worldPt.y,
            targetKind: 'point',
          });
        } else {
          this.groundUnits.commandSquad(
            sq.id,
            humanId,
            { kind: 'point', x: worldPt.x, y: worldPt.y },
            this.pathfinder,
          );
        }
        return true;
      }
      return false;
    }

    // Naval unit orders
    const ship = this.navalUnits.getShipById(this.selectedUnit.id);
    if (!ship || ship.ownerId !== humanId) {
      this.selectedUnit = null;
      return false;
    }

    const enemyShip = this.navalUnits.ships.find(
      (s) => s.ownerId !== humanId && Math.hypot(s.x - worldPt.x, s.y - worldPt.y) <= 34,
    );
    if (enemyShip) {
      if (this.networkClient) {
        this.networkClient.sendCommandUnit({
          unitKind: 'naval',
          unitId: ship.id,
          targetX: enemyShip.x,
          targetY: enemyShip.y,
          targetEntityId: enemyShip.id,
          targetKind: 'ship',
        });
      } else {
        this.navalUnits.commandShip(
          ship.id,
          humanId,
          { kind: 'ship', shipId: enemyShip.id },
          this.chunks,
          this.pathfinder,
        );
      }
      return true;
    }

    const hitLm = findLandmassAtPoint(worldPt, this.chunks);
    const hitSub = this.findSubSectorAt(worldPt);
    if (ship.unitId === 'transporter' && ship.embarkedSquadIds.length > 0 && hitLm) {
      const targetSubId = hitSub?.data.id ?? hitLm.subSectorIds[0] ?? '';
      if (this.networkClient) {
        this.networkClient.sendCommandUnit({
          unitKind: 'naval',
          unitId: ship.id,
          targetX: worldPt.x,
          targetY: worldPt.y,
          targetEntityId: targetSubId,
          targetKind: 'beach',
        });
      } else {
        this.navalUnits.commandShip(
          ship.id,
          humanId,
          { kind: 'beach', x: worldPt.x, y: worldPt.y, subSectorId: targetSubId, landmassId: hitLm.id },
          this.chunks,
          this.pathfinder,
        );
      }
      this.lastEventText = 'Transporter ordered to beach landing';
      return true;
    }

    if (ship.unitId === 'warship' && hitSub && hitSub.ownerId && hitSub.ownerId !== humanId) {
      if (this.networkClient) {
        this.networkClient.sendCommandUnit({
          unitKind: 'naval',
          unitId: ship.id,
          targetX: worldPt.x,
          targetY: worldPt.y,
          targetEntityId: hitSub.data.id,
          targetKind: 'subSector',
        });
      } else {
        this.navalUnits.commandShip(
          ship.id,
          humanId,
          { kind: 'subSector', subSectorId: hitSub.data.id },
          this.chunks,
          this.pathfinder,
        );
      }
      return true;
    }

    if (!isPointInAnyLandmass(worldPt, this.chunks)) {
      if (this.networkClient) {
        this.networkClient.sendCommandUnit({
          unitKind: 'naval',
          unitId: ship.id,
          targetX: worldPt.x,
          targetY: worldPt.y,
          targetKind: 'point',
        });
      } else {
        this.navalUnits.commandShip(
          ship.id,
          humanId,
          { kind: 'point', x: worldPt.x, y: worldPt.y },
          this.chunks,
          this.pathfinder,
        );
      }
      return true;
    }
    return false;
  }

  private canPlaceAirportAt(
    factionId: string,
    worldPt: Point,
  ): { valid: boolean; subSector: SubSectorRuntimeState | null } {
    const sub = this.findSubSectorAt(worldPt);
    if (!sub || sub.ownerId !== factionId) return { valid: false, subSector: null };
    const ch = this.chunks[sub.data.chunkIndex];
    if (!ch) return { valid: false, subSector: null };
    const countInChunk = ch.airports.filter((a) => a.ownerId === factionId).length;
    if (countInChunk >= COMBAT_CONFIG.airport.maxPerChunkPerFaction) {
      return { valid: false, subSector: null };
    }
    if (ch.airports.some((a) => a.subSectorId === sub.data.id)) {
      return { valid: false, subSector: null };
    }
    if (
      sub.building &&
      Math.hypot(worldPt.x - sub.building.x, worldPt.y - sub.building.y) <
        COMBAT_CONFIG.airport.minPlacementClearancePx
    ) {
      return { valid: false, subSector: null };
    }
    const airportFootprint = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
    if (
      this.obstacleGrid.overlapsBlockingObstacle(worldPt.x, worldPt.y, airportFootprint) ||
      !this.navGrid.isFootprintClearForBuilding(worldPt.x, worldPt.y, airportFootprint)
    ) {
      return { valid: false, subSector: null };
    }
    return { valid: true, subSector: sub };
  }

  buildAirportAt(factionId: string, worldPt: Point): boolean {
    if (!this.features.enableAirportsAndJets) return false;
    if (this.getFactionRequisition(factionId) < COMBAT_CONFIG.airport.cost) return false;
    const check = this.canPlaceAirportAt(factionId, worldPt);
    if (!check.valid || !check.subSector) return false;

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendBuildStructure('airport', worldPt.x, worldPt.y);
      soundEngine.playPerfect();
      this.emitSnapshot(true);
      return true;
    }

    const sub = check.subSector;
    const ch = this.chunks[sub.data.chunkIndex];
    const faction = this.getFaction(factionId);
    if (!ch || !faction) return false;

    this.addFactionRequisition(factionId, -COMBAT_CONFIG.airport.cost);
    const ap: AirportInstance = {
      id: `ap-${this.airportSeq++}`,
      chunkIndex: ch.data.chunkIndex,
      subSectorId: sub.data.id,
      ownerId: factionId,
      x: worldPt.x,
      y: worldPt.y,
      hp: COMBAT_CONFIG.airport.maxHp,
      maxHp: COMBAT_CONFIG.airport.maxHp,
      armor: COMBAT_CONFIG.airport.armor,
      pulseTimer: 1,
      damageFlashTimer: 0,
    };
    ch.airports.push(ap);
    const apRadius = ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.airport;
    this.navGrid.setFootprintBlocked(ap.x, ap.y, apRadius, true);
    this.pathfinder.invalidateIntersectingPaths(ap.x, ap.y, apRadius);
    soundEngine.playPerfect();
    this.spawnParticles(ap.x, ap.y, 18, faction.colorHex, 175);
    this.spawnPopup('AIRPORT ONLINE', `${sub.data.code} · Jets Ready`, ap.x, ap.y - 16, faction.colorHex, 0.95);
    this.lastEventText = `${faction.callsign} built Airport in ${sub.data.code}`;
    this.emitSnapshot(true);
    return true;
  }

  toggleAirportPlacement() {
    if (!this.features.enableAirportsAndJets) return;
    if (this.phase !== 'playing' || this.config.mode !== 'tactical') return;
    if (this.airportPlacementArmed) {
      this.airportPlacementArmed = false;
      if (this.activeBuildStructure === 'airport') this.activeBuildStructure = null;
      this.emitSnapshot(true);
      return;
    }
    if (this.getFactionRequisition(this.activeHumanFactionId) < COMBAT_CONFIG.airport.cost) return;
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.aimingAircraftId = null;
    this.airportPlacementArmed = true;
    this.activeBuildStructure = 'airport';
    this.lastEventText = 'Click inside any of your captured sub-sectors to build an Airport';
    this.emitSnapshot(true);
  }

  private getFactionAirports(factionId: string): AirportInstance[] {
    const out: AirportInstance[] = [];
    for (const ch of this.chunks) {
      for (const ap of ch.airports) {
        if (ap.ownerId === factionId) out.push(ap);
      }
    }
    return out;
  }

  deployAircraft(
    aircraftId: AircraftId,
    factionId: string,
    targetRef?: AircraftTargetRef | null,
  ): boolean {
    if (!this.features.enableAirportsAndJets || this.config.mode !== 'tactical') return false;
    const spec = getAircraftType(aircraftId);
    const faction = this.getFaction(factionId);
    const airports = this.getFactionAirports(factionId);
    if (!faction || airports.length === 0) return false;
    if (this.getFactionRequisition(factionId) < spec.cost) return false;

    const cap = GAME_CONFIG.airWing.maxJetsPerAirport;
    const open = airports.filter((a) => this.airUnits.countByAirport(a.id) < cap);
    if (open.length === 0) return false;

    const selectedSub = this.selectedSubSectorId ? this.subSectorMap.get(this.selectedSubSectorId) : null;
    const chosenAirport =
      (selectedSub ? open.find((a) => a.chunkIndex === selectedSub.data.chunkIndex) : null) ?? open[0];

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendProduceUnit('air', aircraftId, targetRef?.kind === 'subSector' ? targetRef.subSectorId : undefined);
      soundEngine.playPickup();
      this.emitSnapshot(true);
      return true;
    }

    const jet = this.airUnits.spawnJet({
      aircraftId,
      ownerId: factionId,
      colorHex: faction.colorHex,
      airport: chosenAirport,
      initialTarget: targetRef ?? null,
    });
    if (!jet) return false;

    this.addFactionRequisition(factionId, -spec.cost);
    chosenAirport.pulseTimer = 0.85;
    soundEngine.playPickup();
    this.spawnParticles(chosenAirport.x, chosenAirport.y, 10, spec.accentHex, 140);
    this.spawnPopup(`${spec.shortCode} LAUNCHED`, spec.roleLabel, chosenAirport.x, chosenAirport.y - 16, faction.colorHex, 0.85);
    this.lastEventText = `${faction.callsign} launched ${spec.shortCode}`;
    this.emitSnapshot(true);
    return true;
  }

  toggleAircraftAim(aircraftId: AircraftId) {
    if (!this.features.enableAirportsAndJets || this.phase !== 'playing' || this.config.mode !== 'tactical') {
      return;
    }
    if (this.aimingAircraftId === aircraftId) {
      this.aimingAircraftId = null;
      this.emitSnapshot(true);
      return;
    }
    const spec = getAircraftType(aircraftId);
    const cap = GAME_CONFIG.airWing.maxJetsPerAirport;
    const hasOpen = this.getFactionAirports(this.activeHumanFactionId).some(
      (a) => this.airUnits.countByAirport(a.id) < cap,
    );
    if (!hasOpen || this.getFactionRequisition(this.activeHumanFactionId) < spec.cost) return;
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.aimingAircraftId = aircraftId;
    this.emitSnapshot(true);
  }

  hasDamagedFriendlySubSector(factionId = this.activeHumanFactionId): boolean {
    for (const sub of this.subSectorMap.values()) {
      if (sub.ownerId === factionId && sub.hp < sub.maxHp - 0.01) return true;
    }
    return false;
  }

  canUseRepair(factionId = this.activeHumanFactionId): boolean {
    return (
      this.config.mode === 'tactical' &&
      this.getFactionRequisition(factionId) >= COMBAT_CONFIG.repair.cost &&
      this.hasDamagedFriendlySubSector(factionId)
    );
  }

  toggleRepairMode() {
    if (this.phase !== 'playing' || this.config.mode !== 'tactical') return;
    if (this.repairArmed) {
      this.repairArmed = false;
      this.emitSnapshot(true);
      return;
    }
    if (!this.canUseRepair(this.activeHumanFactionId)) return;
    this.drag = null;
    this.activeAbility = null;
    this.airportPlacementArmed = false;
    this.aimingAircraftId = null;
    this.repairArmed = true;
    this.lastEventText = 'Click a damaged friendly sub-sector to repair';
    this.emitSnapshot(true);
  }

  repairSubSector(subSectorId: string, factionId = this.activeHumanFactionId): boolean {
    if (this.config.mode !== 'tactical') return false;
    const sub = this.subSectorMap.get(subSectorId);
    if (!sub || sub.ownerId !== factionId || sub.hp >= sub.maxHp - 0.01) return false;
    if (this.getFactionRequisition(factionId) < COMBAT_CONFIG.repair.cost) return false;

    if (this.networkClient && factionId === this.activeHumanFactionId) {
      this.networkClient.sendRepairSector(subSectorId);
      soundEngine.playRepair();
      this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 16, this.theme.ui.success, 160);
      this.emitSnapshot(true);
      return true;
    }

    this.addFactionRequisition(factionId, -COMBAT_CONFIG.repair.cost);
    const healAmount = Math.round(sub.maxHp * COMBAT_CONFIG.repair.healFraction);
    sub.hp = Math.min(sub.maxHp, sub.hp + healAmount);
    sub.repairFlashTimer = 1;
    soundEngine.playRepair();
    this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 20, this.theme.ui.success, 175);
    this.spawnPopup(
      `+${healAmount} HP`,
      `${sub.data.code} · ${Math.ceil(sub.hp)}/${sub.maxHp}`,
      sub.data.centroid.x,
      sub.data.centroid.y,
      this.theme.ui.success,
      1.0,
    );
    this.lastEventText = `Repaired ${sub.data.code} (+${healAmount} HP)`;
    this.emitSnapshot(true);
    return true;
  }

  beginLineFromTray(
    lineIndex: number,
    clientX: number,
    clientY: number,
    isDrag: boolean,
    isTouch = false,
  ) {
    if (this.phase !== 'playing' || !this.selectedSubSectorId) return;
    const sub = this.subSectorMap.get(this.selectedSubSectorId);
    if (!sub || sub.ownerId !== null) return;
    if (sub.placedByFaction[this.activeHumanFactionId]?.[lineIndex]) return;
    if (sub.slotLockouts[lineIndex] > 0) return;

    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.aimingAircraftId = null;

    const worldPt = this.screenClientToWorld(clientX, clientY) ?? { ...sub.data.centroid };
    if (!isDrag && this.drag?.subSectorId === sub.data.id && this.drag.lineIndex === lineIndex) {
      this.drag = null;
      this.emitSnapshot(true);
      return;
    }

    soundEngine.playPickup();
    this.drag = {
      subSectorId: sub.data.id,
      lineIndex,
      pointerWorld: worldPt,
      isDragging: isDrag,
      isTouch,
      touchFingerWorld: isTouch ? worldPt : null,
    };
    this.emitSnapshot(true);
  }

  promoteLineDrag() {
    if (this.drag && !this.drag.isDragging) {
      this.drag.isDragging = true;
    }
  }

  cancelSelection() {
    this.drag = null;
    this.activeAbility = null;
    this.repairArmed = false;
    this.airportPlacementArmed = false;
    this.activeBuildStructure = null;
    this.aimingAircraftId = null;
    this.selectedUnit = null;
    this.emitSnapshot(true);
  }

  handlePointerMove(clientX: number, clientY: number, touchFingerClient?: Point) {
    if (this.isCameraPanning && this.panLastClient) {
      const dx = clientX - this.panLastClient.x;
      const dy = clientY - this.panLastClient.y;
      this.panLastClient = { x: clientX, y: clientY };
      this.camera.panByScreen(dx, dy);
      this.emitSnapshot(false);
      return;
    }

    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointerScreen = { x: clientX - rect.left, y: clientY - rect.top };
    const worldPt = this.camera.screenToWorld(
      this.pointerScreen.x,
      this.pointerScreen.y,
      this.viewportW,
      this.viewportH,
    );
    this.pointerWorld = worldPt;

    if (this.drag) {
      this.drag.pointerWorld = worldPt;
      if (touchFingerClient) {
        this.drag.isTouch = true;
        this.drag.touchFingerWorld = this.camera.screenToWorld(
          touchFingerClient.x - rect.left,
          touchFingerClient.y - rect.top,
          this.viewportW,
          this.viewportH,
        );
      } else if (this.drag.isTouch && !touchFingerClient) {
        this.drag.touchFingerWorld = null;
      }
    } else {
      const hit = this.findSubSectorAt(worldPt);
      this.hoveredSubSectorId = hit?.data.id ?? null;
    }
  }

  handlePointerUp(clientX: number, clientY: number, insideCanvas: boolean) {
    if (this.isCameraPanning) {
      this.endCameraPan();
      return;
    }
    if (!this.drag || this.phase !== 'playing') return;
    // Only drop-place if the user actually dragged the piece; clicks leave it selected for click-to-place!
    if (!this.drag.isDragging) return;
    const worldPt = this.screenClientToWorld(clientX, clientY);
    const currentDrag = this.drag;
    this.drag = null;
    if (insideCanvas && worldPt) {
      this.attemptPlaceBorderLine(
        this.activeHumanFactionId,
        currentDrag.subSectorId,
        currentDrag.lineIndex,
        worldPt,
      );
    }
    this.emitSnapshot(true);
  }

  handleCanvasClick(clientX: number, clientY: number) {
    if (this.phase !== 'playing') return;
    const worldPt = this.screenClientToWorld(clientX, clientY);
    if (!worldPt) return;

    // 1. Structure placement mode (Airbase, Barracks, Naval Yard, AA Turret)
    if (this.activeBuildStructure) {
      if (this.buildStructureAt(this.activeHumanFactionId, this.activeBuildStructure, worldPt)) {
        this.activeBuildStructure = null;
        this.airportPlacementArmed = false;
      }
      this.emitSnapshot(true);
      return;
    }
    if (this.features.enableAirportsAndJets && this.airportPlacementArmed) {
      if (this.buildAirportAt(this.activeHumanFactionId, worldPt)) {
        this.airportPlacementArmed = false;
        this.activeBuildStructure = null;
      }
      this.emitSnapshot(true);
      return;
    }

    // 2. Aircraft target lock mode (gated by enableAirportsAndJets)
    if (this.features.enableAirportsAndJets && this.aimingAircraftId) {
      const targetSub = this.findSubSectorAt(worldPt);
      let ref: AircraftTargetRef | null = null;
      const enemyJet = this.airUnits.jets.find(
        (j) =>
          j.ownerId !== this.activeHumanFactionId &&
          Math.hypot(j.x - worldPt.x, j.y - worldPt.y) < 36,
      );
      if (enemyJet) {
        ref = { kind: 'air', jetId: enemyJet.id };
      } else if (targetSub && targetSub.ownerId && targetSub.ownerId !== this.activeHumanFactionId) {
        const ch = this.chunks[targetSub.data.chunkIndex];
        const enemyAp = ch?.airports.find(
          (a) =>
            a.ownerId !== this.activeHumanFactionId &&
            Math.hypot(a.x - worldPt.x, a.y - worldPt.y) < 32,
        );
        if (enemyAp) ref = { kind: 'airport', airportId: enemyAp.id };
        else if (targetSub.building && Math.hypot(targetSub.building.x - worldPt.x, targetSub.building.y - worldPt.y) < 28) {
          ref = { kind: 'building', subSectorId: targetSub.data.id, buildingId: targetSub.building.id };
        } else {
          ref = { kind: 'subSector', subSectorId: targetSub.data.id };
        }
      }
      if (ref && this.deployAircraft(this.aimingAircraftId, this.activeHumanFactionId, ref)) {
        this.aimingAircraftId = null;
      }
      this.emitSnapshot(true);
      return;
    }

    // 3. Sector Repair targeting mode
    if (this.repairArmed) {
      const targetSub = this.findSubSectorAt(worldPt);
      if (targetSub && this.repairSubSector(targetSub.data.id, this.activeHumanFactionId)) {
        this.repairArmed = false;
        this.emitSnapshot(true);
      }
      return;
    }

    // 4. Ballistic Artillery targeting mode
    if (this.activeAbility === 'artillery-strike') {
      const targetSub = this.findSubSectorAt(worldPt);
      if (targetSub && targetSub.ownerId && targetSub.ownerId !== this.activeHumanFactionId) {
        this.executeAbility('artillery-strike', targetSub.data.id, worldPt);
      }
      return;
    }

    // 4. Click-to-place currently selected tray border line
    if (this.drag) {
      const activeDrag = this.drag;
      this.drag = null;
      this.attemptPlaceBorderLine(
        this.activeHumanFactionId,
        activeDrag.subSectorId,
        activeDrag.lineIndex,
        worldPt,
      );
      this.emitSnapshot(true);
      return;
    }

    // 5. Friendly unit selection (Infantry Squad / Naval Ship) or 1-click unit command
    const clickedFriendlyShip = this.navalUnits.ships.find(
      (s) => s.ownerId === this.activeHumanFactionId && Math.hypot(s.x - worldPt.x, s.y - worldPt.y) <= 28,
    );
    if (clickedFriendlyShip) {
      // If a ground squad is already selected and clicks our Transporter, board it!
      if (
        this.selectedUnit?.kind === 'ground' &&
        clickedFriendlyShip.unitId === 'transporter' &&
        clickedFriendlyShip.embarkedSquadIds.length < 2
      ) {
        if (this.commandSelectedUnit(worldPt)) {
          this.emitSnapshot(true);
          return;
        }
      }
      this.selectedUnit = { kind: 'naval', id: clickedFriendlyShip.id };
      this.emitSnapshot(true);
      return;
    }

    const clickedFriendlySquad = this.groundUnits.squads.find(
      (s) =>
        s.ownerId === this.activeHumanFactionId &&
        s.state !== 'EMBARKED' &&
        Math.hypot(s.x - worldPt.x, s.y - worldPt.y) <= 22,
    );
    if (clickedFriendlySquad) {
      this.selectedUnit = { kind: 'ground', id: clickedFriendlySquad.id };
      this.emitSnapshot(true);
      return;
    }

    if (this.selectedUnit && this.commandSelectedUnit(worldPt)) {
      this.emitSnapshot(true);
      return;
    }

    // 6. Two-step camera auto-focus: Island/Landmass first -> then Sub-Sector!
    const hitLandmass = this.findLandmassAt(worldPt);
    if (!hitLandmass) {
      return;
    }

    // Step 1: Clicking a landmass we aren't focused on zooms smoothly to frame it and reveal wavy borders
    if (this.focusedLandmassId !== hitLandmass.landmass.id) {
      this.focusLandmass(hitLandmass.landmass.id);
      return;
    }

    // Step 2: Inside the focused landmass, clicking a sub-sector centers directly on it & loads its border tray
    const hitSub = this.findSubSectorAt(worldPt);
    if (hitSub) {
      this.selectSubSector(hitSub.data.id, true);
    }
  }

  private hasFriendlySubSector(factionId: string): boolean {
    for (const sub of this.subSectorMap.values()) {
      if (sub.ownerId === factionId) return true;
    }
    return false;
  }

  findNearestFriendlySubSector(factionId: string, targetPt: Point): SubSectorRuntimeState | null {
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

  fireArtilleryAtSubSector(
    attackerId: string,
    targetSubSectorId: string,
    impactPt?: Point,
  ): 'launched' | 'invalid' {
    const targetSub = this.subSectorMap.get(targetSubSectorId);
    if (!targetSub || !targetSub.ownerId || targetSub.ownerId === attackerId) return 'invalid';
    const destPt =
      impactPt && pointInPolygon(impactPt, targetSub.data.polygon)
        ? impactPt
        : targetSub.data.centroid;
    const originSub = this.findNearestFriendlySubSector(attackerId, destPt);
    if (!originSub) return 'invalid';

    const attackerColor = this.getFaction(attackerId)?.colorHex ?? this.theme.ui.warning;
    if (this.networkClient && attackerId === this.activeHumanFactionId) {
      this.networkClient.sendFireArtillery(targetSub.data.id, destPt.x, destPt.y);
      soundEngine.playArtilleryLaunch();
      this.spawnParticles(originSub.data.centroid.x, originSub.data.centroid.y, 14, '#F59E0B', 180);
      this.shakeIntensity = Math.max(this.shakeIntensity, 4);
      this.lastEventText = `Artillery strike ordered on ${targetSub.data.code}`;
      return 'launched';
    }

    this.projectileSystem.launchShell({
      attackerId,
      colorHex: attackerColor,
      origin: originSub.data.centroid,
      target: destPt,
      targetSubSectorId: targetSub.data.id,
    });
    soundEngine.playArtilleryLaunch();
    this.spawnParticles(originSub.data.centroid.x, originSub.data.centroid.y, 16, '#F59E0B', 190);
    this.spawnPopup(
      'ARTILLERY',
      `${originSub.data.code} → ${targetSub.data.code}`,
      originSub.data.centroid.x,
      originSub.data.centroid.y - 12,
      attackerColor,
      0.85,
    );
    this.shakeIntensity = Math.max(this.shakeIntensity, 4);
    this.lastEventText = `Artillery fired from ${originSub.data.code} toward ${targetSub.data.code}`;
    return 'launched';
  }

  private updateProjectiles(dt: number) {
    this.projectileSystem.update(dt, (shell) => {
      this.spawnParticles(
        shell.targetX,
        shell.targetY,
        GAME_CONFIG.juice.artilleryBurstCount,
        this.theme.ui.danger,
        245,
      );
      const outcome = this.damageSubSector(
        shell.targetSubSectorId,
        shell.attackerId,
        shell.rawDamage,
        shell.armorPiercing,
        'ARTILLERY',
      );
      if (outcome === 'invalid') {
        soundEngine.playExplosion();
        this.shakeIntensity = Math.max(this.shakeIntensity, 6);
      }
    });
  }

  private buildAbilityContext(
    targetSubSectorId?: string | null,
    targetWorldPt?: Point | null,
  ): IAbilityContext {
    return {
      selectedSubSectorId: this.selectedSubSectorId,
      targetSubSectorId: targetSubSectorId ?? null,
      fireArtilleryStrike: (subId) =>
        this.fireArtilleryAtSubSector(
          this.activeHumanFactionId,
          subId,
          targetWorldPt ?? undefined,
        ),
      stunAllBots: (dur) => {
        if (this.networkClient) {
          this.networkClient.sendUseEmp();
          soundEngine.playJammer();
          this.spawnPopup('EMP SENT', `${dur}s JAM`, this.camera.x, this.camera.y, this.theme.canvas.jammedColor, 1.05);
          this.lastEventText = `EMP Jammer deployed (${dur}s)`;
          return;
        }
        for (const bot of this.bots) {
          bot.stunTimerSec = Math.max(bot.stunTimerSec, dur);
          bot.state = 'jammed';
        }
        soundEngine.playJammer();
        this.spawnPopup('EMP ACTIVE', `${dur}s AI JAM`, this.camera.x, this.camera.y, this.theme.canvas.jammedColor, 1.1);
        this.lastEventText = `EMP Jammer stunned rivals for ${dur}s`;
      },
      autoPlaceBorderLine: (subId) => {
        const sub =
          (subId ? this.subSectorMap.get(subId) : null) ??
          Array.from(this.subSectorMap.values()).find((s) => s.ownerId === null);
        if (!sub || sub.ownerId !== null) return false;
        const placed = sub.placedByFaction[this.activeHumanFactionId] ?? {};
        const openIdx = sub.data.borderLines.findIndex((_, idx) => !placed[idx]);
        if (openIdx === -1) return false;
        const line = sub.data.borderLines[openIdx];
        const res = this.attemptPlaceBorderLine(
          this.activeHumanFactionId,
          sub.data.id,
          openIdx,
          line.centroid,
          100,
        );
        if (res.ok) soundEngine.playSnap();
        return res.ok;
      },
      hasFriendlySubSector: () => this.hasFriendlySubSector(this.activeHumanFactionId),
      hasEnemySubSector: () =>
        Array.from(this.subSectorMap.values()).some(
          (s) => s.ownerId !== null && s.ownerId !== this.activeHumanFactionId,
        ),
      hasOpenBorderLine: (subId) => {
        const check = (s: SubSectorRuntimeState) => {
          if (s.ownerId !== null) return false;
          const placed = s.placedByFaction[this.activeHumanFactionId] ?? {};
          return s.data.borderLines.some((_, idx) => !placed[idx]);
        };
        if (subId) {
          const s = this.subSectorMap.get(subId);
          if (s && check(s)) return true;
        }
        return Array.from(this.subSectorMap.values()).some(check);
      },
      hasActiveBots: () =>
        this.isMultiplayer()
          ? this.factions.some((f) => f.id !== this.activeHumanFactionId)
          : this.bots.length > 0,
    };
  }

  triggerAbility(abilityId: AbilityId) {
    if (this.phase !== 'playing' || this.config.mode !== 'tactical') return;
    if (this.isMultiplayer() && abilityId === 'sector-snap') return;
    const ability = ABILITY_REGISTRY[abilityId];
    if (!ability) return;
    const mods = this.getFactionModifiers(this.activeHumanFactionId);
    const effectiveCost = computeEffectiveAbilityCost(ability.cost, mods.supportCostMultiplier);
    if (this.getFactionRequisition(this.activeHumanFactionId) < effectiveCost) return;

    const ctx = this.buildAbilityContext();
    if (!ability.canActivate(ctx)) return;

    if (ability.requiresTarget) {
      this.activeAbility = this.activeAbility === abilityId ? null : abilityId;
      this.repairArmed = false;
      this.airportPlacementArmed = false;
      this.aimingAircraftId = null;
      this.drag = null;
      this.emitSnapshot(true);
      return;
    }
    this.executeAbility(abilityId);
  }

  executeAbility(
    abilityId: AbilityId,
    targetSubSectorId?: string | null,
    targetWorldPt?: Point | null,
  ) {
    if (this.isMultiplayer() && abilityId === 'sector-snap') return;
    const ability = ABILITY_REGISTRY[abilityId];
    const mods = this.getFactionModifiers(this.activeHumanFactionId);
    const effectiveCost = computeEffectiveAbilityCost(ability.cost, mods.supportCostMultiplier);
    if (this.getFactionRequisition(this.activeHumanFactionId) < effectiveCost) return;

    const ctx = this.buildAbilityContext(targetSubSectorId, targetWorldPt);
    if (!ability.canActivate(ctx)) return;
    const result = ability.execute(ctx);
    if (result.executed) {
      if (!this.networkClient) {
        this.addFactionRequisition(this.activeHumanFactionId, -effectiveCost);
      }
      this.activeAbility = null;
      this.emitSnapshot(true);
    }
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

  private updateBots(dt: number) {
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

      // Re-validate current target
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
            this.config.mode,
            this.rng,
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
        bot.trail.push({ x: bot.cursor.x, y: bot.cursor.y });
        if (bot.trail.length > 14) bot.trail.shift();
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
              line.centroid,
              bot.willMiss ? 50 : bot.plannedAccuracyPct,
            );
          }
          bot.targetLineIndex = null;
          bot.state = 'thinking';
          bot.timerSec = strategy.getThinkDelaySec(this.rng);
        }
      }
    }
  }

  private updateBotAirDoctrine(dt: number) {
    if (!isBotAirDoctrineEnabled(this.config.mode, this.features.enableAirportsAndJets)) return;
    const cap = GAME_CONFIG.airWing.maxJetsPerAirport;
    for (const bot of this.bots) {
      if (bot.stunTimerSec > 0) continue;
      const cd = (this.botAirCooldownByFaction.get(bot.factionId) ?? 3.0) - dt;
      if (cd > 0) {
        this.botAirCooldownByFaction.set(bot.factionId, cd);
        continue;
      }
      const req = this.getFactionRequisition(bot.factionId);
      const airports = this.getFactionAirports(bot.factionId);
      const hasOpen = airports.some((a) => this.airUnits.countByAirport(a.id) < cap);

      if ((airports.length === 0 || !hasOpen) && req >= COMBAT_CONFIG.airport.cost) {
        let built = false;
        for (const ch of this.chunks) {
          for (const sub of ch.subSectors) {
            if (sub.ownerId !== bot.factionId) continue;
            const pt = sub.building
              ? { x: sub.data.centroid.x + 36, y: sub.data.centroid.y }
              : { ...sub.data.centroid };
            if (this.canPlaceAirportAt(bot.factionId, pt).valid && this.buildAirportAt(bot.factionId, pt)) {
              built = true;
              break;
            }
          }
          if (built) break;
        }
        this.botAirCooldownByFaction.set(
          bot.factionId,
          built ? COMBAT_CONFIG.airport.botDeployCooldownSec : COMBAT_CONFIG.airport.botBuildCooldownSec,
        );
        continue;
      }

      if (hasOpen && this.airUnits.countByFaction(bot.factionId) < Math.min(4, airports.length * cap)) {
        const enemyJets = this.airUnits.jets.some((j) => j.ownerId !== bot.factionId);
        const chosen: AircraftId = enemyJets && this.rng() < 0.5 ? 'f-22' : this.rng() < 0.4 ? 'f-35' : 'f-15';
        if (req >= getAircraftType(chosen).cost) {
          this.deployAircraft(chosen, bot.factionId);
        }
      }
      this.botAirCooldownByFaction.set(bot.factionId, COMBAT_CONFIG.airport.botDeployCooldownSec + this.rng() * 2.5);
    }
  }

  private checkMatchCompletion() {
    if (this.phase !== 'playing') return;
    const allCaptured = Array.from(this.subSectorMap.values()).every((s) => s.ownerId !== null);
    const timeExpired = this.elapsedSec >= this.matchDurationSec;
    if (allCaptured || timeExpired) {
      if (timeExpired) {
        this.elapsedSec = this.matchDurationSec;
      }
      this.phase = 'finished';
      this.drag = null;
      this.activeAbility = null;
      this.repairArmed = false;
      this.airportPlacementArmed = false;
      this.activeBuildStructure = null;
      this.aimingAircraftId = null;
      this.selectedUnit = null;
      this.finishedDelayTimer = 0;
      if (typeof document !== 'undefined') document.body.dataset.state = 'gameover';
      const summary = this.createSummary();
      if (summary.result === 'victory') soundEngine.playVictory();
      else soundEngine.playDefeat();
      this.emitSnapshot(true);
      if (!this.summaryDispatched) {
        this.summaryDispatched = true;
        this.onMatchComplete?.(summary);
      }
    }
  }

  createSummary(): MatchSummary {
    return buildMatchStandings(
      this.factions,
      this.world.totalSubSectors,
      this.config.mode,
      this.world.presetId,
      this.world.presetName,
      this.world.seed,
      this.theme.id,
      Math.round(this.elapsedSec * 10) / 10,
      this.isMultiplayer() ? this.activeHumanFactionId : undefined,
    );
  }

  /**
   * Synchronizes the local 60fps GameEngine state from a 10Hz server-authoritative `SectorStateDelta`,
   * triggering local particles, sound effects, and popups on observed state transitions.
   */
  applyServerStateDelta(delta: SectorStateDelta): void {
    this.elapsedSec = delta.elapsedSec;
    if (delta.matchDurationSec) {
      this.matchDurationSec = sanitizeMatchDurationSec(delta.matchDurationSec);
    }
    this.mpEmpDisruptedRemainingSec = delta.empRemainingSec ?? 0;

    // Sync factions preserving perspective (`isPlayer` marks the local commander)
    const serverFactionsById = new Map(delta.factions.map((f) => [f.id, f]));
    for (const localF of this.factions) {
      const srv = serverFactionsById.get(localF.id);
      if (!srv) continue;
      localF.callsign = srv.callsign;
      localF.colorHex = srv.colorHex;
      localF.score = srv.score;
      localF.subSectorsClaimed = srv.subSectorsClaimed;
      localF.buildingsHeld = srv.buildingsHeld;
      localF.attempts = srv.attempts;
      localF.hits = srv.hits;
      localF.totalAccuracy = srv.totalAccuracy;
      localF.streak = srv.streak;
      localF.bestStreak = srv.bestStreak;
      localF.perfectCount = srv.perfectCount;
      localF.goodCount = srv.goodCount;
      localF.missCount = srv.missCount;
      localF.racesWon = srv.racesWon;
      localF.isPlayer = localF.id === this.activeHumanFactionId;
    }

    for (const [fid, val] of Object.entries(delta.requisitionByFaction)) {
      this.requisitionByFaction.set(fid, val);
    }

    const factionMap = new Map(this.factions.map((f) => [f.id, f]));
    let structureOrOwnerChanged = false;

    for (const dSub of delta.subSectors) {
      const sub = this.subSectorMap.get(dSub.id);
      if (!sub) continue;

      const prevOwner = sub.ownerId;
      const nextOwner = dSub.ownerId;
      const prevHp = sub.hp;
      const nextHp = dSub.hp;
      const prevShield = sub.building?.shieldCharges ?? 0;

      if (prevOwner === null && nextOwner !== null) {
        structureOrOwnerChanged = true;
        sub.captureFlashTimer = 1;
        const winner = factionMap.get(nextOwner);
        if (winner) {
          this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 28, winner.colorHex, 235);
          this.spawnPopup(
            `${winner.callsign} CAPTURED!`,
            `${sub.data.code} · +${GAME_CONFIG.scoring.subSectorCaptureBonus}`,
            sub.data.centroid.x,
            sub.data.centroid.y,
            winner.colorHex,
            1.05,
          );
          if (winner.id === this.activeHumanFactionId) {
            soundEngine.playLiberation();
            this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakePerfect + 3);
          } else {
            soundEngine.playBotClaim();
          }
        }
        if (this.drag?.subSectorId === sub.data.id) {
          this.drag = null;
        }
        if (sub.building) {
          sub.building.ownerId = nextOwner;
          sub.building.hp = sub.building.maxHp;
          sub.building.shieldCharges = dSub.shieldCharges;
          sub.building.pulseTimer = 1;
        }
      } else if (prevOwner !== null && nextOwner === null) {
        structureOrOwnerChanged = true;
        sub.scorchTimer = 1;
        if (sub.building) {
          sub.building.ownerId = null;
          sub.building.shieldCharges = 0;
          sub.building.hp = sub.building.maxHp;
          sub.building.pulseTimer = 1;
        }
        soundEngine.playExplosion();
        this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeArtillery);
        this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 40, this.theme.ui.danger, 270);
        this.spawnPopup(
          'NEUTRALIZED!',
          `${sub.data.code} open for capture`,
          sub.data.centroid.x,
          sub.data.centroid.y,
          this.theme.ui.danger,
          1.15,
        );
      } else if (prevOwner !== null && nextOwner !== null) {
        if (sub.building) {
          if (dSub.shieldCharges < prevShield) {
            sub.building.pulseTimer = 1;
            soundEngine.playGood();
            this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 20, '#A855F7', 180);
            this.spawnPopup('SHIELD BLOCKED!', sub.data.code, sub.data.centroid.x, sub.data.centroid.y, '#A855F7', 1.0);
          }
          sub.building.shieldCharges = dSub.shieldCharges;
        }
        if (nextHp < prevHp - 0.5) {
          sub.damageFlashTimer = 1;
          soundEngine.playExplosion();
          this.shakeIntensity = Math.max(this.shakeIntensity, GAME_CONFIG.juice.shakeArtillery * 0.7);
          this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 14, this.theme.ui.danger, 165);
          this.spawnPopup(
            `-${Math.round(prevHp - nextHp)} HP`,
            `${sub.data.code} · ${Math.ceil(nextHp)}/${dSub.maxHp}`,
            sub.data.centroid.x,
            sub.data.centroid.y,
            this.theme.ui.warning,
            0.95,
          );
        } else if (nextHp > prevHp + 0.5) {
          sub.repairFlashTimer = 1;
          soundEngine.playRepair();
          this.spawnParticles(sub.data.centroid.x, sub.data.centroid.y, 18, this.theme.ui.success, 175);
          this.spawnPopup(
            `+${Math.round(nextHp - prevHp)} HP`,
            `${sub.data.code} · ${Math.ceil(nextHp)}/${dSub.maxHp}`,
            sub.data.centroid.x,
            sub.data.centroid.y,
            this.theme.ui.success,
            1.0,
          );
        }
      }

      // Sync placed border lines & trigger rival placement sparkles
      const nextPlaced: SubSectorRuntimeState['placedByFaction'] = {};
      for (const [fid, lineMap] of Object.entries(dSub.placedByFaction)) {
        nextPlaced[fid] = {};
        const prevMap = sub.placedByFaction[fid] ?? {};
        const fColor = factionMap.get(fid)?.colorHex ?? '#94A3B8';
        for (const [idxStr, entry] of Object.entries(lineMap)) {
          const idx = Number(idxStr);
          const isNew = !prevMap[idx];
          if (isNew && fid !== this.activeHumanFactionId) {
            const line = sub.data.borderLines[idx];
            if (line) {
              soundEngine.playBotClaim();
              this.spawnParticles(line.mid.x, line.mid.y, 8, fColor, 120);
            }
          }
          nextPlaced[fid][idx] = {
            lineIndex: entry.lineIndex,
            accuracyPct: entry.accuracyPct,
            tier: entry.tier,
            placedAtSec: entry.placedAtSec,
            flashTimer: isNew ? 1 : (prevMap[idx]?.flashTimer ?? 0),
          };
        }
      }

      sub.ownerId = nextOwner;
      sub.hp = nextHp;
      sub.maxHp = dSub.maxHp;
      sub.armor = dSub.armor;
      sub.placedByFaction = nextPlaced;
      if (nextOwner !== null) {
        for (let i = 0; i < sub.slotLockouts.length; i++) sub.slotLockouts[i] = 0;
      }
    }

    if (structureOrOwnerChanged) {
      this.recountFactionTotals();
    }

    // Sync bots target coordinates (lerped smoothly at 60fps in loop())
    for (const dBot of delta.bots) {
      this.mpBotTargets.set(dBot.factionId, { x: dBot.cursorX, y: dBot.cursorY });
      const bot = this.bots.find((b) => b.factionId === dBot.factionId);
      if (bot) {
        bot.state = dBot.state;
        bot.stunTimerSec = dBot.stunTimerSec;
      }
    }

    // Sync artillery shells (preserve existing trails where possible)
    const prevTrails = new Map(this.projectileSystem.shells.map((s) => [s.id, s.trail]));
    const newShellIds = new Set<string>();
    this.projectileSystem.shells.length = 0;
    for (const s of delta.artilleryShells) {
      newShellIds.add(s.id);
      const prevTrail = prevTrails.get(s.id);
      const shell: ArtilleryShell = {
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
        trail: prevTrail ?? [{ x: s.originX, y: s.originY }],
      };
      if (!prevTrail) {
        soundEngine.playArtilleryLaunch();
      }
      this.projectileSystem.shells.push(shell);
    }

    // Sync combined-arms structures (Airbases, Barracks, Naval Yards, AA Turrets)
    if (delta.structures) {
      for (const ch of this.chunks) {
        ch.airports = [];
        ch.structures = [];
      }
      for (const ds of delta.structures) {
        const ch = this.chunks[ds.chunkIndex];
        if (!ch) continue;
        if (ds.type === 'airport') {
          ch.airports.push({
            id: ds.id,
            chunkIndex: ds.chunkIndex,
            subSectorId: ds.subSectorId,
            ownerId: ds.ownerId,
            x: ds.x,
            y: ds.y,
            hp: ds.hp,
            maxHp: ds.maxHp,
            armor: ds.armor,
            pulseTimer: 0,
            damageFlashTimer: 0,
          });
        } else {
          ch.structures.push({
            id: ds.id,
            type: ds.type,
            chunkIndex: ds.chunkIndex,
            subSectorId: ds.subSectorId,
            ownerId: ds.ownerId,
            x: ds.x,
            y: ds.y,
            hp: ds.hp,
            maxHp: ds.maxHp,
            armor: ds.armor,
            fireCooldownSec: 0,
            turretAngle: ds.turretAngle ?? -Math.PI / 2,
            pulseTimer: 0,
            damageFlashTimer: 0,
          });
        }
      }
      this.rebuildNavBuildingBlocks();
    }

    // Sync infantry squads
    if (delta.groundUnits) {
      this.groundUnits.squads = delta.groundUnits.map((dg) => ({
        id: dg.id,
        unitId: dg.unitId,
        ownerId: dg.ownerId,
        colorHex: dg.colorHex,
        homeBarracksId: dg.homeBarracksId,
        landmassId: dg.landmassId,
        x: dg.x,
        y: dg.y,
        angle: dg.angle,
        hp: dg.hp,
        maxHp: dg.maxHp,
        armor: getGroundUnitType(dg.unitId).armor,
        dotCount: getGroundUnitType(dg.unitId).dotCount,
        state: dg.state,
        target: null,
        embarkedShipId: dg.embarkedShipId,
        fireCooldownSec: 0,
        damageFlashTimer: 0,
      }));
    }

    // Sync naval fleet
    if (delta.navalUnits) {
      this.navalUnits.ships = delta.navalUnits.map((dn) => ({
        id: dn.id,
        unitId: dn.unitId,
        ownerId: dn.ownerId,
        colorHex: dn.colorHex,
        homeYardId: dn.homeYardId,
        x: dn.x,
        y: dn.y,
        angle: dn.angle,
        hp: dn.hp,
        maxHp: dn.maxHp,
        armor: getNavalUnitType(dn.unitId).armor,
        state: dn.state,
        target: null,
        waypoints: [],
        embarkedSquadIds: [...dn.embarkedSquadIds],
        navalFireCooldownSec: 0,
        aaFireCooldownSec: 0,
        damageFlashTimer: 0,
        pulseTimer: 0,
      }));
    }

    // Sync air wing
    if (delta.airUnits) {
      const prevJets = new Map(this.airUnits.jets.map((j) => [j.id, j]));
      this.airUnits.jets = delta.airUnits.map((dj) => {
        const prev = prevJets.get(dj.id);
        const spec = getAircraftType(dj.aircraftId);
        return {
          id: dj.id,
          aircraftId: dj.aircraftId,
          ownerId: dj.ownerId,
          colorHex: dj.colorHex,
          homeAirportId: dj.homeAirportId,
          padIndex: dj.padIndex,
          state: dj.state,
          fuel: dj.fuel,
          maxFuel: dj.maxFuel,
          ammo: dj.ammo,
          maxAmmo: dj.maxAmmo,
          isWinchester: dj.ammo <= 0,
          animName: dj.state === 'CRASHING' ? 'death_crash' : dj.state === 'LANDING' || dj.state === 'REFUELING' || dj.state === 'LAUNCHING' ? 'parked_open' : 'fly_cruise',
          animTimeSec: prev?.animTimeSec ?? 0,
          stateTimerSec: prev?.stateTimerSec ?? 0,
          attackAnimTimerSec: 0,
          x: dj.x,
          y: dj.y,
          angle: dj.angle,
          hp: dj.hp,
          maxHp: dj.maxHp,
          armor: spec.armor,
          fireCooldownSec: 0,
          damageFlashTimer: prev?.damageFlashTimer ?? 0,
          target: null,
          manualTarget: false,
          orbitDir: prev?.orbitDir ?? 1,
          trail: prev ? [...prev.trail.slice(-12), { x: dj.x, y: dj.y }] : [{ x: dj.x, y: dj.y }],
          originChunkIndex: prev?.originChunkIndex ?? 0,
          homeCarrierId: dj.homeCarrierId ?? null,
        };
      });
    }

    // Sync AA / combined-arms tracers
    if (delta.aaTracers) {
      for (const dt of delta.aaTracers) {
        if (!this.combatSystem.tracers.some((t) => t.id === dt.id)) {
          this.combatSystem.emitTracer(dt.ownerId, dt.colorHex, dt.x1, dt.y1, dt.x2, dt.y2, 0.22);
        }
      }
    }

    if (delta.lastEventText) {
      this.lastEventText = delta.lastEventText;
    }

    if (delta.phase === 'finished' && this.phase !== 'finished') {
      this.phase = 'finished';
      this.drag = null;
      this.activeAbility = null;
      this.repairArmed = false;
      this.airportPlacementArmed = false;
      this.aimingAircraftId = null;
      if (typeof document !== 'undefined') document.body.dataset.state = 'gameover';
      const summary = delta.summary
        ? buildMatchStandings(
            this.factions,
            delta.summary.totalSubSectors,
            delta.summary.mode,
            delta.summary.mapId,
            delta.summary.mapName,
            delta.summary.worldSeed,
            this.theme.id,
            delta.summary.durationSec,
            this.activeHumanFactionId,
          )
        : this.createSummary();
      if (summary.result === 'victory') soundEngine.playVictory();
      else soundEngine.playDefeat();
      if (!this.summaryDispatched) {
        this.summaryDispatched = true;
        this.onMatchComplete?.(summary);
      }
    }

    this.emitSnapshot(false);
  }

  private spawnParticles(x: number, y: number, count: number, color: string, speed = 170) {
    let spawned = 0;
    for (let i = 0; i < this.particles.length && spawned < count; i++) {
      const p = this.particles[i];
      if (p.active) continue;
      const ang = Math.random() * Math.PI * 2;
      const mag = (0.35 + Math.random() * 0.65) * speed;
      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * mag;
      p.vy = Math.sin(ang) * mag;
      p.life = 0;
      p.maxLife = 0.35 + Math.random() * 0.45;
      p.size = 2.5 + Math.random() * 3.5;
      p.color = color;
      spawned += 1;
    }
  }

  private spawnPopup(text: string, subText: string | undefined, x: number, y: number, color: string, scale = 1) {
    this.popups.push({
      id: this.popupSeq++,
      text,
      subText,
      x,
      y,
      color,
      ageSec: 0,
      durationSec: GAME_CONFIG.juice.popupDurationSec,
      scale,
    });
    if (this.popups.length > 26) this.popups.shift();
  }

  private updateCameraPanKeys(dt: number) {
    let vx = 0;
    let vy = 0;
    if (this.panKeys.has('a') || this.panKeys.has('arrowleft')) vx -= 1;
    if (this.panKeys.has('d') || this.panKeys.has('arrowright')) vx += 1;
    if (this.panKeys.has('w') || this.panKeys.has('arrowup')) vy -= 1;
    if (this.panKeys.has('s') || this.panKeys.has('arrowdown')) vy += 1;
    if (vx !== 0 || vy !== 0) {
      const len = Math.hypot(vx, vy);
      const speed = (WORLD_CONFIG.camera.panSpeedPxPerSec / Math.max(0.35, this.camera.zoom)) * dt;
      this.camera.panByWorld((vx / len) * speed, (vy / len) * speed);
    }
  }

  private updateEffects(dt: number) {
    for (const ch of this.chunks) {
      for (const sub of ch.subSectors) {
        if (sub.damageFlashTimer > 0) sub.damageFlashTimer = Math.max(0, sub.damageFlashTimer - dt * 3.5);
        if (sub.captureFlashTimer > 0) sub.captureFlashTimer = Math.max(0, sub.captureFlashTimer - dt * 2.2);
        if (sub.repairFlashTimer > 0) sub.repairFlashTimer = Math.max(0, sub.repairFlashTimer - dt * 2.0);
        if (sub.scorchTimer > 0) sub.scorchTimer = Math.max(0, sub.scorchTimer - dt * 1.1);
        for (let i = 0; i < sub.slotLockouts.length; i++) {
          if (sub.slotLockouts[i] > 0) sub.slotLockouts[i] = Math.max(0, sub.slotLockouts[i] - dt);
        }
        for (const map of Object.values(sub.placedByFaction)) {
          for (const entry of Object.values(map)) {
            if (entry.flashTimer > 0) entry.flashTimer = Math.max(0, entry.flashTimer - dt * 4.0);
          }
        }
        if (sub.building) {
          if (sub.building.pulseTimer > 0) sub.building.pulseTimer = Math.max(0, sub.building.pulseTimer - dt * 1.5);
          if (sub.building.damageFlashTimer > 0) {
            sub.building.damageFlashTimer = Math.max(0, sub.building.damageFlashTimer - dt * 3.5);
          }
        }
      }
      for (const ap of ch.airports) {
        if (ap.pulseTimer > 0) ap.pulseTimer = Math.max(0, ap.pulseTimer - dt * 1.5);
        if (ap.damageFlashTimer > 0) ap.damageFlashTimer = Math.max(0, ap.damageFlashTimer - dt * 3.5);
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].ageSec += dt;
      if (this.popups[i].ageSec >= this.popups[i].durationSec) this.popups.splice(i, 1);
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }

    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 36);
  }

  private loop = (nowMs: number) => {
    const rawDt = Math.max(0, (nowMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = nowMs;
    const dt = Math.min(GAME_CONFIG.juice.maxDtSeconds, rawDt);
    this.animTimeSec += dt;

    this.updateCameraPanKeys(dt);
    this.camera.update(dt);

    if (this.phase === 'playing') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      } else if (this.isMultiplayer()) {
        // Authoritative simulation runs on the server at 10Hz; smooth local interpolation only!
        this.elapsedSec = Math.min(this.matchDurationSec, this.elapsedSec + dt);
        this.combatSystem.updateTracers(dt);
        for (const bot of this.bots) {
          const target = this.mpBotTargets.get(bot.factionId);
          if (target) {
            const blend = Math.min(1, dt * 12);
            bot.cursor.x += (target.x - bot.cursor.x) * blend;
            bot.cursor.y += (target.y - bot.cursor.y) * blend;
            bot.trail.push({ x: bot.cursor.x, y: bot.cursor.y });
            if (bot.trail.length > 14) bot.trail.shift();
          }
          if (bot.stunTimerSec > 0) {
            bot.stunTimerSec = Math.max(0, bot.stunTimerSec - dt);
          }
        }
        for (const shell of this.projectileSystem.shells) {
          shell.progress = Math.min(0.99, shell.progress + dt / Math.max(0.05, shell.durationSec));
          const pos = ProjectileSystem.evaluatePosition(shell);
          shell.trail.push({ x: pos.x, y: pos.y });
          if (shell.trail.length > COMBAT_CONFIG.artillery.trailMaxPoints) {
            shell.trail.shift();
          }
        }
      } else {
        this.elapsedSec += dt;
        if (this.config.mode === 'tactical') {
          for (const f of this.factions) {
            const mods = this.getFactionModifiers(f.id);
            if (mods.reqPerSec > 0) this.addFactionRequisition(f.id, mods.reqPerSec * dt);
            if (mods.scorePerSec > 0) f.score += mods.scorePerSec * dt;
          }
        }
        this.updateBots(dt);
        this.updateProjectiles(dt);
        this.combatSystem.updateTracers(dt);
        this.stepCombinedArms(dt, true);
        this.checkMatchCompletion();
      }
      this.updateEffects(dt);
      this.emitSnapshot(false);
    } else if (this.phase === 'finished') {
      this.updateEffects(dt);
      if (!this.summaryDispatched) {
        this.finishedDelayTimer -= dt;
        if (this.finishedDelayTimer <= 0) {
          this.summaryDispatched = true;
          this.onMatchComplete?.(this.createSummary());
        }
      }
      this.emitSnapshot(false);
    }

    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  };

  private render() {
    if (!this.ctx) return;
    const shakeOffset: Point =
      this.shakeIntensity > 0.2
        ? {
            x: (Math.random() - 0.5) * this.shakeIntensity * 2,
            y: (Math.random() - 0.5) * this.shakeIntensity * 2,
          }
        : { x: 0, y: 0 };

    const activeHuman = this.getActiveHuman();
    const airEnabled = this.features.enableAirportsAndJets;
    const airportPlacementValid =
      airEnabled && (this.airportPlacementArmed || this.activeBuildStructure === 'airport') && this.pointerWorld
        ? this.canPlaceAirportAt(this.activeHumanFactionId, this.pointerWorld).valid
        : false;
    const buildStructureValid =
      this.activeBuildStructure && this.pointerWorld
        ? this.canPlaceStructureAt(this.activeHumanFactionId, this.activeBuildStructure, this.pointerWorld).valid
        : false;

    // Sync real-time Three.js InstancedMesh canvas underneath when voxel_3d is active
    if (this.graphics.mode === 'voxel_3d' && this.voxelRenderer) {
      const clearZones = this.chunks.flatMap((c) => buildChunkExclusionZones(c.data));
      const placements = this.chunks.flatMap((c) =>
        placeRegionProps(
          (this.world.seed ^ ((c.data.chunkIndex + 1) * 7919)) >>> 0,
          c.data.bounds,
          c.data.landmasses,
          buildChunkExclusionZones(c.data),
          'sectorDrop',
        ),
      );
      const landmasses = this.chunks.flatMap((c) => c.data.landmasses);
      this.voxelRenderer.ensureScene({
        key: `sd-${this.world.seed}`,
        seed: this.world.seed,
        width: this.world.worldWidth,
        height: this.world.worldHeight,
        landmasses,
        clearZones,
        placements,
        kind: 'sectorDrop',
      });
      this.voxelRenderer.render({
        x: this.camera.x,
        y: this.camera.y,
        zoom: this.camera.zoom,
        yawDeg: this.camera.yawDeg,
        pitchDeg: this.camera.pitchDeg,
        viewW: this.viewportW,
        viewH: this.viewportH,
      });
    }

    tacticalRenderer.renderWorld({
      ctx: this.ctx,
      width: this.viewportW,
      height: this.viewportH,
      theme: this.theme,
      world: this.world,
      chunks: this.chunks,
      subSectorMap: this.subSectorMap,
      camera: this.camera,
      timeSec: this.animTimeSec,
      factions: this.factions,
      bots: this.bots,
      jets: airEnabled ? this.airUnits.jets : [],
      projectiles: airEnabled ? this.airUnits.projectiles : [],
      artilleryShells: this.projectileSystem.shells,
      popups: this.popups,
      particles: this.particles,
      focusedLandmassId: this.focusedLandmassId,
      selectedSubSectorId: this.selectedSubSectorId,
      hoveredSubSectorId: this.hoveredSubSectorId,
      drag: this.drag,
      pointerWorld: this.pointerWorld,
      artilleryArmed: this.activeAbility === 'artillery-strike',
      repairArmed: this.repairArmed,
      airportPlacementArmed: airEnabled && this.airportPlacementArmed && this.activeBuildStructure === null,
      airportPlacementValid,
      aimingAircraftId: airEnabled ? this.aimingAircraftId : null,
      shakeOffset,
      activeHumanId: activeHuman?.id ?? '',
      activeHumanColorHex: activeHuman?.colorHex ?? GAME_CONFIG.defaults.playerColorHex,
      graphics: this.graphics,
      groundUnits: this.groundUnits.squads,
      navalUnits: this.navalUnits.ships,
      aaTracers: this.combatSystem.tracers,
      selectedUnit: this.selectedUnit,
      activeBuildStructure: this.activeBuildStructure,
      buildStructureValid,
    });
  }

  public getNavGrid(): NavGrid {
    return this.navGrid;
  }

  public getPathfinder(): Pathfinder {
    return this.pathfinder;
  }

  public getBuildingColliders(): BuildingCollider[] {
    return this.buildSolidBuildingList();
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

  private rebuildNavBuildingBlocks(): void {
    this.navGrid.clearAllBuildingBlocks();
    const buildings = this.buildSolidBuildingList();
    for (const b of buildings) {
      this.navGrid.setFootprintBlocked(b.x, b.y, b.radius, true);
    }
    this.pathfinder.clear();
  }

  private stepCombinedArms(dt: number, emitVfx: boolean) {
    this.pathfinder.beginTick();
    const buildingColliders = this.buildSolidBuildingList();

    // 1. Land Infantry Squads (10-dot squads)
    this.groundUnits.update(
      dt,
      this.chunks,
      this.subSectorMap,
      this.navalUnits.ships,
      {
      onDamageSubSector: (subId, atk, raw, ap, src) => this.damageSubSector(subId, atk, raw, ap, src),
      onDamageStructure: (stId, atk, raw, ap) => this.damageStructure(stId, atk, raw, ap, 1),
      onDamageAirport: (apId, atk, raw, ap) => this.damageAirport(apId, atk, raw, ap, 1),
      onSquadEmbarked: emitVfx
        ? (sq, ship) => {
            this.spawnParticles(ship.x, ship.y, 10, '#34D399', 120);
            this.spawnPopup('EMBARKED', `${ship.embarkedSquadIds.length}/2`, ship.x, ship.y - 12, '#34D399', 0.8);
          }
        : undefined,
      onSquadDestroyed: emitVfx
        ? (sq) => {
            this.spawnParticles(sq.x, sq.y, 14, this.theme.ui.danger, 150);
          }
        : undefined,
      onFireTracer: (ownerId, colorHex, x1, y1, x2, y2) => {
        this.combatSystem.emitTracer(ownerId, colorHex, x1, y1, x2, y2, 0.16);
      },
      },
      this.obstacleGrid,
      this.pathfinder,
      buildingColliders,
      this.elapsedSec,
    );

    // 2. Navy Fleet (Transporter, AA Frigate, Destroyer, Aircraft Carrier)
    this.navalUnits.update(
      dt,
      this.chunks,
      this.subSectorMap,
      this.airUnits.jets,
      this.groundUnits.squads,
      {
        onDamageSubSector: (subId, atk, raw, ap, src) => this.damageSubSector(subId, atk, raw, ap, src),
        onDamageJet: (jetId, atk, raw, ap) => {
          this.airUnits.damageJet(jetId, atk, raw, ap);
        },
        onShipDestroyed: emitVfx
          ? (ship) => {
              soundEngine.playExplosion();
              this.spawnParticles(ship.x, ship.y, 24, this.theme.ui.danger, 220);
              this.spawnPopup('SUNK!', getNavalUnitType(ship.unitId).shortCode, ship.x, ship.y - 12, this.theme.ui.danger, 0.95);
            }
          : undefined,
        onSquadsUnloaded: emitVfx
          ? (ship, ids, pt) => {
              this.spawnParticles(pt.x, pt.y, 14, '#34D399', 145);
              this.spawnPopup('LANDED!', `${ids.length} Squad`, pt.x, pt.y - 14, '#34D399', 0.9);
            }
          : undefined,
        onFireTracer: (ownerId, colorHex, x1, y1, x2, y2) => {
          this.combatSystem.emitTracer(ownerId, colorHex, x1, y1, x2, y2, 0.22);
        },
      },
      this.pathfinder,
      this.waterObstacles,
    );

    // 3. Automated AA Defense Turrets
    this.combatSystem.updateAaTurrets(dt, this.chunks, this.airUnits.jets, {
      getFactionColor: (fid) => this.getFaction(fid)?.colorHex ?? '#F43F5E',
      onDamageJet: (jetId, atk, raw, ap) => {
        this.airUnits.damageJet(jetId, atk, raw, ap);
      },
    });

    // 4. Air Wing (supports landing/refueling/rearming on friendly Aircraft Carriers!)
    if (this.features.enableAirportsAndJets) {
      this.updateBotAirDoctrine(dt);
      this.airUnits.update(
        dt,
        this.chunks,
        this.subSectorMap,
        {
          onDamageSubSector: (subId, atk, raw, ap, src) => this.damageSubSector(subId, atk, raw, ap, src),
          onDamageAirport: (apId, atk, raw, ap, mult) => this.damageAirport(apId, atk, raw, ap, mult),
          onDamageBuilding: (subId, bId, atk, raw, ap, mult) =>
            this.damageBuilding(subId, bId, atk, raw, ap, mult),
          onJetDestroyed: emitVfx
            ? (jet, reason) => {
                soundEngine.playExplosion();
                this.spawnParticles(jet.x, jet.y, 18, this.theme.ui.danger, 210);
                this.spawnPopup(
                  reason === 'fuel' ? 'FUEL EMPTY!' : 'SPLASH!',
                  getAircraftType(jet.aircraftId).shortCode,
                  jet.x,
                  jet.y - 10,
                  this.theme.ui.danger,
                  0.8,
                );
              }
            : () => undefined,
          onJetRelaunched: emitVfx ? (jet) => this.spawnParticles(jet.x, jet.y, 8, jet.colorHex, 120) : undefined,
          onImpactVfx: emitVfx
            ? (x, y, colorHex, kind) =>
                this.spawnParticles(x, y, kind === 'tracer' ? 4 : 8, colorHex, kind === 'precision' ? 185 : 115)
            : () => undefined,
          onFireSfx: () => undefined,
        },
        this.navalUnits.ships,
      );
    }
  }

  private buildSnapshot(): EngineSnapshot {
    const factionMap = new Map(this.factions.map((f) => [f.id, f]));
    const activeHuman = this.getActiveHuman();
    const mods = this.getFactionModifiers(activeHuman.id);
    const req = Math.floor(this.getFactionRequisition(activeHuman.id));
    const abilityCtx = this.buildAbilityContext();

    let capturedCount = 0;
    const chunks: ChunkTabSnapshot[] = this.chunks.map((ch) => {
      const counts = new Map<string, number>();
      let chCap = 0;
      for (const s of ch.subSectors) {
        if (s.ownerId) {
          chCap += 1;
          capturedCount += 1;
          counts.set(s.ownerId, (counts.get(s.ownerId) ?? 0) + 1);
        }
      }
      return {
        chunkIndex: ch.data.chunkIndex,
        code: ch.data.code,
        archetype: ch.data.archetype,
        totalSubSectors: ch.subSectors.length,
        capturedSubSectors: chCap,
        factionCounts: Array.from(counts.entries()).map(([factionId, count]) => ({
          factionId,
          colorHex: factionMap.get(factionId)?.colorHex ?? '#FFFFFF',
          count,
        })),
      };
    });

    let selectedSubSector: SelectedSubSectorSnapshot | null = null;
    if (this.selectedSubSectorId) {
      const sub = this.subSectorMap.get(this.selectedSubSectorId);
      if (sub) {
        const ch = this.chunks[sub.data.chunkIndex];
        const owner = sub.ownerId ? factionMap.get(sub.ownerId) : null;
        const bDef = sub.building ? getBuildingType(sub.building.buildingId) : null;

        const raceProgress: RaceProgressEntry[] = this.factions
          .map((f) => ({
            factionId: f.id,
            callsign: f.callsign,
            colorHex: f.colorHex,
            placed: Object.keys(sub.placedByFaction[f.id] ?? {}).length,
            total: sub.data.borderLines.length,
            isHuman: f.isPlayer,
          }))
          .filter((r) => r.placed > 0 || r.factionId === activeHuman.id);

        const trayLines: TrayLineSlotSnapshot[] = sub.trayOrder.map((lineIdx, trayOrder) => {
          const line = sub.data.borderLines[lineIdx];
          const placedByActiveHuman = Boolean(sub.placedByFaction[activeHuman.id]?.[lineIdx]);
          const rivalColorHexes: string[] = [];
          for (const [fid, map] of Object.entries(sub.placedByFaction)) {
            if (fid !== activeHuman.id && map[lineIdx]) {
              rivalColorHexes.push(factionMap.get(fid)?.colorHex ?? '#94A3B8');
            }
          }
          return {
            trayOrder,
            subSectorId: sub.data.id,
            lineIndex: line.index,
            code: line.code,
            placedByActiveHuman,
            rivalColorHexes,
            subSectorOwnerColorHex: owner?.colorHex ?? null,
            lockoutRemainingSec: Number((sub.slotLockouts[lineIdx] ?? 0).toFixed(1)),
            isSelected:
              this.drag?.subSectorId === sub.data.id && this.drag?.lineIndex === line.index,
          };
        });

        selectedSubSector = {
          id: sub.data.id,
          code: sub.data.code,
          chunkIndex: sub.data.chunkIndex,
          chunkCode: ch?.data.code ?? `CH-${sub.data.chunkIndex + 1}`,
          ownerId: sub.ownerId,
          ownerCallsign: owner?.callsign ?? null,
          ownerColorHex: owner?.colorHex ?? null,
          hp: Math.ceil(sub.hp),
          maxHp: sub.maxHp,
          armor: sub.armor,
          borderCount: sub.data.borderLines.length,
          buildingCode: bDef?.shortCode ?? null,
          buildingName: bDef?.name ?? null,
          buildingAccentHex: bDef?.accentHex ?? null,
          hasAirport: ch?.airports.some((a) => a.subSectorId === sub.data.id) ?? false,
          raceProgress,
          trayLines,
          borderLineData: sub.data.borderLines,
        };
      }
    }

    const abilities = ABILITY_LIST.filter(
      (ab) => !this.isMultiplayer() || ab.id !== 'sector-snap',
    ).map((ab) => {
      const effectiveCost = computeEffectiveAbilityCost(ab.cost, mods.supportCostMultiplier);
      return {
        id: ab.id,
        label: ab.label,
        shortLabel: ab.shortLabel,
        baseCost: ab.cost,
        cost: effectiveCost,
        discounted: effectiveCost < ab.cost,
        hotkey: ab.hotkey,
        description: ab.description,
        requiresTarget: ab.requiresTarget,
        isArmed: this.activeAbility === ab.id,
        canAfford: req >= effectiveCost,
        canUse: ab.canActivate(abilityCtx),
      };
    });

    const airEnabled = this.features.enableAirportsAndJets;
    const playerAirports = airEnabled ? this.getFactionAirports(activeHuman.id) : [];
    const maxJetsPerAirport = GAME_CONFIG.airWing.maxJetsPerAirport;
    const playerHangarCap = playerAirports.length * maxJetsPerAirport;
    const playerHangarUsed = airEnabled
      ? playerAirports.reduce((sum, ap) => sum + this.airUnits.countByAirport(ap.id), 0)
      : 0;
    const hasOpenHangar =
      airEnabled && playerAirports.some((ap) => this.airUnits.countByAirport(ap.id) < maxJetsPerAirport);
    const hasBuildSlot =
      airEnabled &&
      this.chunks.some(
        (ch) =>
          ch.airports.filter((a) => a.ownerId === activeHuman.id).length <
            COMBAT_CONFIG.airport.maxPerChunkPerFaction &&
          ch.subSectors.some(
            (s) => s.ownerId === activeHuman.id && !ch.airports.some((a) => a.subSectorId === s.data.id),
          ),
      );

    const aircraft: AircraftSnapshot[] = AIRCRAFT_LIST.map((spec) => ({
      id: spec.id,
      name: spec.name,
      shortCode: spec.shortCode,
      roleLabel: spec.roleLabel,
      description: spec.description,
      hotkey: spec.hotkey,
      cost: spec.cost,
      canAfford: req >= spec.cost,
      canDeploy: airEnabled && this.config.mode === 'tactical' && hasOpenHangar && req >= spec.cost,
      activeCount: airEnabled ? this.airUnits.countByFactionAndType(activeHuman.id, spec.id) : 0,
      refuelingCount: airEnabled ? this.airUnits.countRefuelingByFactionAndType(activeHuman.id, spec.id) : 0,
      isAiming: airEnabled && this.aimingAircraftId === spec.id,
      accentHex: spec.accentHex,
    }));

    const maxBotStun = this.bots.reduce((m, b) => Math.max(m, b.stunTimerSec), 0);
    const summary = this.phase === 'finished' ? this.createSummary() : null;
    const remainingSec = Math.max(0, Math.ceil(this.matchDurationSec - this.elapsedSec));

    const barracksCount = this.getFactionStructures(activeHuman.id, 'barracks').length;
    const navalYardCount = this.getFactionStructures(activeHuman.id, 'naval-yard').length;
    const aaTurretCount = this.getFactionStructures(activeHuman.id, 'aa-turret').length;
    const playerSquadCount = this.groundUnits.countByFaction(activeHuman.id);
    const playerSquadCap = barracksCount * COMBAT_CONFIG.barracks.maxSquadsPerBarracks;
    const playerShipCount = this.navalUnits.countByFaction(activeHuman.id);
    const playerShipCap = navalYardCount * COMBAT_CONFIG.navalYard.maxShipsPerYard;

    let selectedUnitLabel: string | null = null;
    let selectedUnitDetail: string | null = null;
    if (this.selectedUnit?.kind === 'ground') {
      const sq = this.groundUnits.getSquadById(this.selectedUnit.id);
      if (sq && sq.ownerId === activeHuman.id) {
        selectedUnitLabel = `INF · ${Math.ceil(sq.hp)}/${sq.maxHp}`;
        selectedUnitDetail = `${GroundUnitController.getVisibleDotCount(sq)}/10 dots · ${sq.state}`;
      }
    } else if (this.selectedUnit?.kind === 'naval') {
      const sh = this.navalUnits.getShipById(this.selectedUnit.id);
      if (sh && sh.ownerId === activeHuman.id) {
        const nSpec = getNavalUnitType(sh.unitId);
        selectedUnitLabel = `${nSpec.shortCode} · ${Math.ceil(sh.hp)}/${sh.maxHp}`;
        selectedUnitDetail =
          sh.unitId === 'transporter'
            ? `${sh.embarkedSquadIds.length}/2 squads · ${sh.state}`
            : sh.unitId === 'carrier'
              ? `${this.airUnits.countByCarrier(sh.id)}/4 pads · ${sh.state}`
              : sh.state;
      }
    }

    const netSnap = this.networkClient?.getSnapshot();
    const isMp = this.isMultiplayer();

    return {
      phase: this.phase,
      mode: this.config.mode,
      mapId: this.world.presetId,
      mapName: this.world.presetName,
      worldSeed: this.world.seed,
      worldWidth: this.world.worldWidth,
      worldHeight: this.world.worldHeight,
      zoomPct: Math.round(this.camera.targetZoom * 100),
      elapsedSec: Math.round(this.elapsedSec * 10) / 10,
      remainingSec,
      capturedCount,
      totalSubSectors: this.world.totalSubSectors,
      activeHumanFactionId: activeHuman.id,
      humanFactions: isMp
        ? [{ id: activeHuman.id, callsign: activeHuman.callsign, colorHex: activeHuman.colorHex }]
        : this.factions
            .filter((f) => f.isPlayer)
            .map((f) => ({ id: f.id, callsign: f.callsign, colorHex: f.colorHex })),
      requisition: req,
      maxRequisition: GAME_CONFIG.tactical.maxRequisition,
      reqPerSec: Number(mods.reqPerSec.toFixed(1)),
      playerAccuracyBonusPct: mods.accuracyBonusPct,
      playerScorePerSec: mods.scorePerSec,
      supportCostMultiplier: mods.supportCostMultiplier,
      activeAbility: this.activeAbility,
      repairArmed: this.repairArmed,
      canRepair: this.canUseRepair(activeHuman.id),
      repairCost: COMBAT_CONFIG.repair.cost,
      airportsAndJetsEnabled: airEnabled,
      airportPlacementArmed: airEnabled && this.airportPlacementArmed,
      aimingAircraftId: airEnabled ? this.aimingAircraftId : null,
      playerAirportCount: playerAirports.length,
      playerHangarUsed,
      playerHangarCap,
      maxJetsPerAirport,
      airportCost: COMBAT_CONFIG.airport.cost,
      canBuildAirport: airEnabled && this.config.mode === 'tactical' && req >= COMBAT_CONFIG.airport.cost && hasBuildSlot,
      activeEnemyJetCount: airEnabled ? this.airUnits.jets.filter((j) => j.ownerId !== activeHuman.id).length : 0,
      aircraft,
      activeBuildStructure: this.activeBuildStructure,
      buildStructureCosts: {
        airport: COMBAT_CONFIG.airport.cost,
        barracks: COMBAT_CONFIG.barracks.cost,
        'naval-yard': COMBAT_CONFIG.navalYard.cost,
        'aa-turret': COMBAT_CONFIG.aaTurret.cost,
      },
      playerBarracksCount: barracksCount,
      playerNavalYardCount: navalYardCount,
      playerAaTurretCount: aaTurretCount,
      playerSquadCount,
      playerSquadCap,
      playerShipCount,
      playerShipCap,
      selectedUnit: selectedUnitLabel ? this.selectedUnit : null,
      selectedUnitLabel,
      selectedUnitDetail,
      selectedSubSector,
      selectedLine: this.drag
        ? { subSectorId: this.drag.subSectorId, lineIndex: this.drag.lineIndex }
        : null,
      cameraFocusLevel: this.selectedSubSectorId
        ? 'subSector'
        : this.focusedLandmassId
          ? 'island'
          : 'overview',
      focusedLandmassId: this.focusedLandmassId,
      focusedLandmassLabel: (() => {
        const entry = this.findLandmassById(this.focusedLandmassId);
        if (!entry) return null;
        const lmIdx = entry.chunk.data.landmasses.findIndex((l) => l.id === entry.landmass.id);
        return `${entry.chunk.data.code} · ISLAND ${lmIdx + 1}`;
      })(),
      botsJammedRemainingSec: Number(maxBotStun.toFixed(1)),
      isMultiplayer: isMp,
      mpRoomCode: this.config.multiplayer?.roomCode ?? netSnap?.activeRoom?.code ?? null,
      mpConnectionStatus: netSnap?.connectionStatus ?? 'disconnected',
      mpPingMs: netSnap?.pingMs ?? null,
      empDisruptedRemainingSec: this.mpEmpDisruptedRemainingSec,
      factions: this.factions.map((f) => ({ ...f, score: Math.round(f.score) })),
      chunks,
      abilities,
      lastEventText: this.lastEventText,
      matchFinished: this.phase === 'finished',
      playerWon: summary?.result === 'victory',
      streakMultiplier: getStreakMultiplier(activeHuman.streak),
      matchDurationSec: this.matchDurationSec,
    };
  }

  // Test helper accessors
  getAllSubSectors(): SubSectorRuntimeState[] {
    return Array.from(this.subSectorMap.values());
  }

  getSubSector(subSectorId: string): SubSectorRuntimeState | undefined {
    return this.subSectorMap.get(subSectorId);
  }

  getChunkAirports(chunkIndex: number): AirportInstance[] {
    return this.chunks[chunkIndex]?.airports ?? [];
  }

  getChunkStructures(chunkIndex: number): StructureInstance[] {
    return this.chunks[chunkIndex]?.structures ?? [];
  }

  getGroundUnits(): GroundUnit[] {
    return this.groundUnits.squads;
  }

  getNavalUnits(): NavalUnit[] {
    return this.navalUnits.ships;
  }

  getAaTracers(): AaTracer[] {
    return this.combatSystem.tracers;
  }

  getActiveBuildStructure(): BuildableStructureId | null {
    return this.activeBuildStructure;
  }

  getSelectedUnit(): SelectedUnitRef | null {
    return this.selectedUnit;
  }

  getAirUnits() {
    return this.airUnits.jets;
  }

  getArtilleryShells(): ArtilleryShell[] {
    return this.projectileSystem.shells;
  }

  grantRequisitionForTest(factionId: string, amount: number) {
    this.addFactionRequisition(factionId, amount);
  }

  getActivePopups(): FloatingPopup[] {
    return this.popups;
  }

  stepSimulationForTest(dt: number) {
    if (this.phase === 'playing') {
      this.elapsedSec += dt;
      if (this.config.mode === 'tactical') {
        for (const f of this.factions) {
          const mods = this.getFactionModifiers(f.id);
          if (mods.reqPerSec > 0) this.addFactionRequisition(f.id, mods.reqPerSec * dt);
          if (mods.scorePerSec > 0) f.score += mods.scorePerSec * dt;
        }
      }
    }
    this.updateProjectiles(dt);
    this.combatSystem.updateTracers(dt);
    this.stepCombinedArms(dt, false);
    this.checkMatchCompletion();
    this.emitSnapshot(true);
  }
}
