import { BUILDING_LIST, type BuildingId } from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import type { GameModeId } from '@/src/config/gameConfig';
import {
  CHUNK_CODES,
  resolveWorldPreset,
  WORLD_CONFIG,
  type ChunkArchetype,
  type ChunkArchetypeWeights,
} from '@/src/config/worldConfig';
import {
  clipPolygonHalfPlane,
  computeBoundingBox,
  computePolygonArea,
  computePolygonCentroid,
  findSafeInteriorPoint,
  pointInPolygon,
} from './geometry';
import { createSeededRng, randomBetween, shuffleArray } from './rng';
import type {
  BorderLineSegment,
  BuildingInstance,
  ChunkData,
  LandmassData,
  Point,
  SubSectorData,
  WorldData,
} from './types';

function rollWeightedArchetype(
  weights: ChunkArchetypeWeights,
  rng: () => number,
): ChunkArchetype {
  const cW = Math.max(0, weights.continentWeight);
  const aW = Math.max(0, weights.archipelagoWeight);
  const mW = Math.max(0, weights.mixedClusterWeight);
  const total = cW + aW + mW;
  if (total <= 0) return 'continent';
  const r = rng() * total;
  if (r < cW) return 'continent';
  if (r < cW + aW) return 'archipelago';
  return 'mixed';
}

function rollIntBetween(rng: () => number, min: number, max: number): number {
  return Math.floor(randomBetween(rng, min, max + 0.999));
}

export function generateOrganicLandmassPolygon(
  center: Point,
  baseRadius: number,
  rng: () => number,
): Point[] {
  const { samplesPerLandmass, harmonicCount, ampMin, ampMax } = WORLD_CONFIG.coastline;
  const freqs: number[] = [];
  const amps: number[] = [];
  const phases: number[] = [];

  for (let h = 0; h < harmonicCount; h++) {
    freqs.push(h + 2);
    const decay = Math.pow(0.66, h);
    amps.push(randomBetween(rng, ampMin, ampMax) * decay);
    phases.push(rng() * Math.PI * 2);
  }

  // Slight organic elliptical aspect stretch so islands never look circular
  const stretchX = randomBetween(rng, 0.86, 1.16);
  const stretchY = randomBetween(rng, 0.86, 1.16);
  const rot = rng() * Math.PI;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  const pts: Point[] = [];
  for (let i = 0; i < samplesPerLandmass; i++) {
    const theta = (i / samplesPerLandmass) * Math.PI * 2;
    let rMod = 1;
    for (let h = 0; h < harmonicCount; h++) {
      rMod += Math.sin(theta * freqs[h] + phases[h]) * amps[h];
    }
    const r = baseRadius * Math.max(0.68, Math.min(1.24, rMod));
    const lx = Math.cos(theta) * r * stretchX;
    const ly = Math.sin(theta) * r * stretchY;
    pts.push({
      x: center.x + lx * cosR - ly * sinR,
      y: center.y + lx * sinR + ly * cosR,
    });
  }
  return pts;
}

function scalePolygonAround(polygon: Point[], center: Point, ratio: number): Point[] {
  return polygon.map((p) => ({
    x: center.x + (p.x - center.x) * ratio,
    y: center.y + (p.y - center.y) * ratio,
  }));
}

function clipPolygonToBox(
  polygon: Point[],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): Point[] {
  let out = clipPolygonHalfPlane(polygon, { x: minX, y: 0 }, { x: -1, y: 0 });
  out = clipPolygonHalfPlane(out, { x: maxX, y: 0 }, { x: 1, y: 0 });
  out = clipPolygonHalfPlane(out, { x: 0, y: minY }, { x: 0, y: -1 });
  out = clipPolygonHalfPlane(out, { x: 0, y: maxY }, { x: 0, y: 1 });
  return out;
}

