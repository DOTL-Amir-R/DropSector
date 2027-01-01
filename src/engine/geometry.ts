import type { BoundingBox, Point } from './types';

/**
 * Standard ray-casting point-in-polygon check.
 */
export function pointInPolygon(pt: Point, polygon: readonly Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function averagePoint(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

export function computePolygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function computePolygonCentroid(points: Point[]): Point {
  if (points.length < 3) return averagePoint(points);
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  area *= 0.5;
  if (Math.abs(area) < 1e-4) return averagePoint(points);
  return { x: cx / (6 * area), y: cy / (6 * area) };
}

export function computeBoundingBox(points: Point[]): BoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 };
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function boundsIntersect(a: BoundingBox, b: BoundingBox): boolean {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
}

/**
 * Sutherland-Hodgman polygon half-plane clipper for exact Voronoi cell generation.
 * Keeps all points satisfying `(p - linePt) . normal <= 0`.
 */
export function clipPolygonHalfPlane(
  polygon: Point[],
  linePt: Point,
  normal: Point,
): Point[] {
  if (polygon.length === 0) return [];
  const out: Point[] = [];
  const signedDist = (p: Point) => (p.x - linePt.x) * normal.x + (p.y - linePt.y) * normal.y;

  let prev = polygon[polygon.length - 1];
  let prevD = signedDist(prev);

  for (let i = 0; i < polygon.length; i++) {
    const curr = polygon[i];
    const currD = signedDist(curr);
    const prevIn = prevD <= 1e-6;
    const currIn = currD <= 1e-6;

    if (prevIn && currIn) {
      out.push(curr);
    } else if (prevIn && !currIn) {
      const denom = prevD - currD;
      const t = Math.abs(denom) < 1e-9 ? 0 : prevD / denom;
      out.push({ x: prev.x + (curr.x - prev.x) * t, y: prev.y + (curr.y - prev.y) * t });
    } else if (!prevIn && currIn) {
      const denom = prevD - currD;
      const t = Math.abs(denom) < 1e-9 ? 0 : prevD / denom;
      out.push({ x: prev.x + (curr.x - prev.x) * t, y: prev.y + (curr.y - prev.y) * t });
      out.push(curr);
    }

    prev = curr;
    prevD = currD;
  }

  return out;
}

/**
 * Shortest distance from point `p` to line segment `a -> b`.
 */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/**
 * Finds a guaranteed interior anchor point inside an irregular polygon
 * (uses centroid if inside, otherwise falls back to best sampled interior point).
 */
export function findSafeInteriorPoint(polygon: Point[], fallbackCenter: Point): Point {
  const centroid = computePolygonCentroid(polygon);
  if (pointInPolygon(centroid, polygon)) return centroid;
  if (pointInPolygon(fallbackCenter, polygon)) return fallbackCenter;
  const bounds = computeBoundingBox(polygon);
  let best = centroid;
  let bestDist = -1;
  for (let gx = 1; gx <= 5; gx++) {
    for (let gy = 1; gy <= 5; gy++) {
      const cand = {
        x: bounds.minX + (bounds.width * gx) / 6,
        y: bounds.minY + (bounds.height * gy) / 6,
      };
      if (!pointInPolygon(cand, polygon)) continue;
      let minEdge = Infinity;
      for (let i = 0; i < polygon.length; i++) {
        const d = distanceToSegment(cand, polygon[i], polygon[(i + 1) % polygon.length]);
        if (d < minEdge) minEdge = d;
      }
      if (minEdge > bestDist) {
        bestDist = minEdge;
        best = cand;
      }
    }
  }
  return best;
}
