import { WORLD_CONFIG } from '@/src/config/worldConfig';
import {
  clampIsoPitch,
  DEFAULT_ISO_PITCH_DEG,
  DEFAULT_ISO_YAW_DEG,
  normalizeYawDeg,
  projectDeltaToIso,
  shortestAngleDeltaDeg,
  unprojectIsoToDelta,
} from './isometric';
import type { BoundingBox, Point } from './types';

export interface CameraTarget {
  x: number;
  y: number;
  zoom: number;
}

/**
 * Smooth damped camera supporting panning across all 4 chunks (2048x2048),
 * cursor-anchored zoom in/out, chunk/sub-sector focus transitions,
 * and interactive yaw/pitch rotation for 3D Voxel (2.5D Isometric) mode.
 */
export class CameraController {
  x = WORLD_CONFIG.worldWidth / 2;
  y = WORLD_CONFIG.worldHeight / 2;
  zoom = 0.42;
  targetX = WORLD_CONFIG.worldWidth / 2;
  targetY = WORLD_CONFIG.worldHeight / 2;
  targetZoom = 0.42;

  yawDeg = DEFAULT_ISO_YAW_DEG;
  targetYawDeg = DEFAULT_ISO_YAW_DEG;
  pitchDeg = DEFAULT_ISO_PITCH_DEG;
  targetPitchDeg = DEFAULT_ISO_PITCH_DEG;

  private minZoom = WORLD_CONFIG.camera.minZoomFloor;
  private maxZoom = WORLD_CONFIG.camera.maxZoom;
  public isometric = false;

  setIsometric(enabled: boolean) {
    this.isometric = enabled;
  }

  /**
   * Immediately orbits camera yaw & pitch (used during Ctrl + Mouse Drag).
   */
  rotateBy(deltaYawDeg: number, deltaPitchDeg = 0) {
    const nextYaw = normalizeYawDeg(this.targetYawDeg + deltaYawDeg);
    const nextPitch = clampIsoPitch(this.targetPitchDeg + deltaPitchDeg);
    this.yawDeg = nextYaw;
    this.targetYawDeg = nextYaw;
    this.pitchDeg = nextPitch;
    this.targetPitchDeg = nextPitch;
  }

  /**
   * Smoothly rotates camera yaw by 45° increments (HUD Rotate Left / Right buttons).
   */
  rotateStep45(dir: -1 | 1) {
    const snapped = Math.round(this.targetYawDeg / 45) * 45;
    this.targetYawDeg = normalizeYawDeg(snapped + dir * 45);
  }

  /**
   * Smoothly resets yaw/pitch back to default 2:1 isometric angle (45° / 35.264°).
   */
  resetOrientation() {
    this.targetYawDeg = DEFAULT_ISO_YAW_DEG;
    this.targetPitchDeg = DEFAULT_ISO_PITCH_DEG;
  }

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
   * Free-pan delta in screen pixels (respects active isometric yaw/pitch angle).
   */
  panByScreen(dxPx: number, dyPx: number) {
    const z = Math.max(0.1, this.zoom);
    if (this.isometric) {
      const wd = unprojectIsoToDelta(-dxPx / z, -dyPx / z, this.yawDeg, this.pitchDeg);
      this.panByWorld(wd.x, wd.y);
      return;
    }
    this.panByWorld(-dxPx / z, -dyPx / z);
  }

  /**
   * Smoothly zoom anchored around a screen coordinate (mouse wheel).
   */
  zoomAt(factor: number, screenX: number, screenY: number, viewW: number, viewH: number) {
    const before = this.screenToWorld(screenX, screenY, viewW, viewH);
    const nextZoom = this.clampZoom(this.targetZoom * factor);
    const ox = (screenX - viewW / 2) / nextZoom;
    const oy = (screenY - viewH / 2) / nextZoom;
    const wd = this.isometric
      ? unprojectIsoToDelta(ox, oy, this.yawDeg, this.pitchDeg)
      : { x: ox, y: oy };
    const clamped = this.clampCenter(before.x - wd.x, before.y - wd.y);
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
    const ox = (midScreenX - viewW / 2) / nextZoom;
    const oy = (midScreenY - viewH / 2) / nextZoom;
    const wd = this.isometric
      ? unprojectIsoToDelta(ox, oy, this.yawDeg, this.pitchDeg)
      : { x: ox, y: oy };
    const clamped = this.clampCenter(worldUnderPrevMid.x - wd.x, worldUnderPrevMid.y - wd.y);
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

    const dYaw = shortestAngleDeltaDeg(this.yawDeg, this.targetYawDeg);
    this.yawDeg = normalizeYawDeg(this.yawDeg + dYaw * alpha);
    this.pitchDeg = clampIsoPitch(this.pitchDeg + (this.targetPitchDeg - this.pitchDeg) * alpha);
  }

  screenToWorld(screenX: number, screenY: number, viewW: number, viewH: number): Point {
    const ox = (screenX - viewW / 2) / this.zoom;
    const oy = (screenY - viewH / 2) / this.zoom;
    if (this.isometric) {
      const wd = unprojectIsoToDelta(ox, oy, this.yawDeg, this.pitchDeg);
      return { x: this.x + wd.x, y: this.y + wd.y };
    }
    return { x: ox + this.x, y: oy + this.y };
  }

  worldToScreen(worldX: number, worldY: number, viewW: number, viewH: number): Point {
    const dx = worldX - this.x;
    const dy = worldY - this.y;
    if (this.isometric) {
      const iso = projectDeltaToIso(dx, dy, this.yawDeg, this.pitchDeg);
      return {
        x: iso.x * this.zoom + viewW / 2,
        y: iso.y * this.zoom + viewH / 2,
      };
    }
    return {
      x: dx * this.zoom + viewW / 2,
      y: dy * this.zoom + viewH / 2,
    };
  }

  getVisibleWorldBounds(viewW: number, viewH: number, marginWorldPx = 80): BoundingBox {
    const corners = [
      this.screenToWorld(0, 0, viewW, viewH),
      this.screenToWorld(viewW, 0, viewW, viewH),
      this.screenToWorld(0, viewH, viewW, viewH),
      this.screenToWorld(viewW, viewH, viewW, viewH),
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of corners) {
      if (c.x < minX) minX = c.x;
      if (c.y < minY) minY = c.y;
      if (c.x > maxX) maxX = c.x;
      if (c.y > maxY) maxY = c.y;
    }
    minX -= marginWorldPx;
    minY -= marginWorldPx;
    maxX += marginWorldPx;
    maxY += marginWorldPx;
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