function computeVoronoiCell(
  siteIndex: number,
  sites: Point[],
  clipPoly: Point[],
): Point[] {
  const s = sites[siteIndex];
  let cell = clipPoly;
  for (let j = 0; j < sites.length; j++) {
    if (j === siteIndex || cell.length < 3) continue;
    const other = sites[j];
    const mid = { x: (s.x + other.x) * 0.5, y: (s.y + other.y) * 0.5 };
    const nx = other.x - s.x;
    const ny = other.y - s.y;
    const len = Math.hypot(nx, ny);
    if (len < 1e-6) continue;
    cell = clipPolygonHalfPlane(cell, mid, { x: nx / len, y: ny / len });
  }
  return cell;
}

/**
 * Generates well-spaced seed sites inside an organic polygon and relaxes them
 * via Lloyd's algorithm so clipped Voronoi sub-sectors are chunky odd-shaped regions.
 */
function subdivideLandmassVoronoi(
  outline: Point[],
  targetCount: number,
  rng: () => number,
): Point[][] {
  if (targetCount <= 1) return [outline];

  const bounds = computeBoundingBox(outline);
  const center = computePolygonCentroid(outline);
  const minSpacing = Math.min(bounds.width, bounds.height) / (Math.sqrt(targetCount) * 1.45);
  const sites: Point[] = [];

  for (let attempt = 0; attempt < 260 && sites.length < targetCount; attempt++) {
    const px = randomBetween(rng, bounds.minX + bounds.width * 0.14, bounds.maxX - bounds.width * 0.14);
    const py = randomBetween(rng, bounds.minY + bounds.height * 0.14, bounds.maxY - bounds.height * 0.14);
    if (!pointInPolygon({ x: px, y: py }, outline)) continue;
    const tooClose = sites.some((s) => Math.hypot(s.x - px, s.y - py) < minSpacing);
    if (tooClose && attempt < 180) continue;
    sites.push({ x: px, y: py });
  }

  // Fallback ring seeds if polygon is unusually narrow
  while (sites.length < targetCount) {
    const angle = (sites.length / targetCount) * Math.PI * 2 + rng() * 0.35;
    const dist = Math.min(bounds.width, bounds.height) * randomBetween(rng, 0.15, 0.34);
    sites.push({
      x: center.x + Math.cos(angle) * dist,
      y: center.y + Math.sin(angle) * dist,
    });
  }

  // Lloyd relaxation passes for balanced organic sub-sector shapes
  for (let pass = 0; pass < WORLD_CONFIG.voronoiRelaxationPasses; pass++) {
    for (let i = 0; i < sites.length; i++) {
      const cell = computeVoronoiCell(i, sites, outline);
      if (cell.length >= 3) {
        const c = computePolygonCentroid(cell);
        if (pointInPolygon(c, outline)) {
          sites[i] = c;
        }
      }
    }
  }

  const cells: Point[][] = [];
  const totalArea = computePolygonArea(outline);
  const minCellArea = Math.max(900, totalArea * 0.04);

  for (let i = 0; i < sites.length; i++) {
    const rawCell = computeVoronoiCell(i, sites, outline);
    if (rawCell.length >= 3 && computePolygonArea(rawCell) >= minCellArea) {
      cells.push(rawCell);
    }
  }

  if (cells.length <= 1) {
    return cells.length > 0 ? cells : [outline];
  }

  return applyWavySharedBorders(cells, outline);
}

function quantizeVertexKey(p: Point): string {
  // 0.5px quantization guarantees shared Voronoi vertices match identically across neighbor cells
  const qx = Math.round(p.x * 2);
  const qy = Math.round(p.y * 2);
  return `${qx},${qy}`;
}

function hashEdgeSeed(key: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function isVertexOnOutline(p: Point, outline: Point[]): boolean {
  const threshSq = 9.0; // within 3px of outer coastline
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq)) : 0;
    const px = a.x + abx * t;
    const py = a.y + aby * t;
    const dx = p.x - px;
    const dy = p.y - py;
    if (dx * dx + dy * dy <= threshSq) return true;
  }
  return false;
}

/**
 * Replaces straight shared internal Voronoi edges with smooth, sinuous hand-drawn wavy curves
 * pinned at both endpoints so adjacent sub-sectors interlock seamlessly with zero gaps.
 */
