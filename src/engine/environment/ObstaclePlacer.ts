import {
  ENVIRONMENT_CONFIG,
  type EnvPropCategory,
  type IEnvPropPlacementConfig,
} from '@/src/config/environmentConfig';
import { computePolygonArea, distanceToSegment, pointInPolygon } from '@/src/engine/geometry';
import { createSeededRng, randomBetween } from '@/src/engine/rng';
import type { BoundingBox, ChunkData, Point, WorldData } from '@/src/engine/types';

export interface ClearZoneCircle {
  x: number;
  y: number;
  radiusPx: number;
}

export interface PlacedEnvProp {
  id: string;
  category: EnvPropCategory;
  x: number;
  y: number;
  drawSize: number;
  tier: number;
  shadowAlpha: number;
  rot: number;
  isFlat: boolean;
  isWater: boolean;
  collidable: boolean;
  collisionRadius: number;
  clearanceRadius: number;
}

export interface SolidObstacle {
  id: string;
  kind: 'mountain' | 'rock' | 'tree';
  x: number;
  y: number;
  collisionRadius: number;
}

const FLAT_PROP_IDS = new Set([
  'forest_grass_tuft',
  'water_coral_cluster',
]);

function pickWeighted(
  rng: () => number,
  items: readonly IEnvPropPlacementConfig[],
): IEnvPropPlacementConfig | null {
  if (items.length === 0) return null;
  let total = 0;
  for (const item of items) total += item.weight;
  if (total <= 0) return items[0];
  let roll = rng() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

function isClearOfZones(
  x: number,
  y: number,
  extraRadius: number,
  zones: readonly ClearZoneCircle[],
): boolean {
  for (const z of zones) {
    if (Math.hypot(x - z.x, y - z.y) < z.radiusPx + extraRadius) return false;
  }
  return true;
}

function pointInsideAnyPoly(x: number, y: number, polys: readonly Point[][]): boolean {
  for (const p of polys) {
    if (pointInPolygon({ x, y }, p)) return true;
  }
  return false;
}

/**
 * Exact minimum distance from `(x, y)` to a closed polygon boundary.
 */
export function distanceToPolygonEdge(x: number, y: number, poly: readonly Point[]): number {
  let minDist = Infinity;
  const pt = { x, y };
  for (let i = 0; i < poly.length; i++) {
    const d = distanceToSegment(pt, poly[i], poly[(i + 1) % poly.length]);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function computeMinCoastDist(x: number, y: number, polys: readonly Point[][]): number {
  let minD = Infinity;
  for (const poly of polys) {
    const d = distanceToPolygonEdge(x, y, poly);
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Deterministic baseline exclusion zones for a single Sector Drop chunk.
 * Used identically by `GameEngine`, `SectorRoomEngine`, `EnvironmentBaker`, and `VoxelWorldRenderer`
 * so visuals and Multiplayer collision stay 100% synced for a given seed!
 */
export function buildChunkExclusionZones(chunk: ChunkData): ClearZoneCircle[] {
  const cfg = ENVIRONMENT_CONFIG.sectorDrop;
  const zones: ClearZoneCircle[] = [];
  for (const sub of chunk.subSectors) {
    zones.push({
      x: sub.centroid.x,
      y: sub.centroid.y,
      radiusPx: cfg.subSectorCenterClearRadiusPx,
    });
    if (sub.building) {
      zones.push({
        x: sub.building.x,
        y: sub.building.y,
        radiusPx: cfg.buildingClearRadiusPx,
      });
    }
    if (sub.isCoastal && sub.coastPoint) {
      zones.push({
        x: sub.coastPoint.x,
        y: sub.coastPoint.y,
        radiusPx: cfg.coastlineNavalClearRadiusPx,
      });
    }
  }
  return zones;
}

/**
 * Deterministic baseline exclusion zones across an entire Sector Drop world.
 */
export function buildSectorDropExclusionZones(world: WorldData): ClearZoneCircle[] {
  const out: ClearZoneCircle[] = [];
  for (const ch of world.chunks) {
    out.push(...buildChunkExclusionZones(ch));
  }
  return out;
}

/**
 * Deterministic exclusion zones for a Hell Command single-landmass map.
 */
export function buildHellCommandExclusionZones(map: {
  dropZone: { x: number; y: number };
  extractionZone: { x: number; y: number };
  objectives: Array<{ x: number; y: number }>;
}): ClearZoneCircle[] {
  const cfg = ENVIRONMENT_CONFIG.hellCommand;
  return [
    { x: map.dropZone.x, y: map.dropZone.y, radiusPx: cfg.dropZoneClearRadiusPx },
    { x: map.extractionZone.x, y: map.extractionZone.y, radiusPx: cfg.extractionClearRadiusPx },
    ...map.objectives.map((o) => ({
      x: o.x,
      y: o.y,
      radiusPx: cfg.objectiveClearRadiusPx,
    })),
  ];
}

function estimatePlayableArea(outline: Point[], bounds: BoundingBox): number {
  const polyArea = computePolygonArea(outline);
  if (polyArea > 1) return polyArea;
  return bounds.width * bounds.height * 0.6;
}

function passesClearance(
  x: number,
  y: number,
  candCollision: number,
  candClearance: number,
  existingSolids: readonly PlacedEnvProp[],
  existingDecor: readonly PlacedEnvProp[],
  isSolidCandidate: boolean,
): boolean {
  if (isSolidCandidate) {
    for (const ex of existingSolids) {
      const dx = x - ex.x;
      const dy = y - ex.y;
      const req = Math.max(
        candClearance + ex.collisionRadius,
        ex.clearanceRadius + candCollision,
      );
      if (dx * dx + dy * dy < req * req) return false;
    }
    return true;
  }

  // Non-collidable decor keeps small spacing from solids and other decor
  for (const ex of existingSolids) {
    const dx = x - ex.x;
    const dy = y - ex.y;
    const req = ex.collisionRadius + candClearance * 0.6;
    if (dx * dx + dy * dy < req * req) return false;
  }
  for (const ex of existingDecor) {
    const dx = x - ex.x;
    const dy = y - ex.y;
    const req = candClearance;
    if (dx * dx + dy * dy < req * req) return false;
  }
  return true;
}

function scatterLandCategory(params: {
  rng: () => number;
  pool: readonly IEnvPropPlacementConfig[];
  landOutline: Point[];
  landBounds: BoundingBox;
  islandArea: number;
  targetCount: number;
  clearZones: readonly ClearZoneCircle[];
  placedSolids: PlacedEnvProp[];
  placedDecor: PlacedEnvProp[];
  out: PlacedEnvProp[];
}) {
  const {
    rng,
    pool,
    landOutline,
    landBounds,
    islandArea,
    targetCount,
    clearZones,
    placedSolids,
    placedDecor,
    out,
  } = params;

  const eligible = pool.filter((s) => islandArea >= s.minIslandArea);
  if (eligible.length === 0 || targetCount <= 0) return;

  let placed = 0;
  const maxAttempts = targetCount * 22;
  for (let i = 0; i < maxAttempts && placed < targetCount; i++) {
    const spec = pickWeighted(rng, eligible);
    if (!spec) continue;

    const insetTotal = spec.collisionRadius + spec.coastlineInset;
    const minX = landBounds.minX + insetTotal;
    const maxX = landBounds.maxX - insetTotal;
    const minY = landBounds.minY + insetTotal;
    const maxY = landBounds.maxY - insetTotal;
    if (maxX <= minX || maxY <= minY) continue;

    const px = randomBetween(rng, minX, maxX);
    const py = randomBetween(rng, minY, maxY);

    // 1. Inside island polygon + coastline inset
    if (!pointInPolygon({ x: px, y: py }, landOutline)) continue;
    if (distanceToPolygonEdge(px, py, landOutline) < insetTotal) continue;

    // 2. Gameplay exclusion zones (objectives, drop zone, sub-sector centers, buildings, naval slots)
    if (!isClearOfZones(px, py, spec.collisionRadius, clearZones)) continue;

    // 3. Minimum-clearance Poisson-disc check against already-placed obstacles
    if (
      !passesClearance(
        px,
        py,
        spec.collisionRadius,
        spec.clearanceRadius,
        placedSolids,
        placedDecor,
        spec.collidable,
      )
    ) {
      continue;
    }

    const scale = randomBetween(rng, spec.minScale, spec.maxScale);
    const entry: PlacedEnvProp = {
      id: spec.id,
      category: spec.category,
      x: px,
      y: py,
      drawSize: scale,
      tier: spec.tier,
      shadowAlpha: spec.shadowAlpha,
      rot: rng() * Math.PI * 2,
      isFlat: FLAT_PROP_IDS.has(spec.id),
      isWater: false,
      collidable: spec.collidable,
      collisionRadius: spec.collisionRadius,
      clearanceRadius: spec.clearanceRadius,
    };

    out.push(entry);
    if (spec.collidable) {
      placedSolids.push(entry);
    } else {
      placedDecor.push(entry);
    }
    placed += 1;
  }
}

function scatterWaterCategory(params: {
  rng: () => number;
  pool: readonly IEnvPropPlacementConfig[];
  bounds: BoundingBox;
  landPolys: Point[][];
  clearZones: readonly ClearZoneCircle[];
  targetCount: number;
  minCoastDist: number;
  maxCoastDist: number;
  out: PlacedEnvProp[];
}) {
  const { rng, pool, bounds, landPolys, clearZones, targetCount, minCoastDist, maxCoastDist, out } = params;
  const placedWater: PlacedEnvProp[] = [];
  let placed = 0;
  const maxAttempts = targetCount * 10;

  for (let i = 0; i < maxAttempts && placed < targetCount; i++) {
    const spec = pickWeighted(rng, pool);
    if (!spec) continue;
    const pad = Math.max(18, spec.coastlineInset);
    const px = randomBetween(rng, bounds.minX + pad, bounds.maxX - pad);
    const py = randomBetween(rng, bounds.minY + pad, bounds.maxY - pad);
    if (pointInsideAnyPoly(px, py, landPolys)) continue;
    if (!isClearOfZones(px, py, spec.clearanceRadius * 0.4, clearZones)) continue;
    const d = computeMinCoastDist(px, py, landPolys);
    if (d < minCoastDist || d > maxCoastDist) continue;

    let tooClose = false;
    for (const ex of placedWater) {
      if (Math.hypot(px - ex.x, py - ex.y) < Math.max(spec.clearanceRadius, ex.clearanceRadius)) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const entry: PlacedEnvProp = {
      id: spec.id,
      category: spec.category,
      x: px,
      y: py,
      drawSize: randomBetween(rng, spec.minScale, spec.maxScale),
      tier: spec.tier,
      shadowAlpha: spec.shadowAlpha,
      rot: rng() * Math.PI * 2,
      isFlat: FLAT_PROP_IDS.has(spec.id),
      isWater: true,
      collidable: false,
      collisionRadius: 0,
      clearanceRadius: spec.clearanceRadius,
    };
    placedWater.push(entry);
    out.push(entry);
    placed += 1;
  }
}

/**
 * Hierarchical Minimum-Clearance (Poisson-Disc) prop placement for a map region.
 * Strictly orders placement: **Mountains -> Rocks -> Trees -> Walkable Decor -> Water Props**.
 */
export function placeRegionProps(
  seed: number,
  bounds: BoundingBox,
  landmasses: Array<{ outline: Point[]; bounds: BoundingBox }>,
  clearZones: readonly ClearZoneCircle[],
  kind: 'sectorDrop' | 'hellCommand',
): PlacedEnvProp[] {
  const rng = createSeededRng((seed ^ 0x9e3779b9) >>> 0);
  const landPolys = landmasses.map((lm) => lm.outline).filter((o) => o.length >= 3);
  const out: PlacedEnvProp[] = [];
  const placedSolids: PlacedEnvProp[] = [];
  const placedDecor: PlacedEnvProp[] = [];

  if (kind === 'sectorDrop') {
    const cfg = ENVIRONMENT_CONFIG.sectorDrop;
    scatterWaterCategory({
      rng,
      pool: ENVIRONMENT_CONFIG.props.coastalWater,
      bounds,
      landPolys,
      clearZones,
      targetCount: cfg.coastalPropCountPerChunk,
      minCoastDist: 14,
      maxCoastDist: cfg.shallowBandPx + 22,
      out,
    });
    scatterWaterCategory({
      rng,
      pool: ENVIRONMENT_CONFIG.props.openSea,
      bounds,
      landPolys,
      clearZones,
      targetCount: cfg.openSeaPropCountPerChunk,
      minCoastDist: cfg.shallowBandPx + 22,
      maxCoastDist: Infinity,
      out,
    });

    for (const lm of landmasses) {
      if (lm.outline.length < 3) continue;
      const area = estimatePlayableArea(lm.outline, lm.bounds);
      const mountainCount = Math.min(
        cfg.maxPerIsland.mountain,
        Math.floor(area * cfg.mountainDensityPerPx2),
      );
      const rockCount = Math.min(
        cfg.maxPerIsland.rock,
        Math.floor(area * cfg.rockDensityPerPx2),
      );
      const treeCount = Math.min(
        cfg.maxPerIsland.tree,
        Math.floor(area * cfg.treeDensityPerPx2),
      );
      const decorCount = Math.min(
        cfg.maxPerIsland.decor,
        Math.floor(area * cfg.decorDensityPerPx2),
      );

      // Hierarchical order: Mountains -> Rocks -> Trees -> Decor
      scatterLandCategory({
        rng,
        pool: ENVIRONMENT_CONFIG.props.mountains,
        landOutline: lm.outline,
        landBounds: lm.bounds,
        islandArea: area,
        targetCount: mountainCount,
        clearZones,
        placedSolids,
        placedDecor,
        out,
      });
      scatterLandCategory({
        rng,
        pool: ENVIRONMENT_CONFIG.props.rocks,
        landOutline: lm.outline,
        landBounds: lm.bounds,
        islandArea: area,
        targetCount: rockCount,
        clearZones,
        placedSolids,
        placedDecor,
        out,
      });
      scatterLandCategory({
        rng,
        pool: ENVIRONMENT_CONFIG.props.trees,
        landOutline: lm.outline,
        landBounds: lm.bounds,
        islandArea: area,
        targetCount: treeCount,
        clearZones,
        placedSolids,
        placedDecor,
        out,
      });
      scatterLandCategory({
        rng,
        pool: ENVIRONMENT_CONFIG.props.decor,
        landOutline: lm.outline,
        landBounds: lm.bounds,
        islandArea: area,
        targetCount: decorCount,
        clearZones,
        placedSolids,
        placedDecor,
        out,
      });
    }
    return out;
  }

  // Hell Command single-landmass region
  const cfg = ENVIRONMENT_CONFIG.hellCommand;
  const mainLand = landmasses[0];
  if (!mainLand || mainLand.outline.length < 3) return out;

  scatterWaterCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.coastalWater,
    bounds,
    landPolys,
    clearZones,
    targetCount: cfg.coastalPropCount,
    minCoastDist: 14,
    maxCoastDist: cfg.shallowBandPx + 24,
    out,
  });
  scatterWaterCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.openSea,
    bounds,
    landPolys,
    clearZones,
    targetCount: cfg.openSeaPropCount,
    minCoastDist: cfg.shallowBandPx + 24,
    maxCoastDist: Infinity,
    out,
  });

  const area = estimatePlayableArea(mainLand.outline, mainLand.bounds);
  const mountainCount = Math.min(cfg.maxCounts.mountain, Math.floor(area * cfg.mountainDensityPerPx2));
  const rockCount = Math.min(cfg.maxCounts.rock, Math.floor(area * cfg.rockDensityPerPx2));
  const treeCount = Math.min(cfg.maxCounts.tree, Math.floor(area * cfg.treeDensityPerPx2));
  const decorCount = Math.min(cfg.maxCounts.decor, Math.floor(area * cfg.decorDensityPerPx2));

  // Hierarchical order: Mountains -> Rocks -> Trees -> Decor
  scatterLandCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.mountains,
    landOutline: mainLand.outline,
    landBounds: mainLand.bounds,
    islandArea: area,
    targetCount: mountainCount,
    clearZones,
    placedSolids,
    placedDecor,
    out,
  });
  scatterLandCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.rocks,
    landOutline: mainLand.outline,
    landBounds: mainLand.bounds,
    islandArea: area,
    targetCount: rockCount,
    clearZones,
    placedSolids,
    placedDecor,
    out,
  });
  scatterLandCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.trees,
    landOutline: mainLand.outline,
    landBounds: mainLand.bounds,
    islandArea: area,
    targetCount: treeCount,
    clearZones,
    placedSolids,
    placedDecor,
    out,
  });
  scatterLandCategory({
    rng,
    pool: ENVIRONMENT_CONFIG.props.decor,
    landOutline: mainLand.outline,
    landBounds: mainLand.bounds,
    islandArea: area,
    targetCount: decorCount,
    clearZones,
    placedSolids,
    placedDecor,
    out,
  });

  return out;
}

