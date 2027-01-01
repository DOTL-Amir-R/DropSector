import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import type { SolidObstacle } from '@/src/engine/environment/ObstaclePlacer';
import type { Point } from '@/src/engine/types';

export type ObstacleKind = SolidObstacle['kind'];

const DEFAULT_BUILDING_BLOCKED_KINDS = new Set<ObstacleKind>(
  ENVIRONMENT_CONFIG.collision.buildingBlockedCategories,
);

/**
 * Runtime solid footprint for pre-placed landmarks, Barracks, Airports, AA Turrets, and Naval Yards.
 * Supports both circular footprints and optional axis-aligned rectangles (`isAabb: true`).
 */
export interface BuildingCollider {
  id: string;
  x: number;
  y: number;
  radius: number;
  isAabb?: boolean;
  halfW?: number;
  halfH?: number;
}

/**
 * Pushes a circular entity cleanly out of all overlapping solid buildings (circle or AABB).
 * Returns true if any collision resolution occurred.
 */
export function resolveCircleAgainstBuildings(
  entity: { x: number; y: number },
  entityRadius: number,
  buildings: readonly BuildingCollider[],
): boolean {
  if (buildings.length === 0) return false;
  let collided = false;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.isAabb && b.halfW != null && b.halfH != null) {
      const closestX = Math.max(b.x - b.halfW, Math.min(entity.x, b.x + b.halfW));
      const closestY = Math.max(b.y - b.halfH, Math.min(entity.y, b.y + b.halfH));
      const dx = entity.x - closestX;
      const dy = entity.y - closestY;
      const distSq = dx * dx + dy * dy;
      if (distSq >= entityRadius * entityRadius) continue;
      collided = true;
      const dist = Math.sqrt(distSq);
      if (dist < 1e-4) {
        // Entity center is inside the AABB — push along minimum penetration axis
        const penLeft = Math.abs(entity.x - (b.x - b.halfW));
        const penRight = Math.abs(b.x + b.halfW - entity.x);
        const penTop = Math.abs(entity.y - (b.y - b.halfH));
        const penBottom = Math.abs(b.y + b.halfH - entity.y);
        const minPen = Math.min(penLeft, penRight, penTop, penBottom);
        if (minPen === penLeft) entity.x = b.x - b.halfW - entityRadius;
        else if (minPen === penRight) entity.x = b.x + b.halfW + entityRadius;
        else if (minPen === penTop) entity.y = b.y - b.halfH - entityRadius;
        else entity.y = b.y + b.halfH + entityRadius;
      } else {
        const push = entityRadius - dist;
        entity.x += (dx / dist) * push;
        entity.y += (dy / dist) * push;
      }
    } else {
      const dx = entity.x - b.x;
      const dy = entity.y - b.y;
      const minDist = b.radius + entityRadius;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) continue;
      collided = true;
      const dist = Math.sqrt(distSq);
      if (dist < 1e-4) {
        entity.x = b.x + minDist;
      } else {
        const push = minDist - dist;
        entity.x += (dx / dist) * push;
        entity.y += (dy / dist) * push;
      }
    }
  }
  return collided;
}

/**
 * Returns true if a circle at `(x, y, radius)` overlaps any solid building collider.
 */
export function isBlockedByBuilding(
  x: number,
  y: number,
  radius: number,
  buildings: readonly BuildingCollider[],
): boolean {
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (b.isAabb && b.halfW != null && b.halfH != null) {
      const closestX = Math.max(b.x - b.halfW, Math.min(x, b.x + b.halfW));
      const closestY = Math.max(b.y - b.halfH, Math.min(y, b.y + b.halfH));
      const dx = x - closestX;
      const dy = y - closestY;
      if (dx * dx + dy * dy < radius * radius) return true;
    } else {
      const dx = x - b.x;
      const dy = y - b.y;
      const minDist = b.radius + radius;
      if (dx * dx + dy * dy < minDist * minDist) return true;
    }
  }
  return false;
}

