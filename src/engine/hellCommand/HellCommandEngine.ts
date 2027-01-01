import {
  HELL_COMMAND_CONFIG,
  type CommanderRequestType,
} from '@/src/config/hellCommandConfig';
import { pointInPolygon } from '@/src/engine/geometry';
import { createSeededRng, generateMatchSeed, randomBetween } from '@/src/engine/rng';
import { soundEngine } from '@/src/engine/sound';
import type { Point } from '@/src/engine/types';
import { generateHellCommandMap } from './HellCommandMapGen';
import { renderHellCommandCanvas } from './HellCommandRenderer';
import type {
  BreachFlare,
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
  TracerEvent,
} from './types';

type Listener = () => void;

/**
 * Pure external simulation engine for HELL COMMAND (Orbital Ship Commander Mode).
 * Runs all AI squad pathing, enemy patrols, breach detections, orbital strikes,
 * drops, and request queue timing outside React state.
 */
export class HellCommandEngine {
  public map: HellCommandMapData;
  public troopers: SquadTrooper[] = [];
  public enemies: EnemyUnit[] = [];
  public flares: BreachFlare[] = [];
  public strikes: OrbitalStrikeEvent[] = [];
  public pods: DropPodEvent[] = [];
  public tracers: TracerEvent[] = [];
  public popups: MapPopupEvent[] = [];
  public requests: CommanderRequest[] = [];

