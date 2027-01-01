import {
  BASE_SECTOR_INCOME_PER_SEC,
  ECONOMY_RATIOS,
  MATCH_DURATION_OPTIONS,
  computeEconomyCost,
} from './economyConfig';

export type GameModeId = 'classic' | 'tactical';
export type DifficultyId = 'easy' | 'medium' | 'hard';
export type AccuracyTier = 'perfect' | 'good' | 'miss';
export type CombatantType = 'human' | 'ai';

export interface ScoringTierConfig {
  id: AccuracyTier;
  label: string;
  minAccuracy: number;
  points: number;
  requisitionReward: number;
  breaksStreak: boolean;
  locksSlot: boolean;
}

export interface DifficultyConfig {
  id: DifficultyId;
  label: string;
  description: string;
  botThinkDelayMs: [number, number];
  botMoveSpeedPxPerSec: number;
  botLockDurationMs: [number, number];
  botAccuracyRange: [number, number];
  botMistakeChance: number;
}

export interface GameFeatures {
  /** Master toggle for Airbase construction, AI air doctrine, and Fighter Jet production */
  enableAirportsAndJets: boolean;
}

export interface GameConfig {
  matchDurationSec: number;
  features: GameFeatures;
  input: {
    dragThresholdPx: number;
    touchDragOffsetYPx: number;
  };
  rosterRange: { min: number; max: number; defaultCount: number };
  accuracy: {
    maxErrorDistancePx: number;
    maxBonusPct: number;
    centroidWeight: number;
    endpointWeight: number;
  };
  scoring: {
    tiers: Record<AccuracyTier, ScoringTierConfig>;
    streakStep: number;
    maxStreakMultiplier: number;
    missLockoutSeconds: number;
    /** Flat bonus awarded for winning the speed-race and completing a full sub-sector */
    subSectorCaptureBonus: number;
    /** Bonus awarded for capturing a sub-sector containing a strategic building */
    buildingCaptureBonus: number;
  };
  tactical: {
    startingRequisition: number;
    passiveRequisitionPerSec: number;
    /** Additional passive Requisition/sec generated per captured sub-sector */
    passiveRequisitionPerSubSectorPerSec: number;
    maxRequisition: number;
    /** Instant Requisition burst awarded upon capturing a full sub-sector */
    subSectorCaptureRequisition: number;
    /** Bonus Requisition awarded when capturing with high-accuracy PERFECT streaks */
    perfectCaptureRequisitionBonus: number;
    /** Minimum active streak required (alongside PERFECT accuracy) for the streak capture bonus */
    perfectCaptureMinStreak: number;
  };
  airWing: {
    /** Maximum active jets supported per built Airport hangar */
    maxJetsPerAirport: number;
    /** Fuel fraction (0..1) below which an airborne jet automatically triggers RTB */
    rtbFuelThresholdRatio: number;
    /** Distance in world pixels to dock & begin refueling at home Airport */
    rtbDockDistancePx: number;
  };
  juice: {
    maxDtSeconds: number;
    hitstopPerfectSec: number;
    hitstopGoodSec: number;
    hitstopArtillerySec: number;
    popupDurationSec: number;
    particlePoolSize: number;
    perfectBurstCount: number;
    goodBurstCount: number;
    artilleryBurstCount: number;
    shakePerfect: number;
    shakeArtillery: number;
    shakeMiss: number;
    uiSnapshotIntervalMs: number;
    debriefDelayMs: number;
  };
  modes: Record<GameModeId, { id: GameModeId; label: string; summary: string }>;
  difficulties: Record<DifficultyId, DifficultyConfig>;
  defaults: {
    mode: GameModeId;
    difficulty: DifficultyId;
    mapId: string;
    worldSeed: number;
    themeId: string;
    playerColorHex: string;
    playerCallsign: string;
  };
}

