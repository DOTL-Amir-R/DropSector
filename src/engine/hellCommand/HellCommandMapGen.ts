import { HELL_COMMAND_CONFIG } from '@/src/config/hellCommandConfig';
import {
  computeBoundingBox,
  distanceToSegment,
  pointInPolygon,
} from '@/src/engine/geometry';
import { createSeededRng, randomBetween } from '@/src/engine/rng';
import type { Point } from '@/src/engine/types';
import { generateOrganicLandmassPolygon } from '@/src/engine/worldGenerator';
import type { HellCommandMapData, ObjectiveZone } from './types';

function minDistanceToCoast(pt: Point, polygon: Point[]): number {
  let minDist = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const d = distanceToSegment(pt, polygon[i], polygon[(i + 1) % polygon.length]);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

function clampInsideLandmass(pt: Point, polygon: Point[], center: Point, minMargin: number): Point {
  if (pointInPolygon(pt, polygon) && minDistanceToCoast(pt, polygon) >= minMargin) {
    return pt;
  }
  // Pull toward center along ray until comfortably inside the landmass
  for (let t = 0.08; t <= 1.0; t += 0.06) {
    const cand = {
      x: pt.x + (center.x - pt.x) * t,
      y: pt.y + (center.y - pt.y) * t,
    };
    if (pointInPolygon(cand, polygon) && minDistanceToCoast(cand, polygon) >= minMargin) {
      return cand;
    }
  }
  return { x: center.x, y: center.y };
}

function rollFreshLandmass(seed: number) {
  const { width, height, landmassRadiusMin, landmassRadiusMax, contourRatio } =
    HELL_COMMAND_CONFIG.world;
  const rng = createSeededRng(seed);
  const center: Point = {
    x: width * 0.5 + randomBetween(rng, -24, 24),
    y: height * 0.5 + randomBetween(rng, -18, 18),
  };
  const baseRadius = randomBetween(rng, landmassRadiusMin, landmassRadiusMax);

  // Use the project's existing organic landmass generator, then stretch horizontally for 1400x900 widescreen fit
  const raw = generateOrganicLandmassPolygon(center, baseRadius, rng);
  const xStretch = randomBetween(rng, 1.32, 1.48);
  const yStretch = randomBetween(rng, 0.94, 1.04);
  const maxHalfW = width * 0.5 - 38;
  const maxHalfH = height * 0.5 - 34;

  const landmass: Point[] = raw.map((p) => {
    const dx = (p.x - center.x) * xStretch;
    const dy = (p.y - center.y) * yStretch;
    const clampedX = Math.max(-maxHalfW, Math.min(maxHalfW, dx));
    const clampedY = Math.max(-maxHalfH, Math.min(maxHalfH, dy));
    return { x: center.x + clampedX, y: center.y + clampedY };
  });

  const contour: Point[] = landmass.map((p) => ({
    x: center.x + (p.x - center.x) * contourRatio,
    y: center.y + (p.y - center.y) * contourRatio,
  }));

  const bounds = computeBoundingBox(landmass);
  return { rng, center, landmass, contour, bounds };
}

/**
 * Generates a single large procedural organic landmass for HELL COMMAND with:
 * - 1 safe edge Drop Zone
 * - 3..5 well-spaced Blue Objective Rectangles
 * - 1 locked Yellow Extraction Zone
 * - Initial enemy patrol routes
 */
export function generateHellCommandMap(seed: number): HellCommandMapData {
  const cfg = HELL_COMMAND_CONFIG;
  const { rng, center, landmass, contour, bounds } = rollFreshLandmass(seed);

  // 1. Safe Drop Zone near a random edge inside the landmass
  const dropAngle = rng() * Math.PI * 2;
  const dropDir = { x: Math.cos(dropAngle), y: Math.sin(dropAngle) };
  let dropPt: Point = { x: center.x, y: center.y };
  for (let r = 340; r >= 120; r -= 18) {
    const cand = {
      x: center.x + dropDir.x * r * 1.15,
      y: center.y + dropDir.y * r * 0.85,
    };
    if (pointInPolygon(cand, landmass) && minDistanceToCoast(cand, landmass) >= 64) {
      dropPt = cand;
      break;
    }
  }
  dropPt = clampInsideLandmass(dropPt, landmass, center, 56);

  // 2. Yellow Extraction Zone opposite-ish from the Drop Zone
  const extAngle = dropAngle + Math.PI + randomBetween(rng, -0.7, 0.7);
  let extPt: Point = { x: center.x, y: center.y };
  for (let r = 320; r >= 110; r -= 18) {
    const cand = {
      x: center.x + Math.cos(extAngle) * r * 1.12,
      y: center.y + Math.sin(extAngle) * r * 0.82,
    };
    if (
      pointInPolygon(cand, landmass) &&
      minDistanceToCoast(cand, landmass) >= 72 &&
      Math.hypot(cand.x - dropPt.x, cand.y - dropPt.y) >= cfg.mission.extractionMinDistFromDropPx
    ) {
      extPt = cand;
      break;
    }
  }
  extPt = clampInsideLandmass(extPt, landmass, center, 62);

  // 3. Place 3..5 well-spaced Blue Objective Rectangles strictly inside the landmass
  const targetObjCount =
    cfg.mission.minObjectives +
    Math.floor(rng() * (cfg.mission.maxObjectives - cfg.mission.minObjectives + 1));
  const objectives: ObjectiveZone[] = [];
  const objW = cfg.mission.objectiveRectWidth;
  const objH = cfg.mission.objectiveRectHeight;
  const minMargin = 72;

  const isValidObjCenter = (pt: Point, spacing: number): boolean => {
    if (!pointInPolygon(pt, landmass)) return false;
    if (minDistanceToCoast(pt, landmass) < minMargin) return false;
    // Verify all 4 corners fit comfortably on land
    const corners: Point[] = [
      { x: pt.x - objW * 0.5, y: pt.y - objH * 0.5 },
      { x: pt.x + objW * 0.5, y: pt.y - objH * 0.5 },
      { x: pt.x + objW * 0.5, y: pt.y + objH * 0.5 },
      { x: pt.x - objW * 0.5, y: pt.y + objH * 0.5 },
    ];
    if (!corners.every((c) => pointInPolygon(c, landmass))) return false;
    if (Math.hypot(pt.x - dropPt.x, pt.y - dropPt.y) < 135) return false;
    if (Math.hypot(pt.x - extPt.x, pt.y - extPt.y) < 130) return false;
    for (const existing of objectives) {
      if (Math.hypot(pt.x - existing.x, pt.y - existing.y) < spacing) return false;
    }
    return true;
  };

  const spacingAttempts = [cfg.mission.objectiveMinSpacingPx, 165, 138, 112];
  for (const spacing of spacingAttempts) {
    for (let attempt = 0; attempt < 260 && objectives.length < targetObjCount; attempt++) {
      const cand: Point = {
        x: randomBetween(rng, bounds.minX + 70, bounds.maxX - 70),
        y: randomBetween(rng, bounds.minY + 70, bounds.maxY - 70),
      };
      if (!isValidObjCenter(cand, spacing)) continue;
      const idx = objectives.length + 1;
      objectives.push({
        id: `obj-${idx}`,
        label: `OBJ-${idx}`,
        x: Math.round(cand.x),
        y: Math.round(cand.y),
        width: objW,
        height: objH,
        progress: 0,
        completed: false,
        contested: false,
        moveAuthorized: false,
        authRequested: false,
        holdDelaySec: 0,
      });
    }
    if (objectives.length >= targetObjCount) break;
  }

  // Guaranteed fallback if narrow landmass yielded fewer than minObjectives
  while (objectives.length < cfg.mission.minObjectives) {
    const idx = objectives.length + 1;
    const angle = (idx / cfg.mission.minObjectives) * Math.PI * 2 + dropAngle + 0.5;
    const rawPt = {
      x: center.x + Math.cos(angle) * 145,
      y: center.y + Math.sin(angle) * 105,
    };
    const safePt = clampInsideLandmass(rawPt, landmass, center, 56);
    objectives.push({
      id: `obj-${idx}`,
      label: `OBJ-${idx}`,
      x: Math.round(safePt.x),
      y: Math.round(safePt.y),
      width: objW,
      height: objH,
      progress: 0,
      completed: false,
      contested: false,
      moveAuthorized: false,
      authRequested: false,
      holdDelaySec: 0,
    });
  }

  // Sort objectives greedily from Drop Zone so squad routes stay smooth & natural
  const ordered: ObjectiveZone[] = [];
  const remaining = [...objectives];
  let cursor = dropPt;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = Math.hypot(remaining[i].x - cursor.x, remaining[i].y - cursor.y);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    picked.label = `OBJ-${ordered.length + 1}`;
    ordered.push(picked);
    cursor = picked;
  }

  // 4. Generate enemy patrol routes scattered across the landmass (away from Drop Zone)
  const patrolRoutes: Point[][] = [];
  for (let g = 0; g < cfg.enemies.initialPatrolGroups; g++) {
    let anchor: Point = { x: center.x, y: center.y };
    const preferredObj = ordered[g % ordered.length];
    for (let attempt = 0; attempt < 80; attempt++) {
      const jitterX = randomBetween(rng, -110, 110);
      const jitterY = randomBetween(rng, -90, 90);
      const cand = {
        x: preferredObj.x + jitterX,
        y: preferredObj.y + jitterY,
      };
      if (
        pointInPolygon(cand, landmass) &&
        minDistanceToCoast(cand, landmass) >= 48 &&
        Math.hypot(cand.x - dropPt.x, cand.y - dropPt.y) >= 190
      ) {
        anchor = cand;
        break;
      }
    }

    const waypoints: Point[] = [];
    const wpCount = 3;
    const loopR = randomBetween(rng, 55, 95);
    const startA = rng() * Math.PI * 2;
    for (let w = 0; w < wpCount; w++) {
      const a = startA + (w / wpCount) * Math.PI * 2;
      const rawWp = {
        x: anchor.x + Math.cos(a) * loopR,
        y: anchor.y + Math.sin(a) * loopR,
      };
      waypoints.push(clampInsideLandmass(rawWp, landmass, center, 42));
    }
    patrolRoutes.push(waypoints);
  }

  return {
    seed,
    width: cfg.world.width,
    height: cfg.world.height,
    center,
    landmass,
    contour,
    bounds,
    dropZone: {
      x: Math.round(dropPt.x),
      y: Math.round(dropPt.y),
      radiusPx: cfg.mission.dropZoneRadiusPx,
    },
    objectives: ordered,
    extractionZone: {
      x: Math.round(extPt.x),
      y: Math.round(extPt.y),
      radiusPx: cfg.mission.extractionRadiusPx,
      unlocked: false,
      shuttleRequested: false,
      shuttleApproved: false,
      countdownSec: cfg.mission.extractionCountdownSec,
      maxCountdownSec: cfg.mission.extractionCountdownSec,
    },
    patrolRoutes,
  };
}
