import { computeUnitCost } from './economyConfig';

export type GroundUnitId = 'infantry-squad';

export interface IGroundUnitType {
  id: GroundUnitId;
  name: string;
  shortCode: string;
  roleLabel: string;
  description: string;
  hotkey: string;
  cost: number;
  /** Number of visual dots forming the single logical squad */
  dotCount: number;
  /** Visual radius of the squad formation cluster in world px */
  formationRadiusPx: number;
  maxHp: number;
  armor: number;
  /** Raw damage per volley */
  damage: number;
  /** Armor penetration (0..1) */
  armorPiercing: number;
  /** Seconds between volleys. Tuned with base sub-sector (200 HP, 20 Armor) for exact 10s TTK. */
  fireRateSec: number;
  speedPxPerSec: number;
  attackRangePx: number;
  boardRangePx: number;
  accentHex: string;
}

/**
 * 1 Infantry Squad = 1 logical entity rendered as 10 faction-colored dots.
 * DPS vs standard sub-sector (200 HP, 20 Armor):
 *   effectiveDamage = max(1, 20 - 20 * (1 - 0.5)) = 10 dmg/shot
 *   fireRateSec = 0.5 -> 2 shots/sec -> 20.0 DPS -> 200 / 20 = 10.0s exact TTK.
 */
export const GROUND_UNIT_REGISTRY: Record<GroundUnitId, IGroundUnitType> = {
  'infantry-squad': {
    id: 'infantry-squad',
    name: 'Infantry Squad',
    shortCode: 'INF',
    roleLabel: '10-Dot Ground Assault',
    description: 'Captures/assaults sectors (~10s TTK) and boards Navy Transporters.',
    hotkey: 'G',
    cost: computeUnitCost('infantrySquad'),
    dotCount: 10,
    formationRadiusPx: 14,
    maxHp: 100,
    armor: 4,
    damage: 20,
    armorPiercing: 0.5,
    fireRateSec: 0.5,
    speedPxPerSec: 64,
    attackRangePx: 72,
    boardRangePx: 42,
    accentHex: '#22C55E',
  },
};

export const GROUND_UNIT_LIST: IGroundUnitType[] = Object.values(GROUND_UNIT_REGISTRY);

export function getGroundUnitType(id: GroundUnitId): IGroundUnitType {
  return GROUND_UNIT_REGISTRY[id];
}
