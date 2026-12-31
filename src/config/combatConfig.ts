export interface AirportPadOffset {
  index: number;
  label: string;
  x: number;
  y: number;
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
    baseHp: 180,
    baseArmor: 22,
    aegisBonusHp: 50,
    aegisBonusArmor: 22,
    hatchDimFloor: 0.4,
  },
  artillery: {
    // 145 raw @ 0.5 AP -> 134 vs standard (2-hit breach), 123 vs Aegis-shielded (2-hit after shield break)
    rawDamage: 145,
    armorPiercing: 0.5,
    speedPxPerSec: 680,
    arcHeightFactor: 0.24,
    minArcHeightPx: 48,
    trailMaxPoints: 18,
  },
  repair: {
    cost: 40,
    healFraction: 0.5,
    hotkey: 'H',
  },
  airport: {
    cost: 120,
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
