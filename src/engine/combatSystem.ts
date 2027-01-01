import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { WORLD_CONFIG } from '@/src/config/worldConfig';
import { pointInPolygon } from './geometry';
import type {
  AaTracer,
  AirUnit,
  ChunkRuntimeState,
  LandmassData,
  Point,
  StructureInstance,
} from './types';

export function isPointInAnyLandmass(pt: Point, chunks: ChunkRuntimeState[]): boolean {
  for (const ch of chunks) {
    if (
      pt.x < ch.data.bounds.minX - 4 ||
      pt.x > ch.data.bounds.maxX + 4 ||
      pt.y < ch.data.bounds.minY - 4 ||
      pt.y > ch.data.bounds.maxY + 4
    ) {
      continue;
    }
    for (const lm of ch.data.landmasses) {
      if (
        pt.x < lm.bounds.minX ||
        pt.x > lm.bounds.maxX ||
        pt.y < lm.bounds.minY ||
        pt.y > lm.bounds.maxY
      ) {
        continue;
      }
      if (pointInPolygon(pt, lm.outline)) return true;
    }
  }
  return false;
}

export function findLandmassById(
  landmassId: string,
  chunks: ChunkRuntimeState[],
): LandmassData | null {
  for (const ch of chunks) {
    const found = ch.data.landmasses.find((l) => l.id === landmassId);
    if (found) return found;
  }
  return null;
}

export function findLandmassAtPoint(
  pt: Point,
  chunks: ChunkRuntimeState[],
): LandmassData | null {
  for (const ch of chunks) {
    if (
      pt.x < ch.data.bounds.minX ||
      pt.x > ch.data.bounds.maxX ||
      pt.y < ch.data.bounds.minY ||
      pt.y > ch.data.bounds.maxY
    ) {
      continue;
    }
    for (const lm of ch.data.landmasses) {
      if (
        pt.x < lm.bounds.minX ||
        pt.x > lm.bounds.maxX ||
        pt.y < lm.bounds.minY ||
        pt.y > lm.bounds.maxY
      ) {
        continue;
      }
      if (pointInPolygon(pt, lm.outline)) return lm;
    }
  }
  return null;
}

export function clampWorldWaterPoint(pt: Point, margin = 20): Point {
  return {
    x: Math.max(margin, Math.min(WORLD_CONFIG.worldWidth - margin, pt.x)),
    y: Math.max(margin, Math.min(WORLD_CONFIG.worldHeight - margin, pt.y)),
  };
}

/**
 * Finds the nearest open-water point to `target` using expanding radial rings.
 * Returns `target` itself if it is already in open water.
 */
export function findNearestOpenWaterPoint(
  target: Point,
  chunks: ChunkRuntimeState[],
): Point {
  const clamped = clampWorldWaterPoint(target, 22);
  if (!isPointInAnyLandmass(clamped, chunks)) return clamped;

  for (let r = 18; r <= 320; r += 16) {
    const samples = Math.max(12, Math.floor((Math.PI * 2 * r) / 24));
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const cand = clampWorldWaterPoint({
        x: clamped.x + Math.cos(a) * r,
        y: clamped.y + Math.sin(a) * r,
      });
      if (!isPointInAnyLandmass(cand, chunks)) {
        return cand;
      }
    }
  }
  return { x: 26, y: 26 };
}

/**
 * Returns the nearest vertex along a landmass outline to a reference point (for beach landing).
 */
