import { NAV_FLAGS, NAVIGATION_CONFIG, type NavDomain } from '@/src/config/navigationConfig';
import type { SolidObstacle, WaterObstacle } from '@/src/engine/environment/ObstaclePlacer';
import { pointInPolygon } from '@/src/engine/geometry';
import type { Point, WorldData } from '@/src/engine/types';

export interface GridCell {
  cx: number;
  cy: number;
}

/**
 * Compact dual-layer Navigation Grid backed by a `Uint8Array` bitmask per cell
 * plus an `Int16Array` building-block refcount so overlapping or destroyed buildings
 * update cleanly in O(1) footprint time.
 */
export class NavGrid {
  public readonly worldWidth: number;
  public readonly worldHeight: number;
  public readonly cellSize: number;
  public readonly cols: number;
  public readonly rows: number;
  public readonly cells: Uint8Array;
  private readonly buildingCounts: Int16Array;

  constructor(
    worldWidth: number,
    worldHeight: number,
    cellSize: number = NAVIGATION_CONFIG.cellSizePx,
  ) {
    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
    this.cellSize = Math.max(8, cellSize);
    this.cols = Math.max(1, Math.ceil(worldWidth / this.cellSize));
    this.rows = Math.max(1, Math.ceil(worldHeight / this.cellSize));
    this.cells = new Uint8Array(this.cols * this.rows);
    this.buildingCounts = new Int16Array(this.cols * this.rows);
  }

  public inBounds(cx: number, cy: number): boolean {
    return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows;
  }

  public index(cx: number, cy: number): number {
    return cy * this.cols + cx;
  }

  public worldToCell(x: number, y: number): GridCell {
    const cx = Math.max(0, Math.min(this.cols - 1, Math.floor(x / this.cellSize)));
    const cy = Math.max(0, Math.min(this.rows - 1, Math.floor(y / this.cellSize)));
    return { cx, cy };
  }

  public cellToWorld(cx: number, cy: number): Point {
    return {
      x: (cx + 0.5) * this.cellSize,
      y: (cy + 0.5) * this.cellSize,
    };
  }

  public getFlags(cx: number, cy: number): number {
    if (!this.inBounds(cx, cy)) return NAV_FLAGS.NONE;
    return this.cells[cy * this.cols + cx];
  }

  public isLandWalkable(cx: number, cy: number): boolean {
    if (!this.inBounds(cx, cy)) return false;
    const f = this.cells[cy * this.cols + cx];
    return (f & NAV_FLAGS.LAND_WALKABLE) !== 0 && (f & NAV_FLAGS.BUILDING_BLOCKED) === 0;
  }

  public isWaterNavigable(cx: number, cy: number): boolean {
    if (!this.inBounds(cx, cy)) return false;
    return (this.cells[cy * this.cols + cx] & NAV_FLAGS.WATER_NAVIGABLE) !== 0;
  }

  public isCoastalDock(cx: number, cy: number): boolean {
    if (!this.inBounds(cx, cy)) return false;
    return (this.cells[cy * this.cols + cx] & NAV_FLAGS.COASTAL_DOCK) !== 0;
  }

  public isTraversable(cx: number, cy: number, domain: NavDomain): boolean {
    if (domain === 'land') return this.isLandWalkable(cx, cy);
    if (domain === 'dock') return this.isCoastalDock(cx, cy);
    return this.isWaterNavigable(cx, cy);
  }

  public isWorldPointTraversable(x: number, y: number, domain: NavDomain): boolean {
    const c = this.worldToCell(x, y);
    return this.isTraversable(c.cx, c.cy, domain);
  }

