import { COMBAT_CONFIG } from '@/src/config/combatConfig';

/**
 * Pure armor-mitigated damage formula:
 * effectiveDamage = max(1, rawDamage - armor * (1 - armorPiercing))
 */
export function calculateEffectiveDamage(
  rawDamage: number,
  armor: number,
  armorPiercing: number,
): number {
  const safeRaw = Math.max(0, rawDamage);
  const safeArmor = Math.max(0, armor);
  const clampedAp = Math.max(0, Math.min(1, armorPiercing));
  const mitigated = safeRaw - safeArmor * (1 - clampedAp);
  return Math.round(Math.max(1, mitigated) * 10) / 10;
}

export function computeSubSectorMaxStats(hasAegisProtection: boolean): {
  maxHp: number;
  armor: number;
} {
  const { baseHp, baseArmor, aegisBonusHp, aegisBonusArmor } = COMBAT_CONFIG.subSector;
  return {
    maxHp: baseHp + (hasAegisProtection ? aegisBonusHp : 0),
    armor: baseArmor + (hasAegisProtection ? aegisBonusArmor : 0),
  };
}

export interface DamageOutcome {
  damageDealt: number;
  nextHp: number;
  destroyed: boolean;
}

export function applyDamageToTarget(
  currentHp: number,
  armor: number,
  rawDamage: number,
  armorPiercing: number,
  damageMultiplier = 1,
): DamageOutcome {
  const damageDealt = calculateEffectiveDamage(rawDamage * damageMultiplier, armor, armorPiercing);
  const nextHp = Math.max(0, Math.round((currentHp - damageDealt) * 10) / 10);
  return {
    damageDealt,
    nextHp,
    destroyed: nextHp <= 0,
  };
}