function applyWavySharedBorders(cells: Point[][], outline: Point[]): Point[][] {
  const cfg = WORLD_CONFIG.wavyBorders;
  // Count how many cells share each canonical undirected edge
  const edgeUseCount = new Map<string, number>();
  for (const cell of cells) {
    const n = cell.length;
    for (let i = 0; i < n; i++) {
      const aKey = quantizeVertexKey(cell[i]);
      const bKey = quantizeVertexKey(cell[(i + 1) % n]);
      if (aKey === bKey) continue;
      const eKey = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
      edgeUseCount.set(eKey, (edgeUseCount.get(eKey) ?? 0) + 1);
    }
  }

  // Cache canonical interior wavy curve points from canonical start->end
  const curveCache = new Map<string, Point[]>();

  const getCanonicalWavyEdge = (a: Point, b: Point, aKey: string, bKey: string): Point[] => {
    const forward = aKey < bKey;
    const eKey = forward ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
    const p0 = forward ? a : b;
    const p1 = forward ? b : a;

    let cached = curveCache.get(eKey);
    if (!cached) {
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      if (len < 16) {
        cached = [p0, p1];
      } else {
        const edgeRng = createSeededRng(hashEdgeSeed(eKey));
        const nx = -dy / len;
        const ny = dx / len;
        const subs = Math.max(
          cfg.minSubdivisions,
          Math.min(cfg.maxSubdivisions, Math.round(len / cfg.segmentTargetPx)),
        );
        const amp = Math.min(
          cfg.maxAmpPx,
          len * randomBetween(edgeRng, cfg.ampMinRatio, cfg.ampMaxRatio),
        );
        const freq1 = randomBetween(edgeRng, cfg.freqMin, cfg.freqMax);
        const freq2 = freq1 * randomBetween(edgeRng, 1.8, 2.5);
        const phase1 = edgeRng() * Math.PI * 2;
        const phase2 = edgeRng() * Math.PI * 2;
        const sign = edgeRng() < 0.5 ? -1 : 1;

        const pts: Point[] = [];
        for (let k = 0; k <= subs; k++) {
          const t = k / subs;
          const bx = p0.x + dx * t;
          const by = p0.y + dy * t;
          if (k === 0 || k === subs) {
            pts.push({ x: bx, y: by });
            continue;
          }
          // Smooth bell taper pinned strictly to 0 at endpoints (t=0, t=1) so corners never separate
          const env = Math.sin(Math.PI * t);
          const wave =
            Math.sin(t * Math.PI * freq1 + phase1) * 0.72 +
            Math.sin(t * Math.PI * freq2 + phase2) * 0.28;
          const disp = wave * amp * env * sign;
          const wx = bx + nx * disp;
          const wy = by + ny * disp;
          // Keep displaced curve inside parent landmass outline
          pts.push(pointInPolygon({ x: wx, y: wy }, outline) ? { x: wx, y: wy } : { x: bx, y: by });
        }
        cached = pts;
      }
      curveCache.set(eKey, cached);
    }

    return forward ? cached : [...cached].reverse();
  };

  return cells.map((cell) => {
    const out: Point[] = [];
    const n = cell.length;
    for (let i = 0; i < n; i++) {
      const a = cell[i];
      const b = cell[(i + 1) % n];
      const aKey = quantizeVertexKey(a);
      const bKey = quantizeVertexKey(b);
      if (aKey === bKey) continue;
      const eKey = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;
      const isShared = (edgeUseCount.get(eKey) ?? 0) >= 2;
      const edgeLen = Math.hypot(b.x - a.x, b.y - a.y);
      const interiorLongEdge =
        edgeLen >= 28 && !isVertexOnOutline({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }, outline);

      if (isShared || interiorLongEdge) {
        const wavy = getCanonicalWavyEdge(a, b, aKey, bKey);
        for (let k = 0; k < wavy.length - 1; k++) {
          out.push(wavy[k]);
        }
      } else {
        out.push(a);
      }
    }
    return out.length >= 3 ? out : cell;
  });
}