  private rng = createSeededRng(1);
  private phase: HellCommandPhase = 'dropping';
  private pausedFromPhase: HellCommandPhase = 'playing';
  private elapsedSec = 0;
  private energy: number = HELL_COMMAND_CONFIG.commander.startingEnergy;
  private reinforcementsRemaining: number = HELL_COMMAND_CONFIG.mission.maxReinforcements;
  private cooldowns: Record<CommanderRequestType, number> = {
    'orbital-strike': 0,
    'resupply-drop': 0,
    'reinforce-pod': 0,
    'move-auth': 0,
    'extraction-shuttle': 0,
  };
  private breachCooldownSec = 0;
  private breachAlertText: string | null = null;
  private breachAlertRemainingSec = 0;
  private breachesTriggered = 0;
  private enemiesEliminated = 0;
  private requestsApproved = 0;
  private requestsRejected = 0;
  private lastEventText: string | null = null;
  private summary: HellCommandSummary | null = null;
  private muted = false;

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
    return Math.abs(generateMatchSeed()) % 899999 + 100000;
  }

  private initializeMatchState(seed: number) {
    const cfg = HELL_COMMAND_CONFIG;
    this.map = generateHellCommandMap(seed);
    this.rng = createSeededRng((seed ^ 0x5f3759df) >>> 0);
    this.phase = 'dropping';
    this.pausedFromPhase = 'playing';
    this.elapsedSec = 0;
    this.energy = cfg.commander.startingEnergy;
    this.reinforcementsRemaining = cfg.mission.maxReinforcements;
    this.cooldowns = {
      'orbital-strike': 0,
      'resupply-drop': 0,
      'reinforce-pod': 0,
      'move-auth': 0,
      'extraction-shuttle': 0,
    };
    this.breachCooldownSec = 3.5;
    this.breachAlertText = null;
    this.breachAlertRemainingSec = 0;
    this.breachesTriggered = 0;
    this.enemiesEliminated = 0;
    this.requestsApproved = 0;
    this.requestsRejected = 0;
    this.summary = null;
    this.lastEventText = 'Squad dropping into AO';
    this.seq = 1;

    this.flares = [];
    this.strikes = [];
    this.pods = [];
    this.tracers = [];
    this.popups = [];
    this.requests = [];
    this.enemies = [];

    // Spawn 4 autonomous green troopers in a tight drop-pod diamond
    const drop = this.map.dropZone;
    const offsets: Point[] = [
      { x: -16, y: -14 },
      { x: 16, y: -14 },
      { x: -16, y: 14 },
      { x: 16, y: 14 },
    ];
    this.troopers = cfg.squad.callsigns.map((callsign, idx) => {
      const tx = drop.x + offsets[idx].x;
      const ty = drop.y + offsets[idx].y;
      const delay = idx * 0.14;
      this.pods.push({
        id: `pod-${this.seq++}`,
        kind: 'trooper',
        x: tx,
        y: ty,
        progress: 0,
        durationSec: cfg.squad.dropDurationSec + delay,
        colorHex: '#22C55E',
      });
      return {
        id: `tr-${idx + 1}`,
        callsign,
        x: tx,
        y: ty,
        angle: 0,
        hp: cfg.squad.maxHp,
        maxHp: cfg.squad.maxHp,
        ammo: cfg.squad.maxAmmo,
        maxAmmo: cfg.squad.maxAmmo,
        state: 'dropping',
        dropTimerSec: cfg.squad.dropDurationSec + delay,
        fireCooldownSec: 0.25,
        damageFlashTimer: 0,
        buffTimerSec: 0,
        targetPos: null,
        targetObjectiveId: null,
        alive: true,
        downedAtSec: 0,
        reinforceRequested: false,
      };
    });

    // Spawn enemy patrol groups across landmass
    this.map.patrolRoutes.forEach((route, gIdx) => {
      const size =
        cfg.enemies.patrolSizeMin +
        Math.floor(this.rng() * (cfg.enemies.patrolSizeMax - cfg.enemies.patrolSizeMin + 1));
      const base = route[0] ?? this.map.center;
      for (let i = 0; i < size; i++) {
        const ang = (i / Math.max(1, size)) * Math.PI * 2;
        this.enemies.push({
          id: `en-${this.seq++}`,
          groupId: `grp-${gIdx}`,
          x: base.x + Math.cos(ang) * 18,
          y: base.y + Math.sin(ang) * 18,
          angle: ang,
          hp: cfg.enemies.hp,
          maxHp: cfg.enemies.hp,
          state: 'patrol',
          fireCooldownSec: randomBetween(this.rng, 0.2, 0.65),
          damageFlashTimer: 0,
          patrolWaypoints: route,
          waypointIndex: 1 % route.length,
          isBreachWave: false,
        });
      }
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

  public detachCanvas() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.canvas = null;
    this.ctx = null;
  }

  private startLoop() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const frame = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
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
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderHellCommandCanvas(this.ctx, rect.width, rect.height, this);
  }

  public getPhase(): HellCommandPhase {
    return this.phase;
  }

  public getEnergy(): number {
    return this.energy;
  }

  public getElapsedSec(): number {
    return this.elapsedSec;
  }

  public getBreachAlertText(): string | null {
    return this.breachAlertText;
  }

  /**
   * Player clicks APPROVE ✓ on a request in the right-side approval queue.
   */
  public approveRequest(requestId: string): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const idx = this.requests.findIndex((r) => r.id === requestId);
    if (idx === -1) return false;
    const req = this.requests[idx];
    const sup = HELL_COMMAND_CONFIG.supports[req.type];
    if (this.energy < req.energyCost) return false;
    if (this.cooldowns[req.type] > 0) return false;

    this.energy = Math.max(0, this.energy - req.energyCost);
    this.cooldowns[req.type] = sup.cooldownSec;
    this.requests.splice(idx, 1);
    this.requestsApproved += 1;

    switch (req.type) {
      case 'orbital-strike':
        this.launchOrbitalStrike(req.targetX, req.targetY);
        break;
      case 'resupply-drop':
        this.launchResupplyDrop(req.targetX, req.targetY);
        break;
      case 'reinforce-pod':
        this.launchReinforcePod(req.requesterId, req.targetX, req.targetY);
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

  /**
   * Player clicks REJECT ✕ on a request in the right-side approval queue.
   */
  public rejectRequest(requestId: string): boolean {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return false;
    const idx = this.requests.findIndex((r) => r.id === requestId);
    if (idx === -1) return false;
    const req = this.requests[idx];
    this.requests.splice(idx, 1);
    this.requestsRejected += 1;

    if (req.type === 'move-auth' && req.targetObjectiveId) {
      const obj = this.map.objectives.find((o) => o.id === req.targetObjectiveId);
      if (obj) {
        obj.holdDelaySec = HELL_COMMAND_CONFIG.squad.cautionDelaySec;
        obj.moveAuthorized = true; // Squad holds cautiously briefly then advances on its own
      }
    }
    if (req.type === 'extraction-shuttle') {
      // Allow re-requesting extraction shortly so player isn't soft-locked
      this.map.extractionZone.shuttleRequested = false;
      this.cooldowns['extraction-shuttle'] = 4;
    }
    if (req.type === 'reinforce-pod') {
      const tr = this.troopers.find((t) => t.id === req.requesterId);
      if (tr) tr.reinforceRequested = false;
    }

    this.pushPopup('DENIED', req.targetX, req.targetY - 14, '#F43F5E');
    this.lastEventText = `Denied ${req.title} (${req.requesterCallsign})`;
    if (!this.muted) soundEngine.playMiss();
    this.emitSnapshot(true);
    return true;
  }

  private launchOrbitalStrike(x: number, y: number) {
    const cfg = HELL_COMMAND_CONFIG.orbitalStrike;
    this.strikes.push({
      id: `os-${this.seq++}`,
      x,
      y,
      radiusPx: cfg.blastRadiusPx,
      remainingSec: cfg.impactDelaySec,
      totalSec: cfg.impactDelaySec,
      detonated: false,
      scorchTimerSec: cfg.scorchDurationSec,
    });
    this.pushPopup('STRIKE INBOUND', x, y - 16, '#F43F5E');
    this.lastEventText = 'Orbital strike authorized — danger close!';
  }

  private launchResupplyDrop(x: number, y: number) {
    this.pods.push({
      id: `pod-${this.seq++}`,
      kind: 'resupply',
      x,
      y,
      progress: 0,
      durationSec: 1.2,
      colorHex: '#22C55E',
    });
    this.pushPopup('RESUPPLY INBOUND', x, y - 16, '#22C55E');
    this.lastEventText = 'Resupply pod dropping onto squad';
  }

  private launchReinforcePod(trooperId: string, x: number, y: number) {
    if (this.reinforcementsRemaining <= 0) return;
    this.reinforcementsRemaining -= 1;
    const anchor = this.clampToLand(x, y);
    this.pods.push({
      id: `pod-${this.seq++}`,
      kind: 'reinforce',
      x: anchor.x,
      y: anchor.y,
      progress: 0,
      durationSec: 1.35,
      colorHex: '#38BDF8',
      targetTrooperId: trooperId,
    });
    this.pushPopup('REINFORCE POD', anchor.x, anchor.y - 16, '#38BDF8');
    this.lastEventText = 'Replacement trooper inbound from orbit';
  }

  private grantMoveAuthorization(objectiveId?: string) {
    if (objectiveId) {
      const obj = this.map.objectives.find((o) => o.id === objectiveId);
      if (obj) obj.moveAuthorized = true;
    }
    for (const t of this.troopers) {
      if (t.alive) {
        t.buffTimerSec = HELL_COMMAND_CONFIG.squad.moveAuthBuffSec;
      }
    }
    this.lastEventText = 'Push authorized — squad speed boosted';
  }

  private approveExtractionShuttle() {
    if (!this.map.extractionZone.unlocked) return;
    this.map.extractionZone.shuttleApproved = true;
    this.map.extractionZone.countdownSec = this.map.extractionZone.maxCountdownSec;
    this.phase = 'extracting';
    this.pushPopup(
      'SHUTTLE INBOUND',
      this.map.extractionZone.x,
      this.map.extractionZone.y - 24,
      '#FACC15',
    );
    this.lastEventText = 'Extraction shuttle inbound — hold the yellow zone!';
  }

  /** Helper used by tests or debug checks to queue a request deterministically. */
  public enqueueRequest(
    type: CommanderRequestType,
    requester: SquadTrooper,
    targetX: number,
    targetY: number,
    detail: string,
    extra?: { targetObjectiveId?: string; urgent?: boolean },
  ): CommanderRequest | null {
    const cfg = HELL_COMMAND_CONFIG;
    if (this.requests.length >= cfg.commander.maxQueueSize) return null;
    if (this.cooldowns[type] > 0) return null;
    // Prevent duplicate active requests of same type (except reinforce for distinct fallen troopers)
    const exists = this.requests.some(
      (r) => r.type === type && (type !== 'reinforce-pod' || r.requesterId === requester.id),
    );
    if (exists) return null;

    const sup = cfg.supports[type];
    const friendlyFireRisk =
      type === 'orbital-strike' &&
      this.troopers.some(
        (t) =>
          t.alive && Math.hypot(t.x - targetX, t.y - targetY) <= cfg.orbitalStrike.blastRadiusPx,
      );

    const req: CommanderRequest = {
      id: `req-${this.seq++}`,
      type,
      requesterId: requester.id,
      requesterCallsign: requester.callsign,
      title: sup.label,
      detail,
      targetX,
      targetY,
      targetObjectiveId: extra?.targetObjectiveId,
      energyCost: sup.energyCost,
      remainingSec: sup.decaySec,
      maxDurationSec: sup.decaySec,
      createdAtSec: this.elapsedSec,
      friendlyFireRisk,
      urgent: Boolean(extra?.urgent || type === 'orbital-strike' || type === 'extraction-shuttle'),
    };
    this.requests.push(req);
    return req;
  }

  public triggerBreachAt(x: number, y: number, reason = 'BREACH DETECTED!') {
    const cfg = HELL_COMMAND_CONFIG.enemies;
    if (this.breachCooldownSec > 0) return false;
    this.breachCooldownSec = cfg.breachCooldownSec;
    this.breachesTriggered += 1;
    this.breachAlertText = reason;
    this.breachAlertRemainingSec = cfg.breachAlertDurationSec;

    this.flares.push({
      id: `fl-${this.seq++}`,
      x,
      y,
      ageSec: 0,
      durationSec: cfg.breachAlertDurationSec,
      label: 'BREACH',
    });

    // Spawn reinforcement wave near the flare
    const spawnSlots = Math.min(cfg.breachWaveSize, Math.max(0, cfg.maxActiveEnemies - this.enemies.length));
    for (let i = 0; i < spawnSlots; i++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = randomBetween(this.rng, 18, 46);
      const pt = this.clampToLand(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist);
      this.enemies.push({
        id: `en-${this.seq++}`,
        groupId: `breach-${this.breachesTriggered}`,
        x: pt.x,
        y: pt.y,
        angle: ang,
        hp: cfg.hp,
        maxHp: cfg.hp,
        state: 'alert',
        fireCooldownSec: randomBetween(this.rng, 0.25, 0.65),
        damageFlashTimer: 0,
        patrolWaypoints: [pt],
        waypointIndex: 0,
        isBreachWave: true,
      });
    }

    // Alert nearby patrols too
    for (const e of this.enemies) {
      if (Math.hypot(e.x - x, e.y - y) <= 280) {
        e.state = 'alert';
      }
    }

    // Squad dynamically asks for Orbital Strike during active breach
    const alive = this.troopers.filter((t) => t.alive);
    if (alive.length > 0) {
      const nearest = [...alive].sort(
        (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y),
      )[0];
      this.enqueueRequest(
        'orbital-strike',
        nearest,
        x,
        y,
        `Hostile breach near ${nearest.callsign} — danger close!`,
        { urgent: true },
      );
    }

    this.lastEventText = `${reason} Hostile wave inbound`;
    if (!this.muted) soundEngine.playMiss();
    return true;
  }

  public step(rawDt: number) {
    if (this.phase === 'paused' || this.phase === 'victory' || this.phase === 'defeat') return;
    const dt = Math.max(0.001, Math.min(0.1, rawDt));
    const cfg = HELL_COMMAND_CONFIG;

    this.elapsedSec += dt;
    this.snapshotTimerSec += dt;

    // Regenerate Ship Energy
    this.energy = Math.min(cfg.commander.maxEnergy, this.energy + cfg.commander.energyRegenPerSec * dt);

    // Tick cooldowns & breach alert banner
    for (const key of Object.keys(this.cooldowns) as CommanderRequestType[]) {
      if (this.cooldowns[key] > 0) {
        this.cooldowns[key] = Math.max(0, this.cooldowns[key] - dt);
      }
    }
    if (this.breachCooldownSec > 0) this.breachCooldownSec = Math.max(0, this.breachCooldownSec - dt);
    if (this.breachAlertRemainingSec > 0) {
      this.breachAlertRemainingSec = Math.max(0, this.breachAlertRemainingSec - dt);
      if (this.breachAlertRemainingSec === 0) this.breachAlertText = null;
    }

    // Decay incoming commander requests
    for (let i = this.requests.length - 1; i >= 0; i--) {
      const r = this.requests[i];
      if (r.type === 'extraction-shuttle') continue;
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

    // Update orbital drop pods
    this.updatePods(dt);

    // Update orbital strikes (blast + real friendly fire risk)
    this.updateStrikes(dt);

    // Update VFX (flares, tracers, popups)
    this.updateVfx(dt);

    // Transition from dropping -> playing once all initial troopers touch down
    if (this.phase === 'dropping') {
      const stillDropping = this.troopers.some((t) => t.state === 'dropping');
      if (!stillDropping) {
        this.phase = 'playing';
        this.lastEventText = 'Boots on ground — securing objectives';
      }
    }

    // Update autonomous squad AI, enemy patrol/breach AI, objectives, and extraction
    this.updateTroopers(dt);
    this.updateEnemies(dt);
    this.updateObjectivesAndExtraction(dt);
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
        for (const t of this.troopers) {
          if (!t.alive) continue;
          t.hp = Math.min(t.maxHp, t.hp + cfg.resupplyHealAmount);
          t.ammo = Math.min(t.maxAmmo, t.ammo + cfg.resupplyAmmoAmount);
        }
        this.pushPopup('+HP +AMMO', pod.x, pod.y - 12, '#22C55E');
        this.lastEventText = 'Squad resupplied';
      } else if (pod.kind === 'reinforce' && pod.targetTrooperId) {
        const fallen = this.troopers.find((t) => t.id === pod.targetTrooperId && !t.alive);
        if (fallen) {
          fallen.alive = true;
          fallen.hp = fallen.maxHp;
          fallen.ammo = fallen.maxAmmo;
          fallen.x = pod.x;
          fallen.y = pod.y;
          fallen.state = 'moving';
          fallen.reinforceRequested = false;
          fallen.damageFlashTimer = 0.6;
          this.pushPopup(`${fallen.callsign} BACK`, pod.x, pod.y - 12, '#38BDF8');
          this.lastEventText = `${fallen.callsign} reinforced on the ground`;
        }
      }
      this.pods.splice(i, 1);
    }
  }

  private updateStrikes(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.orbitalStrike;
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
              e.hp -= cfg.enemyDamage;
              e.damageFlashTimer = 1;
              if (e.hp <= 0) {
                this.enemies.splice(ei, 1);
                this.enemiesEliminated += 1;
                kills += 1;
              }
            }
          }
          // Friendly fire risk if squad stayed inside blast radius!
          let ffHits = 0;
          for (const t of this.troopers) {
            if (!t.alive) continue;
            if (Math.hypot(t.x - s.x, t.y - s.y) <= s.radiusPx) {
              this.damageTrooper(t, cfg.friendlyDamage, 'DANGER CLOSE!');
              ffHits += 1;
            }
          }
          this.pushPopup(
            ffHits > 0 ? `BLAST! -${kills} / FF` : `IMPACT! -${kills}`,
            s.x,
            s.y - 14,
            ffHits > 0 ? '#F97316' : '#FACC15',
          );
          if (!this.muted) soundEngine.playExplosion();
        }
      } else {
        s.scorchTimerSec -= dt;
        if (s.scorchTimerSec <= 0) {
          this.strikes.splice(i, 1);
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
    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].ageSec += dt;
      if (this.popups[i].ageSec >= this.popups[i].durationSec) this.popups.splice(i, 1);
    }
  }

  private getCurrentActiveObjective(): ObjectiveZone | null {
    return this.map.objectives.find((o) => !o.completed) ?? null;
  }

  private updateTroopers(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.squad;
    const activeObj = this.getCurrentActiveObjective();
    const ext = this.map.extractionZone;

    for (let idx = 0; idx < this.troopers.length; idx++) {
      const t = this.troopers[idx];
      if (!t.alive) continue;

      if (t.damageFlashTimer > 0) t.damageFlashTimer = Math.max(0, t.damageFlashTimer - dt * 3);
      if (t.fireCooldownSec > 0) t.fireCooldownSec = Math.max(0, t.fireCooldownSec - dt);
      if (t.buffTimerSec > 0) t.buffTimerSec = Math.max(0, t.buffTimerSec - dt);

      if (t.state === 'dropping') {
        t.dropTimerSec -= dt;
        if (t.dropTimerSec <= 0) {
          t.state = 'moving';
        }
        continue;
      }

      // Compute squad formation offset so all 4 dots stay readable and crisp
      const formOff = {
        x: idx % 2 === 0 ? -16 : 16,
        y: idx < 2 ? -12 : 12,
      };

      if (activeObj) {
        t.targetObjectiveId = activeObj.id;
        t.targetPos = { x: activeObj.x + formOff.x, y: activeObj.y + formOff.y };
      } else {
        t.targetObjectiveId = null;
        t.targetPos = { x: ext.x + formOff.x, y: ext.y + formOff.y };
      }

      // Auto-evade pending orbital strike blast if danger-close
      let evadeStrike: OrbitalStrikeEvent | null = null;
      for (const s of this.strikes) {
        if (!s.detonated && Math.hypot(t.x - s.x, t.y - s.y) < s.radiusPx + 18) {
          evadeStrike = s;
          break;
        }
      }

      // Engage nearest visible enemy
      let nearestEnemy: EnemyUnit | null = null;
      let nearestDist: number = cfg.attackRangePx;
      for (const e of this.enemies) {
        const d = Math.hypot(e.x - t.x, e.y - t.y);
        if (d < nearestDist) {
          nearestDist = d;
          nearestEnemy = e;
        }
      }

      if (nearestEnemy && t.ammo > 0 && t.fireCooldownSec <= 0) {
        t.fireCooldownSec = cfg.fireRateSec;
        t.ammo = Math.max(0, t.ammo - cfg.ammoPerShot);
        t.angle = Math.atan2(nearestEnemy.y - t.y, nearestEnemy.x - t.x);
        this.tracers.push({
          x1: t.x,
          y1: t.y,
          x2: nearestEnemy.x,
          y2: nearestEnemy.y,
          colorHex: '#4ADE80',
          ageSec: 0,
          durationSec: 0.14,
        });
        nearestEnemy.hp -= cfg.damage;
        nearestEnemy.damageFlashTimer = 1;
        nearestEnemy.state = 'attacking';
        if (nearestEnemy.hp <= 0) {
          const ei = this.enemies.indexOf(nearestEnemy);
          if (ei !== -1) this.enemies.splice(ei, 1);
          this.enemiesEliminated += 1;
        }
      }

      // Move autonomously unless holding inside objective/extraction zone
      const speed = cfg.speedPxPerSec * (t.buffTimerSec > 0 ? cfg.boostedSpeedMultiplier : 1);
      if (evadeStrike) {
        const ex = t.x - evadeStrike.x;
        const ey = t.y - evadeStrike.y;
        const len = Math.hypot(ex, ey) || 1;
        this.moveEntityOnLand(t, t.x + (ex / len) * speed * 1.15 * dt, t.y + (ey / len) * speed * 1.15 * dt);
        t.state = 'moving';
        continue;
      }

      // Hold cautiously outside objective if awaiting Push Authorization rejection delay
      if (activeObj && activeObj.holdDelaySec > 0) {
        activeObj.holdDelaySec = Math.max(0, activeObj.holdDelaySec - dt);
        t.state = nearestEnemy ? 'fighting' : 'holding';
        continue;
      }

      const goal = t.targetPos;
      const distGoal = Math.hypot(goal.x - t.x, goal.y - t.y);
      const insideObj = activeObj ? this.isInsideObjective(t, activeObj) : false;
      const insideExt = !activeObj && Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx - 6;

      if (insideObj || insideExt) {
        t.state = nearestEnemy ? 'fighting' : activeObj ? 'holding' : 'extracting';
        if (distGoal > 6) {
          this.moveEntityOnLand(
            t,
            t.x + ((goal.x - t.x) / distGoal) * speed * 0.45 * dt,
            t.y + ((goal.y - t.y) / distGoal) * speed * 0.45 * dt,
          );
        }
      } else if (distGoal > 8) {
        let vx = (goal.x - t.x) / distGoal;
        let vy = (goal.y - t.y) / distGoal;
        // Soft separation so the 4 dots don't collapse into 1 pixel
        for (const other of this.troopers) {
          if (other.id === t.id || !other.alive) continue;
          const sx = t.x - other.x;
          const sy = t.y - other.y;
          const sd = Math.hypot(sx, sy);
          if (sd > 0.1 && sd < cfg.separationRadiusPx) {
            const push = (cfg.separationRadiusPx - sd) / cfg.separationRadiusPx;
            vx += (sx / sd) * push * 0.9;
            vy += (sy / sd) * push * 0.9;
          }
        }
        const vLen = Math.hypot(vx, vy) || 1;
        t.angle = Math.atan2(vy, vx);
        this.moveEntityOnLand(t, t.x + (vx / vLen) * speed * dt, t.y + (vy / vLen) * speed * dt);
        t.state = nearestEnemy ? 'fighting' : 'moving';
      }
    }
  }

  private updateEnemies(dt: number) {
    const cfg = HELL_COMMAND_CONFIG.enemies;
    const aliveTroopers = this.troopers.filter((t) => t.alive && t.state !== 'dropping');

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.damageFlashTimer > 0) e.damageFlashTimer = Math.max(0, e.damageFlashTimer - dt * 3);
      if (e.fireCooldownSec > 0) e.fireCooldownSec = Math.max(0, e.fireCooldownSec - dt);

      let target: SquadTrooper | null = null;
      let bestDist = Infinity;
      for (const t of aliveTroopers) {
        const d = Math.hypot(t.x - e.x, t.y - e.y);
        if (d < bestDist) {
          bestDist = d;
          target = t;
        }
      }

      if (target && bestDist <= cfg.detectRadiusPx && e.state === 'patrol') {
        e.state = 'alert';
        this.triggerBreachAt(e.x, e.y, 'BREACH DETECTED!');
      }

      if (target && (e.state === 'alert' || e.state === 'attacking' || e.isBreachWave)) {
        if (bestDist <= cfg.attackRangePx) {
          e.state = 'attacking';
          e.angle = Math.atan2(target.y - e.y, target.x - e.x);
          if (e.fireCooldownSec <= 0) {
            e.fireCooldownSec = cfg.fireRateSec;
            this.tracers.push({
              x1: e.x,
              y1: e.y,
              x2: target.x,
              y2: target.y,
              colorHex: '#FB7185',
              ageSec: 0,
              durationSec: 0.14,
            });
            this.damageTrooper(target, cfg.damage);
          }
        } else {
          let vx = (target.x - e.x) / bestDist;
          let vy = (target.y - e.y) / bestDist;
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
          const vLen = Math.hypot(vx, vy) || 1;
          e.angle = Math.atan2(vy, vx);
          this.moveEntityOnLand(
            e,
            e.x + (vx / vLen) * cfg.chaseSpeedPxPerSec * dt,
            e.y + (vy / vLen) * cfg.chaseSpeedPxPerSec * dt,
          );
        }
        continue;
      }

      // Patrol waypoint loop
      const wp = e.patrolWaypoints[e.waypointIndex];
      if (!wp) continue;
      const dx = wp.x - e.x;
      const dy = wp.y - e.y;
      const d = Math.hypot(dx, dy);
      if (d <= 14) {
        e.waypointIndex = (e.waypointIndex + 1) % e.patrolWaypoints.length;
      } else {
        e.angle = Math.atan2(dy, dx);
        this.moveEntityOnLand(
          e,
          e.x + (dx / d) * cfg.patrolSpeedPxPerSec * dt,
          e.y + (dy / d) * cfg.patrolSpeedPxPerSec * dt,
        );
      }
    }
  }

  private damageTrooper(trooper: SquadTrooper, dmg: number, popupText?: string) {
    if (!trooper.alive) return;
    const mitigated = trooper.buffTimerSec > 0 ? dmg * 0.72 : dmg;
    trooper.hp = Math.max(0, trooper.hp - mitigated);
    trooper.damageFlashTimer = 1;
    if (popupText) {
      this.pushPopup(popupText, trooper.x, trooper.y - 14, '#F97316');
    }
    if (trooper.hp <= 0) {
      trooper.alive = false;
      trooper.state = 'dead';
      trooper.downedAtSec = this.elapsedSec;
      this.pushPopup(`${trooper.callsign} DOWN`, trooper.x, trooper.y - 14, '#F43F5E');
      this.lastEventText = `${trooper.callsign} eliminated — Reinforce Pod available!`;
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
          Math.abs(e.x - obj.x) <= obj.width * 0.55 && Math.abs(e.y - obj.y) <= obj.height * 0.55,
      );
      obj.contested = insideCount > 0 && enemyInside;

      if (insideCount > 0) {
        const rate = (1 / cfg.objectiveCaptureSec) * (obj.contested ? 0.45 : 1 + (insideCount - 1) * 0.1);
        obj.progress = Math.min(1, obj.progress + rate * dt);
        if (obj.progress >= 1) {
          obj.completed = true;
          this.pushPopup(`${obj.label} SECURED`, obj.x, obj.y - 26, '#38BDF8');
          this.lastEventText = `${obj.label} secured!`;
          if (!this.muted) soundEngine.playLiberation();
        }
      }
    }

    const allDone = this.map.objectives.every((o) => o.completed);
    const ext = this.map.extractionZone;
    if (allDone && !ext.unlocked) {
      ext.unlocked = true;
      this.pushPopup('EXTRACTION UNLOCKED', ext.x, ext.y - 36, '#FACC15');
      this.lastEventText = 'All objectives complete — proceed to yellow Extraction Zone!';
    }

    if (ext.unlocked) {
      const anyInsideExt = alive.some((t) => Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx + 10);
      if (anyInsideExt && !ext.shuttleRequested && !ext.shuttleApproved) {
        const lead = alive[0];
        if (lead) {
          ext.shuttleRequested = true;
          this.enqueueRequest(
            'extraction-shuttle',
            lead,
            ext.x,
            ext.y,
            'Squad at yellow zone — clear extraction shuttle!',
            { urgent: true },
          );
          this.lastEventText = 'Squad requesting Extraction Shuttle approval!';
        }
      }

      if (ext.shuttleApproved) {
        ext.countdownSec = Math.max(0, ext.countdownSec - dt);
        if (ext.countdownSec <= 0) {
          const survivors = alive.filter((t) => Math.hypot(t.x - ext.x, t.y - ext.y) <= ext.radiusPx + 24);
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

    // 1. Low HP or Low Ammo -> Resupply Drop
    const needy = alive.find(
      (t) =>
        t.hp / t.maxHp <= cfg.squad.lowHpRatio || t.ammo / t.maxAmmo <= cfg.squad.lowAmmoRatio,
    );
    if (needy && this.cooldowns['resupply-drop'] <= 0) {
      const reason =
        needy.hp / needy.maxHp <= cfg.squad.lowHpRatio
          ? `Med-Drop needed (${Math.round(needy.hp)} HP)`
          : `Low ammo (${Math.round(needy.ammo)}%)`;
      this.enqueueRequest('resupply-drop', needy, needy.x, needy.y, reason);
    }

    // 2. Fallen squad member -> Reinforce Pod
    if (this.reinforcementsRemaining > 0 && this.cooldowns['reinforce-pod'] <= 0) {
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
    if (activeObj && !activeObj.authRequested && !activeObj.moveAuthorized && this.cooldowns['move-auth'] <= 0) {
      const lead = alive[0];
      const distToObj = Math.hypot(lead.x - activeObj.x, lead.y - activeObj.y);
      const guards = this.enemies.filter(
        (e) => Math.hypot(e.x - activeObj.x, e.y - activeObj.y) <= 185,
      ).length;
      if (distToObj <= 240 && distToObj >= 95 && guards >= 2) {
        activeObj.authRequested = true;
        this.enqueueRequest(
          'move-auth',
          lead,
          activeObj.x,
          activeObj.y,
          `${guards} hostiles guarding ${activeObj.label} — push now?`,
          { targetObjectiveId: activeObj.id },
        );
      }
    }
  }

  private checkWinLoss() {
    if (this.phase === 'victory' || this.phase === 'defeat') return;
    const aliveCount = this.troopers.filter((t) => t.alive).length;
    const pendingReinforcePods = this.pods.some((p) => p.kind === 'reinforce');
    const canStillReinforce = this.reinforcementsRemaining > 0 && this.troopers.some((t) => !t.alive);

    if (aliveCount === 0 && !pendingReinforcePods) {
      if (!canStillReinforce || this.energy < HELL_COMMAND_CONFIG.supports['reinforce-pod'].energyCost) {
        this.finishMatch('defeat', 'All squad units eliminated.');
        return;
      }
    }

    if (this.elapsedSec >= HELL_COMMAND_CONFIG.mission.durationSec) {
      this.finishMatch('defeat', 'Mission timer expired before extraction.');
    }
  }

  private finishMatch(result: 'victory' | 'defeat', reason: string) {
    this.phase = result;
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
      requestsApproved: this.requestsApproved,
      requestsRejected: this.requestsRejected,
      breachesTriggered: this.breachesTriggered,
    };
    if (!this.muted) {
      if (result === 'victory') soundEngine.playVictory();
      else soundEngine.playDefeat();
    }
    this.emitSnapshot(true);
  }

  private isInsideObjective(pt: Point, obj: ObjectiveZone): boolean {
    return (
      Math.abs(pt.x - obj.x) <= obj.width * 0.52 && Math.abs(pt.y - obj.y) <= obj.height * 0.54
    );
  }

  private moveEntityOnLand(entity: { x: number; y: number }, nx: number, ny: number) {
    if (pointInPolygon({ x: nx, y: ny }, this.map.landmass)) {
      entity.x = nx;
      entity.y = ny;
    } else if (pointInPolygon({ x: nx, y: entity.y }, this.map.landmass)) {
      entity.x = nx;
    } else if (pointInPolygon({ x: entity.x, y: ny }, this.map.landmass)) {
      entity.y = ny;
    }
  }

  private clampToLand(x: number, y: number): Point {
    if (pointInPolygon({ x, y }, this.map.landmass)) return { x, y };
    for (let t = 0.1; t <= 1; t += 0.1) {
      const cx = x + (this.map.center.x - x) * t;
      const cy = y + (this.map.center.y - y) * t;
      if (pointInPolygon({ x: cx, y: cy }, this.map.landmass)) return { x: cx, y: cy };
    }
    return { x: this.map.center.x, y: this.map.center.y };
  }

  private pushPopup(text: string, x: number, y: number, colorHex: string) {
    this.popups.push({ text, x, y, colorHex, ageSec: 0, durationSec: 1.5 });
    if (this.popups.length > 18) this.popups.shift();
  }

  private buildSnapshot(): HellCommandSnapshot {
    const ext = this.map.extractionZone;
    return {
      seed: this.map.seed,
      phase: this.phase,
      elapsedSec: Math.round(this.elapsedSec * 10) / 10,
      remainingSec: Math.max(0, Math.ceil(HELL_COMMAND_CONFIG.mission.durationSec - this.elapsedSec)),
      energy: Math.floor(this.energy),
      maxEnergy: HELL_COMMAND_CONFIG.commander.maxEnergy,
      energyRegenPerSec: HELL_COMMAND_CONFIG.commander.energyRegenPerSec,
      objectivesCompleted: this.map.objectives.filter((o) => o.completed).length,
      totalObjectives: this.map.objectives.length,
      objectives: this.map.objectives.map((o) => ({
        id: o.id,
        label: o.label,
        progress: Math.round(o.progress * 100) / 100,
        completed: o.completed,
      })),
      extractionUnlocked: ext.unlocked,
      extractionApproved: ext.shuttleApproved,
      extractionCountdownSec: Math.ceil(ext.countdownSec),
      reinforcementsRemaining: this.reinforcementsRemaining,
      maxReinforcements: HELL_COMMAND_CONFIG.mission.maxReinforcements,
      aliveCount: this.troopers.filter((t) => t.alive).length,
      troopers: this.troopers.map((t) => ({
        id: t.id,
        callsign: t.callsign,
        hp: Math.round(t.hp),
        maxHp: t.maxHp,
        ammo: Math.round(t.ammo),
        maxAmmo: t.maxAmmo,
        state: t.state,
        alive: t.alive,
      })),
      enemyCount: this.enemies.length,
      enemiesEliminated: this.enemiesEliminated,
      breachAlertText: this.breachAlertText,
      breachAlertRemainingSec: Math.round(this.breachAlertRemainingSec * 10) / 10,
      requests: this.requests.map((r) => ({ ...r })),
      cooldowns: {
        'orbital-strike': Math.round(this.cooldowns['orbital-strike'] * 10) / 10,
        'resupply-drop': Math.round(this.cooldowns['resupply-drop'] * 10) / 10,
        'reinforce-pod': Math.round(this.cooldowns['reinforce-pod'] * 10) / 10,
        'move-auth': Math.round(this.cooldowns['move-auth'] * 10) / 10,
        'extraction-shuttle': Math.round(this.cooldowns['extraction-shuttle'] * 10) / 10,
      },
      requestsApproved: this.requestsApproved,
      requestsRejected: this.requestsRejected,
      muted: this.muted,
      lastEventText: this.lastEventText,
      summary: this.summary,
    };
  }
}
