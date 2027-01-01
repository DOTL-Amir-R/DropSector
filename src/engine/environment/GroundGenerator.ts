import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';

export type GroundTileId =
  | 'forest_terrain_grass'
  | 'forest_terrain_moss_floor'
  | 'forest_terrain_hill_slope'
  | 'forest_terrain_rocky_ground'
  | 'forest_terrain_dirt_path'
  | 'forest_terrain_stream';

export interface GroundBiomeSample {
  tileId: GroundTileId;
  biome: number;
  elevation: number;
  pathRidge: number;
  streamRidge: number;
  variant: 0 | 1;
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  // Smooth quintic curve (C2 continuous, zero grid banding artifacts)
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Deterministic seeded 2D value noise returning values smoothly in `[0, 1]`.
 */
export function seededValueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);

  const n00 = hash2D(ix, iy, seed);
  const n10 = hash2D(ix + 1, iy, seed);
  const n01 = hash2D(ix, iy + 1, seed);
  const n11 = hash2D(ix + 1, iy + 1, seed);

  return lerp(lerp(n00, n10, fx), lerp(n01, n11, fx), fy);
}

/**
 * Layered Fractal Brownian Motion noise returning `[0, 1]`.
 */
export function seededFbm2D(x: number, y: number, seed: number, octaves = 3): number {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    total += seededValueNoise2D(x * frequency, y * frequency, (seed + i * 7919) | 0) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.02;
  }
  return norm > 0 ? total / norm : 0.5;
}

/**
 * Seeded ridge value (`0` along organic winding contours, up to `1` away from contour).
 */
function seededRidgeDist2D(x: number, y: number, seed: number): number {
  const n = seededFbm2D(x, y, seed, 2);
  return Math.abs(n - 0.5) * 2;
}

/**
 * Samples a deterministic organic biome tile at world coordinate `(wx, wy)` for a given `seed`.
 * Blends lowlands (`grass` & `moss_floor`), elevated ridges (`hill_slope` & `rocky_ground`),
 * and optional low-weight winding dirt trails & streams.
 */
export function sampleGroundBiome(seed: number, wx: number, wy: number): GroundBiomeSample {
  const cfg = ENVIRONMENT_CONFIG.groundGeneration;
  const sBiome = (seed ^ 0x2c1b3c6d) >>> 0;
  const sElev = (seed ^ 0x297a2d39) >>> 0;
  const sPath = (seed ^ 0x6c8e9cf5) >>> 0;
  const sStream = (seed ^ 0x9e3779b9) >>> 0;

  const biome = seededFbm2D(wx * cfg.biomeNoiseFreq, wy * cfg.biomeNoiseFreq, sBiome, 3);
  const elevation = seededFbm2D(wx * cfg.elevationNoiseFreq, wy * cfg.elevationNoiseFreq, sElev, 3);
  const detail = seededValueNoise2D(wx * cfg.detailNoiseFreq, wy * cfg.detailNoiseFreq, (seed ^ 0x517cc1b7) >>> 0);
  const pathRidge = seededRidgeDist2D(wx * cfg.ridgeNoiseFreq, wy * cfg.ridgeNoiseFreq, sPath);
  const streamRidge = seededRidgeDist2D(
    wx * (cfg.ridgeNoiseFreq * 0.92),
    wy * (cfg.ridgeNoiseFreq * 0.92),
    sStream,
  );

  let tileId: GroundTileId;
  if (elevation >= cfg.rockyThreshold) {
    tileId = 'forest_terrain_rocky_ground';
  } else if (elevation >= cfg.hillSlopeThreshold) {
    tileId = 'forest_terrain_hill_slope';
  } else if (streamRidge <= cfg.streamRidgeWidth && biome < 0.62) {
    tileId = 'forest_terrain_stream';
  } else if (pathRidge <= cfg.dirtPathRidgeWidth && elevation < cfg.hillSlopeThreshold) {
    tileId = 'forest_terrain_dirt_path';
  } else if (biome + (detail - 0.5) * 0.14 >= cfg.mossThreshold) {
    tileId = 'forest_terrain_moss_floor';
  } else {
    tileId = 'forest_terrain_grass';
  }

  return {
    tileId,
    biome,
    elevation,
    pathRidge,
    streamRidge,
    variant: detail >= 0.5 ? 1 : 0,
  };
}

/**
 * Convenience helper returning just the deterministic `GroundTileId` for `(wx, wy)`.
 */
export function sampleGroundTileId(seed: number, wx: number, wy: number): GroundTileId {
  return sampleGroundBiome(seed, wx, wy).tileId;
}

/**
 * Evaluates a rectangular grid of deterministic biome samples for fast canvas baking.
 */
export function buildGroundBiomeGrid(
  seed: number,
  minX: number,
  minY: number,
  width: number,
  height: number,
  tileSizePx: number,
): Array<{ x: number; y: number; size: number; tileId: GroundTileId; variant: 0 | 1 }> {
  const cells: Array<{ x: number; y: number; size: number; tileId: GroundTileId; variant: 0 | 1 }> = [];
  const startX = Math.floor(minX / tileSizePx) * tileSizePx;
  const startY = Math.floor(minY / tileSizePx) * tileSizePx;
  const endX = minX + width;
  const endY = minY + height;

  for (let y = startY; y < endY; y += tileSizePx) {
    for (let x = startX; x < endX; x += tileSizePx) {
      const sample = sampleGroundBiome(seed, x + tileSizePx * 0.5, y + tileSizePx * 0.5);
      cells.push({
        x,
        y,
        size: tileSizePx,
        tileId: sample.tileId,
        variant: sample.variant,
      });
    }
  }
  return cells;
}