/**
 * Slices a closed polygon perimeter into `lineCount` exact equal-arc irregular border line segments.
 */
function slicePolygonIntoBorderLines(
  polygon: Point[],
  subSectorId: string,
  lineCount: number,
  centroid: Point,
): BorderLineSegment[] {
  const n = polygon.length;
  if (n < 3) return [];

  // Build cumulative arc length table around closed loop
  const cumLen: number[] = [0];
  let totalPerimeter = 0;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    totalPerimeter += Math.hypot(b.x - a.x, b.y - a.y);
    cumLen.push(totalPerimeter);
  }
  if (totalPerimeter < 1) return [];

  const interpolateAtDist = (dist: number): Point => {
    const clamped = Math.max(0, Math.min(totalPerimeter, dist));
    let edgeIdx = 0;
    while (edgeIdx < n - 1 && cumLen[edgeIdx + 1] < clamped) {
      edgeIdx += 1;
    }
    const segStart = cumLen[edgeIdx];
    const segEnd = cumLen[edgeIdx + 1];
    const segLen = Math.max(1e-6, segEnd - segStart);
    const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));
    const a = polygon[edgeIdx];
    const b = polygon[(edgeIdx + 1) % n];
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    };
  };

  const count = Math.max(3, Math.min(10, lineCount));
  const step = totalPerimeter / count;
  const lines: BorderLineSegment[] = [];

  for (let k = 0; k < count; k++) {
    const d0 = k * step;
    const d1 = (k + 1) * step;
    const pts: Point[] = [interpolateAtDist(d0)];

    for (let i = 1; i < n; i++) {
      const vd = cumLen[i];
      if (vd > d0 + 0.5 && vd < d1 - 0.5) {
        pts.push({ x: polygon[i].x, y: polygon[i].y });
      }
    }
    pts.push(interpolateAtDist(d1));

    const start = pts[0];
    const end = pts[pts.length - 1];
    const mid = interpolateAtDist((d0 + d1) * 0.5);

    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    const lineCentroid = { x: sx / pts.length, y: sy / pts.length };

    const outX = mid.x - centroid.x;
    const outY = mid.y - centroid.y;
    const outLen = Math.hypot(outX, outY) || 1;
    const bounds = computeBoundingBox(pts);

    lines.push({
      index: k,
      code: `B-${String(k + 1).padStart(2, '0')}`,
      subSectorId,
      points: pts,
      start,
      end,
      mid,
      centroid: lineCentroid,
      normal: { x: outX / outLen, y: outY / outLen },
      arcLength: step,
      bounds,
      localPoints: pts.map((p) => ({ x: p.x - lineCentroid.x, y: p.y - lineCentroid.y })),
    });
  }

  return lines;
}

function createBuildingInstance(
  id: string,
  chunkIndex: number,
  subSectorId: string,
  buildingId: BuildingId,
  pos: Point,
): BuildingInstance {
  return {
    id,
    chunkIndex,
    subSectorId,
    buildingId,
    x: pos.x,
    y: pos.y,
    ownerId: null,
    shieldCharges: 0,
    hp: COMBAT_CONFIG.building.defaultMaxHp,
    maxHp: COMBAT_CONFIG.building.defaultMaxHp,
    armor: COMBAT_CONFIG.building.defaultArmor,
    damageFlashTimer: 0,
    pulseTimer: 0,
  };
}

/**
 * Generates one deterministic 1024x1024 chunk using weighted archetype rolls,
 * landmass scale/density, island count, and Voronoi irregular sub-sector subdivision.
 */
