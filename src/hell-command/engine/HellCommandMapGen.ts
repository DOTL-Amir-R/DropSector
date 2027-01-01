import { HELL_COMMAND_CONFIG } from '../config/hellCommandConfig';
import type {
  ArtillerySpawnPlan,
  HellCommandMapData,
  MapSection,
  ObjectiveZone,
} from '../types';
import {
  computeBoundingBox,
  distanceToSegment,
  pointInPolygon,
} from '@/src/engine/geometry';
import { createSeededRng, randomBetween } from '@/src/engine/rng';
import type { Point } from '@/src/engine/types';
import { generateOrganicLandmassPolygon } from '@/src/engine/worldGenerator';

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

  const raw = generateOrganicLandmassPolygon(center, baseRadius, rng);
  const xStretch = randomBetween(rng, 1.34, 1.5);
  const yStretch = randomBetween(rng, 0.94, 1.05);
  const maxHalfW = width * 0.5 - 36;
  const maxHalfH = height * 0.5 - 32;

  const landmass: Point[] = raw.map((p) => {
    const dx = (p.x - center.x) * xStretch;
    const dy = (p.y - center.y) * yStretch;
    return {
      x: center.x + Math.max(-maxHalfW, Math.min(maxHalfW, dx)),
      y: center.y + Math.max(-maxHalfH, Math.min(maxHalfH, dy)),
    };
  });

  const contour: Point[] = landmass.map((p) => ({
    x: center.x + (p.x - center.x) * contourRatio,
    y: center.y + (p.y - center.y) * contourRatio,
  }));

  const bounds = computeBoundingBox(landmass);
  return { rng, center, landmass, contour, bounds };
}

function findLandPointInSection(
  sec: MapSection,
  landmass: Point[],
  center: Point,
  rng: () => number,
  minMargin: number,
  avoid?: Array<{ pt: Point; dist: number }>,
): Point | null {
  for (let i = 0; i < 65; i++) {
    const cand: Point = {
      x: randomBetween(rng, sec.x + 28, sec.x + sec.width - 28),
      y: randomBetween(rng, sec.y + 28, sec.y + sec.height - 28),
    };
    if (!pointInPolygon(cand, landmass)) continue;
    if (minDistanceToCoast(cand, landmass) < minMargin) continue;
    if (avoid && avoid.some((a) => Math.hypot(cand.x - a.pt.x, cand.y - a.pt.y) < a.dist)) {
      continue;
    }
    return cand;
  }
  const fallback = clampInsideLandmass(sec.center, landmass, center, minMargin);
  if (avoid && avoid.some((a) => Math.hypot(fallback.x - a.pt.x, fallback.y - a.pt.y) < a.dist * 0.7)) {
    return null;
  }
  return fallback;
}

/**
 * Generates a single procedural organic landmass divided into spatial sections:
 * - Safe edge Drop Zone in one outer section
 * - 3..5 spaced Blue Objective Rectangles
 * - 1 locked Yellow Extraction Zone in a distant section
 * - Enemy patrol groups & garrisons distributed across DISTINCT sections
 * - 2..3 Enemy Artillery mortar batteries placed in distant sections
 */
