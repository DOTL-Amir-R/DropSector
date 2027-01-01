export type EnvPropCategory =
  | 'mountain'
  | 'rock'
  | 'tree'
  | 'decor'
  | 'coastalWater'
  | 'openSea';

export interface IEnvPropPlacementConfig {
  id: string;
  category: EnvPropCategory;
  weight: number;
  minScale: number;
  maxScale: number;
  tier: number; // Sort order: 0 terrain, 1 ground cover, 2 rocks/stumps, 3 trees, 4 cliffs/peaks
  shadowAlpha: number;
  collidable: boolean;
  /** Physical footprint blocking units (and buildings for mountains/rocks) */
  collisionRadius: number;
  /** Guaranteed empty walkable buffer radius around this obstacle */
  clearanceRadius: number;
  /** Extra inset inside the coastline polygon so nothing clips white shoreline border */
  coastlineInset: number;
  /** Minimum landmass area (px²) required before this prop can spawn */
  minIslandArea: number;
}

/**
 * Config-driven Forest + Water Environment Pack settings.
 * Note: actual public folder path is `/assets/enviroment/` (exact workspace path).
 * Shared across all 3 graphics tiers AND authoritative Multiplayer collision:
 * - `normal_canvas`: crisp blocky/pixelated tactical terrain with exact biome patches & obstacle footprints
 * - `pixel_2d`: pure unmodified 256px top-down orthographic GLB voxel tiles (2x crisp bake, zero filters)
 * - `voxel_3d`: real-time Three.js InstancedMesh WebGL 2.5D isometric view with yaw/pitch camera orbit
 */