function generateChunk(
  chunkIndex: number,
  gridCol: number,
  gridRow: number,
  presetId: string,
  mode: GameModeId,
  rng: () => number,
): ChunkData {
  const preset = resolveWorldPreset(presetId);
  const size = WORLD_CONFIG.chunkSize;
  const originX = gridCol * size;
  const originY = gridRow * size;
  const pad = WORLD_CONFIG.chunkPaddingPx;
  const innerMinX = originX + pad;
  const innerMinY = originY + pad;
  const innerMaxX = originX + size - pad;
  const innerMaxY = originY + size - pad;
  const centerX = originX + size * 0.5;
  const centerY = originY + size * 0.5;

  const archetype = rollWeightedArchetype(preset.weights, rng);
  const landmassScale = randomBetween(
    rng,
    preset.landmassScaleRange[0],
    preset.landmassScaleRange[1],
  );

  const landmasses: LandmassData[] = [];
  const subSectors: SubSectorData[] = [];
  let subSeq = 1;

  const addLandmassWithSubSectors = (
    landCenter: Point,
    radius: number,
    desiredSubSectors: number,
  ) => {
    const rawOutline = generateOrganicLandmassPolygon(landCenter, radius, rng);
    const outline = clipPolygonToBox(rawOutline, innerMinX, innerMinY, innerMaxX, innerMaxY);
    if (outline.length < 6 || computePolygonArea(outline) < 3500) return;

    const trueCenter = computePolygonCentroid(outline);
    const contour = scalePolygonAround(outline, trueCenter, 0.62);
    const landId = `c${chunkIndex}-lm-${landmasses.length}`;
    const cells = subdivideLandmassVoronoi(outline, desiredSubSectors, rng);
    const subSectorIds: string[] = [];

    for (const cellPoly of cells) {
      const area = computePolygonArea(cellPoly);
      const centroid = computePolygonCentroid(cellPoly);
      const bounds = computeBoundingBox(cellPoly);
      const subId = `c${chunkIndex}-s${subSeq}`;
      const code = `C${chunkIndex + 1}-${String(subSeq).padStart(2, '0')}`;
      subSeq += 1;

      // Scale border line count cleanly with region size inside configured 4..8 range
      const [minLines, maxLines] = preset.borderLineCountRange;
      const areaRatio = Math.max(0, Math.min(1, (Math.sqrt(area) - 105) / 180));
      const lineRoll = Math.round(minLines + areaRatio * (maxLines - minLines));
      const lineCount = Math.max(minLines, Math.min(maxLines, lineRoll));

      const borderLines = slicePolygonIntoBorderLines(cellPoly, subId, lineCount, centroid);
      if (borderLines.length < 3) continue;

      subSectorIds.push(subId);
      subSectors.push({
        id: subId,
        code,
        chunkIndex,
        landmassId: landId,
        polygon: cellPoly,
        centroid,
        area,
        bounds,
        borderLines,
        building: null,
        isCoastal: false,
        coastPoint: null,
        waterSpawnPoint: null,
      });
    }

    if (subSectorIds.length > 0) {
      landmasses.push({
        id: landId,
        chunkIndex,
        center: trueCenter,
        baseRadius: radius,
        outline,
        contour,
        bounds: computeBoundingBox(outline),
        subSectorIds,
      });
    }
  };

  if (archetype === 'continent') {
    const continentRadius = (size * 0.37) * landmassScale;
    const subCount = rollIntBetween(rng, preset.subSectorCountRange[0], preset.subSectorCountRange[1]);
    const jitterX = randomBetween(rng, -52, 52);
    const jitterY = randomBetween(rng, -52, 52);
    addLandmassWithSubSectors(
      { x: centerX + jitterX, y: centerY + jitterY },
      continentRadius,
      subCount,
    );
  } else if (archetype === 'archipelago') {
    const islandCount = rollIntBetween(rng, preset.islandCountRange[0], preset.islandCountRange[1]);
    const placed: { x: number; y: number; r: number }[] = [];

    for (let i = 0; i < islandCount; i++) {
      let bestPos: Point | null = null;
      const islandR = randomBetween(rng, 108, 168) * landmassScale;
      for (let attempt = 0; attempt < 90; attempt++) {
        const px = randomBetween(rng, innerMinX + islandR + 10, innerMaxX - islandR - 10);
        const py = randomBetween(rng, innerMinY + islandR + 10, innerMaxY - islandR - 10);
        const clear = placed.every(
          (p) => Math.hypot(px - p.x, py - p.y) >= p.r + islandR + 42,
        );
        if (clear) {
          bestPos = { x: px, y: py };
          break;
        }
      }
      if (!bestPos) continue;
      placed.push({ x: bestPos.x, y: bestPos.y, r: islandR });
      const splits = islandR > 130 ? rollIntBetween(rng, 2, 3) : 1;
      addLandmassWithSubSectors(bestPos, islandR, splits);
    }

    // Guarantee archipelago always yields at least 2 islands
    if (landmasses.length === 0) {
      addLandmassWithSubSectors({ x: centerX - 180, y: centerY }, 145 * landmassScale, 2);
      addLandmassWithSubSectors({ x: centerX + 180, y: centerY }, 140 * landmassScale, 2);
    }
  } else {
    // Mixed Cluster: 1 medium bastion landmass + 2–4 surrounding smaller islets
    const mainRadius = (size * 0.25) * landmassScale;
    const mainOffsetX = randomBetween(rng, -90, 90);
    const mainOffsetY = randomBetween(rng, -90, 90);
    const mainCenter = { x: centerX + mainOffsetX, y: centerY + mainOffsetY };
    const mainSplits = rollIntBetween(
      rng,
      Math.max(2, preset.subSectorCountRange[0]),
      Math.min(5, preset.subSectorCountRange[1]),
    );
    addLandmassWithSubSectors(mainCenter, mainRadius, mainSplits);

    const extraCount = rollIntBetween(rng, 2, Math.min(4, preset.islandCountRange[1] - 1));
    const placed: { x: number; y: number; r: number }[] = [
      { x: mainCenter.x, y: mainCenter.y, r: mainRadius },
    ];
    for (let i = 0; i < extraCount; i++) {
      const isletR = randomBetween(rng, 88, 132) * landmassScale;
      let chosen: Point | null = null;
      for (let attempt = 0; attempt < 90; attempt++) {
        const px = randomBetween(rng, innerMinX + isletR + 8, innerMaxX - isletR - 8);
        const py = randomBetween(rng, innerMinY + isletR + 8, innerMaxY - isletR - 8);
        const clear = placed.every(
          (p) => Math.hypot(px - p.x, py - p.y) >= p.r + isletR + 36,
        );
        if (clear) {
          chosen = { x: px, y: py };
          break;
        }
      }
      if (!chosen) continue;
      placed.push({ x: chosen.x, y: chosen.y, r: isletR });
      addLandmassWithSubSectors(chosen, isletR, isletR > 110 ? 2 : 1);
    }
  }

  // Distribute strategic interior buildings inside sub-sectors (Tactical mode)
  if (mode === 'tactical' && subSectors.length > 0) {
    const buildingTarget = Math.min(subSectors.length, archetype === 'continent' ? 3 : 2);
    const sortedByArea = [...subSectors].sort((a, b) => b.area - a.area);
    const pool = shuffleArray(BUILDING_LIST, rng);
    for (let b = 0; b < buildingTarget; b++) {
      const targetSub = sortedByArea[b];
      const bType = pool[b % pool.length];
      const anchor = findSafeInteriorPoint(targetSub.polygon, targetSub.centroid);
      targetSub.building = createBuildingInstance(
        `b-${chunkIndex}-${b}-${bType.id}`,
        chunkIndex,
        targetSub.id,
        bType.id,
        anchor,
      );
    }
  }

  return {
    chunkIndex,
    code: CHUNK_CODES[chunkIndex] ?? `CH-${chunkIndex + 1}`,
    gridCol,
    gridRow,
    x: originX,
    y: originY,
    size,
    archetype,
    landmassScale,
    bounds: {
      minX: originX,
      minY: originY,
      maxX: originX + size,
      maxY: originY + size,
      width: size,
      height: size,
    },
    landmasses,
    subSectors,
  };
}

