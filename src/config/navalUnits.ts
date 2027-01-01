import { computeUnitCost } from './economyConfig';

export type NavalUnitId = 'carrier' | 'transporter' | 'aa-frigate' | 'warship';

export interface INavalUnitType {
  id: NavalUnitId;
  name: string;
  shortCode: string;
  roleLabel: string;
  description: string;
  hotkey: string;
  cost: number;
  maxHp: number;
  armor: number;
  speedPxPerSec: number;
  turnRateRadPerSec: number;
  /** Anti-ship cannon stats */
  navalDamage: number;
  navalArmorPiercing: number;
  navalRangePx: number;
  navalFireRateSec: number;
  /** Bonus multiplier vs enemy ships (RPS tuning) */
  antiShipMultiplier: number;
  /** Anti-air defense stats */
  aaDamage: number;
  aaArmorPiercing: number;
  aaRangePx: number;
  aaFireRateSec: number;
  /** Bombardment damage multiplier vs coastal sub-sectors */
  shoreBombardMultiplier: number;
  /** Mobile airbase capacity (Aircraft Carrier) */
  aircraftCapacity: number;
  /** Refuel/rearm speed multiplier on Carrier deck */
  carrierServiceMultiplier: number;
  /** Embarked Infantry Squad capacity (Navy Transporter) */
  squadCapacity: number;
  /** Distance from coastline to allow auto-unload */
  unloadCoastDistancePx: number;
  accentHex: string;
  hullLengthPx: number;
  hullWidthPx: number;
}

export const NAVAL_UNIT_REGISTRY: Record<NavalUnitId, INavalUnitType> = {
  transporter: {
    id: 'transporter',
    name: 'Navy Transporter',
    shortCode: 'TRN',
    roleLabel: 'Amphibious Lift',
    description: 'Carries up to 2 Infantry Squads across water and auto-unloads at beaches.',
    hotkey: 'T',
    cost: computeUnitCost('transporter'),
    maxHp: 170,
    armor: 14,
    speedPxPerSec: 68,
    turnRateRadPerSec: 2.2,
    navalDamage: 0,
    navalArmorPiercing: 0,
    navalRangePx: 0,
    navalFireRateSec: 99,
    antiShipMultiplier: 0,
    aaDamage: 0,
    aaArmorPiercing: 0,
    aaRangePx: 0,
    aaFireRateSec: 99,
    shoreBombardMultiplier: 0,
    aircraftCapacity: 0,
    carrierServiceMultiplier: 0,
    squadCapacity: 2,
    unloadCoastDistancePx: 38,
    accentHex: '#34D399',
    hullLengthPx: 30,
    hullWidthPx: 14,
  },
  'aa-frigate': {
    id: 'aa-frigate',
    name: 'AA Frigate',
    shortCode: 'AAF',
    roleLabel: 'Fleet Air Defense',
    description: 'High anti-air DPS escort protecting fleets from enemy fighter jets.',
    hotkey: 'V',
    cost: computeUnitCost('aaFrigate'),
    maxHp: 190,
    armor: 18,
    speedPxPerSec: 74,
    turnRateRadPerSec: 2.5,
    navalDamage: 12,
    navalArmorPiercing: 0.3,
    navalRangePx: 155,
    navalFireRateSec: 0.9,
    antiShipMultiplier: 0.75,
    aaDamage: 34,
    aaArmorPiercing: 0.6,
    aaRangePx: 265,
    aaFireRateSec: 0.48,
    shoreBombardMultiplier: 0.4,
    aircraftCapacity: 0,
    carrierServiceMultiplier: 0,
    squadCapacity: 0,
    unloadCoastDistancePx: 0,
    accentHex: '#38BDF8',
    hullLengthPx: 32,
    hullWidthPx: 12,
  },
  warship: {
    id: 'warship',
    name: 'Destroyer',
    shortCode: 'DDG',
    roleLabel: 'Anti-Ship Hunter',
    description: 'Heavy naval cannons hunt enemy Transporters, Frigates, and Carriers.',
    hotkey: 'B',
    cost: computeUnitCost('warship'),
    maxHp: 260,
    armor: 26,
    speedPxPerSec: 62,
    turnRateRadPerSec: 1.9,
    navalDamage: 40,
    navalArmorPiercing: 0.65,
    navalRangePx: 225,
    navalFireRateSec: 0.65,
    antiShipMultiplier: 1.35,
    aaDamage: 12,
    aaArmorPiercing: 0.3,
    aaRangePx: 165,
    aaFireRateSec: 1.1,
    shoreBombardMultiplier: 0.85,
    aircraftCapacity: 0,
    carrierServiceMultiplier: 0,
    squadCapacity: 0,
    unloadCoastDistancePx: 0,
    accentHex: '#F97316',
    hullLengthPx: 38,
    hullWidthPx: 14,
  },
  carrier: {
    id: 'carrier',
    name: 'Aircraft Carrier',
    shortCode: 'CVN',
    roleLabel: 'Mobile Sea Airbase',
    description: 'Refuels and rearms friendly fighter jets mid-ocean (4-pad flight deck).',
    hotkey: 'N',
    cost: computeUnitCost('carrier'),
    maxHp: 420,
    armor: 30,
    speedPxPerSec: 42,
    turnRateRadPerSec: 1.2,
    navalDamage: 0,
    navalArmorPiercing: 0,
    navalRangePx: 0,
    navalFireRateSec: 99,
    antiShipMultiplier: 0,
    aaDamage: 18,
    aaArmorPiercing: 0.4,
    aaRangePx: 195,
    aaFireRateSec: 0.85,
    shoreBombardMultiplier: 0,
    aircraftCapacity: 4,
    carrierServiceMultiplier: 1.15,
    squadCapacity: 0,
    unloadCoastDistancePx: 0,
    accentHex: '#A855F7',
    hullLengthPx: 54,
    hullWidthPx: 22,
  },
};

export const NAVAL_UNIT_LIST: INavalUnitType[] = Object.values(NAVAL_UNIT_REGISTRY);

export function getNavalUnitType(id: NavalUnitId): INavalUnitType {
  return NAVAL_UNIT_REGISTRY[id];
}

export function getCarrierPadWorldPosition(
  ship: { x: number; y: number; angle: number },
  padIndex: number,
): { x: number; y: number } {
  const localOffsets = [
    { x: 14, y: -5 },
    { x: 4, y: 5 },
    { x: -8, y: -5 },
    { x: -18, y: 5 },
  ];
  const off = localOffsets[Math.max(0, Math.min(localOffsets.length - 1, Math.floor(padIndex)))];
  const c = Math.cos(ship.angle);
  const s = Math.sin(ship.angle);
  return {
    x: ship.x + off.x * c - off.y * s,
    y: ship.y + off.x * s + off.y * c,
  };
}
