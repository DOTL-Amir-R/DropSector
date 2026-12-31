import { WORLD_CONFIG } from '@/src/config/worldConfig';
import type { BoundingBox, Point } from './types';

export interface CameraTarget {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Smooth damped 2D free camera supporting panning across all 4 chunks (2048x2048),
 * cursor-anchored zoom in/out, and chunk/sub-sector focus transitions.
 */
export class CameraController {
  x = WORLD_CONFIG.worldWidth / 2;
  y = WORLD_CONFIG.worldHeight / 2;
  zoom = 0.42;
  targetX = WORLD_CONFIG.worldWidth / 2;
  targetY = WORLD_CONFIG.worldHeight / 2;
  targetZoom = 0.42;

  private minZoom = WORLD_CONFIG.camera.minZoomFloor;
  private maxZoom = WORLD_CONFIG.camera.maxZoom;

  updateBounds(viewW: number, viewH: number) {
    const overviewFit = this.computeFitZoom(
      WORLD_CONFIG.worldWidth,
      WORLD_CONFIG.worldHeight,
      viewW,
      viewH,
      WORLD_CONFIG.camera.overviewPadding,
    );
    this.minZoom = Math.max(WORLD_CONFIG.camera.minZoomFloor, overviewFit * 0.92);
    this.maxZoom = WORLD_CONFIG.camera.maxZoom;
    this.targetZoom = this.clampZoom(this.targetZoom);
    this.zoom = this.clampZoom(this.zoom);
  }

  clampZoom(z: number): number {
    return Math.max(this.minZoom, Math.min(this.maxZoom, z));
  }

  private clampCenter(cx: number, cy: number): Point {
    const pad = 180;
    return {
      x: Math.max(-pad, Math.min(WORLD_CONFIG.worldWidth + pad, cx)),
      y: Math.max(-pad, Math.min(WORLD_CONFIG.worldHeight + pad, cy)),
    };
  }

  snapTo(target: CameraTarget) {
    const clamped = this.clampCenter(target.x, target.y);
    const z = this.clampZoom(target.zoom);
    this.x = clamped.x;
    this.y = clamped.y;
    this.zoom = z;
    this.targetX = clamped.x;
    this.targetY = clamped.y;
    this.targetZoom = z;
  }

  setTarget(target: CameraTarget) {
    const clamped = this.clampCenter(target.x, target.y);
    this.targetX = clamped.x;
    this.targetY = clamped.y;
    this.targetZoom = this.clampZoom(target.zoom);
  }

  /**
   * Free-pan delta in world coordinates (immediate response for crisp dragging/WASD).
   */
  panByWorld(dx: number, dy: number) {
    const next = this.clampCenter(this.targetX + dx, this.targetY + dy);
    this.targetX = next.x;
    this.targetY = next.y;
    this.x = next.x;
    this.y = next.y;
  }

  /**
   * Free-pan delta in screen pixels (for right-click / middle-click dragging).
   */
  panByScreen(dxPx: number, dyPx: number) {
    this.panByWorld(-dxPx / Math.max(0.1, this.zoom), -dyPx / Math.max(0.1, this.zoom));
  }

  /**
   * Smoothly zoom anchored around a screen coordinate (mouse wheel).
   */
  zoomAt(factor: number, screenX: number, screenY: number, viewW: number, viewH: number) {
    const before = this.screenToWorld(screenX, screenY, viewW, viewH);
    const nextZoom = this.clampZoom(this.targetZoom * factor);
    const afterX = before.x - (screenX - viewW / 2) / nextZoom;
    const afterY = before.y - (screenY - viewH / 2) / nextZoom;
    const clamped = this.clampCenter(afterX, afterY);
    this.targetZoom = nextZoom;
    this.targetX = clamped.x;
    this.targetY = clamped.y;
  }

  zoomByStep(direction: 1 | -1, viewW: number, viewH: number) {
    const step = WORLD_CONFIG.camera.buttonZoomStep;
    const factor = direction > 0 ? 1 + step : 1 / (1 + step);
    this.zoomAt(factor, viewW / 2, viewH / 2, viewW, viewH);
  }

  /**
   * Immediate 1:1 two-finger pinch zoom & midpoint pan for touchscreens.
   */
  pinchZoomAt(
    factor: number,
    midScreenX: number,
    midScreenY: number,
    panDxPx: number,
    panDyPx: number,
    viewW: number,
    viewH: number,
  ) {
    const prevMidX = midScreenX - panDxPx;
    const prevMidY = midScreenY - panDyPx;
    const worldUnderPrevMid = this.screenToWorld(prevMidX, prevMidY, viewW, viewH);
    const nextZoom = this.clampZoom(this.zoom * factor);
    const nextX = worldUnderPrevMid.x - (midScreenX - viewW / 2) / nextZoom;
    const nextY = worldUnderPrevMid.y - (midScreenY - viewH / 2) / nextZoom;
    const clamped = this.clampCenter(nextX, nextY);
    this.zoom = nextZoom;
    this.targetZoom = nextZoom;
    this.x = clamped.x;
    this.y = clamped.y;
    this.targetX = clamped.x;
    this.targetY = clamped.y;
  }

  update(dt: number) {
    const smoothing = WORLD_CONFIG.camera.smoothingRate;
    const alpha = 1 - Math.exp(-smoothing * dt);
    this.x += (this.targetX - this.x) * alpha;
    this.y += (this.targetY - this.y) * alpha;
    this.zoom += (this.targetZoom - this.zoom) * alpha;
  }

  screenToWorld(screenX: number, screenY: number, viewW: number, viewH: number): Point {
    return {
      x: (screenX - viewW / 2) / this.zoom + this.x,
      y: (screenY - viewH / 2) / this.zoom + this.y,
    };
  }

  worldToScreen(worldX: number, worldY: number, viewW: number, viewH: number): Point {
    return {
      x: (worldX - this.x) * this.zoom + viewW / 2,
      y: (worldY - this.y) * this.zoom + viewH / 2,
    };
  }

  getVisibleWorldBounds(viewW: number, viewH: number, marginWorldPx = 80): BoundingBox {
    const tl = this.screenToWorld(-0, -0, viewW, viewH);
    const br = this.screenToWorld(viewW, viewH, viewW, viewH);
    const minX = tl.x - marginWorldPx;
    const minY = tl.y - marginWorldPx;
    const maxX = br.x + marginWorldPx;
    const maxY = br.y + marginWorldPx;
    return {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  computeFitZoom(
    boxWidth: number,
    boxHeight: number,
    viewW: number,
    viewH: number,
    paddingFactor: number,
  ): number {
    const safeW = Math.max(120, viewW * paddingFactor);
    const safeH = Math.max(120, viewH * paddingFactor);
    return Math.min(safeW / Math.max(1, boxWidth), safeH / Math.max(1, boxHeight));
  }
}