/**
 * Extracts lightweight `{ id, kind, x, y, collisionRadius }` solid obstacles from placed props.
 */
export function extractSolidObstacles(props: readonly PlacedEnvProp[]): SolidObstacle[] {
  const solids: SolidObstacle[] = [];
  for (const p of props) {
    if (!p.collidable || p.collisionRadius <= 0) continue;
    if (p.category !== 'mountain' && p.category !== 'rock' && p.category !== 'tree') continue;
    solids.push({
      id: p.id,
      kind: p.category,
      x: p.x,
      y: p.y,
      collisionRadius: p.collisionRadius,
    });
  }
  return solids;
}

export interface WaterObstacle {
  id: string;
  x: number;
  y: number;
  collisionRadius: number;
}

/**
 * Extracts deterministic collidable open-sea obstacles (e.g. `water_sea_rock`)
 * so ship navigation stays 100% synced with rendered 2D/3D sea props.
 */
export function extractWaterObstacles(
  props: readonly PlacedEnvProp[],
  seaRockRadiusPx = 14,
): WaterObstacle[] {
  const out: WaterObstacle[] = [];
  for (const p of props) {
    if (!p.isWater) continue;
    if (p.id === 'water_sea_rock') {
      out.push({
        id: p.id,
        x: p.x,
        y: p.y,
        collisionRadius: seaRockRadiusPx,
      });
    }
  }
  return out;
}