export function findNearestCoastPointOnLandmass(
  lm: LandmassData,
  fromPt: Point,
): Point {
  let best = lm.outline[0] ?? lm.center;
  let bestDist = Infinity;
  for (const v of lm.outline) {
    const d = Math.hypot(v.x - fromPt.x, v.y - fromPt.y);
    if (d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  // Nudge slightly inward toward landmass center so unloaded squads spawn firmly on land
  const dx = lm.center.x - best.x;
  const dy = lm.center.y - best.y;
  const len = Math.hypot(dx, dy) || 1;
  return {
    x: best.x + (dx / len) * 14,
    y: best.y + (dy / len) * 14,
  };
}

/**
 * Lightweight water-only grid A* pathfinder (64px cell size over 2048x2048 = 32x32 grid)
 * so naval ships cleanly sail around continents and islands instead of cutting across land.
 */
const NAV_CELL = 64;
const NAV_GRID = Math.ceil(WORLD_CONFIG.worldWidth / NAV_CELL); // 32

export function computeWaterWaypoints(
  start: Point,
  rawGoal: Point,
  chunks: ChunkRuntimeState[],
): Point[] {
  const goal = findNearestOpenWaterPoint(rawGoal, chunks);
  const directDist = Math.hypot(goal.x - start.x, goal.y - start.y);

  // Fast path: straight unobstructed line over water
  if (isWaterSegmentClear(start, goal, chunks)) {
    return [goal];
  }
  if (directDist < 24) return [goal];

  const toCell = (p: Point) => ({
    gx: Math.max(0, Math.min(NAV_GRID - 1, Math.floor(p.x / NAV_CELL))),
    gy: Math.max(0, Math.min(NAV_GRID - 1, Math.floor(p.y / NAV_CELL))),
  });
  const sCell = toCell(start);
  const gCell = toCell(goal);

  const blocked = new Uint8Array(NAV_GRID * NAV_GRID);
  for (let gy = 0; gy < NAV_GRID; gy++) {
    for (let gx = 0; gx < NAV_GRID; gx++) {
      if ((gx === sCell.gx && gy === sCell.gy) || (gx === gCell.gx && gy === gCell.gy)) {
        continue;
      }
      const cx = (gx + 0.5) * NAV_CELL;
      const cy = (gy + 0.5) * NAV_CELL;
      if (isPointInAnyLandmass({ x: cx, y: cy }, chunks)) {
        blocked[gy * NAV_GRID + gx] = 1;
      }
    }
  }

  const key = (gx: number, gy: number) => gy * NAV_GRID + gx;
  const startK = key(sCell.gx, sCell.gy);
  const goalK = key(gCell.gx, gCell.gy);
  const open: number[] = [startK];
  const inOpen = new Uint8Array(NAV_GRID * NAV_GRID);
  inOpen[startK] = 1;
  const closed = new Uint8Array(NAV_GRID * NAV_GRID);
  const cameFrom = new Int32Array(NAV_GRID * NAV_GRID).fill(-1);
  const gScore = new Float32Array(NAV_GRID * NAV_GRID).fill(1e9);
  const fScore = new Float32Array(NAV_GRID * NAV_GRID).fill(1e9);
  gScore[startK] = 0;
  fScore[startK] = Math.hypot(gCell.gx - sCell.gx, gCell.gy - sCell.gy);

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

  let found = false;
  let iter = 0;
  while (open.length > 0 && iter++ < 600) {
    let bestIdx = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i++) {
      const f = fScore[open[i]];
      if (f < bestF) {
        bestF = f;
        bestIdx = i;
      }
    }
    const curr = open.splice(bestIdx, 1)[0];
    inOpen[curr] = 0;
    if (curr === goalK) {
      found = true;
      break;
    }
    closed[curr] = 1;
    const cx = curr % NAV_GRID;
    const cy = Math.floor(curr / NAV_GRID);

    for (const [dx, dy, stepCost] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= NAV_GRID || ny < 0 || ny >= NAV_GRID) continue;
      const nk = key(nx, ny);
      if (closed[nk] || blocked[nk]) continue;
      const tentative = gScore[curr] + stepCost;
      if (tentative < gScore[nk]) {
        cameFrom[nk] = curr;
        gScore[nk] = tentative;
        fScore[nk] = tentative + Math.hypot(gCell.gx - nx, gCell.gy - ny);
        if (!inOpen[nk]) {
          open.push(nk);
          inOpen[nk] = 1;
        }
      }
    }
  }

  if (!found) {
    return [goal];
  }

  const rawPts: Point[] = [];
  let cur = goalK;
  while (cur !== -1 && cur !== startK) {
    const gx = cur % NAV_GRID;
    const gy = Math.floor(cur / NAV_GRID);
    rawPts.push({ x: (gx + 0.5) * NAV_CELL, y: (gy + 0.5) * NAV_CELL });
    cur = cameFrom[cur];
  }
  rawPts.reverse();
  if (rawPts.length > 0) rawPts[rawPts.length - 1] = goal;
  else rawPts.push(goal);

  // Light greedy smoothing to remove staircase jags
  const smooth: Point[] = [];
  let anchor = start;
  let idx = 0;
  while (idx < rawPts.length) {
    let farthest = idx;
    for (let j = rawPts.length - 1; j > idx; j--) {
      if (isWaterSegmentClear(anchor, rawPts[j], chunks)) {
        farthest = j;
        break;
      }
    }
    smooth.push(rawPts[farthest]);
    anchor = rawPts[farthest];
    idx = farthest + 1;
  }
  return smooth;
}