  /**
   * Bakes static `LAND_WALKABLE`, `WATER_NAVIGABLE`, and `COASTAL_DOCK` bitmasks
   * deterministically from island polygons, solid land props, and open-sea rock stacks.
   */
  public bakeStaticTerrain(
    landPolygons: readonly Point[][],
    landObstacles: readonly SolidObstacle[],
    waterObstacles: readonly WaterObstacle[] = [],
  ): void {
    const landPad = NAVIGATION_CONFIG.landObstaclePaddingPx;
    const waterPad = NAVIGATION_CONFIG.waterObstaclePaddingPx;

    // 1. Classify base land vs water cells using polygon containment
    for (let cy = 0; cy < this.rows; cy++) {
      const wy = (cy + 0.5) * this.cellSize;
      for (let cx = 0; cx < this.cols; cx++) {
        const wx = (cx + 0.5) * this.cellSize;
        let onLand = false;
        for (let i = 0; i < landPolygons.length; i++) {
          const poly = landPolygons[i];
          if (poly.length >= 3 && pointInPolygon({ x: wx, y: wy }, poly)) {
            onLand = true;
            break;
          }
        }
        this.cells[cy * this.cols + cx] = onLand
          ? NAV_FLAGS.LAND_WALKABLE
          : NAV_FLAGS.WATER_NAVIGABLE;
        this.buildingCounts[cy * this.cols + cx] = 0;
      }
    }

    // 2. Carve out static land obstacles (mountains, cliffs, boulders, trees)
    for (const obs of landObstacles) {
      const r = obs.collisionRadius + landPad;
      const rSq = r * r;
      const minCx = Math.max(0, Math.floor((obs.x - r) / this.cellSize));
      const maxCx = Math.min(this.cols - 1, Math.floor((obs.x + r) / this.cellSize));
      const minCy = Math.max(0, Math.floor((obs.y - r) / this.cellSize));
      const maxCy = Math.min(this.rows - 1, Math.floor((obs.y + r) / this.cellSize));
      for (let cy = minCy; cy <= maxCy; cy++) {
        const wy = (cy + 0.5) * this.cellSize;
        const dy = wy - obs.y;
        for (let cx = minCx; cx <= maxCx; cx++) {
          const wx = (cx + 0.5) * this.cellSize;
          const dx = wx - obs.x;
          if (dx * dx + dy * dy <= rSq) {
            this.cells[cy * this.cols + cx] &= ~NAV_FLAGS.LAND_WALKABLE;
          }
        }
      }
    }

    // 3. Carve out open-sea rock obstacles (`water_sea_rock`)
    for (const obs of waterObstacles) {
      const r = obs.collisionRadius + waterPad;
      const rSq = r * r;
      const minCx = Math.max(0, Math.floor((obs.x - r) / this.cellSize));
      const maxCx = Math.min(this.cols - 1, Math.floor((obs.x + r) / this.cellSize));
      const minCy = Math.max(0, Math.floor((obs.y - r) / this.cellSize));
      const maxCy = Math.min(this.rows - 1, Math.floor((obs.y + r) / this.cellSize));
      for (let cy = minCy; cy <= maxCy; cy++) {
        const wy = (cy + 0.5) * this.cellSize;
        const dy = wy - obs.y;
        for (let cx = minCx; cx <= maxCx; cx++) {
          const wx = (cx + 0.5) * this.cellSize;
          const dx = wx - obs.x;
          if (dx * dx + dy * dy <= rSq) {
            this.cells[cy * this.cols + cx] &= ~NAV_FLAGS.WATER_NAVIGABLE;
          }
        }
      }
    }

    // 4. Mark `COASTAL_DOCK` water cells adjacent (4-way or 8-way) to walkable land cells
    this.recomputeCoastalDocks();
  }

  public recomputeCoastalDocks(): void {
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ] as const;

