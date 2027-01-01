import { NAVIGATION_CONFIG, type NavDomain } from '@/src/config/navigationConfig';
import type { Point } from '@/src/engine/types';
import type { NavGrid } from './NavGrid';

interface CachedPathEntry {
  waypoints: Point[];
  goalX: number;
  goalY: number;
  domain: 'land' | 'water';
  lastRepathSec: number;
  dirty: boolean;
}

interface PendingPathRequest {
  entityId: string;
  from: Point;
  to: Point;
  domain: 'land' | 'water';
  nowSec: number;
}

/** Allocation-light binary min-heap keyed by priority (`fScore`). */
class MinHeap {
  private nodes: number[] = [];
  private scores: number[] = [];

  public get size(): number {
    return this.nodes.length;
  }

  public clear(): void {
    this.nodes.length = 0;
    this.scores.length = 0;
  }

  public push(nodeIdx: number, score: number): void {
    const i = this.nodes.length;
    this.nodes.push(nodeIdx);
    this.scores.push(score);
    this.bubbleUp(i);
  }

  public pop(): number {
    const top = this.nodes[0];
    const lastNode = this.nodes.pop()!;
    const lastScore = this.scores.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.scores[0] = lastScore;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.scores[i] >= this.scores[parent]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private sinkDown(idx: number): void {
    let i = idx;
    const n = this.nodes.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && this.scores[left] < this.scores[smallest]) smallest = left;
      if (right < n && this.scores[right] < this.scores[smallest]) smallest = right;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  private swap(a: number, b: number): void {
    const tn = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = tn;
    const ts = this.scores[a];
    this.scores[a] = this.scores[b];
    this.scores[b] = ts;
  }
}

const SQRT2 = Math.SQRT2;
const NEIGHBORS_8 = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, SQRT2],
  [-1, 1, SQRT2],
  [1, -1, SQRT2],
  [-1, -1, SQRT2],
] as const;

/**
 * Reusable, allocation-light 8-directional A* Pathfinder with:
 * - Strict diagonal corner-cutting prevention
 * - Line-of-sight string-pulling (smooth natural routes without zigzags)
 * - BFS spiral goal/start snapping
 * - Throttled FIFO per-tick budget for steady 60fps with 100+ active units
 */
export class Pathfinder {
  private readonly grid: NavGrid;
  private readonly heap = new MinHeap();
  private readonly gScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closedStamp: Uint32Array;
  private currentStamp = 0;

  private readonly pathCache = new Map<string, CachedPathEntry>();
  private readonly pendingQueue: PendingPathRequest[] = [];
  private readonly queuedIds = new Set<string>();
  private searchesUsedThisTick = 0;

  constructor(grid: NavGrid) {
    this.grid = grid;
    const total = grid.cols * grid.rows;
    this.gScore = new Float32Array(total);
    this.cameFrom = new Int32Array(total);
    this.stamp = new Uint32Array(total);
    this.closedStamp = new Uint32Array(total);
  }

  public getGrid(): NavGrid {
    return this.grid;
  }

  public clear(): void {
    this.pathCache.clear();
    this.pendingQueue.length = 0;
    this.queuedIds.clear();
    this.searchesUsedThisTick = 0;
  }

  public clearEntity(entityId: string): void {
    this.pathCache.delete(entityId);
    this.queuedIds.delete(entityId);
  }

  /**
   * Call once at the start of each simulation tick to reset the A* budget
   * and drain queued FIFO repath requests up to `maxPathSearchesPerTick`.
   */
  public beginTick(): void {
    this.searchesUsedThisTick = 0;
    const cap = NAVIGATION_CONFIG.maxPathSearchesPerTick;
    while (this.pendingQueue.length > 0 && this.searchesUsedThisTick < cap) {
      const req = this.pendingQueue.shift()!;
      this.queuedIds.delete(req.entityId);
      const pts = this.findPath(req.from, req.to, req.domain);
      this.pathCache.set(req.entityId, {
        waypoints: pts,
        goalX: req.to.x,
        goalY: req.to.y,
        domain: req.domain,
        lastRepathSec: req.nowSec,
        dirty: false,
      });
      this.searchesUsedThisTick += 1;
    }
  }

  /**
   * Marks any cached path intersecting a newly placed/removed building footprint as dirty
   * so active units immediately repath cleanly around the updated layout.
   */
  public invalidateIntersectingPaths(x: number, y: number, radius: number): void {
    for (const entry of this.pathCache.values()) {
      if (this.grid.doesPathIntersectCircle(entry.waypoints, x, y, radius)) {
        entry.dirty = true;
      }
    }
  }

