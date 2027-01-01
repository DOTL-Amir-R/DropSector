export type WeaponClassId = 'smg' | 'sniper' | 'shotgun' | 'melee';

export interface IWeaponClassConfig {
  id: WeaponClassId;
  label: string;
  shortLabel: string;
  callsign: string;
  usesAmmo: boolean;
  maxAmmo: number;
  magSize: number;
  ammoPerShot: number;
  reloadSec: number;
  fireRateSec: number;
  rangePx: number;
  optimalRangePx: number;
  kiteRangePx: number;
  damage: number;
  pellets: number;
  spreadRad: number;
  knockbackPx: number;
  speedMultiplier: number;
  colorHex: string;
  tracerDurationSec: number;
  tracerWidth: number;
}

/**
 * Distinct weapon profiles for the 4 autonomous HELL COMMAND squad specialists.
 */
export const WEAPON_CLASSES: Record<WeaponClassId, IWeaponClassConfig> = {
  smg: {
    id: 'smg',
    label: 'Submachine Gun',
    shortLabel: 'SMG',
    callsign: 'V1',
    usesAmmo: true,
    maxAmmo: 180,
    magSize: 30,
    ammoPerShot: 1,
    reloadSec: 1.35,
    fireRateSec: 0.16,
    rangePx: 175,
    optimalRangePx: 132,
    kiteRangePx: 94,
    damage: 11,
    pellets: 1,
    spreadRad: 0.11,
    knockbackPx: 2,
    speedMultiplier: 1.04,
    colorHex: '#4ADE80',
    tracerDurationSec: 0.12,
    tracerWidth: 1.7,
  },
  sniper: {
    id: 'sniper',
    label: 'Anti-Materiel Sniper',
    shortLabel: 'SNP',
    callsign: 'V2',
    usesAmmo: true,
    maxAmmo: 20,
    magSize: 5,
    ammoPerShot: 1,
    reloadSec: 1.9,
    fireRateSec: 1.45,
    rangePx: 365,
    optimalRangePx: 278,
    kiteRangePx: 192,
    damage: 86,
    pellets: 1,
    spreadRad: 0.008,
    knockbackPx: 10,
    speedMultiplier: 0.94,
    colorHex: '#38BDF8',
    tracerDurationSec: 0.28,
    tracerWidth: 2.8,
  },
  shotgun: {
    id: 'shotgun',
    label: 'Breacher Shotgun',
    shortLabel: 'SHT',
    callsign: 'V3',
    usesAmmo: true,
    maxAmmo: 36,
    magSize: 6,
    ammoPerShot: 1,
    reloadSec: 1.65,
    fireRateSec: 0.92,
    rangePx: 135,
    optimalRangePx: 88,
    kiteRangePx: 54,
    damage: 15,
    pellets: 6,
    spreadRad: 0.48,
    knockbackPx: 28,
    speedMultiplier: 1.0,
    colorHex: '#FACC15',
    tracerDurationSec: 0.16,
    tracerWidth: 1.5,
  },
  melee: {
    id: 'melee',
    label: 'Vanguard Blade',
    shortLabel: 'MLE',
    callsign: 'V4',
    usesAmmo: false,
    maxAmmo: 0,
    magSize: 0,
    ammoPerShot: 0,
    reloadSec: 0,
    fireRateSec: 0.56,
    rangePx: 46,
    optimalRangePx: 24,
    kiteRangePx: 0,
    damage: 58,
    pellets: 1,
    spreadRad: 0,
    knockbackPx: 16,
    speedMultiplier: 1.24,
    colorHex: '#A78BFA',
    tracerDurationSec: 0.22,
    tracerWidth: 3.0,
  },
};

export const SQUAD_LOADOUT: WeaponClassId[] = ['smg', 'sniper', 'shotgun', 'melee'];
