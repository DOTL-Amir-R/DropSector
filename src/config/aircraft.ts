import { computeUnitCost } from './economyConfig';

export type AircraftId = 'f-15' | 'f-22' | 'f-35';
export type AircraftTargetPriority = 'sector' | 'air' | 'structure';

/**
 * Global air-combat pacing multiplier. Change this single number to tune overall
 * flight speed, turn responsiveness, and proportional fuel burn across every aircraft.
 */
export const AIRCRAFT_SPEED_MULTIPLIER = 1.0;

export interface IAircraftType {
  id: AircraftId;
  name: string;
  shortCode: string;
  roleLabel: string;
  description: string;
  hotkey: string;
  cost: number;
  /** Alias for cruiseSpeedPxPerSec for backwards compatibility */
  speedPxPerSec: number;
  /** Standard patrol & approach speed in world units/sec */
  cruiseSpeedPxPerSec: number;
  /** Afterburner intercept/sprint speed in world units/sec */
  boostSpeedPxPerSec: number;
  /** Combat orbit & target-tracking turn rate in rad/sec */
  turnRateRadPerSec: number;
  /** Return-to-base banking turn rate in rad/sec */
  rtbTurnRateRadPerSec: number;
  maxHp: number;
  armor: number;
  damage: number;
  /** 0 = blocked fully by armor, 1 = ignores armor completely */
  armorPiercing: number;
  /** Damage multiplier applied when hitting airports or interior buildings */
  structureBonusMultiplier: number;
  /** Seconds between shots/salvos */
  fireRateSec: number;
  /** Engagement radius in world pixels */
  attackRangePx: number;
  /** Ordered target preference for auto-targeting */
  preferredTargets: AircraftTargetPriority[];
  /** Renders translucent stealth silhouette & dashed radar trail */
  stealthTrail: boolean;
  accentHex: string;
  /** Projectile visual style */
  projectileKind: 'missile' | 'tracer' | 'precision';
  /** Maximum fuel tank capacity */
  maxFuel: number;
  /** Fuel consumed per second while airborne */
  fuelBurnRate: number;
  /** Fuel restored per second while docked at home airport */
  refuelRate: number;
  /** Sprite sheet pack folder ID under /sprites/aircraft/<id>/ */
  spritePackId: string;
  /** Relative sprite render multiplier on top of base aircraft draw size */
  renderScale: number;
  /** Maximum onboard ordnance charges before Winchester RTB */
  maxAmmo: number;
  /** Ammo consumed per attack salvo */
  ammoPerAttack: number;
  /** Ammo restored per second while docked at home airport */
  rearmRate: number;
}

export const AIRCRAFT_REGISTRY: Record<AircraftId, IAircraftType> = {
  'f-15': {
    id: 'f-15',
    name: 'F-15 Strike Eagle',
    shortCode: 'F-15',
    roleLabel: 'Sector Bomber',
    description: 'High raw damage vs enemy coastline sectors.',
    hotkey: 'Z',
    cost: computeUnitCost('f15'),
    speedPxPerSec: 94,
    cruiseSpeedPxPerSec: 94,
    boostSpeedPxPerSec: 118,
    turnRateRadPerSec: 1.9,
    rtbTurnRateRadPerSec: 2.5,
    maxHp: 95,
    armor: 12,
    damage: 30,
    armorPiercing: 0.4,
    structureBonusMultiplier: 0.95,
    fireRateSec: 0.7,
    attackRangePx: 118,
    preferredTargets: ['sector', 'structure', 'air'],
    stealthTrail: false,
    accentHex: '#F97316',
    projectileKind: 'missile',
    maxFuel: 100,
    fuelBurnRate: 1.44,
    refuelRate: 28,
    spritePackId: 'f35_lightning',
    renderScale: 1.08,
    maxAmmo: 6,
    ammoPerAttack: 1,
    rearmRate: 1.8,
  },
  'f-22': {
    id: 'f-22',
    name: 'F-22 Raptor',
    shortCode: 'F-22',
    roleLabel: 'Air Superiority',
    description: 'Fastest interceptor; shreds enemy jets in dogfights.',
    hotkey: 'X',
    cost: computeUnitCost('f22'),
    speedPxPerSec: 134,
    cruiseSpeedPxPerSec: 134,
    boostSpeedPxPerSec: 168,
    turnRateRadPerSec: 2.3,
    rtbTurnRateRadPerSec: 2.9,
    maxHp: 110,
    armor: 18,
    damage: 24,
    armorPiercing: 0.45,
    structureBonusMultiplier: 0.65,
    fireRateSec: 0.45,
    attackRangePx: 150,
    preferredTargets: ['air', 'sector', 'structure'],
    stealthTrail: false,
    accentHex: '#38BDF8',
    projectileKind: 'tracer',
    maxFuel: 95,
    fuelBurnRate: 1.76,
    refuelRate: 30,
    spritePackId: 'f35_lightning',
    renderScale: 1.0,
    maxAmmo: 8,
    ammoPerAttack: 1,
    rearmRate: 2.2,
  },
  'f-35': {
    id: 'f-35',
    name: 'F-35 Lightning II',
    shortCode: 'F-35',
    roleLabel: 'Stealth Striker',
    description: 'High armor-piercing & bonus vs enemy airports/buildings.',
    hotkey: 'C',
    cost: computeUnitCost('f35'),
    speedPxPerSec: 106,
    cruiseSpeedPxPerSec: 106,
    boostSpeedPxPerSec: 132,
    turnRateRadPerSec: 2.1,
    rtbTurnRateRadPerSec: 2.7,
    maxHp: 90,
    armor: 15,
    damage: 36,
    armorPiercing: 0.85,
    structureBonusMultiplier: 1.75,
    fireRateSec: 0.75,
    attackRangePx: 138,
    preferredTargets: ['structure', 'sector', 'air'],
    stealthTrail: true,
    accentHex: '#A855F7',
    projectileKind: 'precision',
    maxFuel: 110,
    fuelBurnRate: 1.28,
    refuelRate: 24,
    spritePackId: 'f35_lightning',
    renderScale: 0.96,
    maxAmmo: 4,
    ammoPerAttack: 1,
    rearmRate: 1.4,
  },
};

export const AIRCRAFT_LIST: IAircraftType[] = Object.values(AIRCRAFT_REGISTRY);

export function getAircraftType(id: AircraftId): IAircraftType {
  return AIRCRAFT_REGISTRY[id];
}
