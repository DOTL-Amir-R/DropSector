export type BuildingId =
  | 'requisition-foundry'
  | 'support-uplink'
  | 'aegis-shield'
  | 'command-citadel';

export type BuildingZone = 'mid-interior' | 'deep-center' | 'dead-center';

export interface IBuildingType {
  id: BuildingId;
  name: string;
  shortCode: string;
  zone: BuildingZone;
  description: string;
  accentHex: string;
  /** Passive Requisition/sec generated while enclosed */
  reqPerSec: number;
  /** Passive Score/sec generated while enclosed */
  scorePerSec: number;
  /** Global accuracy tolerance bonus (%) granted while enclosed */
  accuracyBonusPct: number;
  /** Support ability cost multiplier (0.7 = 30% cheaper) while enclosed */
  supportCostMultiplier: number;
  /** Number of enemy artillery hits absorbed on this island while enclosed */
  artilleryShieldCharges: number;
  /** Enemy bot capture speed reduction on this island (0.2 = 20% slower) */
  islandEnemySlowPenalty: number;
  /** Optional sprite pack ID for 2D pixel art mode */
  spritePackId?: string;
}

export const BUILDING_REGISTRY: Record<BuildingId, IBuildingType> = {
  'requisition-foundry': {
    id: 'requisition-foundry',
    name: 'Requisition Foundry',
    shortCode: 'FND',
    zone: 'mid-interior',
    description: '+10 Requisition/sec while controlled.',
    accentHex: '#22C55E',
    reqPerSec: 10,
    scorePerSec: 0,
    accuracyBonusPct: 0,
    supportCostMultiplier: 1,
    artilleryShieldCharges: 0,
    islandEnemySlowPenalty: 0,
  },
  'support-uplink': {
    id: 'support-uplink',
    name: 'Support Uplink',
    shortCode: 'UPL',
    zone: 'deep-center',
    description: '-30% Support cost while controlled.',
    accentHex: '#38BDF8',
    reqPerSec: 0,
    scorePerSec: 0,
    accuracyBonusPct: 0,
    supportCostMultiplier: 0.7,
    artilleryShieldCharges: 0,
    islandEnemySlowPenalty: 0,
  },
  'aegis-shield': {
    id: 'aegis-shield',
    name: 'Aegis Shield Generator',
    shortCode: 'SHD',
    zone: 'mid-interior',
    description: 'Absorbs 1 enemy Artillery hit & slows rivals 20%.',
    accentHex: '#A855F7',
    reqPerSec: 0,
    scorePerSec: 0,
    accuracyBonusPct: 0,
    supportCostMultiplier: 1,
    artilleryShieldCharges: 1,
    islandEnemySlowPenalty: 0.2,
  },
  'command-citadel': {
    id: 'command-citadel',
    name: 'Command Citadel',
    shortCode: 'CIT',
    zone: 'dead-center',
    description: '+25 pts/sec & +10% global accuracy bonus.',
    accentHex: '#F59E0B',
    reqPerSec: 0,
    scorePerSec: 25,
    accuracyBonusPct: 10,
    supportCostMultiplier: 1,
    artilleryShieldCharges: 0,
    islandEnemySlowPenalty: 0,
  },
};

export const BUILDING_LIST: IBuildingType[] = Object.values(BUILDING_REGISTRY);

export function getBuildingType(id: BuildingId): IBuildingType {
  return BUILDING_REGISTRY[id];
}
