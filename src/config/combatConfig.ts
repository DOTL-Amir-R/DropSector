import { computeAbilityRatioCost, computeStructureCost } from './economyConfig';

export interface AirportPadOffset {
  index: number;
  label: string;
  x: number;
  y: number;
}

export interface StructureCombatConfig {
  cost: number;
  maxHp: number;
  armor: number;
  maxPerChunkPerFaction: number;
  minPlacementClearancePx: number;
  requiresCoastline: boolean;
}

export interface CombatConfig {
  subSector: {
    baseHp: number;
    baseArmor: number;
    aegisBonusHp: number;
    aegisBonusArmor: number;
    hatchDimFloor: number;
  };
  artillery: {
    rawDamage: number;
    armorPiercing: number;
    speedPxPerSec: number;
    arcHeightFactor: number;
    minArcHeightPx: number;
    trailMaxPoints: number;
  };
  repair: {
    cost: number;
    healFraction: number;
    hotkey: string;
  };
  airport: {
    cost: number;
    maxHp: number;
    armor: number;
    /** Max airports a single faction may build inside one 1024x1024 chunk */
    maxPerChunkPerFaction: number;
    minPlacementClearancePx: number;
    botBuildCooldownSec: number;
    botDeployCooldownSec: number;
    layout: {
      baseHalfWidth: number;
      baseHalfHeight: number;
      runwayHalfWidth: number;
      padHalfWidth: number;
      padHalfHeight: number;
      padOffsets: readonly AirportPadOffset[];
    };
  };
  aaTurret: StructureCombatConfig & {
    rangePx: number;
    damage: number;
    armorPiercing: number;
    fireRateSec: number;
  };
  barracks: StructureCombatConfig & {
    maxSquadsPerBarracks: number;
  };
  navalYard: StructureCombatConfig & {
    maxShipsPerYard: number;
  };
  building: {
    defaultMaxHp: number;
    defaultArmor: number;
  };
  airCombat: {
    maxActiveJetsPerFaction: number;
    jetOrbitRadiusPx: number;
    tracerSpeedPxPerSec: number;
    trailMaxPoints: number;
    stealthAlpha: number;
    hitFlashDurationSec: number;
  };
}

export const COMBAT_CONFIG: CombatConfig = {
  subSector: {
    // Tuned so 1 Infantry Squad (20 raw, 0.5 AP, 0.5s rate -> 20.0 effective DPS) takes exactly 10.0s
    baseHp: 200,
    baseArmor: 20,
    aegisBonusHp: 50,
    aegisBonusArmor: 20,
    hatchDimFloor: 0.4,
  },
  artillery: {
    // 145 raw @ 0.5 AP -> 135 vs standard (2-hit breach), 125 vs Aegis-shielded
    rawDamage: 145,
    armorPiercing: 0.5,
    speedPxPerSec: 680,
    arcHeightFactor: 0.24,
    minArcHeightPx: 48,
    trailMaxPoints: 18,
  },
  repair: {
    cost: computeAbilityRatioCost('repair'),
    healFraction: 0.5,
    hotkey: 'H',
  },
  airport: {
    cost: computeStructureCost(),
    maxHp: 180,
    armor: 25,
    maxPerChunkPerFaction: 2,
    minPlacementClearancePx: 26,
    botBuildCooldownSec: 5.5,
    botDeployCooldownSec: 4.0,
    layout: {
      baseHalfWidth: 46,
      baseHalfHeight: 38,
      runwayHalfWidth: 8,
      padHalfWidth: 13,
      padHalfHeight: 12,
      padOffsets: [
        { index: 0, label: 'P1', x: -27, y: -17 },
        { index: 1, label: 'P2', x: 27, y: -17 },
        { index: 2, label: 'P3', x: -27, y: 17 },
        { index: 3, label: 'P4', x: 27, y: 17 },
      ],
    },
  },
  aaTurret: {
    cost: computeStructureCost(),
    maxHp: 140,
    armor: 18,
    maxPerChunkPerFaction: 4,
    minPlacementClearancePx: 22,
    requiresCoastline: false,
    rangePx: 235,
    damage: 30,
    armorPiercing: 0.55,
    fireRateSec: 0.55,
  },
  barracks: {
    cost: computeStructureCost(),
    maxHp: 165,
    armor: 20,
    maxPerChunkPerFaction: 3,
    minPlacementClearancePx: 24,
    requiresCoastline: false,
    maxSquadsPerBarracks: 4,
  },
  navalYard: {
    cost: computeStructureCost(),
    maxHp: 190,
    armor: 22,
    maxPerChunkPerFaction: 2,
    minPlacementClearancePx: 22,
    requiresCoastline: true,
    maxShipsPerYard: 4,
  },
  building: {
    defaultMaxHp: 220,
    defaultArmor: 30,
  },
  airCombat: {
    maxActiveJetsPerFaction: 8,
    jetOrbitRadiusPx: 72,
    tracerSpeedPxPerSec: 980,
    trailMaxPoints: 16,
    stealthAlpha: 0.62,
    hitFlashDurationSec: 0.28,
  },
};

/**
 * Single-source-of-truth world-space center coordinates for an airport's assigned parking pad (0..3).
 */
export function getAirportPadWorldPosition(
  airport: { x: number; y: number },
  padIndex: number,
): { x: number; y: number } {
  const pads = COMBAT_CONFIG.airport.layout.padOffsets;
  const clamped = Math.max(0, Math.min(pads.length - 1, Math.floor(padIndex)));
  const off = pads[clamped];
  return { x: airport.x + off.x, y: airport.y + off.y };
}
