export type CommanderRequestType =
  | 'orbital-strike'
  | 'resupply-drop'
  | 'reinforce-pod'
  | 'move-auth'
  | 'extraction-shuttle';

export type StratagemId =
  | 'precision-strike'
  | 'orbital-barrage'
  | 'supply-drop'
  | 'shield-dome'
  | 'emp-pulse';

export interface IRequestSupportConfig {
  type: CommanderRequestType;
  label: string;
  shortLabel: string;
  creditCost: number;
  cooldownSec: number;
  decaySec: number;
  accentHex: string;
  requiresTarget: boolean;
  targetRadiusPx: number;
  isHostileStrike: boolean;
  approveLabel: string;
  rejectLabel: string;
}

export interface IStratagemConfig {
  id: StratagemId;
  label: string;
  shortLabel: string;
  description: string;
  creditCost: number;
  cooldownSec: number;
  delaySec: number;
  radiusPx: number;
  durationSec: number;
  enemyDamage: number;
  friendlyDamage: number;
  shells?: number;
  isHostileStrike: boolean;
  accentHex: string;
}

/**
 * Squad transmission requests (approved/rejected in right-side queue).
 * All costs deduct permanently from the limited Mission Budget.
 */
export const REQUEST_CONFIGS: Record<CommanderRequestType, IRequestSupportConfig> = {
  'orbital-strike': {
    type: 'orbital-strike',
    label: 'Orbital Strike',
    shortLabel: 'Strike',
    creditCost: 60,
    cooldownSec: 10,
    decaySec: 22,
    accentHex: '#F43F5E',
    requiresTarget: true,
    targetRadiusPx: 104,
    isHostileStrike: true,
    approveLabel: 'Target',
    rejectLabel: 'Reject',
  },
  'resupply-drop': {
    type: 'resupply-drop',
    label: 'Resupply Pod',
    shortLabel: 'Supply',
    creditCost: 45,
    cooldownSec: 12,
    decaySec: 26,
    accentHex: '#22C55E',
    requiresTarget: true,
    targetRadiusPx: 46,
    isHostileStrike: false,
    approveLabel: 'Drop',
    rejectLabel: 'Reject',
  },
  'reinforce-pod': {
    type: 'reinforce-pod',
    label: 'Reinforce Pod',
    shortLabel: 'Reinforce',
    creditCost: 0,
    cooldownSec: 0,
    decaySec: 32,
    accentHex: '#38BDF8',
    requiresTarget: true,
    targetRadiusPx: 36,
    isHostileStrike: false,
    approveLabel: 'Drop',
    rejectLabel: 'Reject',
  },
  'move-auth': {
    type: 'move-auth',
    label: 'Push Authorization',
    shortLabel: 'Push Auth',
    creditCost: 0,
    cooldownSec: 8,
    decaySec: 18,
    accentHex: '#FACC15',
    requiresTarget: false,
    targetRadiusPx: 0,
    isHostileStrike: false,
    approveLabel: 'Approve',
    rejectLabel: 'Reject',
  },
  'extraction-shuttle': {
    type: 'extraction-shuttle',
    label: 'Extraction Shuttle',
    shortLabel: 'Extract',
    creditCost: 0,
    cooldownSec: 0,
    decaySec: 999,
    accentHex: '#FACC15',
    requiresTarget: false,
    targetRadiusPx: 0,
    isHostileStrike: false,
    approveLabel: 'Launch',
    rejectLabel: 'Hold',
  },
};

/**
 * Direct Commander Stratagems deployed straight onto chosen map coordinates.
 */
export const COMMANDER_STRATAGEMS: Record<StratagemId, IStratagemConfig> = {
  'precision-strike': {
    id: 'precision-strike',
    label: 'Precision Orbital Strike',
    shortLabel: 'Precision',
    description: 'Single heavy rail-shell. Clears artillery nests.',
    creditCost: 65,
    cooldownSec: 9,
    delaySec: 1.5,
    radiusPx: 92,
    durationSec: 6,
    enemyDamage: 240,
    friendlyDamage: 52,
    isHostileStrike: true,
    accentHex: '#F43F5E',
  },
  'orbital-barrage': {
    id: 'orbital-barrage',
    label: 'Orbital Barrage',
    shortLabel: 'Barrage',
    description: '4 staggered shells across a wide breach zone.',
    creditCost: 115,
    cooldownSec: 18,
    delaySec: 1.4,
    radiusPx: 148,
    durationSec: 6.5,
    enemyDamage: 165,
    friendlyDamage: 38,
    shells: 4,
    isHostileStrike: true,
    accentHex: '#FB923C',
  },
  'supply-drop': {
    id: 'supply-drop',
    label: 'Supply Drop',
    shortLabel: 'Supply',
    description: 'Drops a persistent med/ammo pod. Low units seek it.',
    creditCost: 50,
    cooldownSec: 12,
    delaySec: 1.35,
    radiusPx: 48,
    durationSec: 45,
    enemyDamage: 0,
    friendlyDamage: 0,
    isHostileStrike: false,
    accentHex: '#22C55E',
  },
  'shield-dome': {
    id: 'shield-dome',
    label: 'Shield Dome',
    shortLabel: 'Shield',
    description: 'Blocks enemy gunfire & artillery shells for 11s.',
    creditCost: 70,
    cooldownSec: 16,
    delaySec: 1.0,
    radiusPx: 108,
    durationSec: 11,
    enemyDamage: 0,
    friendlyDamage: 0,
    isHostileStrike: false,
    accentHex: '#38BDF8',
  },
  'emp-pulse': {
    id: 'emp-pulse',
    label: 'EMP Pulse',
    shortLabel: 'EMP',
    description: 'Stuns hostiles & disables enemy artillery for 7s.',
    creditCost: 55,
    cooldownSec: 14,
    delaySec: 0.9,
    radiusPx: 152,
    durationSec: 7,
    enemyDamage: 18,
    friendlyDamage: 0,
    isHostileStrike: false,
    accentHex: '#C084FC',
  },
};

export const STRATAGEM_LIST: IStratagemConfig[] = Object.values(COMMANDER_STRATAGEMS);
