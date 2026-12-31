import {
  GAME_CONFIG,
  getStreakMultiplier,
  getTierForAccuracy,
  type GameModeId,
} from '@/src/config/gameConfig';
import type { AccuracyEvalResult, BorderLineSegment, Point } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function evaluateBorderLinePlacement(params: {
  line: BorderLineSegment;
  dropWorldCenter: Point;
  currentStreak: number;
  mode: GameModeId;
  accuracyBonusPct?: number;
}): AccuracyEvalResult {
  const { line, dropWorldCenter, currentStreak, mode, accuracyBonusPct = 0 } = params;
  const maxErr = GAME_CONFIG.accuracy.maxErrorDistancePx;

  const centroidErrorPx = Math.hypot(
    dropWorldCenter.x - line.centroid.x,
    dropWorldCenter.y - line.centroid.y,
  );

  const offsetX = dropWorldCenter.x - line.centroid.x;
  const offsetY = dropWorldCenter.y - line.centroid.y;
  const startErr = Math.hypot(offsetX, offsetY);
  const endErr = startErr;
  const endpointErrorPx = (startErr + endErr) * 0.5;

  const weightedError =
    centroidErrorPx * GAME_CONFIG.accuracy.centroidWeight +
    endpointErrorPx * GAME_CONFIG.accuracy.endpointWeight;

  const rawAccuracyPct = clamp(Math.round((1 - weightedError / maxErr) * 100), 0, 100);
  const bonusPct = clamp(
    mode === 'tactical' ? accuracyBonusPct : 0,
    0,
    GAME_CONFIG.accuracy.maxBonusPct,
  );
  const effectiveAccuracyPct = clamp(rawAccuracyPct + bonusPct, 0, 100);

  return finalizeOutcome({
    rawAccuracyPct,
    effectiveAccuracyPct,
    bonusPct,
    currentStreak,
    centroidErrorPx,
    endpointErrorPx,
  });
}

export function evaluateKnownAccuracy(params: {
  accuracyPct: number;
  currentStreak: number;
  mode: GameModeId;
  accuracyBonusPct?: number;
}): AccuracyEvalResult {
  const raw = clamp(Math.round(params.accuracyPct), 0, 100);
  const bonusPct = clamp(
    params.mode === 'tactical' ? params.accuracyBonusPct ?? 0 : 0,
    0,
    GAME_CONFIG.accuracy.maxBonusPct,
  );
  return finalizeOutcome({
    rawAccuracyPct: raw,
    effectiveAccuracyPct: clamp(raw + bonusPct, 0, 100),
    bonusPct,
    currentStreak: params.currentStreak,
    centroidErrorPx: 0,
    endpointErrorPx: 0,
  });
}

function finalizeOutcome(input: {
  rawAccuracyPct: number;
  effectiveAccuracyPct: number;
  bonusPct: number;
  currentStreak: number;
  centroidErrorPx: number;
  endpointErrorPx: number;
}): AccuracyEvalResult {
  const tierConfig = getTierForAccuracy(input.effectiveAccuracyPct);
  const streakAfter = tierConfig.breaksStreak ? 0 : input.currentStreak + 1;
  const multiplier = tierConfig.breaksStreak ? 1 : getStreakMultiplier(streakAfter);
  const pointsAwarded = Math.round(tierConfig.points * multiplier);

  return {
    rawAccuracyPct: input.rawAccuracyPct,
    effectiveAccuracyPct: input.effectiveAccuracyPct,
    bonusPct: input.bonusPct,
    tier: tierConfig.id,
    label: tierConfig.label,
    pointsAwarded,
    requisitionAwarded: tierConfig.requisitionReward,
    streakAfter,
    multiplier,
    centroidErrorPx: input.centroidErrorPx,
    endpointErrorPx: input.endpointErrorPx,
  };
}
