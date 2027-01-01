import { HELL_COMMAND_CONFIG, type EnemyKind } from '../config/hellCommandConfig';
import {
  COMMANDER_STRATAGEMS,
  REQUEST_CONFIGS,
  type CommanderRequestType,
  type StratagemId,
} from '../config/stratagemsConfig';
import { SQUAD_LOADOUT, WEAPON_CLASSES, type WeaponClassId } from '../config/weaponsConfig';
import type {
  ActiveShieldDome,
  ActiveSupplyPod,
  ArtilleryShell,
  BreachFlare,
  CleaveArcEvent,
  CommanderRequest,
  DropPodEvent,
  EnemyUnit,
  HellCommandMapData,
  HellCommandPhase,
  HellCommandSnapshot,
  HellCommandSummary,
  MapPopupEvent,
  ObjectiveZone,
  OrbitalStrikeEvent,
  SquadTrooper,
  TargetingState,
  TracerEvent,
} from '../types';
import { pointInPolygon } from '@/src/engine/geometry';
import { createSeededRng, generateMatchSeed, randomBetween } from '@/src/engine/rng';
import { soundEngine } from '@/src/engine/sound';
import type { Point } from '@/src/engine/types';
import { generateHellCommandMap } from './HellCommandMapGen';
import { renderHellCommandCanvas } from './HellCommandRenderer';
import { ThreatDirector } from './ThreatDirector';
import { environmentBaker } from '@/src/engine/environment/EnvironmentBaker';
import { ObstacleSpatialGrid } from '@/src/engine/collision/ObstacleCollision';
import {
  buildHellCommandExclusionZones,
  buildHellCommandSolidObstacles,
} from '@/src/engine/environment/ObstaclePlacer';
import { VoxelWorldRenderer } from '@/src/engine/environment/VoxelWorldRenderer';
import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import { NAVIGATION_CONFIG } from '@/src/config/navigationConfig';
import { buildHellCommandNavGrid, NavGrid } from '@/src/engine/navigation/NavGrid';
import { Pathfinder } from '@/src/engine/navigation/Pathfinder';
import {
  DEFAULT_GRAPHICS_MODE,
  resolveAvailableGraphicsMode,
  type GraphicsModeId,
} from '@/src/config/graphicsConfig';
import {
  clampIsoPitch,
  DEFAULT_ISO_PITCH_DEG,
  DEFAULT_ISO_YAW_DEG,
  normalizeYawDeg,
  projectDeltaToIso,
  shortestAngleDeltaDeg,
  unprojectIsoToDelta,
} from '@/src/engine/isometric';

type Listener = () => void;

/**
 * External simulation engine for HELL COMMAND.
 * Drives kiting squad AI, distinct weapon classes, sectioned enemy patrols,
 * mortar artillery, strictly limited budget (zero passive income), squad requests,
 * Commander Stratagems, and interactive drop-zone placement outside React state.
 */
export class HellCommandEngine {
  public map: HellCommandMapData;
  public troopers: SquadTrooper[] = [];
  public enemies: EnemyUnit[] = [];
  public flares: BreachFlare[] = [];
  public strikes: OrbitalStrikeEvent[] = [];
  public artilleryShells: ArtilleryShell[] = [];
  public supplyPods: ActiveSupplyPod[] = [];
  public shieldDomes: ActiveShieldDome[] = [];
  public pods: DropPodEvent[] = [];
  public tracers: TracerEvent[] = [];
  public cleaves: CleaveArcEvent[] = [];
  public popups: MapPopupEvent[] = [];
  public requests: CommanderRequest[] = [];
  public targeting: TargetingState | null = null;
  public director = new ThreatDirector();
  public obstacleGrid: ObstacleSpatialGrid = new ObstacleSpatialGrid([]);
  public navGrid: NavGrid = new NavGrid(1400, 900);
  public pathfinder: Pathfinder = new Pathfinder(this.navGrid);
  private peakThreatLevel = 1.0;

  private rng = createSeededRng(1);
  private phase: HellCommandPhase = 'dropping';
  private pausedFromPhase: HellCommandPhase = 'playing';
  private elapsedSec = 0;
  private credits: number = HELL_COMMAND_CONFIG.budget.startingCredits;
  private creditsSpent = 0;
  private reinforcementsRemaining: number = HELL_COMMAND_CONFIG.mission.maxReinforcements;
  private requestCooldowns: Record<CommanderRequestType, number> = {
    'orbital-strike': 0,
    'resupply-drop': 0,
    'reinforce-pod': 0,
    'move-auth': 0,
    'extraction-shuttle': 0,
  };
  private stratagemCooldowns: Record<StratagemId, number> = {
    'precision-strike': 0,
    'orbital-barrage': 0,
    'supply-drop': 0,
    'shield-dome': 0,
    'emp-pulse': 0,
  };
  private breachCooldownSec = 0;
  private breachAlertText: string | null = null;
  private breachAlertRemainingSec = 0;
  private breachesTriggered = 0;
  private enemiesEliminated = 0;
  private artilleryDestroyed = 0;
  private requestsApproved = 0;
  private requestsRejected = 0;
  private stratagemsUsed = 0;
  private lastEventText: string | null = null;
  private summary: HellCommandSummary | null = null;
  private muted = false;
  private graphicsMode: GraphicsModeId = DEFAULT_GRAPHICS_MODE;
  public yawDeg = DEFAULT_ISO_YAW_DEG;
  public targetYawDeg = DEFAULT_ISO_YAW_DEG;
  public pitchDeg = DEFAULT_ISO_PITCH_DEG;
  public targetPitchDeg = DEFAULT_ISO_PITCH_DEG;
  private voxelRenderer: VoxelWorldRenderer | null = null;
  private voxelCanvas: HTMLCanvasElement | null = null;

  private seq = 1;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private snapshotTimerSec = 0;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private listeners = new Set<Listener>();
  private cachedSnapshot: HellCommandSnapshot;

  constructor(seed?: number) {
    const chosenSeed = typeof seed === 'number' && seed > 0 ? Math.floor(seed) : this.rollSeed();
    this.map = generateHellCommandMap(chosenSeed);
    this.initializeMatchState(chosenSeed);
    this.cachedSnapshot = this.buildSnapshot();
  }

  private rollSeed(): number {
    return (Math.abs(generateMatchSeed()) % 899999) + 100000;
  }

  private pickEnemyKind(): EnemyKind {
    const { raider, brute, marksman } = HELL_COMMAND_CONFIG.enemies.archetypes;
    const total = raider.spawnWeight + brute.spawnWeight + marksman.spawnWeight;
    const roll = this.rng() * total;
    if (roll < raider.spawnWeight) return 'raider';
    if (roll < raider.spawnWeight + brute.spawnWeight) return 'brute';
    return 'marksman';
  }

  private initializeMatchState(seed: number) {
    const cfg = HELL_COMMAND_CONFIG;
    this.map = generateHellCommandMap(seed);
    const landObstacles = buildHellCommandSolidObstacles(this.map);
    this.obstacleGrid = new ObstacleSpatialGrid(landObstacles);
    this.navGrid = buildHellCommandNavGrid(this.map, landObstacles);
    this.pathfinder = new Pathfinder(this.navGrid);
    this.rng = createSeededRng((seed ^ 0x5f3759df) >>> 0);
    this.phase = 'dropping';
    this.pausedFromPhase = 'playing';
    this.elapsedSec = 0;
    this.credits = cfg.budget.startingCredits;
    this.creditsSpent = 0;
    this.reinforcementsRemaining = cfg.mission.maxReinforcements;
    this.targeting = null;
    this.requestCooldowns = {
      'orbital-strike': 0,
      'resupply-drop': 0,
      'reinforce-pod': 0,
      'move-auth': 0,
      'extraction-shuttle': 0,
    };
    this.stratagemCooldowns = {
      'precision-strike': 0,
      'orbital-barrage': 0,
      'supply-drop': 0,
      'shield-dome': 0,
      'emp-pulse': 0,
    };
    this.breachCooldownSec = 4.5;
    this.breachAlertText = null;
    this.breachAlertRemainingSec = 0;
    this.breachesTriggered = 0;
    this.director.reset();
    this.peakThreatLevel = this.director.threatLevel;
    environmentBaker.invalidateBakedLayers();
    this.enemiesEliminated = 0;
    this.artilleryDestroyed = 0;
    this.requestsApproved = 0;
    this.requestsRejected = 0;
    this.stratagemsUsed = 0;
    this.summary = null;
    this.lastEventText = 'Squad dropping into sector — budget strictly limited';
    this.seq = 1;

    this.flares = [];
    this.strikes = [];
    this.artilleryShells = [];
    this.supplyPods = [];
    this.shieldDomes = [];
    this.pods = [];
    this.tracers = [];
    this.cleaves = [];
    this.popups = [];
    this.requests = [];
    this.enemies = [];

    // Spawn 4 specialized squad troopers (V1 SMG, V2 Sniper, V3 Shotgun, V4 Melee)
    const drop = this.map.dropZone;
    const offsets: Point[] = [
      { x: -18, y: -16 },
      { x: 18, y: -16 },
      { x: -18, y: 16 },
      { x: 18, y: 16 },
    ];
    this.troopers = SQUAD_LOADOUT.map((weaponId, idx) => {
      const wep = WEAPON_CLASSES[weaponId];
      const tx = drop.x + offsets[idx].x;
      const ty = drop.y + offsets[idx].y;
      const delay = idx * 0.16;
      this.pods.push({
        id: `pod-${this.seq++}`,
        kind: 'trooper',
        x: tx,
        y: ty,
        progress: 0,
        durationSec: cfg.squad.dropDurationSec + delay,
        colorHex: wep.colorHex,
      });
      return {
        id: `tr-${idx + 1}`,
        callsign: wep.callsign,
        weaponId,
        x: tx,
        y: ty,
        angle: 0,
        hp: cfg.squad.maxHp,
        maxHp: cfg.squad.maxHp,
        ammo: wep.maxAmmo,
        maxAmmo: wep.maxAmmo,
        magAmmo: wep.magSize,
        magSize: wep.magSize,
        reloadTimerSec: 0,
        state: 'dropping',
        dropTimerSec: cfg.squad.dropDurationSec + delay,
        fireCooldownSec: 0.25,
        damageFlashTimer: 0,
        buffTimerSec: 0,
        strafeSign: idx % 2 === 0 ? 1 : -1,
        strafeFlipTimerSec: randomBetween(this.rng, 2.2, 4.0),
        flankAngle: (idx / 4) * Math.PI * 2 + 0.4,
        targetPos: null,
        targetObjectiveId: null,
        targetSupplyPodId: null,
        alive: true,
        downedAtSec: 0,
        reinforceRequested: false,
      };
    });

    // Spawn sectioned enemy patrol groups across DISTINCT landmass sections
    this.map.patrolRoutes.forEach((group, gIdx) => {
      const size =
        cfg.enemies.patrolSizeMin +
        Math.floor(this.rng() * (cfg.enemies.patrolSizeMax - cfg.enemies.patrolSizeMin + 1));
      const base = group.waypoints[0] ?? this.map.center;
      for (let i = 0; i < size; i++) {
        const kind = this.pickEnemyKind();
        const arch = cfg.enemies.archetypes[kind];
        const ang = (i / Math.max(1, size)) * Math.PI * 2;
        const unitRadius =
          kind === 'brute'
            ? ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge
            : ENVIRONMENT_CONFIG.collision.unitRadii.enemySmall;
        const spawnPt = this.obstacleGrid.findNearestClearPoint(
          base.x + Math.cos(ang) * 20,
          base.y + Math.sin(ang) * 20,
          unitRadius,
          (p) => pointInPolygon(p, this.map.landmass),
        );
        this.enemies.push({
          id: `en-${this.seq++}`,
          kind,
          sectionId: group.sectionId,
          groupId: `grp-${gIdx}`,
          x: spawnPt.x,
          y: spawnPt.y,
          angle: ang,
          hp: arch.hp,
          maxHp: arch.hp,
          radiusPx: arch.radiusPx,
          state: 'patrol',
          fireCooldownSec: randomBetween(this.rng, 0.3, 0.9),
          damageFlashTimer: 0,
          stunTimerSec: 0,
          patrolWaypoints: group.waypoints,
          waypointIndex: 1 % group.waypoints.length,
          isBreachWave: false,
        });
      }
    });

    // Spawn distant Enemy Artillery mortar nests
    const artArch = cfg.enemies.archetypes.artillery;
    this.map.artillerySpawns.forEach((plan, idx) => {
      const artPt = this.obstacleGrid.findNearestClearPoint(
        plan.x,
        plan.y,
        ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge,
        (p) => pointInPolygon(p, this.map.landmass),
      );
      this.enemies.push({
        id: `art-${this.seq++}`,
        kind: 'artillery',
        sectionId: plan.sectionId,
        groupId: `art-nest-${idx}`,
        x: artPt.x,
        y: artPt.y,
        angle: Math.atan2(drop.y - artPt.y, drop.x - artPt.x),
        hp: artArch.hp,
        maxHp: artArch.hp,
        radiusPx: artArch.radiusPx,
        state: 'patrol',
        fireCooldownSec: randomBetween(this.rng, 6.5, 11.5),
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [artPt],
        waypointIndex: 0,
        isBreachWave: false,
      });
    });
  }