  /**
   * Returns a cached smoothed path for `entityId`, repathing only when throttled interval
   * expires, the goal shifts significantly, or a dynamic building invalidates the route.
   * Respects the per-tick FIFO search budget for rock-solid 60fps performance.
   */
  public requestPath(
    entityId: string,
    from: Point,
    to: Point,
    domain: 'land' | 'water',
    nowSec: number,
    force = false,
  ): Point[] {
    const existing = this.pathCache.get(entityId);
    const goalMoved =
      !existing ||
      existing.domain !== domain ||
      Math.hypot(existing.goalX - to.x, existing.goalY - to.y) >=
        NAVIGATION_CONFIG.repathTargetMoveThresholdPx;
    const intervalElapsed =
      !existing || nowSec - existing.lastRepathSec >= NAVIGATION_CONFIG.repathIntervalSec;

    const needsRepath = force || !existing || existing.dirty || (goalMoved && intervalElapsed) || (existing.waypoints.length === 0 && intervalElapsed);

    if (needsRepath) {
      const cap = NAVIGATION_CONFIG.maxPathSearchesPerTick;
      if (force || this.searchesUsedThisTick < cap) {
        this.searchesUsedThisTick += 1;
        this.queuedIds.delete(entityId);
        const pts = this.findPath(from, to, domain);
        this.pathCache.set(entityId, {
          waypoints: pts,
          goalX: to.x,
          goalY: to.y,
          domain,
          lastRepathSec: nowSec,
          dirty: false,
        });
        return pts;
      } else if (!this.queuedIds.has(entityId)) {
        this.queuedIds.add(entityId);
        this.pendingQueue.push({ entityId, from, to, domain, nowSec });
      }
    }

    return existing ? existing.waypoints : [to];
  }

  /**
   * Pops reached waypoints from an entity's cached path.
   */
  public advanceEntityPath(entityId: string, pos: Point, arrivalRadiusPx: number): Point | null {
    const entry = this.pathCache.get(entityId);
    if (!entry || entry.waypoints.length === 0) return null;
    while (entry.waypoints.length > 0) {
      const wp = entry.waypoints[0];
      if (Math.hypot(wp.x - pos.x, wp.y - pos.y) <= arrivalRadiusPx) {
        entry.waypoints.shift();
      } else {
        return wp;
      }
    }
    return null;
  }

  public findLandPath(from: Point, to: Point): Point[] {
    return this.findPath(from, to, 'land');
  }

  public findWaterPath(from: Point, to: Point): Point[] {
    return this.findPath(from, to, 'water');
  }

  /**
   * Routes a Navy Transporter to the nearest `COASTAL_DOCK` cell adjacent to `targetLandPt`.
   */
  public findCoastalDockPath(from: Point, targetLandPt: Point): {
    dockPoint: Point;
    waypoints: Point[];
  } {
    const dockPoint = this.grid.findNearestCoastalDockPoint(targetLandPt);
    const waypoints = this.findWaterPath(from, dockPoint);
    return { dockPoint, waypoints };
  }

  /**
   * Grid supercover line-of-sight check ensuring straight-line segments never clip
   * blocked cells or tight diagonal corners of trees/mountains/buildings.
   */
  public hasClearLineOfSight(a: Point, b: Point, domain: NavDomain): boolean {
    const cellSize = this.grid.cellSize;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist < cellSize * 0.5) return this.grid.isWorldPointTraversable(b.x, b.y, domain);