    for (let cy = 0; cy < this.rows; cy++) {
      for (let cx = 0; cx < this.cols; cx++) {
        const idx = cy * this.cols + cx;
        this.cells[idx] &= ~NAV_FLAGS.COASTAL_DOCK;
        if ((this.cells[idx] & NAV_FLAGS.WATER_NAVIGABLE) === 0) continue;

        let touchesLand = false;
        for (let d = 0; d < dirs.length; d++) {
          const nx = cx + dirs[d][0];
          const ny = cy + dirs[d][1];
          if (this.inBounds(nx, ny) && (this.cells[ny * this.cols + nx] & NAV_FLAGS.LAND_WALKABLE) !== 0) {
            touchesLand = true;
            break;
          }
        }
        if (touchesLand) {
          this.cells[idx] |= NAV_FLAGS.COASTAL_DOCK;
        }
      }
    }
  }

  /**
   * Dynamically toggles `BUILDING_BLOCKED` in O(footprint) time using a refcount
   * so constructing or destroying a building never accidentally clears a neighbor.
   */
  public setFootprintBlocked(
    x: number,
    y: number,
    radius: number,
    blocked: boolean,
  ): void {
    const r = Math.max(4, radius + NAVIGATION_CONFIG.buildingFootprintPaddingPx);
    const rSq = r * r;
    const minCx = Math.max(0, Math.floor((x - r) / this.cellSize));
    const maxCx = Math.min(this.cols - 1, Math.floor((x + r) / this.cellSize));
    const minCy = Math.max(0, Math.floor((y - r) / this.cellSize));
    const maxCy = Math.min(this.rows - 1, Math.floor((y + r) / this.cellSize));

    for (let cy = minCy; cy <= maxCy; cy++) {
      const wy = (cy + 0.5) * this.cellSize;
      const dy = wy - y;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const wx = (cx + 0.5) * this.cellSize;
        const dx = wx - x;
        if (dx * dx + dy * dy > rSq) continue;
        const idx = cy * this.cols + cx;
        if (blocked) {
          this.buildingCounts[idx] = Math.min(32767, this.buildingCounts[idx] + 1);
          this.cells[idx] |= NAV_FLAGS.BUILDING_BLOCKED;
        } else {
          this.buildingCounts[idx] = Math.max(0, this.buildingCounts[idx] - 1);
          if (this.buildingCounts[idx] === 0) {
            this.cells[idx] &= ~NAV_FLAGS.BUILDING_BLOCKED;
          }
        }
      }
    }
  }

  /**
   * Resets all dynamic `BUILDING_BLOCKED` flags (e.g., on match reset or delta sync).
   */
  public clearAllBuildingBlocks(): void {
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] &= ~NAV_FLAGS.BUILDING_BLOCKED;
      this.buildingCounts[i] = 0;
    }
  }

  /**
   * Checks whether a building footprint can legally sit at `(x, y)` on unblocked `LAND_WALKABLE` cells.
   * Blocks mountains, rocks, trees, ocean, and overlapping buildings.
   */
  public isFootprintClearForBuilding(x: number, y: number, radius: number): boolean {
    const r = Math.max(6, radius);
    const rSq = r * r;
    const minCx = Math.floor((x - r) / this.cellSize);
    const maxCx = Math.floor((x + r) / this.cellSize);
    const minCy = Math.floor((y - r) / this.cellSize);
    const maxCy = Math.floor((y + r) / this.cellSize);

    for (let cy = minCy; cy <= maxCy; cy++) {
      const wy = (cy + 0.5) * this.cellSize;
      const dy = wy - y;
      for (let cx = minCx; cx <= maxCx; cx++) {
        const wx = (cx + 0.5) * this.cellSize;
        const dx = wx - x;
        if (dx * dx + dy * dy > rSq) continue;
        if (!this.isLandWalkable(cx, cy)) return false;
      }
    }
    return true;
  }

  /**
   * Fast BFS spiral snap finding the nearest valid cell matching `domain`.
   */
  public findNearestValidCell(
    startCx: number,
    startCy: number,
    domain: NavDomain,
    maxRadiusCells: number = NAVIGATION_CONFIG.bfsSnapMaxRadiusCells,
    predicate?: (pt: Point) => boolean,
  ): GridCell | null {
    const cx0 = Math.max(0, Math.min(this.cols - 1, startCx));
    const cy0 = Math.max(0, Math.min(this.rows - 1, startCy));
    if (this.isTraversable(cx0, cy0, domain)) {
      if (!predicate || predicate(this.cellToWorld(cx0, cy0))) return { cx: cx0, cy: cy0 };
    }

    for (let radius = 1; radius <= maxRadiusCells; radius++) {
      let best: GridCell | null = null;
      let bestDistSq = Infinity;

      for (let dx = -radius; dx <= radius; dx++) {
        const topCy = cy0 - radius;
        const botCy = cy0 + radius;
        for (const cy of [topCy, botCy]) {
          const cx = cx0 + dx;
          if (!this.isTraversable(cx, cy, domain)) continue;
          const pt = this.cellToWorld(cx, cy);
          if (predicate && !predicate(pt)) continue;
          const dSq = dx * dx + (cy - cy0) * (cy - cy0);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = { cx, cy };
          }
        }
      }
      for (let dy = -radius + 1; dy <= radius - 1; dy++) {
        const leftCx = cx0 - radius;
        const rightCx = cx0 + radius;
        for (const cx of [leftCx, rightCx]) {
          const cy = cy0 + dy;
          if (!this.isTraversable(cx, cy, domain)) continue;
          const pt = this.cellToWorld(cx, cy);
          if (predicate && !predicate(pt)) continue;
          const dSq = (cx - cx0) * (cx - cx0) + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = { cx, cy };
          }
        }
      }
      if (best) return best;
    }

    return null;
  }

  /**
   * Returns a guaranteed clear world point around `(x, y)` for the given domain.
   */
  public findNearestClearWorldPoint(
    x: number,
    y: number,
    domain: NavDomain,
    predicate?: (pt: Point) => boolean,
    maxRadiusCells: number = NAVIGATION_CONFIG.bfsSnapMaxRadiusCells,
  ): Point {
    const start = this.worldToCell(x, y);
    const snapped = this.findNearestValidCell(start.cx, start.cy, domain, maxRadiusCells, predicate);
    return snapped ? this.cellToWorld(snapped.cx, snapped.cy) : { x, y };
  }

  /**
   * Finds the nearest `COASTAL_DOCK` water cell around a target point for beach landings.
   */
  public findNearestCoastalDockPoint(target: Point, predicate?: (pt: Point) => boolean): Point {
    return this.findNearestClearWorldPoint(
      target.x,
      target.y,
      'dock',
      predicate,
      NAVIGATION_CONFIG.bfsSnapMaxRadiusCells + 8,
    );
  }

  /**
   * Picks the nearest free `LAND_WALKABLE` beach cell adjacent to a docked Transporter.
   */
  public findAdjacentBeachLandingPoint(
    shipPos: Point,
    landmassOutline?: readonly Point[],
  ): Point {
    const pred = landmassOutline
      ? (pt: Point) => pointInPolygon(pt, landmassOutline)
      : undefined;
    return this.findNearestClearWorldPoint(shipPos.x, shipPos.y, 'land', pred, 10);
  }

  /**
   * Picks a guaranteed unobstructed spawn coordinate around a Barracks perimeter.
   */
  public findSafeBarracksSpawn(
    barracksX: number,
    barracksY: number,
    preferredAngle: number,
    landmassOutline?: readonly Point[],
  ): Point {
    const { barracksStartRadiusPx, barracksStepPx, barracksMaxRings } =
      NAVIGATION_CONFIG.spawnSearchRings;
    const onLand = landmassOutline
      ? (pt: Point) => pointInPolygon(pt, landmassOutline)
      : undefined;

    for (let ring = 0; ring < barracksMaxRings; ring++) {
      const r = barracksStartRadiusPx + ring * barracksStepPx;
      const samples = 12;
      for (let i = 0; i < samples; i++) {
        const ang = preferredAngle + (i / samples) * Math.PI * 2;
        const px = barracksX + Math.cos(ang) * r;
        const py = barracksY + Math.sin(ang) * r;
        if (this.isWorldPointTraversable(px, py, 'land') && (!onLand || onLand({ x: px, y: py }))) {
          return { x: px, y: py };
        }
      }
    }
    return this.findNearestClearWorldPoint(barracksX, barracksY, 'land', onLand);
  }

  /**
   * Picks a guaranteed unobstructed water spawn coordinate around a Naval Yard slipway.
   */
  public findSafeNavalSpawn(
    anchorX: number,
    anchorY: number,
    occupiedPositions: readonly Point[],
    minSpacingPx = NAVIGATION_CONFIG.navalSeparationRadiusPx,
  ): Point {
    const { yardStartRadiusPx, yardStepPx, yardMaxRings } = NAVIGATION_CONFIG.spawnSearchRings;
    const base = this.findNearestClearWorldPoint(anchorX, anchorY, 'water', undefined, 24);
    for (let ring = 0; ring < yardMaxRings; ring++) {
      const r = ring === 0 ? 0 : yardStartRadiusPx + (ring - 1) * yardStepPx;
      const samples = ring === 0 ? 1 : 12;
      for (let i = 0; i < samples; i++) {
        const ang = (i / samples) * Math.PI * 2;
        const px = base.x + Math.cos(ang) * r;
        const py = base.y + Math.sin(ang) * r;
        if (!this.isWorldPointTraversable(px, py, 'water')) continue;
        const crowded = occupiedPositions.some((p) => Math.hypot(p.x - px, p.y - py) < minSpacingPx);
        if (!crowded) return { x: px, y: py };
      }
    }
    return base;
  }

  /**
   * Returns true if any segment of `waypoints` passes through or near `(x, y, radius)`.
   */
  public doesPathIntersectCircle(
    waypoints: readonly Point[],
    x: number,
    y: number,
    radius: number,
  ): boolean {
    if (waypoints.length === 0) return false;
    const rSq = (radius + this.cellSize * 0.5) ** 2;
    for (let i = 0; i < waypoints.length; i++) {
      const pt = waypoints[i];
      const dx = pt.x - x;
      const dy = pt.y - y;
      if (dx * dx + dy * dy <= rSq) return true;
      if (i > 0) {
        const a = waypoints[i - 1];
        const abx = pt.x - a.x;
        const aby = pt.y - a.y;
        const abLenSq = abx * abx + aby * aby;
        if (abLenSq > 1e-4) {
          const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / abLenSq));
          const px = a.x + abx * t;
          const py = a.y + aby * t;
          if ((px - x) * (px - x) + (py - y) * (py - y) <= rSq) return true;
        }
      }
    }
    return false;
  }
}

