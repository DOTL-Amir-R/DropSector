/**
 * Single source of truth for the Dual-Layer Navigation Grid, A* Pathfinder,
 * solid building footprints, and safe spawn clearances across SECTOR DROP,
 * HELL COMMAND, and the authoritative Multiplayer SectorRoomEngine.
 */
export const NAVIGATION_CONFIG = {
  /** Grid cell resolution in world units (16px => 128x128 for 2048x2048 worlds) */
  cellSizePx: 16,
  /** Extra clearance added around static land obstacles (mountains, cliffs, boulders, trees) */
  landObstaclePaddingPx: 2,
  /** Extra clearance added around water obstacles (sea rocks) */
  waterObstaclePaddingPx: 4,
  /** Solid collision radius for open-sea rock stacks (`water_sea_rock`) */
  seaRockCollisionRadiusPx: 14,
  /** Extra clearance added around dynamic building footprints on NavGrid */
  buildingFootprintPaddingPx: 2,
  /** Default footprint radius for pre-placed sub-sector landmark buildings */
  preplacedBuildingRadiusPx: 18,
  /** Per-unit pathfinding throttle window (seconds) */
  repathIntervalSec: 0.45,
  /** Re-route immediately if target moves further than this distance */
  repathTargetMoveThresholdPx: 28,
  /** Maximum A* searches executed per simulation tick (FIFO queued beyond cap) */
  maxPathSearchesPerTick: 14,
  /** Safety cap on expanded nodes per A* search */
  maxAStarNodes: 2600,
  /** Max spiral search radius (in cells) when snapping blocked goals/spawns */
  bfsSnapMaxRadiusCells: 20,
  /** Radial samples used by Hell Command kiting AI to avoid backing into cliffs/trees */
  kiteSampleAngles: 12,
  /** Lookahead distance when sampling safe kiting retreat vectors */
  kiteProbeDistPx: 36,
  /** Waypoint pop radius per unit domain */
  waypointArrivalPx: {
    ground: 12,
    naval: 18,
    hellCommand: 14,
  },
  /** Safe separation distance between sibling ground squads */
  groundSeparationRadiusPx: 16,
  /** Safe separation distance between sibling ships */
  navalSeparationRadiusPx: 26,
  /** Spawn perimeter search offsets around Barracks and Naval Yards */
  spawnSearchRings: {
    barracksStartRadiusPx: 26,
    barracksStepPx: 10,
    barracksMaxRings: 6,
    yardStartRadiusPx: 24,
    yardStepPx: 14,
    yardMaxRings: 6,
  },
} as const;

/** Compact Uint8Array cell bitmask flags */
export const NAV_FLAGS = {
  NONE: 0,
  LAND_WALKABLE: 1 << 0,
  WATER_NAVIGABLE: 1 << 1,
  BUILDING_BLOCKED: 1 << 2,
  COASTAL_DOCK: 1 << 3,
} as const;

export type NavDomain = 'land' | 'water' | 'dock';