/**
 * Deterministically generates a full 2048x2048 world composed of 4 x 1024x1024 chunks.
 * Using the same presetId + seed guarantees the Lobby preview and /play match identically.
 */
export function generateWorld(
  presetId: string,
  mode: GameModeId,
  seed: number,
): WorldData {
  const preset = resolveWorldPreset(presetId);
  const rng = createSeededRng((seed ^ 0x51f2d9) >>> 0);
  const chunks: ChunkData[] = [];
  const archetypeCounts: Record<ChunkArchetype, number> = {
    continent: 0,
    archipelago: 0,
    mixed: 0,
  };
  let totalSubSectors = 0;
  let totalBuildings = 0;

  let idx = 0;
  for (let row = 0; row < WORLD_CONFIG.gridRows; row++) {
    for (let col = 0; col < WORLD_CONFIG.gridCols; col++) {
      const chunk = generateChunk(idx, col, row, preset.id, mode, rng);
      chunks.push(chunk);
      archetypeCounts[chunk.archetype] += 1;
      totalSubSectors += chunk.subSectors.length;
      totalBuildings += chunk.subSectors.filter((s) => s.building !== null).length;
      idx += 1;
    }
  }

  // Annotate coastal sub-sectors with representative coast & open-water spawn points
  const allLandmasses: LandmassData[] = chunks.flatMap((c) => c.landmasses);
  const margin = 24;
  const maxX = WORLD_CONFIG.worldWidth - margin;
  const maxY = WORLD_CONFIG.worldHeight - margin;
  const inAnyLand = (pt: Point): boolean => {
    for (const lm of allLandmasses) {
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
    return false;
  };

  for (const ch of chunks) {
    const lmMap = new Map(ch.landmasses.map((l) => [l.id, l]));
    for (const sub of ch.subSectors) {
      const lm = lmMap.get(sub.landmassId);
      if (!lm) continue;
      let bestCoast: Point | null = null;
      let bestWater: Point | null = null;
      let bestDistFromCentroid = -1;

      const poly = sub.polygon;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
        if (!isVertexOnOutline(mid, lm.outline)) continue;

        const outX = mid.x - sub.centroid.x;
        const outY = mid.y - sub.centroid.y;
        const len = Math.hypot(outX, outY) || 1;
        const nx = outX / len;
        const ny = outY / len;

        // Probe outward along normal until clear of all landmasses
        let candidateWater: Point | null = null;
        for (let step = 18; step <= 110; step += 10) {
          const px = Math.max(margin, Math.min(maxX, mid.x + nx * step));
          const py = Math.max(margin, Math.min(maxY, mid.y + ny * step));
          if (!inAnyLand({ x: px, y: py })) {
            candidateWater = { x: Math.round(px * 10) / 10, y: Math.round(py * 10) / 10 };
            break;
          }
        }
        if (candidateWater) {
          const dist = Math.hypot(mid.x - sub.centroid.x, mid.y - sub.centroid.y);
          if (dist > bestDistFromCentroid) {
            bestDistFromCentroid = dist;
            bestCoast = { x: Math.round(mid.x * 10) / 10, y: Math.round(mid.y * 10) / 10 };
            bestWater = candidateWater;
          }
        }
      }

      if (bestCoast && bestWater) {
        sub.isCoastal = true;
        sub.coastPoint = bestCoast;
        sub.waterSpawnPoint = bestWater;
      }
    }
  }

  return {
    presetId: preset.id,
    presetName: preset.name,
    seed,
    worldWidth: WORLD_CONFIG.worldWidth,
    worldHeight: WORLD_CONFIG.worldHeight,
    chunkSize: WORLD_CONFIG.chunkSize,
    gridCols: WORLD_CONFIG.gridCols,
    gridRows: WORLD_CONFIG.gridRows,
    chunks,
    archetypeCounts,
    totalSubSectors,
    totalBuildings,
  };
}

export function createShuffledOrder(count: number, seed: number): number[] {
  const rng = createSeededRng(seed);
  return shuffleArray(
    Array.from({ length: count }, (_, i) => i),
    rng,
  );
}