/**
 * Builds the deterministic `NavGrid` for a Sector Drop world.
 */
export function buildSectorDropNavGrid(
  world: WorldData,
  landObstacles: readonly SolidObstacle[],
  waterObstacles: readonly WaterObstacle[],
  preplacedBuildings: readonly { x: number; y: number; radius?: number }[] = [],
): NavGrid {
  const grid = new NavGrid(world.worldWidth, world.worldHeight, NAVIGATION_CONFIG.cellSizePx);
  const landPolys = world.chunks.flatMap((c) => c.landmasses.map((lm) => lm.outline));
  grid.bakeStaticTerrain(landPolys, landObstacles, waterObstacles);
  for (const b of preplacedBuildings) {
    grid.setFootprintBlocked(
      b.x,
      b.y,
      b.radius ?? NAVIGATION_CONFIG.preplacedBuildingRadiusPx,
      true,
    );
  }
  return grid;
}

/**
 * Builds the deterministic `NavGrid` for a Hell Command map.
 */
export function buildHellCommandNavGrid(
  map: { width: number; height: number; landmass: Point[] },
  landObstacles: readonly SolidObstacle[],
): NavGrid {
  const grid = new NavGrid(map.width, map.height, NAVIGATION_CONFIG.cellSizePx);
  grid.bakeStaticTerrain([map.landmass], landObstacles, []);
  return grid;
}