export function generateHellCommandMap(seed: number): HellCommandMapData {
  const cfg = HELL_COMMAND_CONFIG;
  const { rng, center, landmass, contour, bounds } = rollFreshLandmass(seed);

  // Build spatial sections across landmass bounds
  const cols = cfg.world.sectionCols;
  const rows = cfg.world.sectionRows;
  const secW = (bounds.maxX - bounds.minX) / cols;
  const secH = (bounds.maxY - bounds.minY) / rows;

  const sections: MapSection[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const sx = bounds.minX + c * secW;
      const sy = bounds.minY + r * secH;
      const sc: Point = { x: sx + secW * 0.5, y: sy + secH * 0.5 };
      // Sample 5 points to confirm this section overlaps real landmass
      const hasLand =
        pointInPolygon(sc, landmass) ||
        pointInPolygon({ x: sx + secW * 0.25, y: sy + secH * 0.25 }, landmass) ||
        pointInPolygon({ x: sx + secW * 0.75, y: sy + secH * 0.25 }, landmass) ||
        pointInPolygon({ x: sx + secW * 0.25, y: sy + secH * 0.75 }, landmass) ||
        pointInPolygon({ x: sx + secW * 0.75, y: sy + secH * 0.75 }, landmass);
      sections.push({
        id: `sec-${r}-${c}`,
        col: c,
        row: r,
        x: sx,
        y: sy,
        width: secW,
        height: secH,
        center: sc,
        hasLand,
        isDropSection: false,
      });
    }
  }

  // 1. Safe Drop Zone near a random edge inside the landmass
  const dropAngle = rng() * Math.PI * 2;
  let dropPt: Point = { x: center.x, y: center.y };
  for (let r = 340; r >= 120; r -= 18) {
    const cand = {
      x: center.x + Math.cos(dropAngle) * r * 1.15,
      y: center.y + Math.sin(dropAngle) * r * 0.85,
    };
    if (pointInPolygon(cand, landmass) && minDistanceToCoast(cand, landmass) >= 62) {
      dropPt = cand;
      break;
    }
  }
  dropPt = clampInsideLandmass(dropPt, landmass, center, 56);

  // Mark the closest section as the safe Drop Section
  let dropSection = sections[0];
  let bestDropDist = Infinity;
  for (const s of sections) {
    const d = Math.hypot(s.center.x - dropPt.x, s.center.y - dropPt.y);
    if (d < bestDropDist) {
      bestDropDist = d;
      dropSection = s;
    }
  }
  dropSection.isDropSection = true;

  // 2. Yellow Extraction Zone opposite-ish from the Drop Zone
  const extAngle = dropAngle + Math.PI + randomBetween(rng, -0.7, 0.7);
  let extPt: Point = { x: center.x, y: center.y };
  for (let r = 330; r >= 110; r -= 18) {
    const cand = {
      x: center.x + Math.cos(extAngle) * r * 1.12,
      y: center.y + Math.sin(extAngle) * r * 0.82,
    };
    if (
      pointInPolygon(cand, landmass) &&
      minDistanceToCoast(cand, landmass) >= 68 &&
      Math.hypot(cand.x - dropPt.x, cand.y - dropPt.y) >= cfg.mission.extractionMinDistFromDropPx
    ) {
      extPt = cand;
      break;
    }
  }
  extPt = clampInsideLandmass(extPt, landmass, center, 60);

  const findSectionId = (pt: Point): string => {
    let best = sections[0];
    let bestD = Infinity;
    for (const s of sections) {
      const d = Math.hypot(s.center.x - pt.x, s.center.y - pt.y);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best.id;
  };

  // 3. Place 3..5 well-spaced Blue Objective Rectangles across different landmass sections
  const targetObjCount =
    cfg.mission.minObjectives +
    Math.floor(rng() * (cfg.mission.maxObjectives - cfg.mission.minObjectives + 1));
  const objectives: ObjectiveZone[] = [];
  const objW = cfg.mission.objectiveRectWidth;
  const objH = cfg.mission.objectiveRectHeight;

  const isValidObjCenter = (pt: Point, spacing: number): boolean => {
    if (!pointInPolygon(pt, landmass)) return false;
    if (minDistanceToCoast(pt, landmass) < 68) return false;
    const corners: Point[] = [
      { x: pt.x - objW * 0.5, y: pt.y - objH * 0.5 },
      { x: pt.x + objW * 0.5, y: pt.y - objH * 0.5 },
      { x: pt.x + objW * 0.5, y: pt.y + objH * 0.5 },
      { x: pt.x - objW * 0.5, y: pt.y + objH * 0.5 },
    ];
    if (!corners.every((c) => pointInPolygon(c, landmass))) return false;
    if (Math.hypot(pt.x - dropPt.x, pt.y - dropPt.y) < 140) return false;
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
        sectionId: findSectionId(cand),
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
      sectionId: findSectionId(safePt),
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

  // Sort objectives greedily from Drop Zone so squad progresses logically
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

  // 4. Sectioned Enemy Patrol Routes: one distributed group per non-drop landmass section
  const combatSections = sections
    .filter((s) => s.hasLand && !s.isDropSection)
    .sort(
      (a, b) =>
        Math.hypot(b.center.x - dropPt.x, b.center.y - dropPt.y) -
        Math.hypot(a.center.x - dropPt.x, a.center.y - dropPt.y),
    );

  const patrolRoutes: Array<{ sectionId: string; waypoints: Point[] }> = [];
  for (const sec of combatSections) {
    const anchor =
      findLandPointInSection(sec, landmass, center, rng, 46, [{ pt: dropPt, dist: 215 }]) ??
      clampInsideLandmass(sec.center, landmass, center, 44);

    if (Math.hypot(anchor.x - dropPt.x, anchor.y - dropPt.y) < 165) continue;

    const waypoints: Point[] = [];
    const loopR = randomBetween(rng, 44, 82);
    const startA = rng() * Math.PI * 2;
    for (let w = 0; w < 3; w++) {
      const a = startA + (w / 3) * Math.PI * 2;
      const rawWp = {
        x: anchor.x + Math.cos(a) * loopR,
        y: anchor.y + Math.sin(a) * loopR,
      };
      waypoints.push(clampInsideLandmass(rawWp, landmass, center, 40));
    }
    patrolRoutes.push({ sectionId: sec.id, waypoints });
  }

  // 5. Place 2..3 Enemy Artillery mortar batteries in the farthest distinct sections
  const artCount =
    cfg.enemies.artilleryCountMin +
    Math.floor(rng() * (cfg.enemies.artilleryCountMax - cfg.enemies.artilleryCountMin + 1));
  const artillerySpawns: ArtillerySpawnPlan[] = [];
  const avoided: Array<{ pt: Point; dist: number }> = [{ pt: dropPt, dist: 310 }];

  for (let i = 0; i < combatSections.length && artillerySpawns.length < artCount; i++) {
    const sec = combatSections[i];
    const pt = findLandPointInSection(sec, landmass, center, rng, 56, avoided);
    if (!pt) continue;
    artillerySpawns.push({
      sectionId: sec.id,
      x: Math.round(pt.x),
      y: Math.round(pt.y),
    });
    avoided.push({ pt, dist: 205 });
  }

  return {
    seed,
    width: cfg.world.width,
    height: cfg.world.height,
    center,
    landmass,
    contour,
    bounds,
    sections,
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
    artillerySpawns,
  };
}