export const GAME_CONFIG: GameConfig = {
  matchDurationSec: MATCH_DURATION_OPTIONS[0],
  features: {
    enableAirportsAndJets: true,
  },
  input: {
    dragThresholdPx: 6,
    touchDragOffsetYPx: 56,
  },
  rosterRange: { min: 2, max: 4, defaultCount: 3 },
  accuracy: {
    maxErrorDistancePx: 145,
    maxBonusPct: 25,
    centroidWeight: 0.55,
    endpointWeight: 0.45,
  },
  scoring: {
    tiers: {
      perfect: {
        id: 'perfect',
        label: 'PERFECT!',
        minAccuracy: 90,
        points: 80,
        requisitionReward: 4,
        breaksStreak: false,
        locksSlot: false,
      },
      good: {
        id: 'good',
        label: 'GOOD',
        minAccuracy: 70,
        points: 50,
        requisitionReward: 2,
        breaksStreak: false,
        locksSlot: false,
      },
      miss: {
        id: 'miss',
        label: 'MISS',
        minAccuracy: 0,
        points: 0,
        requisitionReward: 0,
        breaksStreak: true,
        locksSlot: true,
      },
    },
    streakStep: 0.25,
    maxStreakMultiplier: 3.0,
    missLockoutSeconds: 1.2,
    subSectorCaptureBonus: 260,
    buildingCaptureBonus: 140,
  },
  tactical: {
    startingRequisition: computeEconomyCost(ECONOMY_RATIOS.startingRequisitionSec),
    passiveRequisitionPerSec: BASE_SECTOR_INCOME_PER_SEC * ECONOMY_RATIOS.basePassiveIncomeFactor,
    passiveRequisitionPerSubSectorPerSec:
      BASE_SECTOR_INCOME_PER_SEC * ECONOMY_RATIOS.perSubSectorIncomeFactor,
    maxRequisition: computeEconomyCost(ECONOMY_RATIOS.maxRequisitionSec),
    subSectorCaptureRequisition: computeEconomyCost(ECONOMY_RATIOS.subSectorCaptureBurstSec),
    perfectCaptureRequisitionBonus: computeEconomyCost(ECONOMY_RATIOS.perfectCaptureBonusSec),
    perfectCaptureMinStreak: 2,
  },
  airWing: {
    maxJetsPerAirport: 4,
    rtbFuelThresholdRatio: 0.25,
    rtbDockDistancePx: 26,
  },
  juice: {
    maxDtSeconds: 0.05,
    hitstopPerfectSec: 0.03,
    hitstopGoodSec: 0.012,
    hitstopArtillerySec: 0.055,
    popupDurationSec: 1.25,
    particlePoolSize: 240,
    perfectBurstCount: 22,
    goodBurstCount: 12,
    artilleryBurstCount: 38,
    shakePerfect: 5,
    shakeArtillery: 14,
    shakeMiss: 4,
    uiSnapshotIntervalMs: 85,
    debriefDelayMs: 950,
  },
  modes: {
    classic: {
      id: 'classic',
      label: 'Classic',
      summary: 'Speed-race border capture across 4 weighted 1024×1024 chunks.',
    },
    tactical: {
      id: 'tactical',
      label: 'Tactical',
      summary: 'Buildings, EMP, sector repair, and ballistic artillery over 2048×2048.',
    },
  },
  difficulties: {
    easy: {
      id: 'easy',
      label: 'Easy',
      description: 'Relaxed rival pace with occasional misses.',
      botThinkDelayMs: [1800, 3200],
      botMoveSpeedPxPerSec: 230,
      botLockDurationMs: [1600, 2400],
      botAccuracyRange: [72, 91],
      botMistakeChance: 0.2,
    },
    medium: {
      id: 'medium',
      label: 'Medium',
      description: 'Balanced commanders racing for buildings and contested sub-sectors.',
      botThinkDelayMs: [1000, 1900],
      botMoveSpeedPxPerSec: 340,
      botLockDurationMs: [1000, 1600],
      botAccuracyRange: [79, 96],
      botMistakeChance: 0.09,
    },
    hard: {
      id: 'hard',
      label: 'Hard',
      description: 'Aggressive speed-racers prioritizing citadels, shields, and contested borders.',
      botThinkDelayMs: [550, 1200],
      botMoveSpeedPxPerSec: 460,
      botLockDurationMs: [650, 1050],
      botAccuracyRange: [86, 99],
      botMistakeChance: 0.04,
    },
  },
  defaults: {
    mode: 'tactical',
    difficulty: 'medium',
    mapId: 'balanced-theatre',
    worldSeed: 408219,
    themeId: 'war-table',
    playerColorHex: '#FACC15',
    playerCallsign: 'VANGUARD',
  },
};

export function getTierForAccuracy(accuracyPct: number): ScoringTierConfig {
  const { perfect, good, miss } = GAME_CONFIG.scoring.tiers;
  if (accuracyPct >= perfect.minAccuracy) return perfect;
  if (accuracyPct >= good.minAccuracy) return good;
  return miss;
}

export function getStreakMultiplier(streak: number): number {
  const raw = 1 + Math.max(0, streak - 1) * GAME_CONFIG.scoring.streakStep;
  return Math.min(GAME_CONFIG.scoring.maxStreakMultiplier, Number(raw.toFixed(2)));
}
