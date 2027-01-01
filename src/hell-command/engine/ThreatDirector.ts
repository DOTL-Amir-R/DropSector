import { HELL_COMMAND_CONFIG, type EnemyKind } from '../config/hellCommandConfig';

export interface ThreatDirectorContext {
  phase: 'dropping' | 'playing' | 'extracting' | 'victory' | 'defeat' | 'paused';
  activeEnemyCount: number;
  activeArtilleryCount: number;
  extractionCenter: { x: number; y: number };
  spawnWave: (count: number, focusPoint?: { x: number; y: number }) => void;
  spawnArtilleryNest: () => boolean;
  triggerPerimeterBreach: (x: number, y: number, reason: string) => boolean;
  recycleDistantPatrols: (targetCount: number) => void;
}

/**
 * Config-driven Infinite Escalating Enemy Director for HELL COMMAND.
 * Ramps up threatLevel with elapsed time & completed objectives, spawns endless
 * escalating waves + extra mortar nests up to the 60fps safety cap, and triggers
 * EXTRACTION OVERDRIVE (multi-breaches + 2.75× spawns + mortar barrage).
 */
export class ThreatDirector {
  public threatLevel: number = HELL_COMMAND_CONFIG.director.startingThreatLevel;
  public overdriveActive = false;
  public wavesSpawned = 0;

  private waveTimerSec: number = HELL_COMMAND_CONFIG.director.baseWaveIntervalSec;
  private artillerySpawnTimerSec: number = HELL_COMMAND_CONFIG.director.artillerySpawnIntervalSec;
  private perimeterBreachTimerSec = 2.0;

  public reset() {
    const d = HELL_COMMAND_CONFIG.director;
    this.threatLevel = d.startingThreatLevel;
    this.overdriveActive = false;
    this.wavesSpawned = 0;
    this.waveTimerSec = d.baseWaveIntervalSec;
    this.artillerySpawnTimerSec = d.artillerySpawnIntervalSec;
    this.perimeterBreachTimerSec = 2.0;
  }

  public getThreatTier(): number {
    return Math.max(1, Math.floor(this.threatLevel));
  }

  public getMaxSimultaneousBreaches(): number {
    const d = HELL_COMMAND_CONFIG.director;
    if (this.overdriveActive) return d.maxSimultaneousBreachesMax;
    const bonus = Math.floor((this.threatLevel - 1) / 2);
    return Math.min(d.maxSimultaneousBreachesMax, d.maxSimultaneousBreachesBase + bonus);
  }

  public getBreachCooldownSec(): number {
    const d = HELL_COMMAND_CONFIG.director;
    if (this.overdriveActive) return d.minBreachCooldownSec * 0.72;
    const scaled = d.baseBreachCooldownSec - (this.threatLevel - 1) * 1.65;
    return Math.max(d.minBreachCooldownSec, scaled);
  }

  public getBreachWaveSize(): number {
    const base = HELL_COMMAND_CONFIG.enemies.breachWaveSize;
    const mult = this.overdriveActive
      ? HELL_COMMAND_CONFIG.director.extractionOverdrive.spawnMultiplier * 0.75
      : 1 + (this.threatLevel - 1) * 0.25;
    return Math.min(12, Math.max(base, Math.round(base * mult)));
  }

  public getArtilleryFireRateMultiplier(): number {
    const threatBoost = 1 + (this.threatLevel - 1) * 0.14;
    return this.overdriveActive
      ? threatBoost * HELL_COMMAND_CONFIG.director.extractionOverdrive.artilleryFireRateMultiplier
      : threatBoost;
  }

  public getShellsPerArtillerySalvo(): number {
    if (this.overdriveActive) {
      return HELL_COMMAND_CONFIG.director.extractionOverdrive.shellsPerSalvo;
    }
    return this.threatLevel >= 4.5 ? 2 : 1;
  }