/**
 * Lightweight Spatial Hash Grid for solid obstacles (mountains, cliffs, boulders, trees).
 * Shared identically by `GameEngine`, `HellCommandEngine`, and `SectorRoomEngine` (Multiplayer).
 */
export class ObstacleSpatialGrid {
  private readonly cellSize: number;
  private readonly cells = new Map<string, SolidObstacle[]>();
  public readonly obstacles: readonly SolidObstacle[];

  constructor(
    obstacles: readonly SolidObstacle[],
    cellSize = ENVIRONMENT_CONFIG.collision.spatialCellSizePx,
  ) {
    this.cellSize = Math.max(24, cellSize);
    this.obstacles = obstacles;
    for (const obs of obstacles) {
      const r = obs.collisionRadius;
      const minCx = Math.floor((obs.x - r) / this.cellSize);
      const maxCx = Math.floor((obs.x + r) / this.cellSize);
      const minCy = Math.floor((obs.y - r) / this.cellSize);
      const maxCy = Math.floor((obs.y + r) / this.cellSize);
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cx = minCx; cx <= maxCx; cx++) {
          const key = `${cx},${cy}`;
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = [];
            this.cells.set(key, bucket);
          }
          bucket.push(obs);
        }
      }
    }
  }

  /**
   * Queries all solid obstacles whose bounding cells overlap the circle `(x, y, radius)`.
   */
  public queryNearby(x: number, y: number, radius: number): SolidObstacle[] {
    if (this.obstacles.length === 0) return [];
    const minCx = Math.floor((x - radius) / this.cellSize);
    const maxCx = Math.floor((x + radius) / this.cellSize);
    const minCy = Math.floor((y - radius) / this.cellSize);
    const maxCy = Math.floor((y + radius) / this.cellSize);

    const seen = new Set<SolidObstacle>();
    const out: SolidObstacle[] = [];
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = this.cells.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (const obs of bucket) {
          if (seen.has(obs)) continue;
          seen.add(obs);
          out.push(obs);
        }
      }
    }
    return out;
  }

  /**
   * Resolves circle-vs-circle collisions so ground units & enemies smoothly slide along
   * mountains, rocks, and trees without ever clipping through them.
   */
  public resolveCircle(entity: { x: number; y: number }, entityRadius: number): boolean {
    let collided = false;
    const queryRadius = entityRadius + 36;
    for (let iter = 0; iter < 2; iter++) {
      const nearby = this.queryNearby(entity.x, entity.y, queryRadius);
      if (nearby.length === 0) break;
      let moved = false;
      for (const obs of nearby) {
        const dx = entity.x - obs.x;
        const dy = entity.y - obs.y;
        const minDist = obs.collisionRadius + entityRadius;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist) continue;
        collided = true;
        moved = true;
        const dist = Math.sqrt(distSq);
        if (dist < 1e-4) {
          entity.x = obs.x + minDist;
        } else {
          const push = minDist - dist;
          entity.x += (dx / dist) * push;
          entity.y += (dy / dist) * push;
        }
      }
      if (!moved) break;
    }
    return collided;
  }

  /**
   * Resolves circle collisions against BOTH static environment obstacles (mountains, rocks, trees)
   * and dynamic solid buildings (landmarks, Barracks, Airports, AA Turrets, Naval Yards).
   */
  public resolveCircleWithBuildings(
    entity: { x: number; y: number },
    entityRadius: number,
    buildings: readonly BuildingCollider[],
  ): boolean {
    let collided = false;
    for (let iter = 0; iter < 2; iter++) {
      const hitStatic = this.resolveCircle(entity, entityRadius);
      const hitBld = resolveCircleAgainstBuildings(entity, entityRadius, buildings);
      if (hitStatic || hitBld) {
        collided = true;
      } else {
        break;
      }
    }
    return collided;
  }

  /**
   * Computes a lightweight radial + tangential steering repulsion vector around nearby solid
   * obstacles so autonomous kiting units and patrolling enemies smoothly skirt around them.
   */
  public computeSteeringRepulsion(
    x: number,
    y: number,
    entityRadius: number,
    desiredDirX: number,
    desiredDirY: number,
  ): Point {
    const lookahead = ENVIRONMENT_CONFIG.collision.steeringLookaheadPx;
    const strength = ENVIRONMENT_CONFIG.collision.steeringStrength;
    const maxQuery = entityRadius + lookahead + 32;
    const nearby = this.queryNearby(x, y, maxQuery);
    if (nearby.length === 0) return { x: 0, y: 0 };

    let rx = 0;
    let ry = 0;
    for (const obs of nearby) {
      const dx = x - obs.x;
      const dy = y - obs.y;
      const dist = Math.hypot(dx, dy);
      const triggerDist = obs.collisionRadius + entityRadius + lookahead;
      if (dist >= triggerDist || dist < 1e-4) continue;

      const nx = dx / dist;
      const ny = dy / dist;
      const weight = (triggerDist - dist) / triggerDist;

      // Gentle radial push away from obstacle surface (never overpowering forward drive)
      const radialScale = Math.min(0.85, weight * strength * 0.65);
      rx += nx * radialScale;
      ry += ny * radialScale;

      // Smooth tangential slide around obstacle; deterministic side tie-breaker avoids dead-on oscillation
      const dot = desiredDirX * nx + desiredDirY * ny;
      if (dot < 0.05) {
        const cross = desiredDirX * ny - desiredDirY * nx;
        const obsHashSide = ((Math.round(obs.x * 7 + obs.y * 13) & 1) === 0 ? 1 : -1);
        const side = Math.abs(cross) > 0.22 ? (cross > 0 ? 1 : -1) : obsHashSide;
        const slideWeight = Math.max(0.55, weight) * strength * 1.15;
        rx += -desiredDirY * side * slideWeight;
        ry += desiredDirX * side * slideWeight;
      }
    }
    return { x: rx, y: ry };
  }

  /**
   * Checks whether a building or drop-zone footprint overlaps a blocking solid obstacle.
   * By default, mountains/cliffs and boulders/stone clusters block buildings.
   */
  public overlapsBlockingObstacle(
    x: number,
    y: number,
    footprintRadius: number,
    blockedKinds: ReadonlySet<ObstacleKind> = DEFAULT_BUILDING_BLOCKED_KINDS,
  ): SolidObstacle | null {
    const nearby = this.queryNearby(x, y, footprintRadius + 36);
    for (const obs of nearby) {
      if (!blockedKinds.has(obs.kind)) continue;
      const minDist = obs.collisionRadius + footprintRadius;
      const dx = x - obs.x;
      const dy = y - obs.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        return obs;
      }
    }
    return null;
  }

  /**
   * Nudges a spawn/drop point slightly outward along a deterministic spiral if it lands
   * inside any solid obstacle (respecting an optional landmass containment predicate).
   */
  public findNearestClearPoint(
    x: number,
    y: number,
    entityRadius: number,
    isValid?: (pt: Point) => boolean,
  ): Point {
    const candidate = { x, y };
    if (
      !this.queryNearby(x, y, entityRadius + 32).some(
        (obs) => Math.hypot(x - obs.x, y - obs.y) < obs.collisionRadius + entityRadius,
      ) &&
      (!isValid || isValid(candidate))
    ) {
      return candidate;
    }

    for (let ring = 1; ring <= 8; ring++) {
      const r = ring * 14;
      const steps = ring * 8;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const px = x + Math.cos(ang) * r;
        const py = y + Math.sin(ang) * r;
        if (isValid && !isValid({ x: px, y: py })) continue;
        const blocked = this.queryNearby(px, py, entityRadius + 32).some(
          (obs) => Math.hypot(px - obs.x, py - obs.y) < obs.collisionRadius + entityRadius,
        );
        if (!blocked) return { x: px, y: py };
      }
    }
    return candidate;
  }
}
