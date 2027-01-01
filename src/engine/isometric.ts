import type { Point } from './types';

/**
 * Exact invertible arbitrary-yaw & pitch orthographic isometric transform.
 * Default view: north-facing (yaw = 0°) from the highest top-down angle (pitch = 65°).
 * World (wx, wy) maps to Three.js ground plane (X = wx, Y = 0, Z = wy).
 * Shared across CameraController, TacticalRenderer, VoxelWorldRenderer, and HellCommand.
 */
export const MIN_ISO_PITCH_DEG = 25;
export const MAX_ISO_PITCH_DEG = 65;
export const DEFAULT_ISO_YAW_DEG = 0; // North-facing default
export const DEFAULT_ISO_PITCH_DEG = MAX_ISO_PITCH_DEG; // Highest top-down angle (65°)

export const ISO_COS = Math.SQRT1_2;
export const ISO_SIN = Math.SQRT1_2;
export const ISO_Y_SQUASH = Math.sin((35.264389682754654 * Math.PI) / 180);

export interface IsoAngles {
  yawDeg: number;
  pitchDeg: number;
}

export function clampIsoPitch(pitchDeg: number): number {
  return Math.max(MIN_ISO_PITCH_DEG, Math.min(MAX_ISO_PITCH_DEG, pitchDeg));
}

export function normalizeYawDeg(yawDeg: number): number {
  let y = yawDeg % 360;
  if (y < 0) y += 360;
  return y;
}

export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function getTrig(yawDeg: number, pitchDeg: number) {
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (clampIsoPitch(pitchDeg) * Math.PI) / 180;
  return {
    cosY: Math.cos(yawRad),
    sinY: Math.sin(yawRad),
    sinP: Math.sin(pitchRad),
    cosP: Math.cos(pitchRad),
  };
}

/**
 * Forward projection from world ground delta (dx, dy) into unscaled isometric screen space.
 * Screen +X is right, +Y is down (matching HTML5 2D Canvas).
 */
export function projectDeltaToIso(
  dx: number,
  dy: number,
  yawDeg = DEFAULT_ISO_YAW_DEG,
  pitchDeg = DEFAULT_ISO_PITCH_DEG,
): Point {
  const { cosY, sinY, sinP } = getTrig(yawDeg, pitchDeg);
  return {
    x: dx * cosY - dy * sinY,
    y: (dx * sinY + dy * cosY) * sinP,
  };
}

/**
 * Exact analytical inverse from unscaled isometric screen offset (ix, iy) back to world delta (dx, dy).
 */
export function unprojectIsoToDelta(
  ix: number,
  iy: number,
  yawDeg = DEFAULT_ISO_YAW_DEG,
  pitchDeg = DEFAULT_ISO_PITCH_DEG,
): Point {
  const { cosY, sinY, sinP } = getTrig(yawDeg, pitchDeg);
  const v = iy / Math.max(0.05, sinP);
  return {
    x: ix * cosY + v * sinY,
    y: -ix * sinY + v * cosY,
  };
}

/**
 * Applies the exact orthographic isometric ground-plane matrix matching Three.js OrthographicCamera.
 */
export function applyIsoGroundTransform(
  ctx: CanvasRenderingContext2D,
  yawDeg = DEFAULT_ISO_YAW_DEG,
  pitchDeg = DEFAULT_ISO_PITCH_DEG,
) {
  const { cosY, sinY, sinP } = getTrig(yawDeg, pitchDeg);
  ctx.transform(cosY, sinY * sinP, -sinY, cosY * sinP, 0, 0);
}