  public restartMatch(newSeed?: number) {
    const seed = typeof newSeed === 'number' && newSeed > 0 ? Math.floor(newSeed) : this.rollSeed();
    this.initializeMatchState(seed);
    this.emitSnapshot(true);
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    soundEngine.setMuted(muted);
    this.emitSnapshot(true);
  }

  public togglePause() {
    if (this.phase === 'victory' || this.phase === 'defeat') return;
    if (this.phase === 'paused') {
      this.phase = this.pausedFromPhase;
    } else {
      this.pausedFromPhase = this.phase;
      this.phase = 'paused';
    }
    this.emitSnapshot(true);
  }

  public subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): HellCommandSnapshot => this.cachedSnapshot;

  private emitSnapshot(force = false) {
    if (!force && this.snapshotTimerSec < 0.1) return;
    this.snapshotTimerSec = 0;
    this.cachedSnapshot = this.buildSnapshot();
    for (const fn of this.listeners) fn();
  }

  public attachCanvas(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lastFrameMs = performance.now();
    this.startLoop();
  }

  public attachVoxelCanvas(canvas: HTMLCanvasElement | null) {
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

  public detachVoxelCanvas() {
    if (this.voxelRenderer) {
      this.voxelRenderer.dispose();
      this.voxelRenderer = null;
    }
    this.voxelCanvas = null;
  }

  public rotateBy(deltaYawDeg: number, deltaPitchDeg = 0) {
    const nextYaw = normalizeYawDeg(this.targetYawDeg + deltaYawDeg);
    const nextPitch = clampIsoPitch(this.targetPitchDeg + deltaPitchDeg);
    this.yawDeg = nextYaw;
    this.targetYawDeg = nextYaw;
    this.pitchDeg = nextPitch;
    this.targetPitchDeg = nextPitch;
  }

  public rotateStep45(dir: -1 | 1) {
    const snapped = Math.round(this.targetYawDeg / 45) * 45;
    this.targetYawDeg = normalizeYawDeg(snapped + dir * 45);
  }

  public resetOrientation() {
    this.targetYawDeg = DEFAULT_ISO_YAW_DEG;
    this.targetPitchDeg = DEFAULT_ISO_PITCH_DEG;
  }

  public detachCanvas() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.detachVoxelCanvas();
    this.canvas = null;
    this.ctx = null;
  }

  private startLoop() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const frame = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      const alpha = 1 - Math.exp(-10 * dt);
      const dYaw = shortestAngleDeltaDeg(this.yawDeg, this.targetYawDeg);
      this.yawDeg = normalizeYawDeg(this.yawDeg + dYaw * alpha);
      this.pitchDeg = clampIsoPitch(this.pitchDeg + (this.targetPitchDeg - this.pitchDeg) * alpha);
      this.step(dt);
      this.render();
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  private render() {
    if (!this.canvas || !this.ctx) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    // Sync real-time Three.js InstancedMesh canvas underneath when voxel_3d is active
    if (this.graphicsMode === 'voxel_3d' && this.voxelRenderer) {
      const clearZones = buildHellCommandExclusionZones(this.map);
      this.voxelRenderer.ensureScene({
        key: `hc-${this.map.seed}`,
        seed: this.map.seed,
        width: this.map.width,
        height: this.map.height,
        landmasses: [
          {
            outline: this.map.landmass,
            bounds: { minX: 0, minY: 0, maxX: this.map.width, maxY: this.map.height, width: this.map.width, height: this.map.height },
          },
        ],
        clearZones,
        kind: 'hellCommand',
      });
      this.voxelRenderer.render({
        x: this.map.width * 0.5,
        y: this.map.height * 0.5,
        zoom: this.computeViewportScale(rect.width, rect.height),
        yawDeg: this.yawDeg,
        pitchDeg: this.pitchDeg,
        viewW: rect.width,
        viewH: rect.height,
      });
    }

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderHellCommandCanvas(this.ctx, rect.width, rect.height, this);
  }

  public setGraphicsMode(mode: GraphicsModeId) {
    const next = resolveAvailableGraphicsMode(mode);
    if (this.graphicsMode === next) return;
    this.graphicsMode = next;
    this.emitSnapshot(true);
  }

  public getGraphicsMode(): GraphicsModeId {
    return this.graphicsMode;
  }

  /**
   * Computes uniform fit scale matching HellCommandRenderer for both top-down and arbitrary-angle 2.5D iso views.
   */
  public computeViewportScale(viewW: number, viewH: number): number {
    const pad = 18;
    if (this.graphicsMode === 'voxel_3d') {
      const hw = this.map.width * 0.5;
      const hh = this.map.height * 0.5;
      let maxAbsX = 1;
      let maxAbsY = 1;
      for (const [dx, dy] of [
        [-hw, -hh],
        [hw, -hh],
        [-hw, hh],
        [hw, hh],
      ] as const) {
        const p = projectDeltaToIso(dx, dy, this.yawDeg, this.pitchDeg);
        if (Math.abs(p.x) > maxAbsX) maxAbsX = Math.abs(p.x);
        if (Math.abs(p.y) > maxAbsY) maxAbsY = Math.abs(p.y);
      }
      return Math.min((viewW - pad * 2) / (maxAbsX * 2), (viewH - pad * 2) / (maxAbsY * 2 + 80));
    }
    return Math.min(
      (viewW - pad * 2) / this.map.width,
      (viewH - pad * 2) / this.map.height,
    );
  }

  /**
   * Convert screen CSS coordinates inside the canvas element to 1400×900 world coordinates.
   * Uses exact invertible arbitrary-angle isometric unprojection when `voxel_3d` mode is active.
   */
  public screenToWorld(clientX: number, clientY: number): Point | null {
    if (!this.canvas) return null;
    const rect = this.canvas.getBoundingClientRect();
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const scale = this.computeViewportScale(rect.width, rect.height);
    if (scale <= 0) return null;

    if (this.graphicsMode === 'voxel_3d') {
      const ox = (localX - rect.width * 0.5) / scale;
      const oy = (localY - rect.height * 0.5) / scale;
      const wd = unprojectIsoToDelta(ox, oy, this.yawDeg, this.pitchDeg);
      const wx = wd.x + this.map.width * 0.5;
      const wy = wd.y + this.map.height * 0.5;
      if (wx < 0 || wy < 0 || wx > this.map.width || wy > this.map.height) return null;
      return { x: wx, y: wy };
    }

    const offsetX = (rect.width - this.map.width * scale) * 0.5;
    const offsetY = (rect.height - this.map.height * scale) * 0.5;
    const wx = (localX - offsetX) / scale;
    const wy = (localY - offsetY) / scale;
    if (wx < 0 || wy < 0 || wx > this.map.width || wy > this.map.height) return null;
    return { x: wx, y: wy };
  }

  public getPhase(): HellCommandPhase {
    return this.phase;
  }

  public getCredits(): number {
    return this.credits;
  }

  public getElapsedSec(): number {
    return this.elapsedSec;
  }

  public getBreachAlertText(): string | null {
    return this.breachAlertText;
  }

  private spendCredits(amount: number): boolean {
    if (amount <= 0) return true;
    if (this.credits < amount) return false;
    this.credits -= amount;
    this.creditsSpent += amount;
    return true;
  }

  private hasFriendlyInside(x: number, y: number, radiusPx: number): boolean {
    return this.troopers.some((t) => t.alive && Math.hypot(t.x - x, t.y - y) <= radiusPx);
  }

  /**
   * Clicking APPROVE on a droppable request enters interactive Drop-Zone Targeting Mode
   * so the Commander picks exact landing coordinates. Non-droppable requests execute immediately.
   */
  public approveRequest(requestId: string): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const req = this.requests.find((r) => r.id === requestId);
    if (!req) return false;
    if (this.credits < req.creditCost) return false;
    if (this.requestCooldowns[req.type] > 0) return false;
    if (req.type === 'reinforce-pod' && this.reinforcementsRemaining <= 0) return false;

    const cfg = REQUEST_CONFIGS[req.type];
    if (cfg.requiresTarget) {
      this.targeting = {
        source: 'request',
        requestId: req.id,
        label: req.title,
        creditCost: req.creditCost,
        radiusPx: cfg.targetRadiusPx,
        accentHex: cfg.accentHex,
        isHostileStrike: cfg.isHostileStrike,
        hoverWorld: { x: req.targetX, y: req.targetY },
        friendlyFireWarning:
          cfg.isHostileStrike && this.hasFriendlyInside(req.targetX, req.targetY, cfg.targetRadiusPx),
      };
      this.lastEventText = `Select drop coordinates for ${req.title}`;
      this.emitSnapshot(true);
      return true;
    }

    return this.approveRequestAt(requestId, req.targetX, req.targetY);
  }

  /**
   * Direct execution helper (used by confirmTargetAt and deterministic tests).
   */
  public approveRequestAt(requestId: string, worldX: number, worldY: number): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const idx = this.requests.findIndex((r) => r.id === requestId);
    if (idx === -1) return false;
    const req = this.requests[idx];
    const sup = REQUEST_CONFIGS[req.type];
    if (this.requestCooldowns[req.type] > 0) return false;
    if (req.type === 'reinforce-pod' && this.reinforcementsRemaining <= 0) return false;
    if (!this.spendCredits(req.creditCost)) return false;

    this.requestCooldowns[req.type] = sup.cooldownSec;
    this.requests.splice(idx, 1);
    this.requestsApproved += 1;

    const pos = this.clampToLand(worldX, worldY);
    switch (req.type) {
      case 'orbital-strike':
        this.launchOrbitalStrike(
          pos.x,
          pos.y,
          HELL_COMMAND_CONFIG.orbitalStrike.blastRadiusPx,
          HELL_COMMAND_CONFIG.orbitalStrike.impactDelaySec,
          HELL_COMMAND_CONFIG.orbitalStrike.enemyDamage,
          HELL_COMMAND_CONFIG.orbitalStrike.friendlyDamage,
        );
        break;
      case 'resupply-drop':
        this.launchSupplyPod(pos.x, pos.y, 1.35);
        break;
      case 'reinforce-pod':
        this.launchReinforcePod(req.requesterId, pos.x, pos.y);
        break;
      case 'move-auth':
        this.grantMoveAuthorization(req.targetObjectiveId);
        break;
      case 'extraction-shuttle':
        this.approveExtractionShuttle();
        break;
    }

    if (!this.muted) soundEngine.playPerfect();
    this.emitSnapshot(true);
    return true;
  }

  public beginStratagemTargeting(stratagemId: StratagemId): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const st = COMMANDER_STRATAGEMS[stratagemId];
    if (this.credits < st.creditCost) return false;
    if (this.stratagemCooldowns[stratagemId] > 0) return false;

    this.targeting = {
      source: 'stratagem',
      stratagemId,
      label: st.label,
      creditCost: st.creditCost,
      radiusPx: st.radiusPx,
      accentHex: st.accentHex,
      isHostileStrike: st.isHostileStrike,
      hoverWorld: null,
      friendlyFireWarning: false,
    };
    this.lastEventText = `Select target on map for ${st.label}`;
    this.emitSnapshot(true);
    return true;
  }

  public updateTargetingHover(worldX: number, worldY: number) {
    if (!this.targeting) return;
    this.targeting.hoverWorld = { x: worldX, y: worldY };
    this.targeting.friendlyFireWarning =
      this.targeting.isHostileStrike &&
      this.hasFriendlyInside(worldX, worldY, this.targeting.radiusPx);
  }

  public cancelTargeting() {
    if (!this.targeting) return;
    this.targeting = null;
    this.lastEventText = 'Targeting cancelled — credits preserved';
    this.emitSnapshot(true);
  }

  public confirmTargetAt(worldX: number, worldY: number): boolean {
    if (!this.targeting) return false;
    const target = this.targeting;
    this.targeting = null;

    if (target.source === 'request' && target.requestId) {
      return this.approveRequestAt(target.requestId, worldX, worldY);
    }
    if (target.source === 'stratagem' && target.stratagemId) {
      return this.deployStratagemAt(target.stratagemId, worldX, worldY);
    }
    return false;
  }

  public deployStratagemAt(stratagemId: StratagemId, worldX: number, worldY: number): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const st = COMMANDER_STRATAGEMS[stratagemId];
    if (this.stratagemCooldowns[stratagemId] > 0) return false;
    if (!this.spendCredits(st.creditCost)) return false;

    this.stratagemCooldowns[stratagemId] = st.cooldownSec;
    this.stratagemsUsed += 1;
    const pos = this.clampToLand(worldX, worldY);

    switch (stratagemId) {
      case 'precision-strike':
        this.launchOrbitalStrike(
          pos.x,
          pos.y,
          st.radiusPx,
          st.delaySec,
          st.enemyDamage,
          st.friendlyDamage,
        );
        break;
      case 'orbital-barrage': {
        const count = st.shells ?? 4;
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2 + this.rng() * 0.6;
          const dist = randomBetween(this.rng, 22, st.radiusPx * 0.56);
          const sx = pos.x + Math.cos(ang) * dist;
          const sy = pos.y + Math.sin(ang) * dist;
          this.launchOrbitalStrike(
            sx,
            sy,
            72,
            st.delaySec + i * 0.62,
            st.enemyDamage,
            st.friendlyDamage,
          );
        }
        this.pushPopup('BARRAGE INBOUND', pos.x, pos.y - 24, st.accentHex);
        this.lastEventText = 'Orbital Barrage inbound across marked zone';
        break;
      }
      case 'supply-drop':
        this.launchSupplyPod(pos.x, pos.y, st.delaySec);
        break;
      case 'shield-dome':
        this.pods.push({
          id: `pod-${this.seq++}`,
          kind: 'shield',
          x: pos.x,
          y: pos.y,
          progress: 0,
          durationSec: st.delaySec,
          colorHex: st.accentHex,
        });
        this.pushPopup('SHIELD INBOUND', pos.x, pos.y - 18, st.accentHex);
        this.lastEventText = 'Shield Dome pod inbound';
        break;
      case 'emp-pulse':
        this.strikes.push({
          id: `emp-${this.seq++}`,
          x: pos.x,
          y: pos.y,
          radiusPx: st.radiusPx,
          remainingSec: st.delaySec,
          totalSec: st.delaySec,
          enemyDamage: st.enemyDamage,
          friendlyDamage: 0,
          detonated: false,
          scorchTimerSec: 2.2,
          isEmp: true,
        });
        this.pushPopup('EMP LOCKED', pos.x, pos.y - 18, st.accentHex);
        this.lastEventText = 'EMP Pulse charging — artillery will lock down';
        break;
    }

    if (!this.muted) soundEngine.playArtilleryLaunch();
    this.emitSnapshot(true);
    return true;
  }

  public rejectRequest(requestId: string): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const idx = this.requests.findIndex((r) => r.id === requestId);
    if (idx === -1) return false;
    const req = this.requests[idx];
    this.requests.splice(idx, 1);
    this.requestsRejected += 1;

    if (this.targeting?.requestId === requestId) {
      this.targeting = null;
    }
    if (req.type === 'move-auth' && req.targetObjectiveId) {
      const obj = this.map.objectives.find((o) => o.id === req.targetObjectiveId);
      if (obj) {
        obj.holdDelaySec = HELL_COMMAND_CONFIG.squad.cautionDelaySec;
        obj.moveAuthorized = true;
      }
    }
    if (req.type === 'extraction-shuttle') {
      this.map.extractionZone.shuttleRequested = false;
      this.requestCooldowns['extraction-shuttle'] = 4;
    }
    if (req.type === 'reinforce-pod') {
      const tr = this.troopers.find((t) => t.id === req.requesterId);
      if (tr) tr.reinforceRequested = false;
    }

    this.pushPopup('DENIED', req.targetX, req.targetY - 14, '#F43F5E');
    this.lastEventText = `Denied ${req.title} — ${this.credits} CR saved`;
    if (!this.muted) soundEngine.playMiss();
    this.emitSnapshot(true);
    return true;
  }

  private launchOrbitalStrike(
    x: number,
    y: number,
    radiusPx: number,
    delaySec: number,
    enemyDamage: number,
    friendlyDamage: number,
  ) {
    this.strikes.push({
      id: `os-${this.seq++}`,
      x,
      y,
      radiusPx,
      remainingSec: delaySec,
      totalSec: delaySec,
      enemyDamage,
      friendlyDamage,
      detonated: false,
      scorchTimerSec: HELL_COMMAND_CONFIG.orbitalStrike.scorchDurationSec,
    });
    this.pushPopup('STRIKE INBOUND', x, y - 16, '#F43F5E');
    this.lastEventText = 'Orbital strike authorized — clear blast zone!';
  }

  private launchSupplyPod(x: number, y: number, durationSec: number) {
    this.pods.push({
      id: `pod-${this.seq++}`,
      kind: 'resupply',
      x,
      y,
      progress: 0,
      durationSec,
      colorHex: '#22C55E',
    });
    this.pushPopup('SUPPLY DROP', x, y - 16, '#22C55E');
    this.lastEventText = 'Supply pod inbound — low units will move to collect';
  }

  private launchReinforcePod(trooperId: string, x: number, y: number) {
    if (this.reinforcementsRemaining <= 0) return;
    this.reinforcementsRemaining -= 1;
    this.pods.push({
      id: `pod-${this.seq++}`,
      kind: 'reinforce',
      x,
      y,
      progress: 0,
      durationSec: 1.4,
      colorHex: '#38BDF8',
      targetTrooperId: trooperId,
    });
    this.pushPopup('REINFORCE POD', x, y - 16, '#38BDF8');
    this.lastEventText = 'Replacement specialist dropping from orbit';
  }

  private grantMoveAuthorization(objectiveId?: string) {
    if (objectiveId) {
      const obj = this.map.objectives.find((o) => o.id === objectiveId);
      if (obj) obj.moveAuthorized = true;
    }
    for (const t of this.troopers) {
      if (t.alive) t.buffTimerSec = HELL_COMMAND_CONFIG.squad.moveAuthBuffSec;
    }
    this.lastEventText = 'Push authorized — squad tempo boosted';
  }

  private approveExtractionShuttle() {
    if (!this.map.extractionZone.unlocked) return;
    this.map.extractionZone.shuttleApproved = true;
    this.map.extractionZone.countdownSec = this.map.extractionZone.maxCountdownSec;
    this.phase = 'extracting';
    this.director.enterExtractionOverdrive();
    this.breachCooldownSec = 0; // Immediate perimeter breaches during Extraction Overdrive!
    this.peakThreatLevel = Math.max(this.peakThreatLevel, this.director.threatLevel);
    this.pushPopup(
      'OVERDRIVE · SHUTTLE INBOUND',
      this.map.extractionZone.x,
      this.map.extractionZone.y - 24,
      '#F43F5E',
    );
    this.lastEventText = 'EXTRACTION OVERDRIVE — survive the swarm until shuttle lands!';
  }

  public enqueueRequest(
    type: CommanderRequestType,
    requester: SquadTrooper,
    targetX: number,
    targetY: number,
    detail: string,
    extra?: { targetObjectiveId?: string; urgent?: boolean },
  ): CommanderRequest | null {
    if (this.requests.length >= HELL_COMMAND_CONFIG.budget.maxQueueSize) return null;
    if (this.requestCooldowns[type] > 0) return null;
    const exists = this.requests.some(
      (r) => r.type === type && (type !== 'reinforce-pod' || r.requesterId === requester.id),
    );
    if (exists) return null;

    const sup = REQUEST_CONFIGS[type];
    const req: CommanderRequest = {
      id: `req-${this.seq++}`,
      type,
      requesterId: requester.id,
      requesterCallsign: requester.callsign,
      requesterWeaponId: requester.weaponId,
      title: sup.label,
      detail,
      targetX,
      targetY,
      targetObjectiveId: extra?.targetObjectiveId,
      creditCost: sup.creditCost,
      remainingSec: sup.decaySec,
      maxDurationSec: sup.decaySec,
      createdAtSec: this.elapsedSec,
      requiresTarget: sup.requiresTarget,
      urgent: Boolean(extra?.urgent || type === 'orbital-strike' || type === 'extraction-shuttle'),
    };
    this.requests.push(req);
    return req;
  }

  public triggerBreachAt(x: number, y: number, reason = 'BREACH DETECTED!'): boolean {
    const cfg = HELL_COMMAND_CONFIG.enemies;
    const maxSimul = this.director.getMaxSimultaneousBreaches();
    if (this.flares.length >= maxSimul && this.breachCooldownSec > 0) return false;
    if (this.flares.length === 0 && this.breachCooldownSec > 0) return false;

    const clamped = this.clampToLand(x, y);
    this.breachCooldownSec = this.director.getBreachCooldownSec();
    this.breachesTriggered += 1;
    this.breachAlertText = reason;
    this.breachAlertRemainingSec = cfg.breachAlertDurationSec;

    this.flares.push({
      id: `fl-${this.seq++}`,
      x: clamped.x,
      y: clamped.y,
      ageSec: 0,
      durationSec: cfg.breachAlertDurationSec,
      label: this.director.overdriveActive ? 'OVERDRIVE' : 'BREACH',
    });

    const waveSize = this.director.getBreachWaveSize();
    const spawnSlots = Math.min(waveSize, Math.max(0, cfg.maxActiveEnemies - this.enemies.length));
    for (let i = 0; i < spawnSlots; i++) {
      const kind = this.director.pickScaledEnemyKind(this.rng);
      const arch = cfg.archetypes[kind];
      const ang = this.rng() * Math.PI * 2;
      const dist = randomBetween(this.rng, 22, 62);
      const rawPt = this.clampToLand(clamped.x + Math.cos(ang) * dist, clamped.y + Math.sin(ang) * dist);
      const unitRadius =
        kind === 'brute'
          ? ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge
          : ENVIRONMENT_CONFIG.collision.unitRadii.enemySmall;
      const pt = this.obstacleGrid.findNearestClearPoint(rawPt.x, rawPt.y, unitRadius, (p) =>
        pointInPolygon(p, this.map.landmass),
      );
      this.enemies.push({
        id: `en-${this.seq++}`,
        kind,
        sectionId: 'breach',
        groupId: `breach-${this.breachesTriggered}`,
        x: pt.x,
        y: pt.y,
        angle: ang,
        hp: arch.hp,
        maxHp: arch.hp,
        radiusPx: arch.radiusPx,
        state: 'alert',
        fireCooldownSec: randomBetween(this.rng, 0.35, 0.85),
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [pt],
        waypointIndex: 0,
        isBreachWave: true,
      });
    }

    for (const e of this.enemies) {
      if (e.kind !== 'artillery' && Math.hypot(e.x - clamped.x, e.y - clamped.y) <= 290) {
        e.state = 'alert';
      }
    }

    const alive = this.troopers.filter((t) => t.alive);
    if (alive.length > 0) {
      const nearest = [...alive].sort(
        (a, b) => Math.hypot(a.x - clamped.x, a.y - clamped.y) - Math.hypot(b.x - clamped.x, b.y - clamped.y),
      )[0];
      this.enqueueRequest(
        'orbital-strike',
        nearest,
        clamped.x,
        clamped.y,
        `Breach near ${nearest.callsign} — pick strike coordinates`,
        { urgent: true },
      );
    }

    this.lastEventText = `${reason} Hostile wave inbound`;
    if (!this.muted) soundEngine.playMiss();
    return true;
  }

  private spawnOuterSectionWave(count: number) {
    const cfg = HELL_COMMAND_CONFIG.enemies;
    const combatSections = this.map.sections.filter((s) => s.hasLand);
    if (combatSections.length === 0 || count <= 0) return;

    const alive = this.troopers.filter((t) => t.alive);
    const focus = alive.length > 0
      ? alive[0]
      : this.map.extractionZone;

    // Pick a section farther from squad so waves push in organically from the perimeter
    const sorted = [...combatSections].sort(
      (a, b) =>
        Math.hypot(b.center.x - focus.x, b.center.y - focus.y) -
        Math.hypot(a.center.x - focus.x, a.center.y - focus.y),
    );
    const pickPool = sorted.slice(0, Math.min(3, sorted.length));
    const sec = pickPool[Math.floor(this.rng() * pickPool.length)];
    const anchor = this.clampToLand(
      randomBetween(this.rng, sec.x + 28, sec.x + sec.width - 28),
      randomBetween(this.rng, sec.y + 28, sec.y + sec.height - 28),
    );

    for (let i = 0; i < count && this.enemies.length < cfg.maxActiveEnemies; i++) {
      const kind = this.director.pickScaledEnemyKind(this.rng);
      const arch = cfg.archetypes[kind];
      const ang = this.rng() * Math.PI * 2;
      const dist = randomBetween(this.rng, 16, 48);
      const rawPt = this.clampToLand(anchor.x + Math.cos(ang) * dist, anchor.y + Math.sin(ang) * dist);
      const unitRadius =
        kind === 'brute'
          ? ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge
          : ENVIRONMENT_CONFIG.collision.unitRadii.enemySmall;
      const pt = this.obstacleGrid.findNearestClearPoint(rawPt.x, rawPt.y, unitRadius, (p) =>
        pointInPolygon(p, this.map.landmass),
      );
      this.enemies.push({
        id: `wv-${this.seq++}`,
        kind,
        sectionId: sec.id,
        groupId: `wave-${this.director.wavesSpawned}`,
        x: pt.x,
        y: pt.y,
        angle: ang,
        hp: arch.hp,
        maxHp: arch.hp,
        radiusPx: arch.radiusPx,
        state: 'alert',
        fireCooldownSec: randomBetween(this.rng, 0.35, 0.85),
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [pt],
        waypointIndex: 0,
        isBreachWave: true,
      });
    }
  }

  private spawnExtraArtilleryNest(): boolean {
    const alive = this.troopers.filter((t) => t.alive);
    const focus = alive.length > 0 ? alive[0] : this.map.center;
    const artArch = HELL_COMMAND_CONFIG.enemies.archetypes.artillery;
    const sections = this.map.sections
      .filter((s) => s.hasLand)
      .sort(
        (a, b) =>
          Math.hypot(b.center.x - focus.x, b.center.y - focus.y) -
          Math.hypot(a.center.x - focus.x, a.center.y - focus.y),
      );
    const sec = sections[Math.floor(this.rng() * Math.min(3, sections.length))];
    if (!sec) return false;

    const rawPt = this.clampToLand(
      randomBetween(this.rng, sec.x + 36, sec.x + sec.width - 36),
      randomBetween(this.rng, sec.y + 36, sec.y + sec.height - 36),
    );
    const pt = this.obstacleGrid.findNearestClearPoint(
      rawPt.x,
      rawPt.y,
      ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge,
      (p) => pointInPolygon(p, this.map.landmass),
    );
    if (Math.hypot(pt.x - focus.x, pt.y - focus.y) < 220) return false;

    this.enemies.push({
      id: `art-${this.seq++}`,
      kind: 'artillery',
      sectionId: sec.id,
      groupId: `art-ext-${this.seq}`,
      x: pt.x,
      y: pt.y,
      angle: Math.atan2(focus.y - pt.y, focus.x - pt.x),
      hp: artArch.hp,
      maxHp: artArch.hp,
      radiusPx: artArch.radiusPx,
      state: 'patrol',
      fireCooldownSec: randomBetween(this.rng, 4.0, 7.0),
      damageFlashTimer: 0,
      stunTimerSec: 0,
      patrolWaypoints: [pt],
      waypointIndex: 0,
      isBreachWave: false,
    });
    this.pushPopup('NEW MORTAR', pt.x, pt.y - 20, '#F97316');
    this.lastEventText = 'New enemy mortar battery established in outer sector!';
    return true;
  }

  private recycleDistantPatrols(targetCount: number) {
    const alive = this.troopers.filter((t) => t.alive);
    const focus = alive.length > 0 ? alive[0] : this.map.extractionZone;
    const minDist = HELL_COMMAND_CONFIG.director.recycleDistancePx;

    let moved = 0;
    for (const e of this.enemies) {
      if (moved >= targetCount) break;
      if (e.kind === 'artillery' || e.state === 'attacking') continue;
      if (Math.hypot(e.x - focus.x, e.y - focus.y) < minDist) continue;
      const ang = this.rng() * Math.PI * 2;
      const pt = this.clampToLand(focus.x + Math.cos(ang) * 240, focus.y + Math.sin(ang) * 240);
      e.x = pt.x;
      e.y = pt.y;
      e.state = 'alert';
      e.isBreachWave = true;
      moved += 1;
    }
  }

  public step(rawDt: number) {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return;
    const dt = Math.max(0.001, Math.min(0.1, rawDt));

    this.elapsedSec += dt;
    this.snapshotTimerSec += dt;

    // Zero passive income — credits NEVER regenerate over time!

    // Tick cooldowns
    for (const key of Object.keys(this.requestCooldowns) as CommanderRequestType[]) {
      if (this.requestCooldowns[key] > 0) {
        this.requestCooldowns[key] = Math.max(0, this.requestCooldowns[key] - dt);
      }
    }
    for (const key of Object.keys(this.stratagemCooldowns) as StratagemId[]) {
      if (this.stratagemCooldowns[key] > 0) {
        this.stratagemCooldowns[key] = Math.max(0, this.stratagemCooldowns[key] - dt);
      }
    }
    if (this.breachCooldownSec > 0) this.breachCooldownSec = Math.max(0, this.breachCooldownSec - dt);
    if (this.breachAlertRemainingSec > 0) {
      this.breachAlertRemainingSec = Math.max(0, this.breachAlertRemainingSec - dt);
      if (this.breachAlertRemainingSec === 0) this.breachAlertText = null;
    }

    // Decay incoming requests (pause decay if player is actively aiming that request!)
    for (let i = this.requests.length - 1; i >= 0; i--) {
      const r = this.requests[i];
      if (r.type === 'extraction-shuttle') continue;
      if (this.targeting?.requestId === r.id) continue;
      r.remainingSec -= dt;
      if (r.remainingSec <= 0) {
        if (r.type === 'move-auth' && r.targetObjectiveId) {
          const obj = this.map.objectives.find((o) => o.id === r.targetObjectiveId);
          if (obj) obj.moveAuthorized = true;
        }
        if (r.type === 'reinforce-pod') {
          const tr = this.troopers.find((t) => t.id === r.requesterId);
          if (tr) tr.reinforceRequested = false;
        }
        this.requests.splice(i, 1);
      }
    }

    this.updatePods(dt);
    this.updateSupplyPodsAndShields(dt);
    this.updateStrikes(dt);
    this.updateArtilleryShells(dt);
    this.updateVfx(dt);

    if (this.phase === 'dropping') {
      const stillDropping = this.troopers.some((t) => t.state === 'dropping');
      if (!stillDropping) {
        this.phase = 'playing';
        this.lastEventText = 'Boots on ground — advancing on objectives';
      }
    }

    this.pathfinder.beginTick();
    this.updateTroopers(dt);
    this.updateEnemies(dt);
    this.updateObjectivesAndExtraction(dt);

    // Infinite Escalating Threat Director
    this.director.step(
      dt,
      {
        phase: this.phase,
        activeEnemyCount: this.enemies.length,
        activeArtilleryCount: this.enemies.filter((e) => e.kind === 'artillery').length,
        extractionCenter: { x: this.map.extractionZone.x, y: this.map.extractionZone.y },
        spawnWave: (count) => this.spawnOuterSectionWave(count),
        spawnArtilleryNest: () => this.spawnExtraArtilleryNest(),
        triggerPerimeterBreach: (bx, by, reason) => this.triggerBreachAt(bx, by, reason),
        recycleDistantPatrols: (targetCount) => this.recycleDistantPatrols(targetCount),
      },
      this.rng,
    );
    this.peakThreatLevel = Math.max(this.peakThreatLevel, this.director.threatLevel);

    this.evaluateDynamicRequests();
    this.checkWinLoss();

    this.emitSnapshot(false);
  }

  private updatePods(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.squad;
    for (let i = this.pods.length - 1; i >= 0; i--) {
      const pod = this.pods[i];
      pod.progress += dt / pod.durationSec;
      if (pod.progress < 1) continue;

      if (pod.kind === 'resupply') {
        this.supplyPods.push({
          id: `sup-${this.seq++}`,
          x: pod.x,
          y: pod.y,
          chargesRemaining: cfg.supplyPodCharges,
          maxCharges: cfg.supplyPodCharges,
          remainingSec: COMMANDER_STRATAGEMS['supply-drop'].durationSec,
          maxDurationSec: COMMANDER_STRATAGEMS['supply-drop'].durationSec,
          radiusPx: 42,
        });
        this.pushPopup('SUPPLY LANDED', pod.x, pod.y - 16, '#22C55E');
        this.lastEventText = 'Supply pod active on ground — squad can resupply there';
      } else if (pod.kind === 'shield') {
        const st = COMMANDER_STRATAGEMS['shield-dome'];
        this.shieldDomes.push({
          id: `sh-${this.seq++}`,
          x: pod.x,
          y: pod.y,
          radiusPx: st.radiusPx,
          remainingSec: st.durationSec,
          maxDurationSec: st.durationSec,
          absorbs: 0,
        });
        this.pushPopup('SHIELD UP', pod.x, pod.y - 18, '#38BDF8');
        this.lastEventText = 'Shield Dome deployed — blocking incoming fire & mortar shells';
      } else if (pod.kind === 'reinforce' && pod.targetTrooperId) {
        const fallen = this.troopers.find((t) => t.id === pod.targetTrooperId && !t.alive);
        if (fallen) {
          const wep = WEAPON_CLASSES[fallen.weaponId];
          fallen.alive = true;
          fallen.hp = fallen.maxHp;
          fallen.ammo = wep.maxAmmo;
          fallen.magAmmo = wep.magSize;
          fallen.reloadTimerSec = 0;
          fallen.x = pod.x;
          fallen.y = pod.y;
          fallen.state = 'moving';
          fallen.reinforceRequested = false;
          fallen.damageFlashTimer = 0.6;
          this.pushPopup(`${fallen.callsign} DEPLOYED`, pod.x, pod.y - 14, '#38BDF8');
          this.lastEventText = `${fallen.callsign} (${wep.shortLabel}) reinforced at chosen drop zone`;
        }
      }
      this.pods.splice(i, 1);
    }
  }

  private updateSupplyPodsAndShields(dt: number) {
    for (let i = this.supplyPods.length - 1; i >= 0; i--) {
      const sp = this.supplyPods[i];
      sp.remainingSec -= dt;
      if (sp.remainingSec <= 0 || sp.chargesRemaining <= 0) {
        this.supplyPods.splice(i, 1);
      }
    }
    for (let i = this.shieldDomes.length - 1; i >= 0; i--) {
      const sd = this.shieldDomes[i];
      sd.remainingSec -= dt;
      if (sd.remainingSec <= 0) {
        this.shieldDomes.splice(i, 1);
      }
    }
  }

  private updateStrikes(dt: number) {
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const s = this.strikes[i];
      if (!s.detonated) {
        s.remainingSec -= dt;
        if (s.remainingSec <= 0) {
          s.detonated = true;
          s.remainingSec = 0;
          let kills = 0;
          for (let ei = this.enemies.length - 1; ei >= 0; ei--) {
            const e = this.enemies[ei];
            if (Math.hypot(e.x - s.x, e.y - s.y) <= s.radiusPx) {
              if (s.isEmp) {
                e.stunTimerSec = COMMANDER_STRATAGEMS['emp-pulse'].durationSec;
                e.state = 'stunned';
              }
              e.hp -= s.enemyDamage;
              e.damageFlashTimer = 1;
              if (e.hp <= 0) {
                this.removeEnemyAt(ei);
                kills += 1;
              }
            }
          }

          let ffHits = 0;
          if (!s.isEmp && s.friendlyDamage > 0) {
            for (const t of this.troopers) {
              if (!t.alive) continue;
              if (Math.hypot(t.x - s.x, t.y - s.y) <= s.radiusPx) {
                this.damageTrooper(t, s.friendlyDamage, 'DANGER CLOSE!');
                ffHits += 1;
              }
            }
          }

          if (s.isEmp) {
            this.pushPopup('EMP DISRUPTED', s.x, s.y - 14, '#C084FC');
            if (!this.muted) soundEngine.playEmp();
          } else {
            this.pushPopup(
              ffHits > 0 ? `BLAST -${kills} / FF` : `IMPACT -${kills}`,
              s.x,
              s.y - 14,
              ffHits > 0 ? '#F97316' : '#FACC15',
            );
            if (!this.muted) soundEngine.playExplosion();
          }
        }
      } else {
        s.scorchTimerSec -= dt;
        if (s.scorchTimerSec <= 0) {
          this.strikes.splice(i, 1);
        }
      }
    }
  }

  private updateArtilleryShells(dt: number) {
    for (let i = this.artilleryShells.length - 1; i >= 0; i--) {
      const sh = this.artilleryShells[i];
      if (!sh.detonated) {
        sh.elapsedSec += dt;
        if (sh.elapsedSec >= sh.flightSec) {
          sh.detonated = true;
          const dome = this.shieldDomes.find(
            (d) => Math.hypot(d.x - sh.targetX, d.y - sh.targetY) <= d.radiusPx + 12,
          );
          if (dome) {
            dome.absorbs += 1;
            sh.blockedByShield = true;
            this.pushPopup('BLOCKED', sh.targetX, sh.targetY - 12, '#38BDF8');
          } else {
            for (const t of this.troopers) {
              if (!t.alive) continue;
              const dist = Math.hypot(t.x - sh.targetX, t.y - sh.targetY);
              if (dist <= sh.radiusPx) {
                const falloff = 1 - (dist / sh.radiusPx) * 0.45;
                this.damageTrooper(t, sh.damage * falloff, 'ARTILLERY HIT');
              }
            }
            this.pushPopup('SHELL IMPACT', sh.targetX, sh.targetY - 14, '#FB923C');
            if (!this.muted) soundEngine.playExplosion();
          }
        }
      } else {
        sh.scorchTimerSec -= dt;
        if (sh.scorchTimerSec <= 0) {
          this.artilleryShells.splice(i, 1);
        }
      }
    }
  }

  private updateVfx(dt: number) {
    for (let i = this.flares.length - 1; i >= 0; i--) {
      this.flares[i].ageSec += dt;
      if (this.flares[i].ageSec >= this.flares[i].durationSec) this.flares.splice(i, 1);
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].ageSec += dt;
      if (this.tracers[i].ageSec >= this.tracers[i].durationSec) this.tracers.splice(i, 1);
    }
    for (let i = this.cleaves.length - 1; i >= 0; i--) {
      this.cleaves[i].ageSec += dt;
      if (this.cleaves[i].ageSec >= this.cleaves[i].durationSec) this.cleaves.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].ageSec += dt;
      if (this.popups[i].ageSec >= this.popups[i].durationSec) this.popups.splice(i, 1);
    }
  }

  private getCurrentActiveObjective(): ObjectiveZone | null {
    return this.map.objectives.find((o) => !o.completed) ?? null;
  }

  private findNeededSupplyPod(t: SquadTrooper): ActiveSupplyPod | null {
    const cfg = HELL_COMMAND_CONFIG.squad;
    const wep = WEAPON_CLASSES[t.weaponId];
    const lowHp = t.hp / t.maxHp <= cfg.seekPodHpRatio;
    const lowAmmo = wep.usesAmmo && t.ammo / Math.max(1, t.maxAmmo) <= cfg.seekPodAmmoRatio;
    if (!lowHp && !lowAmmo) return null;

    let best: ActiveSupplyPod | null = null;
    let bestDist: number = cfg.seekPodMaxDistPx;
    for (const sp of this.supplyPods) {
      if (sp.chargesRemaining <= 0) continue;
      const d = Math.hypot(sp.x - t.x, sp.y - t.y);
      if (d < bestDist || (lowHp && t.hp / t.maxHp < 0.4 && d < 750)) {
        bestDist = d;
        best = sp;
      }
    }
    return best;
  }

  private consumeSupplyPod(t: SquadTrooper, sp: ActiveSupplyPod) {
    const cfg = HELL_COMMAND_CONFIG.squad;
    const wep = WEAPON_CLASSES[t.weaponId];
    t.hp = Math.min(t.maxHp, t.hp + cfg.resupplyHealAmount);
    if (wep.usesAmmo) {
      t.ammo = Math.min(t.maxAmmo, t.ammo + Math.round(t.maxAmmo * cfg.resupplyAmmoRatio));
      t.magAmmo = Math.min(t.magSize, t.ammo);
      t.reloadTimerSec = 0;
    }
    sp.chargesRemaining -= 1;
    t.targetSupplyPodId = null;
    this.pushPopup(`${t.callsign} RESUPPLIED`, sp.x, sp.y - 18, '#4ADE80');
    this.lastEventText = `${t.callsign} resupplied at drop pod (${sp.chargesRemaining} left)`;
    if (!this.muted) soundEngine.playRepair();
  }

  private fireSquadWeapon(t: SquadTrooper, target: EnemyUnit) {
    const wep = WEAPON_CLASSES[t.weaponId];
    if (wep.usesAmmo) {
      if (t.magAmmo <= 0) {
        if (t.ammo > 0 && t.reloadTimerSec <= 0) {
          t.reloadTimerSec = wep.reloadSec;
        }
        return;
      }
      t.magAmmo = Math.max(0, t.magAmmo - wep.ammoPerShot);
      t.ammo = Math.max(0, t.ammo - wep.ammoPerShot);
      if (t.magAmmo === 0 && t.ammo > 0) {
        t.reloadTimerSec = wep.reloadSec;
      }
    }

    t.fireCooldownSec = wep.fireRateSec;
    const baseAngle = Math.atan2(target.y - t.y, target.x - t.x);
    t.angle = baseAngle;

    if (wep.id === 'melee') {
      // Wide vanguard cleave hitting all enemies in arc
      this.cleaves.push({
        x: t.x,
        y: t.y,
        angle: baseAngle,
        radiusPx: wep.rangePx + 8,
        colorHex: wep.colorHex,
        ageSec: 0,
        durationSec: wep.tracerDurationSec,
      });
      for (let ei = this.enemies.length - 1; ei >= 0; ei--) {
        const e = this.enemies[ei];
        const d = Math.hypot(e.x - t.x, e.y - t.y);
        if (d > wep.rangePx + 14) continue;
        const angDiff = Math.abs(Math.atan2(Math.sin(Math.atan2(e.y - t.y, e.x - t.x) - baseAngle), Math.cos(Math.atan2(e.y - t.y, e.x - t.x) - baseAngle)));
        if (angDiff <= 1.05 || e.id === target.id) {
          e.hp -= wep.damage;
          e.damageFlashTimer = 1;
          if (e.kind !== 'artillery') {
            this.applyKnockback(e, t.x, t.y, wep.knockbackPx);
          }
          if (e.hp <= 0) {
            this.removeEnemyAt(ei);
          }
        }
      }
      return;
    }

    // Ranged weapons: SMG rapid stream, Sniper beam, Shotgun 6-pellet cone spread
    for (let p = 0; p < wep.pellets; p++) {
      const jitter = (this.rng() - 0.5) * wep.spreadRad;
      const shotAngle = baseAngle + jitter;
      const distToTarget = Math.hypot(target.x - t.x, target.y - t.y);
      const endX = t.x + Math.cos(shotAngle) * Math.min(wep.rangePx, distToTarget + 18);
      const endY = t.y + Math.sin(shotAngle) * Math.min(wep.rangePx, distToTarget + 18);
      this.tracers.push({
        x1: t.x + Math.cos(baseAngle) * 10,
        y1: t.y + Math.sin(baseAngle) * 10,
        x2: endX,
        y2: endY,
        colorHex: wep.colorHex,
        width: wep.tracerWidth,
        ageSec: 0,
        durationSec: wep.tracerDurationSec,
      });

      target.hp -= wep.damage;
      target.damageFlashTimer = 1;
      if (target.state === 'patrol') target.state = 'alert';
    }

    if (wep.knockbackPx > 0 && target.kind !== 'artillery') {
      this.applyKnockback(target, t.x, t.y, wep.knockbackPx);
    }

    if (target.hp <= 0) {
      const ei = this.enemies.indexOf(target);
      if (ei !== -1) this.removeEnemyAt(ei);
    }
  }

  private applyKnockback(e: EnemyUnit, fromX: number, fromY: number, px: number) {
    const dx = e.x - fromX;
    const dy = e.y - fromY;
    const len = Math.hypot(dx, dy) || 1;
    this.moveEntityOnLand(e, e.x + (dx / len) * px, e.y + (dy / len) * px);
  }

  private removeEnemyAt(idx: number) {
    const e = this.enemies[idx];
    if (!e) return;
    if (e.kind === 'artillery') {
      this.artilleryDestroyed += 1;
      this.pushPopup('MORTAR DESTROYED', e.x, e.y - 18, '#FACC15');
      this.lastEventText = 'Enemy mortar battery neutralized!';
    }
    this.enemies.splice(idx, 1);
    this.pathfinder.clearEntity(e.id);
    this.enemiesEliminated += 1;
  }

  private updateTroopers(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.squad;
    const activeObj = this.getCurrentActiveObjective();
    const ext = this.map.extractionZone;

    for (let idx = 0; idx < this.troopers.length; idx++) {
      const t = this.troopers[idx];
      if (!t.alive) continue;

      const wep = WEAPON_CLASSES[t.weaponId];
      if (t.damageFlashTimer > 0) t.damageFlashTimer = Math.max(0, t.damageFlashTimer - dt * 3);
      if (t.fireCooldownSec > 0) t.fireCooldownSec = Math.max(0, t.fireCooldownSec - dt);
      if (t.buffTimerSec > 0) t.buffTimerSec = Math.max(0, t.buffTimerSec - dt);

      t.strafeFlipTimerSec -= dt;
      if (t.strafeFlipTimerSec <= 0) {
        t.strafeSign = t.strafeSign === 1 ? -1 : 1;
        t.strafeFlipTimerSec = randomBetween(this.rng, 2.0, 4.2);
      }

      if (t.reloadTimerSec > 0) {
        t.reloadTimerSec -= dt;
        if (t.reloadTimerSec <= 0) {
          t.reloadTimerSec = 0;
          t.magAmmo = Math.min(t.magSize, t.ammo);
        }
      }

      if (t.state === 'dropping') {
        t.dropTimerSec -= dt;
        if (t.dropTimerSec <= 0) t.state = 'moving';
        continue;
      }

      const speed =
        cfg.baseSpeedPxPerSec *
        wep.speedMultiplier *
        (t.buffTimerSec > 0 ? cfg.boostedSpeedMultiplier : 1);

      // 1. PRIORITY DODGE: Actively scatter out of incoming Enemy Artillery or friendly Orbital Strikes
      let threatCenter: { x: number; y: number; r: number } | null = null;
      for (const sh of this.artilleryShells) {
        if (!sh.detonated && Math.hypot(t.x - sh.targetX, t.y - sh.targetY) <= sh.radiusPx + cfg.artilleryDodgeBufferPx) {
          threatCenter = { x: sh.targetX, y: sh.targetY, r: sh.radiusPx };
          break;
        }
      }
      if (!threatCenter) {
        for (const s of this.strikes) {
          if (!s.detonated && !s.isEmp && Math.hypot(t.x - s.x, t.y - s.y) <= s.radiusPx + 20) {
            threatCenter = { x: s.x, y: s.y, r: s.radiusPx };
            break;
          }
        }
      }

      // Engage nearest enemy within weapon range while dodging/kiting/moving!
      let nearestEnemy: EnemyUnit | null = null;
      let nearestEnemyDist = Infinity;
      let targetInRange: EnemyUnit | null = null;
      let targetInRangeDist: number = wep.rangePx;

      for (const e of this.enemies) {
        const d = Math.hypot(e.x - t.x, e.y - t.y);
        if (d < nearestEnemyDist) {
          nearestEnemyDist = d;
          nearestEnemy = e;
        }
        if (d <= targetInRangeDist) {
          targetInRangeDist = d;
          targetInRange = e;
        }
      }

      if (targetInRange && t.fireCooldownSec <= 0 && t.reloadTimerSec <= 0) {
        this.fireSquadWeapon(t, targetInRange);
      }

      const trooperRadius = ENVIRONMENT_CONFIG.collision.unitRadii.trooper;
      if (threatCenter) {
        const ex = t.x - threatCenter.x || (t.strafeSign * 1);
        const ey = t.y - threatCenter.y || 0.5;
        const len = Math.hypot(ex, ey) || 1;
        const dx = ex / len;
        const dy = ey / len;
        const rep = this.obstacleGrid.computeSteeringRepulsion(t.x, t.y, trooperRadius, dx, dy);
        const mx = dx + rep.x;
        const my = dy + rep.y;
        const mLen = Math.hypot(mx, my) || 1;
        this.moveEntityOnLand(
          t,
          t.x + (mx / mLen) * speed * cfg.dodgeSpeedMultiplier * dt,
          t.y + (my / mLen) * speed * cfg.dodgeSpeedMultiplier * dt,
          trooperRadius,
        );
        t.state = 'dodging';
        continue;
      }

      // 2. SUPPLY POD REACTION: Low HP or low ammo units leave the objective to collect dropped Supply Pods!
      const pod = this.findNeededSupplyPod(t);
      if (pod) {
        t.targetSupplyPodId = pod.id;
        const dp = Math.hypot(pod.x - t.x, pod.y - t.y);
        if (dp <= 22) {
          this.consumeSupplyPod(t, pod);
        } else {
          this.pathfinder.requestPath(t.id, t, pod, 'land', this.elapsedSec);
          const navWp =
            this.pathfinder.advanceEntityPath(
              t.id,
              t,
              NAVIGATION_CONFIG.waypointArrivalPx.hellCommand,
            ) ?? pod;
          const ndx = navWp.x - t.x;
          const ndy = navWp.y - t.y;
          const ndLen = Math.hypot(ndx, ndy) || 1;
          const dx = ndx / ndLen;
          const dy = ndy / ndLen;
          const rep = this.obstacleGrid.computeSteeringRepulsion(t.x, t.y, trooperRadius, dx, dy);
          const mx = dx + rep.x * 0.55;
          const my = dy + rep.y * 0.55;
          const mLen = Math.hypot(mx, my) || 1;
          t.angle = Math.atan2(my, mx);
          this.moveEntityOnLand(
            t,
            t.x + (mx / mLen) * speed * 1.12 * dt,
            t.y + (my / mLen) * speed * 1.12 * dt,
            trooperRadius,
          );
          t.state = 'resupplying';
          continue;
        }
      } else {
        t.targetSupplyPodId = null;
      }

      // 3. MELEE SPECIALIST (V4): Aggressively closes on nearby enemies inside 175px
      if (wep.id === 'melee' && nearestEnemy && nearestEnemyDist <= 175) {
        if (nearestEnemyDist > wep.rangePx - 10) {
          this.pathfinder.requestPath(t.id, t, nearestEnemy, 'land', this.elapsedSec);
          const navWp =
            this.pathfinder.advanceEntityPath(
              t.id,
              t,
              NAVIGATION_CONFIG.waypointArrivalPx.hellCommand,
            ) ?? nearestEnemy;
          const ndx = navWp.x - t.x;
          const ndy = navWp.y - t.y;
          const ndLen = Math.hypot(ndx, ndy) || 1;
          const dx = ndx / ndLen;
          const dy = ndy / ndLen;
          const rep = this.obstacleGrid.computeSteeringRepulsion(t.x, t.y, trooperRadius, dx, dy);
          const mx = dx + rep.x * 0.55;
          const my = dy + rep.y * 0.55;
          const mLen = Math.hypot(mx, my) || 1;
          t.angle = Math.atan2(my, mx);
          this.moveEntityOnLand(
            t,
            t.x + (mx / mLen) * speed * 1.18 * dt,
            t.y + (my / mLen) * speed * 1.18 * dt,
            trooperRadius,
          );
        }
        t.state = 'fighting';
        continue;
      }

      // 4. TACTICAL KITING (Shoot -> Fall Back -> Strafe -> Shoot) with 12-angle obstacle awareness
      if (
        wep.kiteRangePx > 0 &&
        nearestEnemy &&
        nearestEnemy.kind !== 'artillery' &&
        nearestEnemyDist < wep.kiteRangePx
      ) {
        const bx = (t.x - nearestEnemy.x) / (nearestEnemyDist || 1);
        const by = (t.y - nearestEnemy.y) / (nearestEnemyDist || 1);
        // Perpendicular strafe vector
        const sx = -by * t.strafeSign;
        const sy = bx * t.strafeSign;
        const sep = this.computeSquadSeparation(t);
        const idealX = bx * 0.78 + sx * 0.62 + sep.x;
        const idealY = by * 0.78 + sy * 0.62 + sep.y;
        const idealLen = Math.hypot(idealX, idealY) || 1;
        const bestDir = this.pickSafeKiteDirection(
          t.x,
          t.y,
          idealX / idealLen,
          idealY / idealLen,
          trooperRadius,
        );
        this.moveEntityOnLand(
          t,
          t.x + bestDir.x * speed * 0.92 * dt,
          t.y + bestDir.y * speed * 0.92 * dt,
          trooperRadius,
        );
        t.state = 'kiting';
        continue;
      }

      // Hold cautiously outside objective if awaiting Push Authorization rejection delay
      if (activeObj && activeObj.holdDelaySec > 0) {
        activeObj.holdDelaySec = Math.max(0, activeObj.holdDelaySec - dt);
        t.state = targetInRange ? 'fighting' : 'holding';
        continue;
      }

      // 5. VARIED FLANKING POSITIONING around active Blue Objective or Yellow Extraction Zone
      const flankR = wep.id === 'sniper' ? 30 : wep.id === 'melee' ? 18 : 24;
      const flankX = Math.cos(t.flankAngle) * flankR;
      const flankY = Math.sin(t.flankAngle) * flankR;
      if (activeObj) {
        t.targetObjectiveId = activeObj.id;
        t.targetPos = { x: activeObj.x + flankX, y: activeObj.y + flankY };
      } else {
        t.targetObjectiveId = null;
        t.targetPos = { x: ext.x + flankX, y: ext.y + flankY };
      }

      const goal = t.targetPos;
      const distGoal = Math.hypot(goal.x - t.x, goal.y - t.y);
      const insideObj = activeObj ? this.isInsideObjective(t, activeObj) : false;
      const insideExt = !activeObj && Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx - 8;

      if (insideObj || insideExt) {
        t.state = targetInRange ? 'fighting' : activeObj ? 'holding' : 'extracting';
        // Slight tactical strafe while holding inside objective
        if (targetInRange && !targetInRange.isBreachWave && distGoal > 6) {
          this.moveEntityOnLand(
            t,
            t.x + ((goal.x - t.x) / distGoal) * speed * 0.4 * dt,
            t.y + ((goal.y - t.y) / distGoal) * speed * 0.4 * dt,
            trooperRadius,
          );
        }
      } else if (distGoal > 8) {
        this.pathfinder.requestPath(t.id, t, goal, 'land', this.elapsedSec);
        const navWp =
          this.pathfinder.advanceEntityPath(
            t.id,
            t,
            NAVIGATION_CONFIG.waypointArrivalPx.hellCommand,
          ) ?? goal;
        const ndx = navWp.x - t.x;
        const ndy = navWp.y - t.y;
        const ndLen = Math.hypot(ndx, ndy) || 1;
        let vx = ndx / ndLen;
        let vy = ndy / ndLen;
        const sep = this.computeSquadSeparation(t);
        vx += sep.x;
        vy += sep.y;
        const baseLen = Math.hypot(vx, vy) || 1;
        const rep = this.obstacleGrid.computeSteeringRepulsion(
          t.x,
          t.y,
          trooperRadius,
          vx / baseLen,
          vy / baseLen,
        );
        vx += rep.x * 0.55;
        vy += rep.y * 0.55;
        const vLen = Math.hypot(vx, vy) || 1;
        if (!targetInRange) {
          t.angle = Math.atan2(vy, vx);
        }
        this.moveEntityOnLand(
          t,
          t.x + (vx / vLen) * speed * dt,
          t.y + (vy / vLen) * speed * dt,
          trooperRadius,
        );
        t.state = targetInRange ? 'fighting' : 'moving';
      }
    }
  }

  /**
   * Samples radial escape directions around `idealDir` preferring clear `LAND_WALKABLE`
   * NavGrid space so kiting troopers never back into mountains, cliffs, or trees.
   */
  public pickSafeKiteDirection(
    x: number,
    y: number,
    idealDirX: number,
    idealDirY: number,
    entityRadius: number,
  ): Point {
    const samples = NAVIGATION_CONFIG.kiteSampleAngles;
    const probeDist = NAVIGATION_CONFIG.kiteProbeDistPx;
    const baseAngle = Math.atan2(idealDirY, idealDirX);

    let bestScore = -Infinity;
    let bestDir: Point = { x: idealDirX, y: idealDirY };

    for (let i = 0; i < samples; i++) {
      const offset = (i / samples) * Math.PI * 2;
      const ang = baseAngle + offset;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const px = x + dx * probeDist;
      const py = y + dy * probeDist;
      const midX = x + dx * (probeDist * 0.5);
      const midY = y + dy * (probeDist * 0.5);

      const alignment = dx * idealDirX + dy * idealDirY;
      const endWalkable = this.navGrid.isWorldPointTraversable(px, py, 'land');
      const midWalkable = this.navGrid.isWorldPointTraversable(midX, midY, 'land');
      const onLand = pointInPolygon({ x: px, y: py }, this.map.landmass);

      let clearanceBonus = 0;
      const nearby = this.obstacleGrid.queryNearby(px, py, entityRadius + 24);
      if (nearby.length === 0) {
        clearanceBonus = 0.6;
      } else {
        let minEdge = Infinity;
        for (const obs of nearby) {
          const edge = Math.hypot(px - obs.x, py - obs.y) - (obs.collisionRadius + entityRadius);
          if (edge < minEdge) minEdge = edge;
        }
        clearanceBonus = minEdge < 0 ? -2.2 : Math.min(0.6, minEdge / 28);
      }

      const score =
        alignment * 1.15 +
        (onLand ? 0.5 : -4.0) +
        (endWalkable ? 1.8 : -2.6) +
        (midWalkable ? 0.8 : -1.8) +
        clearanceBonus;

      if (score > bestScore) {
        bestScore = score;
        bestDir = { x: dx, y: dy };
      }
    }
    return bestDir;
  }

  private computeSquadSeparation(t: SquadTrooper): Point {
    const r = HELL_COMMAND_CONFIG.squad.separationRadiusPx;
    let sx = 0;
    let sy = 0;
    for (const other of this.troopers) {
      if (other.id === t.id || !other.alive) continue;
      const dx = t.x - other.x;
      const dy = t.y - other.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.1 && d < r) {
        const push = (r - d) / r;
        sx += (dx / d) * push * 0.85;
        sy += (dy / d) * push * 0.85;
      }
    }
    return { x: sx, y: sy };
  }

  private updateEnemies(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.enemies;
    const aliveTroopers = this.troopers.filter((t) => t.alive && t.state !== 'dropping');

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const arch = cfg.archetypes[e.kind];
      if (e.damageFlashTimer > 0) e.damageFlashTimer = Math.max(0, e.damageFlashTimer - dt * 3);
      if (e.fireCooldownSec > 0) e.fireCooldownSec = Math.max(0, e.fireCooldownSec - dt);

      if (e.stunTimerSec > 0) {
        e.stunTimerSec = Math.max(0, e.stunTimerSec - dt);
        e.state = 'stunned';
        continue;
      } else if (e.state === 'stunned') {
        e.state = 'alert';
      }

      let target: SquadTrooper | null = null;
      let bestDist = Infinity;
      for (const t of aliveTroopers) {
        const d = Math.hypot(t.x - e.x, t.y - e.y);
        if (d < bestDist) {
          bestDist = d;
          target = t;
        }
      }

      // Stationary ENEMY ARTILLERY / MORTAR BATTERY (scales fire rate & shells-per-salvo with threat!)
      if (e.kind === 'artillery') {
        if (
          target &&
          bestDist <= arch.attackRangePx &&
          bestDist >= HELL_COMMAND_CONFIG.artillery.minSquadRangePx
        ) {
          e.angle = Math.atan2(target.y - e.y, target.x - e.x);
          if (e.fireCooldownSec <= 0) {
            const mult = this.director.getArtilleryFireRateMultiplier();
            e.fireCooldownSec = Math.max(
              2.6,
              (arch.fireRateSec + randomBetween(this.rng, -0.8, 1.2)) / mult,
            );
            const shells = this.director.getShellsPerArtillerySalvo();
            for (let sIdx = 0; sIdx < shells; sIdx++) {
              const tx = target.x + (this.rng() - 0.5) * HELL_COMMAND_CONFIG.artillery.scatterPx * (sIdx + 1);
              const ty = target.y + (this.rng() - 0.5) * HELL_COMMAND_CONFIG.artillery.scatterPx * (sIdx + 1);
              this.artilleryShells.push({
                id: `shl-${this.seq++}`,
                originX: e.x,
                originY: e.y,
                targetX: tx,
                targetY: ty,
                radiusPx: HELL_COMMAND_CONFIG.artillery.blastRadiusPx,
                damage: arch.damage,
                elapsedSec: -sIdx * 0.45,
                flightSec: HELL_COMMAND_CONFIG.artillery.flightSec,
                detonated: false,
                scorchTimerSec: HELL_COMMAND_CONFIG.artillery.scorchDurationSec,
                blockedByShield: false,
              });
              if (sIdx === 0) {
                this.pushPopup(shells > 1 ? 'SALVO INCOMING!' : 'INCOMING!', tx, ty - 18, '#FB923C');
              }
            }
            this.lastEventText = this.director.overdriveActive
              ? 'Heavy mortar barrage around extraction perimeter!'
              : 'Enemy mortar fired — scatter squad or counter-strike battery!';
          }
        }
        continue;
      }

      if (target && bestDist <= arch.detectRadiusPx && e.state === 'patrol') {
        e.state = 'alert';
        this.triggerBreachAt(e.x, e.y, 'BREACH DETECTED!');
      }

      if (target && (e.state === 'alert' || e.state === 'attacking' || e.isBreachWave)) {
        if (bestDist <= arch.attackRangePx) {
          e.state = 'attacking';
          e.angle = Math.atan2(target.y - e.y, target.x - e.x);
          if (e.fireCooldownSec <= 0) {
            e.fireCooldownSec = arch.fireRateSec;
            const blocked = this.shieldDomes.some(
              (d) => Math.hypot(d.x - target!.x, d.y - target!.y) <= d.radiusPx,
            );
            this.tracers.push({
              x1: e.x,
              y1: e.y,
              x2: blocked ? (e.x + target.x) * 0.5 : target.x,
              y2: blocked ? (e.y + target.y) * 0.5 : target.y,
              colorHex: blocked ? '#38BDF8' : arch.colorHex,
              width: e.kind === 'marksman' ? 2.2 : 1.5,
              ageSec: 0,
              durationSec: 0.14,
            });
            if (!blocked) {
              this.damageTrooper(target, arch.damage);
            }
          }
        } else {
          const enemyRadius =
            e.kind === 'brute'
              ? ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge
              : ENVIRONMENT_CONFIG.collision.unitRadii.enemySmall;
          this.pathfinder.requestPath(e.id, e, target, 'land', this.elapsedSec);
          const navWp =
            this.pathfinder.advanceEntityPath(
              e.id,
              e,
              NAVIGATION_CONFIG.waypointArrivalPx.hellCommand,
            ) ?? target;
          const ndx = navWp.x - e.x;
          const ndy = navWp.y - e.y;
          const ndLen = Math.hypot(ndx, ndy) || 1;
          let vx = ndx / ndLen;
          let vy = ndy / ndLen;
          for (const other of this.enemies) {
            if (other.id === e.id) continue;
            const sx = e.x - other.x;
            const sy = e.y - other.y;
            const sd = Math.hypot(sx, sy);
            if (sd > 0.1 && sd < cfg.separationRadiusPx) {
              vx += (sx / sd) * 0.6;
              vy += (sy / sd) * 0.6;
            }
          }
          const baseLen = Math.hypot(vx, vy) || 1;
          const rep = this.obstacleGrid.computeSteeringRepulsion(
            e.x,
            e.y,
            enemyRadius,
            vx / baseLen,
            vy / baseLen,
          );
          vx += rep.x * 0.55;
          vy += rep.y * 0.55;
          const vLen = Math.hypot(vx, vy) || 1;
          e.angle = Math.atan2(vy, vx);
          this.moveEntityOnLand(
            e,
            e.x + (vx / vLen) * arch.speedChase * dt,
            e.y + (vy / vLen) * arch.speedChase * dt,
            enemyRadius,
          );
        }
        continue;
      }

      // Patrol waypoint loop within its assigned section
      const wp = e.patrolWaypoints[e.waypointIndex];
      if (!wp) continue;
      const dx = wp.x - e.x;
      const dy = wp.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d <= 14) {
        e.waypointIndex = (e.waypointIndex + 1) % e.patrolWaypoints.length;
        this.pathfinder.clearEntity(e.id);
      } else {
        const enemyRadius =
          e.kind === 'brute'
            ? ENVIRONMENT_CONFIG.collision.unitRadii.enemyLarge
            : ENVIRONMENT_CONFIG.collision.unitRadii.enemySmall;
        this.pathfinder.requestPath(e.id, e, wp, 'land', this.elapsedSec);
        const navWp =
          this.pathfinder.advanceEntityPath(
            e.id,
            e,
            NAVIGATION_CONFIG.waypointArrivalPx.hellCommand,
          ) ?? wp;
        const ndx = navWp.x - e.x;
        const ndy = navWp.y - e.y;
        const ndLen = Math.hypot(ndx, ndy) || 1;
        const dirX = ndx / ndLen;
        const dirY = ndy / ndLen;
        const rep = this.obstacleGrid.computeSteeringRepulsion(e.x, e.y, enemyRadius, dirX, dirY);
        const vx = dirX + rep.x * 0.55;
        const vy = dirY + rep.y * 0.55;
        const vLen = Math.hypot(vx, vy) || 1;
        e.angle = Math.atan2(vy, vx);
        this.moveEntityOnLand(
          e,
          e.x + (vx / vLen) * arch.speedPatrol * dt,
          e.y + (vy / vLen) * arch.speedPatrol * dt,
          enemyRadius,
        );
      }
    }
  }

  private damageTrooper(trooper: SquadTrooper, dmg: number, popupText?: string) {
    if (!trooper.alive) return;
    const mitigated = trooper.buffTimerSec > 0 ? dmg * 0.74 : dmg;
    trooper.hp = Math.max(0, trooper.hp - mitigated);
    trooper.damageFlashTimer = 1;
    if (popupText) {
      this.pushPopup(popupText, trooper.x, trooper.y - 16, '#F97316');
    }
    if (trooper.hp <= 0) {
      trooper.alive = false;
      trooper.state = 'dead';
      trooper.downedAtSec = this.elapsedSec;
      this.pushPopup(`${trooper.callsign} DOWN`, trooper.x, trooper.y - 16, '#F43F5E');
      this.lastEventText = `${trooper.callsign} down — Reinforce Pod available (limited credits)`;
    }
  }

  private updateObjectivesAndExtraction(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.mission;
    const alive = this.troopers.filter((t) => t.alive && t.state !== 'dropping');

    for (const obj of this.map.objectives) {
      if (obj.completed) continue;
      const insideCount = alive.filter((t) => this.isInsideObjective(t, obj)).length;
      const enemyInside = this.enemies.some(
        (e) =>
          Math.abs(e.x - obj.x) <= obj.width * 0.56 && Math.abs(e.y - obj.y) <= obj.height * 0.56,
      );
      obj.contested = insideCount > 0 && enemyInside;

      if (insideCount > 0) {
        const rate = (1 / cfg.objectiveCaptureSec) * (obj.contested ? 0.45 : 1 + (insideCount - 1) * 0.08);
        obj.progress = Math.min(1, obj.progress + rate * dt);
        if (obj.progress >= 1) {
          obj.completed = true;
          this.director.onObjectiveCompleted();
          this.peakThreatLevel = Math.max(this.peakThreatLevel, this.director.threatLevel);
          this.pushPopup(`${obj.label} SECURED · THREAT UP`, obj.x, obj.y - 26, '#38BDF8');
          this.lastEventText = `${obj.label} secured — Threat LVL ${this.director.getThreatTier()}!`;
          if (!this.muted) soundEngine.playLiberation();
        }
      }
    }

    const allDone = this.map.objectives.every((o) => o.completed);
    const ext = this.map.extractionZone;
    if (allDone && !ext.unlocked) {
      ext.unlocked = true;
      this.pushPopup('EXTRACTION UNLOCKED', ext.x, ext.y - 36, '#FACC15');
      this.lastEventText = 'All objectives complete — moving to yellow Extraction Zone!';
    }

    if (ext.unlocked) {
      const anyInsideExt = alive.some((t) => Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx + 12);
      if (anyInsideExt && !ext.shuttleRequested && !ext.shuttleApproved) {
        const lead = alive[0];
        if (lead) {
          ext.shuttleRequested = true;
          this.enqueueRequest(
            'extraction-shuttle',
            lead,
            ext.x,
            ext.y,
            'Squad at yellow zone — authorize extraction!',
            { urgent: true },
          );
          this.lastEventText = 'Squad requesting Extraction Shuttle launch!';
        }
      }

      if (ext.shuttleApproved) {
        ext.countdownSec = Math.max(0, ext.countdownSec - dt);
        if (ext.countdownSec <= 0) {
          const survivors = alive.filter(
            (t) => Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx + 28,
          );
          if (survivors.length > 0 || alive.length > 0) {
            this.finishMatch('victory', 'Extraction shuttle lifted off with surviving squad!');
          } else {
            this.finishMatch('defeat', 'No survivors reached the extraction shuttle.');
          }
        }
      }
    }
  }

  private evaluateDynamicRequests() {
    const cfg = HELL_COMMAND_CONFIG;
    const alive = this.troopers.filter((t) => t.alive && t.state !== 'dropping');
    if (alive.length === 0) return;

    // 1. Low HP or Low Ammo -> Resupply Pod request
    const needy = alive.find((t) => {
      const wep = WEAPON_CLASSES[t.weaponId];
      return (
        t.hp / t.maxHp <= cfg.squad.lowHpRatio ||
        (wep.usesAmmo && t.ammo / Math.max(1, t.maxAmmo) <= cfg.squad.lowAmmoRatio)
      );
    });
    if (needy && this.requestCooldowns['resupply-drop'] <= 0 && this.supplyPods.length === 0) {
      const wep = WEAPON_CLASSES[needy.weaponId];
      const reason =
        needy.hp / needy.maxHp <= cfg.squad.lowHpRatio
          ? `Med-Drop needed (${Math.round(needy.hp)} HP)`
          : `Low ${wep.shortLabel} ammo (${needy.ammo}/${needy.maxAmmo})`;
      this.enqueueRequest('resupply-drop', needy, needy.x, needy.y, reason);
    }

    // 2. Fallen specialist -> Reinforce Pod request
    if (this.reinforcementsRemaining > 0 && this.requestCooldowns['reinforce-pod'] <= 0) {
      const fallen = this.troopers.find((t) => !t.alive && !t.reinforceRequested);
      if (fallen) {
        fallen.reinforceRequested = true;
        const anchor = alive[0];
        this.enqueueRequest(
          'reinforce-pod',
          fallen,
          anchor.x,
          anchor.y,
          `Drop replacement ${fallen.callsign} (${this.reinforcementsRemaining} left)`,
          { urgent: true },
        );
      }
    }

    // 3. Heavily guarded upcoming objective -> Push Authorization
    const activeObj = this.getCurrentActiveObjective();
    if (
      activeObj &&
      !activeObj.authRequested &&
      !activeObj.moveAuthorized &&
      this.requestCooldowns['move-auth'] <= 0
    ) {
      const lead = alive[0];
      const distToObj = Math.hypot(lead.x - activeObj.x, lead.y - activeObj.y);
      const guards = this.enemies.filter(
        (e) => e.kind !== 'artillery' && Math.hypot(e.x - activeObj.x, e.y - activeObj.y) <= 190,
      ).length;
      if (distToObj <= 250 && distToObj >= 95 && guards >= 2) {
        activeObj.authRequested = true;
        this.enqueueRequest(
          'move-auth',
          lead,
          activeObj.x,
          activeObj.y,
          `${guards} hostiles holding ${activeObj.label} — authorize push?`,
          { targetObjectiveId: activeObj.id },
        );
      }
    }
  }

  private checkWinLoss() {
    if (this.phase === 'victory' || this.phase === 'defeat') return;
    const aliveCount = this.troopers.filter((t) => t.alive).length;
    const pendingReinforcePods = this.pods.some((p) => p.kind === 'reinforce');
    const canStillReinforce =
      this.reinforcementsRemaining > 0 &&
      this.troopers.some((t) => !t.alive) &&
      this.credits >= REQUEST_CONFIGS['reinforce-pod'].creditCost;

    if (aliveCount === 0 && !pendingReinforcePods && !canStillReinforce) {
      this.finishMatch('defeat', 'All squad units eliminated and no reinforcements available.');
      return;
    }

    if (this.elapsedSec >= HELL_COMMAND_CONFIG.mission.durationSec) {
      this.finishMatch('defeat', 'Mission timer expired before extraction.');
    }
  }

  private finishMatch(result: 'victory' | 'defeat', reason: string) {
    this.phase = result;
    this.targeting = null;
    this.lastEventText = reason;
    this.summary = {
      result,
      reason,
      seed: this.map.seed,
      durationSec: Math.round(this.elapsedSec * 10) / 10,
      objectivesCompleted: this.map.objectives.filter((o) => o.completed).length,
      totalObjectives: this.map.objectives.length,
      survivors: this.troopers.filter((t) => t.alive).length,
      enemiesEliminated: this.enemiesEliminated,
      artilleryDestroyed: this.artilleryDestroyed,
      creditsRemaining: this.credits,
      creditsSpent: this.creditsSpent,
      requestsApproved: this.requestsApproved,
      requestsRejected: this.requestsRejected,
      stratagemsUsed: this.stratagemsUsed,
      breachesTriggered: this.breachesTriggered,
      peakThreatLevel: Math.round(this.peakThreatLevel * 10) / 10,
    };
    if (!this.muted) {
      if (result === 'victory') soundEngine.playVictory();
      else soundEngine.playDefeat();
    }
    this.emitSnapshot(true);
  }

  private isInsideObjective(pt: Point, obj: ObjectiveZone): boolean {
    return (
      Math.abs(pt.x - obj.x) <= obj.width * 0.54 && Math.abs(pt.y - obj.y) <= obj.height * 0.56
    );
  }

  private moveEntityOnLand(
    entity: { x: number; y: number },
    nx: number,
    ny: number,
    radiusPx: number = ENVIRONMENT_CONFIG.collision.unitRadii.trooper,
  ) {
    const prevX = entity.x;
    const prevY = entity.y;
    if (pointInPolygon({ x: nx, y: ny }, this.map.landmass)) {
      entity.x = nx;
      entity.y = ny;
    } else if (pointInPolygon({ x: nx, y: entity.y }, this.map.landmass)) {
      entity.x = nx;
    } else if (pointInPolygon({ x: entity.x, y: ny }, this.map.landmass)) {
      entity.y = ny;
    }

    if (this.obstacleGrid.resolveCircle(entity, radiusPx)) {
      if (!pointInPolygon({ x: entity.x, y: entity.y }, this.map.landmass)) {
        if (pointInPolygon({ x: prevX, y: entity.y }, this.map.landmass)) {
          entity.x = prevX;
        } else if (pointInPolygon({ x: entity.x, y: prevY }, this.map.landmass)) {
          entity.y = prevY;
        } else {
          entity.x = prevX;
          entity.y = prevY;
        }
      }
    }
  }

  private clampToLand(x: number, y: number): Point {
    if (pointInPolygon({ x, y }, this.map.landmass)) return { x, y };
    for (let t = 0.08; t <= 1; t += 0.08) {
      const cx = x + (this.map.center.x - x) * t;
      const cy = y + (this.map.center.y - y) * t;
      if (pointInPolygon({ x: cx, y: cy }, this.map.landmass)) return { x: cx, y: cy };
    }
    return { x: this.map.center.x, y: this.map.center.y };
  }

  private pushPopup(text: string, x: number, y: number, colorHex: string) {
    this.popups.push({ text, x, y, colorHex, ageSec: 0, durationSec: 1.6 });
    if (this.popups.length > 20) this.popups.shift();
  }

  private buildSnapshot(): HellCommandSnapshot {
    const ext = this.map.extractionZone;
    return {
      seed: this.map.seed,
      phase: this.phase,
      elapsedSec: Math.round(this.elapsedSec * 10) / 10,
      remainingSec: Math.max(
        0,
        Math.ceil(HELL_COMMAND_CONFIG.mission.durationSec - this.elapsedSec),
      ),
      credits: this.credits,
      startingCredits: HELL_COMMAND_CONFIG.budget.startingCredits,
      creditsSpent: this.creditsSpent,
      objectivesCompleted: this.map.objectives.filter((o) => o.completed).length,
      totalObjectives: this.map.objectives.length,
      objectives: this.map.objectives.map((o) => ({
        id: o.id,
        label: o.label,
        progress: Math.round(o.progress * 100) / 100,
        completed: o.completed,
        contested: o.contested,
      })),
      extractionUnlocked: ext.unlocked,
      extractionApproved: ext.shuttleApproved,
      extractionCountdownSec: Math.ceil(ext.countdownSec),
      reinforcementsRemaining: this.reinforcementsRemaining,
      maxReinforcements: HELL_COMMAND_CONFIG.mission.maxReinforcements,
      aliveCount: this.troopers.filter((t) => t.alive).length,
      troopers: this.troopers.map((t) => {
        const wep = WEAPON_CLASSES[t.weaponId];
        return {
          id: t.id,
          callsign: t.callsign,
          weaponId: t.weaponId,
          weaponShort: wep.shortLabel,
          usesAmmo: wep.usesAmmo,
          hp: Math.round(t.hp),
          maxHp: t.maxHp,
          ammo: Math.round(t.ammo),
          maxAmmo: t.maxAmmo,
          magAmmo: t.magAmmo,
          magSize: t.magSize,
          reloading: t.reloadTimerSec > 0,
          state: t.state,
          alive: t.alive,
        };
      }),
      enemyCount: this.enemies.length,
      artilleryCount: this.enemies.filter((e) => e.kind === 'artillery').length,
      enemiesEliminated: this.enemiesEliminated,
      breachAlertText: this.breachAlertText,
      breachAlertRemainingSec: Math.round(this.breachAlertRemainingSec * 10) / 10,
      threatLevel: Math.round(this.director.threatLevel * 10) / 10,
      threatTier: this.director.getThreatTier(),
      extractionOverdrive: this.director.overdriveActive,
      activeSupplyPods: this.supplyPods.length,
      activeShieldDomes: this.shieldDomes.length,
      requests: this.requests.map((r) => ({ ...r })),
      requestCooldowns: {
        'orbital-strike': Math.round(this.requestCooldowns['orbital-strike'] * 10) / 10,
        'resupply-drop': Math.round(this.requestCooldowns['resupply-drop'] * 10) / 10,
        'reinforce-pod': Math.round(this.requestCooldowns['reinforce-pod'] * 10) / 10,
        'move-auth': Math.round(this.requestCooldowns['move-auth'] * 10) / 10,
        'extraction-shuttle': Math.round(this.requestCooldowns['extraction-shuttle'] * 10) / 10,
      },
      stratagemCooldowns: {
        'precision-strike': Math.round(this.stratagemCooldowns['precision-strike'] * 10) / 10,
        'orbital-barrage': Math.round(this.stratagemCooldowns['orbital-barrage'] * 10) / 10,
        'supply-drop': Math.round(this.stratagemCooldowns['supply-drop'] * 10) / 10,
        'shield-dome': Math.round(this.stratagemCooldowns['shield-dome'] * 10) / 10,
        'emp-pulse': Math.round(this.stratagemCooldowns['emp-pulse'] * 10) / 10,
      },
      targeting: this.targeting ? { ...this.targeting } : null,
      requestsApproved: this.requestsApproved,
      requestsRejected: this.requestsRejected,
      stratagemsUsed: this.stratagemsUsed,
      muted: this.muted,
      lastEventText: this.lastEventText,
      summary: this.summary,
    };
  }
}