/**
 * Computes the complete deterministic solid obstacle list for a Sector Drop world
 * (identical across client `GameEngine`, server `SectorRoomEngine`, and all renderers).
 */
export function buildSectorDropSolidObstacles(world: WorldData): SolidObstacle[] {
  const solids: SolidObstacle[] = [];
  for (const chunk of world.chunks) {
    const clearZones = buildChunkExclusionZones(chunk);
    const props = placeRegionProps(
      (world.seed ^ ((chunk.chunkIndex + 1) * 7919)) >>> 0,
      chunk.bounds,
      chunk.landmasses,
      clearZones,
      'sectorDrop',
    );
    solids.push(...extractSolidObstacles(props));
  }
  return solids;
}

/**
 * Computes both land and water collidable obstacles for a Sector Drop world in a single deterministic pass.
 */
export function buildSectorDropObstacles(
  world: WorldData,
  seaRockRadiusPx = 14,
): { land: SolidObstacle[]; water: WaterObstacle[] } {
  const land: SolidObstacle[] = [];
  const water: WaterObstacle[] = [];
  for (const chunk of world.chunks) {
    const clearZones = buildChunkExclusionZones(chunk);
    const props = placeRegionProps(
      (world.seed ^ ((chunk.chunkIndex + 1) * 7919)) >>> 0,
      chunk.bounds,
      chunk.landmasses,
      clearZones,
      'sectorDrop',
    );
    land.push(...extractSolidObstacles(props));
    water.push(...extractWaterObstacles(props, seaRockRadiusPx));
  }
  return { land, water };
}

/**
 * Computes the complete deterministic solid obstacle list for a Hell Command map.
 */
export function buildHellCommandSolidObstacles(map: {
  seed: number;
  width: number;
  height: number;
  landmass: Point[];
  dropZone: { x: number; y: number };
  extractionZone: { x: number; y: number };
  objectives: Array<{ x: number; y: number }>;
}): SolidObstacle[] {
  const clearZones = buildHellCommandExclusionZones(map);
  const props = placeRegionProps(
    map.seed,
    { minX: 0, minY: 0, maxX: map.width, maxY: map.height, width: map.width, height: map.height },
    [
      {
        outline: map.landmass,
        bounds: { minX: 0, minY: 0, maxX: map.width, maxY: map.height, width: map.width, height: map.height },
      },
    ],
    clearZones,
    'hellCommand',
  );
  return extractSolidObstacles(props);
}
