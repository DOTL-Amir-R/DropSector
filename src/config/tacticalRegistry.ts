import { computeAbilityRatioCost } from './economyConfig';

export type AbilityId = 'artillery-strike' | 'emp-jammer' | 'sector-snap';

export interface IAbilityContext {
  selectedSubSectorId: string | null;
  targetSubSectorId?: string | null;
  fireArtilleryStrike: (subSectorId: string) => 'launched' | 'invalid';
  stunAllBots: (durationSec: number) => void;
  autoPlaceBorderLine: (subSectorId: string | null) => boolean;
  hasFriendlySubSector: () => boolean;
  hasEnemySubSector: () => boolean;
  hasOpenBorderLine: (subSectorId: string | null) => boolean;
  hasActiveBots: () => boolean;
}

export interface IAbilityResult {
  executed: boolean;
  message: string;
}

export interface IAbility {
  id: AbilityId;
  label: string;
  shortLabel: string;
  cost: number;
  hotkey: string;
  description: string;
  requiresTarget: boolean;
  canActivate: (ctx: IAbilityContext) => boolean;
  execute: (ctx: IAbilityContext) => IAbilityResult;
}

export const ABILITY_REGISTRY: Record<AbilityId, IAbility> = {
  'artillery-strike': {
    id: 'artillery-strike',
    label: 'Artillery Strike',
    shortLabel: 'Artillery',
    cost: computeAbilityRatioCost('artilleryStrike'),
    hotkey: 'Q',
    description: 'Fires ballistic shell from nearest friendly sector onto an enemy sector',
    requiresTarget: true,
    canActivate: (ctx) => ctx.hasFriendlySubSector() && ctx.hasEnemySubSector(),
    execute: (ctx) => {
      if (!ctx.targetSubSectorId) {
        return { executed: false, message: 'Click enemy sub-sector' };
      }
      const outcome = ctx.fireArtilleryStrike(ctx.targetSubSectorId);
      return {
        executed: outcome === 'launched',
        message: outcome === 'launched' ? 'ARTILLERY FIRED!' : 'Invalid target',
      };
    },
  },
  'emp-jammer': {
    id: 'emp-jammer',
    label: 'EMP Jammer',
    shortLabel: 'EMP',
    cost: computeAbilityRatioCost('empJammer'),
    hotkey: 'F',
    description: 'Stun all AI rivals for 4s',
    requiresTarget: false,
    canActivate: (ctx) => ctx.hasActiveBots(),
    execute: (ctx) => {
      ctx.stunAllBots(4);
      return { executed: true, message: 'EMP DEPLOYED!' };
    },
  },
  'sector-snap': {
    id: 'sector-snap',
    label: 'Sector Snap',
    shortLabel: 'Snap',
    cost: computeAbilityRatioCost('sectorSnap'),
    hotkey: 'E',
    description: 'Auto-snap next border line',
    requiresTarget: false,
    canActivate: (ctx) => ctx.hasOpenBorderLine(ctx.selectedSubSectorId),
    execute: (ctx) => {
      const ok = ctx.autoPlaceBorderLine(ctx.selectedSubSectorId);
      return {
        executed: ok,
        message: ok ? 'LINE SNAPPED!' : 'No open border lines',
      };
    },
  },
};

export const ABILITY_LIST: IAbility[] = Object.values(ABILITY_REGISTRY);

export function computeEffectiveAbilityCost(baseCost: number, costMultiplier: number): number {
  return Math.max(10, Math.round(baseCost * Math.max(0.25, Math.min(1, costMultiplier))));
}
