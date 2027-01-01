export type CommanderRequestType =
  | 'orbital-strike'
  | 'resupply-drop'
  | 'reinforce-pod'
  | 'move-auth'
  | 'extraction-shuttle';

export interface ICommanderSupportConfig {
  type: CommanderRequestType;
  label: string;
  shortLabel: string;
  energyCost: number;
  cooldownSec: number;
  decaySec: number;
  accentHex: string;
  approveLabel: string;
  rejectLabel: string;
}

/**
 * Single-source-of-truth config for HELL COMMAND (Orbital Ship Commander Event Mode).
 */
export const HELL_COMMAND_CONFIG = {
  world: {
    width: 1400,
    height: 900,
    landmassRadiusMin: 340,
    landmassRadiusMax: 390,
    edgePaddingPx: 68,
    contourRatio: 0.66,
  },
  mission: {
    durationSec: 360,
    minObjectives: 3,
    maxObjectives: 5,
    objectiveRectWidth: 96,
    objectiveRectHeight: 62,
    objectiveCaptureSec: 10,
    objectiveMinSpacingPx: 195,
    dropZoneRadiusPx: 46,
    extractionRadiusPx: 58,
    extractionMinDistFromDropPx: 290,
    extractionCountdownSec: 12,
    maxReinforcements: 3,
  },
  commander: {
    startingEnergy: 120,
    maxEnergy: 200,
    energyRegenPerSec: 7.5,
    maxQueueSize: 5,
  },
  squad: {
    callsigns: ['V1', 'V2', 'V3', 'V4'] as const,
    maxHp: 120,
    maxAmmo: 100,
    ammoPerShot: 3,
    speedPxPerSec: 78,
    boostedSpeedMultiplier: 1.32,
    attackRangePx: 150,
    fireRateSec: 0.45,
    damage: 24,
    dropDurationSec: 1.35,
    lowHpRatio: 0.5,
    lowAmmoRatio: 0.28,
    resupplyCooldownSec: 10,
    resupplyHealAmount: 58,
    resupplyAmmoAmount: 75,
    moveAuthBuffSec: 9,
    cautionDelaySec: 4.0,
    strikeSafeDistPx: 105,
    separationRadiusPx: 24,
  },
  enemies: {
    initialPatrolGroups: 4,
    patrolSizeMin: 2,
    patrolSizeMax: 4,
    hp: 58,
    patrolSpeedPxPerSec: 36,
    chaseSpeedPxPerSec: 64,
    detectRadiusPx: 158,
    attackRangePx: 112,
    fireRateSec: 0.78,
    damage: 11,
    breachWaveSize: 4,
    breachCooldownSec: 14,
    breachAlertDurationSec: 5.5,
    maxActiveEnemies: 26,
    separationRadiusPx: 18,
  },
  orbitalStrike: {
    impactDelaySec: 1.6,
    blastRadiusPx: 108,
    enemyDamage: 150,
    friendlyDamage: 46,
    scorchDurationSec: 6,
  },
  supports: {
    'orbital-strike': {
      type: 'orbital-strike',
      label: 'Orbital Strike',
      shortLabel: 'Strike',
      energyCost: 55,
      cooldownSec: 10,
      decaySec: 18,
      accentHex: '#F43F5E',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    },
    'resupply-drop': {
      type: 'resupply-drop',
      label: 'Resupply Drop',
      shortLabel: 'Resupply',
      energyCost: 40,
      cooldownSec: 12,
      decaySec: 20,
      accentHex: '#22C55E',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    },
    'reinforce-pod': {
      type: 'reinforce-pod',
      label: 'Reinforce Pod',
      shortLabel: 'Reinforce',
      energyCost: 65,
      cooldownSec: 15,
      decaySec: 26,
      accentHex: '#38BDF8',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    },
    'move-auth': {
      type: 'move-auth',
      label: 'Push Authorization',
      shortLabel: 'Push Auth',
      energyCost: 0,
      cooldownSec: 6,
      decaySec: 16,
      accentHex: '#FACC15',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    },
    'extraction-shuttle': {
      type: 'extraction-shuttle',
      label: 'Extraction Shuttle',
      shortLabel: 'Extract',
      energyCost: 0,
      cooldownSec: 0,
      decaySec: 999,
      accentHex: '#FACC15',
      approveLabel: 'Approve',
      rejectLabel: 'Reject',
    },
  } satisfies Record<CommanderRequestType, ICommanderSupportConfig>,
} as const;