  /**
   * Scales enemy archetype ratio upward toward heavy Brutes & Marksmen as threat rises.
   */
  public pickScaledEnemyKind(rng: () => number): EnemyKind {
    const brutesBoost = Math.min(28, (this.threatLevel - 1) * 4.5);
    const marksmanBoost = Math.min(16, (this.threatLevel - 1) * 2.5);
    const raiderW = Math.max(22, HELL_COMMAND_CONFIG.enemies.archetypes.raider.spawnWeight - brutesBoost * 0.65);
    const bruteW = HELL_COMMAND_CONFIG.enemies.archetypes.brute.spawnWeight + brutesBoost;
    const marksmanW = HELL_COMMAND_CONFIG.enemies.archetypes.marksman.spawnWeight + marksmanBoost;
    const total = raiderW + bruteW + marksmanW;
    const roll = rng() * total;
    if (roll < raiderW) return 'raider';
    if (roll < raiderW + bruteW) return 'brute';
    return 'marksman';
  }

  public onObjectiveCompleted() {
    const d = HELL_COMMAND_CONFIG.director;
    this.threatLevel = Math.min(d.maxThreatLevel, this.threatLevel + d.threatPerObjective);
  }

  public enterExtractionOverdrive() {
    if (this.overdriveActive) return;
    const d = HELL_COMMAND_CONFIG.director;
    this.overdriveActive = true;
    this.threatLevel = Math.min(
      d.maxThreatLevel,
      this.threatLevel + d.extractionOverdrive.threatBoost,
    );
    this.waveTimerSec = 0.8;
    this.perimeterBreachTimerSec = 1.0;
  }

  public step(dt: number, ctx: ThreatDirectorContext, rng: () => number) {
    if (ctx.phase !== 'playing' && ctx.phase !== 'extracting') return;
    const d = HELL_COMMAND_CONFIG.director;
    const cap = HELL_COMMAND_CONFIG.enemies.maxActiveEnemies;

    // 1. Continuously escalate threatLevel over time
    const rate = d.threatPerMinute / 60;
    this.threatLevel = Math.min(
      d.maxThreatLevel,
      this.threatLevel + rate * dt * (this.overdriveActive ? 1.8 : 1),
    );

    // 2. Infinite escalating outer-section wave spawning
    this.waveTimerSec -= dt;
    if (this.waveTimerSec <= 0) {
      const interval = this.overdriveActive
        ? d.extractionOverdrive.waveIntervalSec
        : Math.max(d.minWaveIntervalSec, d.baseWaveIntervalSec - (this.threatLevel - 1) * 1.1);
      this.waveTimerSec = interval;

      const baseSize = Math.round(d.baseWaveSize + (this.threatLevel - 1) * d.waveSizePerThreat);
      const count = this.overdriveActive
        ? Math.min(14, Math.round(baseSize * d.extractionOverdrive.spawnMultiplier))
        : Math.min(10, baseSize);

      if (ctx.activeEnemyCount >= cap) {
        ctx.recycleDistantPatrols(Math.min(6, count));
      } else {
        ctx.spawnWave(Math.min(count, cap - ctx.activeEnemyCount));
        this.wavesSpawned += 1;
      }
    }

    // 3. Periodically add new distant Enemy Artillery mortar nests up to max cap
    this.artillerySpawnTimerSec -= dt;
    const desiredArtilleryMax = Math.min(
      d.maxArtilleryNests,
      2 + Math.floor((this.threatLevel - 1) / 1.5),
    );
    if (this.artillerySpawnTimerSec <= 0) {
      const artInterval = this.overdriveActive
        ? d.artillerySpawnIntervalSec * 0.55
        : Math.max(16, d.artillerySpawnIntervalSec - (this.threatLevel - 1) * 2.2);
      this.artillerySpawnTimerSec = artInterval;
      if (ctx.activeArtilleryCount < desiredArtilleryMax) {
        ctx.spawnArtilleryNest();
      }
    }

    // 4. EXTRACTION OVERDRIVE: rapid perimeter multi-breaches encircling the Yellow Zone!
    if (this.overdriveActive) {
      this.perimeterBreachTimerSec -= dt;
      if (this.perimeterBreachTimerSec <= 0) {
        this.perimeterBreachTimerSec = d.extractionOverdrive.perimeterBreachIntervalSec;
        const ringR = d.extractionOverdrive.perimeterBreachRingRadiusPx;
        const ang = rng() * Math.PI * 2;
        const bx = ctx.extractionCenter.x + Math.cos(ang) * ringR;
        const by = ctx.extractionCenter.y + Math.sin(ang) * ringR;
        ctx.triggerPerimeterBreach(bx, by, 'EXTRACTION OVERDRIVE!');
      }
    }
  }
}