export const ENVIRONMENT_CONFIG = {
  packs: {
    forest: {
      manifestUrl: '/assets/enviroment/forest/forest_environment_manifest.json',
      baseUrl: '/assets/enviroment/forest/',
    },
    water: {
      manifestUrl: '/assets/enviroment/water/water_environment_manifest.json',
      baseUrl: '/assets/enviroment/water/',
    },
  },
  // Convenience aliases
  manifestUrl: '/assets/enviroment/forest/forest_environment_manifest.json',
  waterManifestUrl: '/assets/enviroment/water/water_environment_manifest.json',
  impostorSizePx: 256,
  chunkBakeResolutionPx: 2048,
  bakeScale: 2,
  /** Seeded 2D biome & ridge noise parameters for organic varied landmasses */
  groundGeneration: {
    tileSizePx: 64,
    voxelTilePx: 36,
    normalTilePx: 24,
    biomeNoiseFreq: 0.0028,
    elevationNoiseFreq: 0.0046,
    ridgeNoiseFreq: 0.0036,
    detailNoiseFreq: 0.011,
    /** Lowland grass vs moss blend threshold (0..1) */
    mossThreshold: 0.48,
    /** Elevation threshold above which ground transitions into hill slope / rocky ground */
    hillSlopeThreshold: 0.62,
    rockyThreshold: 0.72,
    /** Ridge noise thresholds for optional low-weight organic winding dirt trails & streams */
    dirtPathRidgeWidth: 0.036,
    streamRidgeWidth: 0.024,
    normalPalette: {
      forest_terrain_grass: ['#1f4f2c', '#245832'],
      forest_terrain_moss_floor: ['#194226', '#1e4a2c'],
      forest_terrain_hill_slope: ['#2d6338', '#336c3e'],
      forest_terrain_rocky_ground: ['#4a5562', '#55616f'],
      forest_terrain_dirt_path: ['#6d5339', '#795c40'],
      forest_terrain_stream: ['#1c6c94', '#227ba6'],
    },
  },
  /** Solid obstacle collision & smooth steering parameters (shared SP + MP + Hell Command) */
  collision: {
    spatialCellSizePx: 96,
    steeringLookaheadPx: 24,
    steeringStrength: 1.5,
    unitRadii: {
      sectorDropSquad: 9,
      trooper: 8,
      enemySmall: 7,
      enemyLarge: 12,
    },
    buildingFootprintRadii: {
      airport: 26,
      barracks: 18,
      'naval-yard': 22,
      'aa-turret': 15,
    },
    /** Categories that block building construction (mountains/cliffs & boulders/stone clusters) */
    buildingBlockedCategories: ['mountain', 'rock'] as const,
  },
  /**
   * Area-based obstacle density formula:
   * `targetCount = Math.floor(islandPlayableAreaPx2 * densityPerPx2)`
   * Conservative defaults keep landmasses open, readable, and navigable.
   */
  sectorDrop: {
    baseTerrainTilePx: 64,
    waterTilePx: 160,
    shallowBandPx: 44,
    coastalPropCountPerChunk: 18,
    openSeaPropCountPerChunk: 12,
    mountainDensityPerPx2: 0.000011,
    rockDensityPerPx2: 0.00003,
    treeDensityPerPx2: 0.000105,
    decorDensityPerPx2: 0.00015,
    maxPerIsland: {
      mountain: 3,
      rock: 8,
      tree: 24,
      decor: 32,
    },
    buildingClearRadiusPx: 44,
    airportClearRadiusPx: 72,
    navalClearRadiusPx: 88,
    subSectorCenterClearRadiusPx: 42,
    coastlineNavalClearRadiusPx: 44,
    landmassEdgeMarginPx: 14,
  },
  hellCommand: {
    baseTerrainTilePx: 64,
    waterTilePx: 152,
    shallowBandPx: 48,
    coastalPropCount: 24,
    openSeaPropCount: 16,
    mountainDensityPerPx2: 0.000014,
    rockDensityPerPx2: 0.000036,
    treeDensityPerPx2: 0.000115,
    decorDensityPerPx2: 0.00016,
    maxCounts: {
      mountain: 6,
      rock: 14,
      tree: 42,
      decor: 56,
    },
    objectiveClearRadiusPx: 82,
    extractionClearRadiusPx: 86,
    dropZoneClearRadiusPx: 68,
    landmassEdgeMarginPx: 16,
  },
  terrainIds: [
    'forest_terrain_grass',
    'forest_terrain_moss_floor',
    'forest_terrain_dirt_path',
    'forest_terrain_rocky_ground',
    'forest_terrain_stream',
    'forest_terrain_hill_slope',
  ] as const,
  waterTerrainIds: [
    'water_terrain_deep_ocean',
    'water_terrain_shallow_water',
  ] as const,
  props: {
    /** Placed FIRST (largest clearance, strict minIslandArea so small islands never spawn mountains) */
    mountains: [
      {
        id: 'forest_mountain_peak',
        category: 'mountain',
        weight: 42,
        minScale: 68,
        maxScale: 92,
        tier: 4,
        shadowAlpha: 0.36,
        collidable: true,
        collisionRadius: 24,
        clearanceRadius: 68,
        coastlineInset: 28,
        minIslandArea: 145000,
      },
      {
        id: 'forest_rock_cliff',
        category: 'mountain',
        weight: 58,
        minScale: 54,
        maxScale: 74,
        tier: 4,
        shadowAlpha: 0.32,
        collidable: true,
        collisionRadius: 19,
        clearanceRadius: 52,
        coastlineInset: 22,
        minIslandArea: 90000,
      },
    ] satisfies IEnvPropPlacementConfig[],
    /** Placed SECOND (medium collision & ~2.4x walkable clearance) */
    rocks: [
      {
        id: 'forest_boulder',
        category: 'rock',
        weight: 52,
        minScale: 26,
        maxScale: 38,
        tier: 2,
        shadowAlpha: 0.22,
        collidable: true,
        collisionRadius: 10,
        clearanceRadius: 25,
        coastlineInset: 14,
        minIslandArea: 12000,
      },
      {
        id: 'forest_stone_cluster',
        category: 'rock',
        weight: 48,
        minScale: 24,
        maxScale: 34,
        tier: 2,
        shadowAlpha: 0.18,
        collidable: true,
        collisionRadius: 9,
        clearanceRadius: 23,
        coastlineInset: 14,
        minIslandArea: 12000,
      },
    ] satisfies IEnvPropPlacementConfig[],
    /** Placed THIRD (small trunk collision footprint + generous walkable corridor clearance) */
    trees: [
      {
        id: 'forest_pine_tree',
        category: 'tree',
        weight: 54,
        minScale: 38,
        maxScale: 56,
        tier: 3,
        shadowAlpha: 0.28,
        collidable: true,
        collisionRadius: 7,
        clearanceRadius: 22,
        coastlineInset: 12,
        minIslandArea: 6000,
      },
      {
        id: 'forest_oak_tree',
        category: 'tree',
        weight: 46,
        minScale: 42,
        maxScale: 60,
        tier: 3,
        shadowAlpha: 0.3,
        collidable: true,
        collisionRadius: 8,
        clearanceRadius: 24,
        coastlineInset: 13,
        minIslandArea: 6000,
      },
    ] satisfies IEnvPropPlacementConfig[],
    /** Placed LAST (walkable non-blocking visual detail) */
    decor: [
      {
        id: 'forest_fern_bush',
        category: 'decor',
        weight: 44,
        minScale: 20,
        maxScale: 30,
        tier: 1,
        shadowAlpha: 0.14,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 14,
        coastlineInset: 8,
        minIslandArea: 2500,
      },
      {
        id: 'forest_grass_tuft',
        category: 'decor',
        weight: 38,
        minScale: 15,
        maxScale: 24,
        tier: 1,
        shadowAlpha: 0.06,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 12,
        coastlineInset: 6,
        minIslandArea: 2500,
      },
      {
        id: 'forest_mossy_stump',
        category: 'decor',
        weight: 18,
        minScale: 20,
        maxScale: 28,
        tier: 2,
        shadowAlpha: 0.16,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 14,
        coastlineInset: 10,
        minIslandArea: 5000,
      },
    ] satisfies IEnvPropPlacementConfig[],
    coastalWater: [
      {
        id: 'water_coral_cluster',
        category: 'coastalWater',
        weight: 100,
        minScale: 24,
        maxScale: 36,
        tier: 1,
        shadowAlpha: 0.1,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 18,
        coastlineInset: 12,
        minIslandArea: 0,
      },
    ] satisfies IEnvPropPlacementConfig[],
    openSea: [
      {
        id: 'water_sea_rock',
        category: 'openSea',
        weight: 64,
        minScale: 30,
        maxScale: 48,
        tier: 2,
        shadowAlpha: 0.22,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 28,
        coastlineInset: 22,
        minIslandArea: 0,
      },
      {
        id: 'water_nav_buoy',
        category: 'openSea',
        weight: 36,
        minScale: 20,
        maxScale: 30,
        tier: 2,
        shadowAlpha: 0.16,
        collidable: false,
        collisionRadius: 0,
        clearanceRadius: 24,
        coastlineInset: 18,
        minIslandArea: 0,
      },
    ] satisfies IEnvPropPlacementConfig[],
  },
} as const;
