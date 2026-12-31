import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { randomBetween } from './rng';
import type { BotEntity, BotSubSectorCandidate, IBotStrategy } from './types';

function createBaseStrategy(
  difficulty: DifficultyId,
  finishBias: number,
  contestBias: number,
  buildingBias: number,
  nearestBias: number,
): IBotStrategy {
  const cfg = GAME_CONFIG.difficulties[difficulty];

  return {
    difficulty,
    selectTarget(
      candidates: BotSubSectorCandidate[],
      bot: BotEntity,
      mode: GameModeId,
      rng: () => number,
    ) {
      if (candidates.length === 0) return null;

      const scored = candidates.map((cand) => {
        const sub = cand.subSector;
        const total = Math.max(1, sub.data.borderLines.length);
        const dist = Math.hypot(
          sub.data.centroid.x - bot.cursor.x,
          sub.data.centroid.y - bot.cursor.y,
        );
        const distNorm = 1 - Math.min(1, dist / 2200);
        // Strongly reward finishing a sub-sector we've already started racing on!
        const ownProgressScore = (cand.botPlacedCount / total) * finishBias;
        const contestScore = cand.rivalMaxPlacedCount > 0 ? (cand.rivalMaxPlacedCount / total) * contestBias : 0;
        const bldgScore = mode === 'tactical' && cand.hasBuilding ? buildingBias : 0;
        const stickyBonus = bot.targetSubSectorId === sub.data.id ? 0.65 : 0;
        const jitter = rng() * 0.28;
        return {
          cand,
          weight: ownProgressScore + contestScore + bldgScore + distNorm * nearestBias + stickyBonus + jitter,
        };
      });

      scored.sort((a, b) => b.weight - a.weight);
      const best = scored[0].cand;
      if (best.availableLineIndices.length === 0) return null;
      const lineIndex = best.availableLineIndices[Math.floor(rng() * best.availableLineIndices.length)];
      return { subSector: best.subSector, lineIndex };
    },
    getThinkDelaySec(rng: () => number) {
      return randomBetween(rng, cfg.botThinkDelayMs[0], cfg.botThinkDelayMs[1]) / 1000;
    },
    getMoveSpeedPxPerSec() {
      return cfg.botMoveSpeedPxPerSec;
    },
    getLockDurationSec(rng: () => number) {
      return randomBetween(rng, cfg.botLockDurationMs[0], cfg.botLockDurationMs[1]) / 1000;
    },
    rollPlacementOutcome(rng: () => number) {
      if (rng() < cfg.botMistakeChance) {
        return {
          accuracyPct: Math.round(randomBetween(rng, 45, 68)),
          willMiss: true,
        };
      }
      const acc = Math.round(randomBetween(rng, cfg.botAccuracyRange[0], cfg.botAccuracyRange[1]));
      return {
        accuracyPct: Math.min(100, Math.max(70, acc)),
        willMiss: false,
      };
    },
  };
}

export const BOT_STRATEGY_REGISTRY: Record<DifficultyId, IBotStrategy> = {
  easy: createBaseStrategy('easy', 1.2, 0.2, 0.2, 0.35),
  medium: createBaseStrategy('medium', 1.8, 0.45, 0.45, 0.3),
  hard: createBaseStrategy('hard', 2.4, 0.75, 0.85, 0.25),
};

export function getBotStrategy(difficulty: DifficultyId): IBotStrategy {
  return BOT_STRATEGY_REGISTRY[difficulty] ?? BOT_STRATEGY_REGISTRY.medium;
}

export function createBotEntity(params: {
  factionId: string;
  difficulty: DifficultyId;
  spawnX: number;
  spawnY: number;
  initialDelaySec: number;
}): BotEntity {
  return {
    factionId: params.factionId,
    difficulty: params.difficulty,
    cursor: { x: params.spawnX, y: params.spawnY },
    trail: [{ x: params.spawnX, y: params.spawnY }],
    targetSubSectorId: null,
    targetLineIndex: null,
    state: 'thinking',
    timerSec: params.initialDelaySec,
    lockTotalSec: 1,
    stunTimerSec: 0,
    targetOffset: { x: 0, y: 0 },
    plannedAccuracyPct: 85,
    willMiss: false,
  };
}

export function isBotAirDoctrineEnabled(mode: GameModeId, enableAirportsAndJets: boolean): boolean {
  return mode === 'tactical' && enableAirportsAndJets;
}

