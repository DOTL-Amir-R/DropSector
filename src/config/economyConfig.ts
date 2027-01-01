/**
 * Single-source-of-truth ratio-driven economy anchor for SECTOR DROP.
 * Tune `BASE_SECTOR_INCOME_PER_SEC` or `economyScale` to rebalance the entire game's pacing.
 */
export const BASE_SECTOR_INCOME_PER_SEC = 10;
export const ECONOMY_SCALE = 1.0;

export const MATCH_DURATION_OPTIONS = [300, 600, 900] as const;
export type MatchDurationSec = (typeof MATCH_DURATION_OPTIONS)[number];

export const MATCH_DURATION_LABELS: Record<MatchDurationSec, string> = {
  300: '5 MIN',
  600: '10 MIN',
  900: '15 MIN',
};

export function sanitizeMatchDurationSec(raw: unknown): MatchDurationSec {
  const num = Number(raw);
  if (num === 300 || num === 600 || num === 900) return num;
  return 300;
}

/**
 * Multipliers expressed in "seconds of base income" so expansion always pays off.
 */
export const ECONOMY_RATIOS = {
  /** Starting pool (10s of base income) */
  startingRequisitionSec: 10,
  /** Base passive tick per faction (1.0x baseline = 10 Req/s) */
  basePassiveIncomeFactor: 1.0,
  /** Bonus passive tick per captured sub-sector (0.5x baseline = +5 Req/s each) */
  perSubSectorIncomeFactor: 0.5,
  /** Maximum bankable Requisition (60s of base income) */
  maxRequisitionSec: 60,
  /** Instant capture burst (6s of base income) */
  subSectorCaptureBurstSec: 6,
  /** Bonus for PERFECT streak capture (2s of base income) */
  perfectCaptureBonusSec: 2,
  /** All buildable structures cost 10x base income */
  structureCostSec: 10,
  /** Unit costs scaled by tactical value */
  units: {
    infantrySquad: 5,
    transporter: 6,
    f15: 7,
    aaFrigate: 8,
    f22: 9,
    warship: 10,
    f35: 12,
    carrier: 15,
  },
  /** Support ability costs */
  abilities: {
    repair: 4,
    sectorSnap: 5.5,
    empJammer: 7.5,
    artilleryStrike: 10,
  },
} as const;

export function computeEconomyCost(incomeSeconds: number, scale: number = ECONOMY_SCALE): number {
  return Math.max(1, Math.round(BASE_SECTOR_INCOME_PER_SEC * incomeSeconds * scale));
}

export function computeStructureCost(scale: number = ECONOMY_SCALE): number {
  return computeEconomyCost(ECONOMY_RATIOS.structureCostSec, scale);
}

export function computeUnitCost(
  unitKey: keyof typeof ECONOMY_RATIOS.units,
  scale: number = ECONOMY_SCALE,
): number {
  return computeEconomyCost(ECONOMY_RATIOS.units[unitKey], scale);
}

export function computeAbilityRatioCost(
  abilityKey: keyof typeof ECONOMY_RATIOS.abilities,
  scale: number = ECONOMY_SCALE,
): number {
  return computeEconomyCost(ECONOMY_RATIOS.abilities[abilityKey], scale);
}