    const steps = Math.max(2, Math.ceil(dist / (cellSize * 0.45)));
    let prevCell = this.grid.worldToCell(a.x, a.y);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const cur = this.grid.worldToCell(px, py);
      if (!this.grid.isTraversable(cur.cx, cur.cy, domain)) return false;
      // Diagonal transition guard: disallow grazing blocked corners
      if (cur.cx !== prevCell.cx && cur.cy !== prevCell.cy) {
        if (
          !this.grid.isTraversable(cur.cx, prevCell.cy, domain) ||
          !this.grid.isTraversable(prevCell.cx, cur.cy, domain)
        ) {
          return false;
        }
      }
      prevCell = cur;
    }
    return true;
  }

  /**
   * Line-of-sight string-pulling to strip redundant intermediate grid cells
   * so units move in crisp natural straight/diagonal lines.
   */
  public smoothPath(rawPoints: Point[], domain: NavDomain): Point[] {
    if (rawPoints.length <= 2) return rawPoints;
    const smoothed: Point[] = [rawPoints[0]];
    let anchor = 0;

    while (anchor < rawPoints.length - 1) {
      let furthest = anchor + 1;
      for (let probe = rawPoints.length - 1; probe > anchor + 1; probe--) {
        if (this.hasClearLineOfSight(rawPoints[anchor], rawPoints[probe], domain)) {
          furthest = probe;
          break;
        }
      }
      smoothed.push(rawPoints[furthest]);
      anchor = furthest;
    }
    return smoothed;
  }

  /**
   * Computes a smooth 8-directional A* path across `domain`, snapping blocked start/goal
   * positions to the nearest valid cell automatically via BFS spiral search.
   */
  public findPath(
    from: Point,
    to: Point,
    domain: 'land' | 'water',
    maxNodes: number = NAVIGATION_CONFIG.maxAStarNodes,
  ): Point[] {
    const startRaw = this.grid.worldToCell(from.x, from.y);
    const goalRaw = this.grid.worldToCell(to.x, to.y);

    const start = this.grid.findNearestValidCell(startRaw.cx, startRaw.cy, domain);
    const goal = this.grid.findNearestValidCell(goalRaw.cx, goalRaw.cy, domain);
    if (!start || !goal) return [to];

    const startWorld =
      start.cx === startRaw.cx && start.cy === startRaw.cy
        ? from
        : this.grid.cellToWorld(start.cx, start.cy);
    const goalWorld =
      goal.cx === goalRaw.cx && goal.cy === goalRaw.cy
        ? to
        : this.grid.cellToWorld(goal.cx, goal.cy);

    if (start.cx === goal.cx && start.cy === goal.cy) {
      return [goalWorld];
    }

    // Fast path: clear direct line-of-sight skips A* completely!
    if (this.hasClearLineOfSight(startWorld, goalWorld, domain)) {
      return [goalWorld];
    }

    // Increment stamp (wraps cleanly without clearing arrays)
    this.currentStamp = (this.currentStamp + 1) >>> 0;
    if (this.currentStamp === 0) {
      this.stamp.fill(0);
      this.closedStamp.fill(0);
      this.currentStamp = 1;
    }
    const openStamp = this.currentStamp;
    const cols = this.grid.cols;
    const startIdx = start.cy * cols + start.cx;
    const goalIdx = goal.cy * cols + goal.cx;

    this.heap.clear();
    this.stamp[startIdx] = openStamp;
    this.gScore[startIdx] = 0;
    this.cameFrom[startIdx] = -1;
    this.heap.push(startIdx, octileHeuristic(start.cx, start.cy, goal.cx, goal.cy));

    let expanded = 0;
    let bestFallbackIdx = startIdx;
    let bestFallbackH = octileHeuristic(start.cx, start.cy, goal.cx, goal.cy);
    let found = false;

    while (this.heap.size > 0 && expanded < maxNodes) {
      const current = this.heap.pop();
      if (this.closedStamp[current] === openStamp) continue;
      this.closedStamp[current] = openStamp;
      expanded += 1;

      if (current === goalIdx) {
        found = true;
        break;
      }

      const cx = current % cols;
      const cy = (current - cx) / cols;
      const curG = this.gScore[current];

      for (let d = 0; d < NEIGHBORS_8.length; d++) {
        const dx = NEIGHBORS_8[d][0];
        const dy = NEIGHBORS_8[d][1];
        const cost = NEIGHBORS_8[d][2];
        const nx = cx + dx;
        const ny = cy + dy;

        if (!this.grid.isTraversable(nx, ny, domain)) continue;

        // Strict diagonal corner-cutting prevention
        if (dx !== 0 && dy !== 0) {
          if (
            !this.grid.isTraversable(cx + dx, cy, domain) ||
            !this.grid.isTraversable(cx, cy + dy, domain)
          ) {
            continue;
          }
        }

        const nIdx = ny * cols + nx;
        if (this.closedStamp[nIdx] === openStamp) continue;

        const tentativeG = curG + cost;
        if (this.stamp[nIdx] !== openStamp || tentativeG < this.gScore[nIdx]) {
          this.stamp[nIdx] = openStamp;
          this.gScore[nIdx] = tentativeG;
          this.cameFrom[nIdx] = current;
          const h = octileHeuristic(nx, ny, goal.cx, goal.cy);
          if (h < bestFallbackH) {
            bestFallbackH = h;
            bestFallbackIdx = nIdx;
          }
          this.heap.push(nIdx, tentativeG + h);
        }
      }
    }

    const endIdx = found ? goalIdx : bestFallbackIdx;
    if (endIdx === startIdx) return [goalWorld];

    // Reconstruct raw cell centers
    const raw: Point[] = [];
    let cursor = endIdx;
    let guard = 0;
    while (cursor !== -1 && cursor !== startIdx && guard < cols * this.grid.rows) {
      const rx = cursor % cols;
      const ry = (cursor - rx) / cols;
      raw.push(this.grid.cellToWorld(rx, ry));
      cursor = this.cameFrom[cursor];
      guard += 1;
    }
    raw.reverse();
    if (found && raw.length > 0) {
      raw[raw.length - 1] = goalWorld;
    }

    // String-pull from `startWorld` through raw points, then drop `startWorld`
    const smoothedWithStart = this.smoothPath([startWorld, ...raw], domain);
    return smoothedWithStart.length > 1 ? smoothedWithStart.slice(1) : [goalWorld];
  }
}

function octileHeuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);
  const diag = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diag;
  return straight + diag * SQRT2;
}