export function isWaterSegmentClear(
  a: Point,
  b: Point,
  chunks: ChunkRuntimeState[],
): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(2, Math.ceil(dist / 24));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (isPointInAnyLandmass(p, chunks)) return false;
  }
  return true;
}

export interface AaTurretCallbacks {
  getFactionColor: (factionId: string) => string;
  onDamageJet: (jetId: string, attackerId: string, rawDamage: number, armorPiercing: number) => void;
  onFireVfx?: (tracer: AaTracer) => void;
}

/**
 * Pure TypeScript Anti-Air & tracer manager shared by Solo `GameEngine` and MP `SectorRoomEngine`.
 */
export class CombatSystem {
  tracers: AaTracer[] = [];
  private tracerSeq = 1;

  clear() {
    this.tracers = [];
    this.tracerSeq = 1;
  }

  emitTracer(
    ownerId: string,
    colorHex: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationSec = 0.22,
  ): AaTracer {
    const tracer: AaTracer = {
      id: `aa-${this.tracerSeq++}`,
      ownerId,
      colorHex,
      x1,
      y1,
      x2,
      y2,
      ageSec: 0,
      durationSec,
    };
    this.tracers.push(tracer);
    if (this.tracers.length > 64) this.tracers.shift();
    return tracer;
  }

  updateTracers(dt: number) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].ageSec += dt;
      if (this.tracers[i].ageSec >= this.tracers[i].durationSec) {
        this.tracers.splice(i, 1);
      }
    }
  }

  updateAaTurrets(
    dt: number,
    chunks: ChunkRuntimeState[],
    jets: AirUnit[],
    callbacks: AaTurretCallbacks,
  ) {
    const cfg = COMBAT_CONFIG.aaTurret;
    for (const ch of chunks) {
      for (const st of ch.structures) {
        if (st.type !== 'aa-turret') continue;
        if (st.pulseTimer > 0) st.pulseTimer = Math.max(0, st.pulseTimer - dt * 2.2);
        if (st.damageFlashTimer > 0) {
          st.damageFlashTimer = Math.max(0, st.damageFlashTimer - dt * 3.5);
        }
        if (st.fireCooldownSec > 0) {
          st.fireCooldownSec = Math.max(0, st.fireCooldownSec - dt);
        }

        // Find nearest airborne enemy jet within AA range
        let targetJet: AirUnit | null = null;
        let bestDist = cfg.rangePx;
        for (const jet of jets) {
          if (jet.ownerId === st.ownerId) continue;
          if (jet.state === 'CRASHING' || jet.state === 'REFUELING' || jet.state === 'LANDING') {
            continue;
          }
          const d = Math.hypot(jet.x - st.x, jet.y - st.y);
          if (d <= bestDist) {
            bestDist = d;
            targetJet = jet;
          }
        }

        if (!targetJet) continue;
        st.turretAngle = Math.atan2(targetJet.y - st.y, targetJet.x - st.x);

        if (st.fireCooldownSec <= 0) {
          st.fireCooldownSec = cfg.fireRateSec;
          st.pulseTimer = 0.65;
          const color = callbacks.getFactionColor(st.ownerId);
          const tracer = this.emitTracer(
            st.ownerId,
            color,
            st.x + Math.cos(st.turretAngle) * 10,
            st.y + Math.sin(st.turretAngle) * 10,
            targetJet.x,
            targetJet.y,
            0.22,
          );
          callbacks.onFireVfx?.(tracer);
          callbacks.onDamageJet(targetJet.id, st.ownerId, cfg.damage, cfg.armorPiercing);
        }
      }
    }
  }

  /** Helper used by tests/UI to inspect AA structures on the map. */
  static getStructureById(
    chunks: ChunkRuntimeState[],
    structureId: string,
  ): StructureInstance | null {
    for (const ch of chunks) {
      const found = ch.structures.find((s) => s.id === structureId);
      if (found) return found;
    }
    return null;
  }
}
