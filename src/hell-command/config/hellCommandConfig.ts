export type EnemyKind = 'raider' | 'brute' | 'marksman' | 'artillery';

export interface IEnemyArchetypeConfig {
  kind: EnemyKind;
  label: string;
  hp: number;
  speedPatrol: number;
  speedChase: number;
  detectRadiusPx: number;
  attackRangePx: number;
  fireRateSec: number;
  damage: number;
  radiusPx: number;
  colorHex: string;
  spawnWeight: number;
}

/**
 * Single-source-of-truth config for the upgraded HELL COMMAND event mode.
 * Deliberately slower pacing, sectioned enemy spawns, enemy artillery, and
 * a STRICTLY LIMITED Mission Budget with ZERO passive income.
 */
export const HELL_COMMAND_CONFIG = {
  world: {
    width: 1400,
    height: 900,
    landmassRadiusMin: 350,
    landmassRadiusMax: 396,
    contourRatio: 0.66,
    sectionCols: 3,
    sectionRows: 2,
  },
  mission: {
    durationSec: 600,
    minObjectives: 3,
    maxObjectives: 5,
    objectiveRectWidth: 102,
    objectiveRectHeight: 66,
    objectiveCaptureSec: 28,
    objectiveMinSpacingPx: 195,
    dropZoneRadiusPx: 48,
    extractionRadiusPx: 60,
    extractionMinDistFromDropPx: 300,
    extractionCountdownSec: 15,
    maxReinforcements: 10,
  },
  budget: {
    startingCredits: 500,
    passiveIncomePerSec: 0, // Strictly zero passive regeneration
    maxQueueSize: 5,
  },
  squad: {
    maxHp: 135,
    baseSpeedPxPerSec: 48,
    boostedSpeedMultiplier: 1.26,
    dodgeSpeedMultiplier: 1.42,
    dropDurationSec: 1.45,
    lowHpRatio: 0.56,
    lowAmmoRatio: 0.3,
    seekPodHpRatio: 0.72,
    seekPodAmmoRatio: 0.5,
    seekPodMaxDistPx: 420,
    supplyPodCharges: 3,
    resupplyHealAmount: 72,
    resupplyAmmoRatio: 0.85,
    moveAuthBuffSec: 10,
    cautionDelaySec: 4.5,
    separationRadiusPx: 26,
    artilleryDodgeBufferPx: 22,
  },
  enemies: {
    patrolGroupsPerSection: 1,
    patrolSizeMin: 2,
    patrolSizeMax: 3,
    artilleryCountMin: 2,
    artilleryCountMax: 3,
    breachWaveSize: 4,
    breachCooldownSec: 17,
    breachAlertDurationSec: 6.5,
    maxActiveEnemies: 110, // 60fps safety cap — idle distant patrols recycle closer when full
    separationRadiusPx: 20,
    archetypes: {
      raider: {
        kind: 'raider',
        label: 'Raider',
        hp: 58,
        speedPatrol: 21,
        speedChase: 39,
        detectRadiusPx: 165,
        attackRangePx: 122,
        fireRateSec: 0.92,
        damage: 9,
        radiusPx: 7.5,
        colorHex: '#F43F5E',
        spawnWeight: 55,
      },
      brute: {
        kind: 'brute',
        label: 'Heavy Brute',
        hp: 155,
        speedPatrol: 15,
        speedChase: 27,
        detectRadiusPx: 150,
        attackRangePx: 98,
        fireRateSec: 1.35,
        damage: 16,
        radiusPx: 10.5,
        colorHex: '#E11D48',
        spawnWeight: 22,
      },
      marksman: {
        kind: 'marksman',
        label: 'Marksman',
        hp: 46,
        speedPatrol: 18,
        speedChase: 32,
        detectRadiusPx: 235,
        attackRangePx: 215,
        fireRateSec: 1.95,
        damage: 17,
        radiusPx: 7.5,
        colorHex: '#FB7185',
        spawnWeight: 23,
      },
      artillery: {
        kind: 'artillery',
        label: 'Mortar Battery',
        hp: 130,
        speedPatrol: 0,
        speedChase: 0,
        detectRadiusPx: 540,
        attackRangePx: 590,
        fireRateSec: 9.2,
        damage: 42,
        radiusPx: 12.5,
        colorHex: '#F97316',
        spawnWeight: 0, // Spawned explicitly in distant sections
      },
    } satisfies Record<EnemyKind, IEnemyArchetypeConfig>,
  },
  director: {
    startingThreatLevel: 1.0,
    threatPerMinute: 0.72,
    threatPerObjective: 0.85,
    maxThreatLevel: 12.0,
    baseWaveIntervalSec: 11.0,
    minWaveIntervalSec: 3.1,
    baseWaveSize: 3,
    waveSizePerThreat: 1.15,
    baseBreachCooldownSec: 17,
    minBreachCooldownSec: 4.5,
    maxSimultaneousBreachesBase: 1,
    maxSimultaneousBreachesMax: 3,
    maxArtilleryNests: 6,
    artillerySpawnIntervalSec: 36,
    recycleDistancePx: 520,
    extractionOverdrive: {
      spawnMultiplier: 2.75,
      waveIntervalSec: 3.2,
      perimeterBreachIntervalSec: 4.6,
      perimeterBreachRingRadiusPx: 155,
      artilleryFireRateMultiplier: 2.15,
      shellsPerSalvo: 2,
      threatBoost: 2.5,
    },
  },
  artillery: {
    flightSec: 2.85,
    blastRadiusPx: 74,
    scatterPx: 28,
    minSquadRangePx: 120,
    scorchDurationSec: 7,
  },
  orbitalStrike: {
    impactDelaySec: 1.5,
    blastRadiusPx: 104,
    enemyDamage: 210,
    friendlyDamage: 48,
    scorchDurationSec: 6.5,
  },
} as const;
