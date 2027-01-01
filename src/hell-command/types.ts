import type { EnemyKind } from './config/hellCommandConfig';
import type { CommanderRequestType, StratagemId } from './config/stratagemsConfig';
import type { WeaponClassId } from './config/weaponsConfig';
import type { BoundingBox, Point } from '@/src/engine/types';

export type HellCommandPhase = 'dropping' | 'playing' | 'extracting' | 'victory' | 'defeat' | 'paused';

export interface MapSection {
  id: string;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  center: Point;
  hasLand: boolean;
  isDropSection: boolean;
}

export interface ObjectiveZone {
  id: string;
  label: string;
  sectionId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  progress: number; // 0..1
  completed: boolean;
  contested: boolean;
  moveAuthorized: boolean;
  authRequested: boolean;
  holdDelaySec: number;
}

export interface DropZone {
  x: number;
  y: number;
  radiusPx: number;
}

export interface ExtractionZone {
  x: number;
  y: number;
  radiusPx: number;
  unlocked: boolean;
  shuttleRequested: boolean;
  shuttleApproved: boolean;
  countdownSec: number;
  maxCountdownSec: number;
}

export interface ArtillerySpawnPlan {
  sectionId: string;
  x: number;
  y: number;
}

export interface HellCommandMapData {
  seed: number;
  width: number;
  height: number;
  center: Point;
  landmass: Point[];
  contour: Point[];
  bounds: BoundingBox;
  sections: MapSection[];
  dropZone: DropZone;
  objectives: ObjectiveZone[];
  extractionZone: ExtractionZone;
  patrolRoutes: Array<{ sectionId: string; waypoints: Point[] }>;
  artillerySpawns: ArtillerySpawnPlan[];
}

export type TrooperState =
  | 'dropping'
  | 'moving'
  | 'holding'
  | 'kiting'
  | 'fighting'
  | 'resupplying'
  | 'dodging'
  | 'extracting'
  | 'dead';

export interface SquadTrooper {
  id: string;
  callsign: string; // V1..V4
  weaponId: WeaponClassId;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  ammo: number;
  maxAmmo: number;
  magAmmo: number;
  magSize: number;
  reloadTimerSec: number;
  state: TrooperState;
  dropTimerSec: number;
  fireCooldownSec: number;
  damageFlashTimer: number;
  buffTimerSec: number;
  strafeSign: 1 | -1;
  strafeFlipTimerSec: number;
  flankAngle: number;
  targetPos: Point | null;
  targetObjectiveId: string | null;
  targetSupplyPodId: string | null;
  alive: boolean;
  downedAtSec: number;
  reinforceRequested: boolean;
}

export type EnemyState = 'patrol' | 'alert' | 'attacking' | 'stunned';

export interface EnemyUnit {
  id: string;
  kind: EnemyKind;
  sectionId: string;
  groupId: string;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  radiusPx: number;
  state: EnemyState;
  fireCooldownSec: number;
  damageFlashTimer: number;
  stunTimerSec: number;
  patrolWaypoints: Point[];
  waypointIndex: number;
  isBreachWave: boolean;
}

export interface BreachFlare {
  id: string;
  x: number;
  y: number;
  ageSec: number;
  durationSec: number;
  label: string;
}

export interface OrbitalStrikeEvent {
  id: string;
  x: number;
  y: number;
  radiusPx: number;
  remainingSec: number;
  totalSec: number;
  enemyDamage: number;
  friendlyDamage: number;
  detonated: boolean;
  scorchTimerSec: number;
  isEmp?: boolean;
}

export interface ArtilleryShell {
  id: string;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  radiusPx: number;
  damage: number;
  elapsedSec: number;
  flightSec: number;
  detonated: boolean;
  scorchTimerSec: number;
  blockedByShield: boolean;
}

export interface ActiveSupplyPod {
  id: string;
  x: number;
  y: number;
  chargesRemaining: number;
  maxCharges: number;
  remainingSec: number;
  maxDurationSec: number;
  radiusPx: number;
}

export interface ActiveShieldDome {
  id: string;
  x: number;
  y: number;
  radiusPx: number;
  remainingSec: number;
  maxDurationSec: number;
  absorbs: number;
}

export interface DropPodEvent {
  id: string;
  kind: 'trooper' | 'resupply' | 'reinforce' | 'shield' | 'emp';
  x: number;
  y: number;
  progress: number; // 0..1
  durationSec: number;
  colorHex: string;
  targetTrooperId?: string;
}

export interface TracerEvent {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  colorHex: string;
  width: number;
  ageSec: number;
  durationSec: number;
}

export interface CleaveArcEvent {
  x: number;
  y: number;
  angle: number;
  radiusPx: number;
  colorHex: string;
  ageSec: number;
  durationSec: number;
}

export interface MapPopupEvent {
  text: string;
  x: number;
  y: number;
  colorHex: string;
  ageSec: number;
  durationSec: number;
}

export interface CommanderRequest {
  id: string;
  type: CommanderRequestType;
  requesterId: string;
  requesterCallsign: string;
  requesterWeaponId: WeaponClassId;
  title: string;
  detail: string;
  targetX: number;
  targetY: number;
  targetObjectiveId?: string;
  creditCost: number;
  remainingSec: number;
  maxDurationSec: number;
  createdAtSec: number;
  requiresTarget: boolean;
  urgent: boolean;
}

export interface TargetingState {
  source: 'request' | 'stratagem';
  requestId?: string;
  stratagemId?: StratagemId;
  label: string;
  creditCost: number;
  radiusPx: number;
  accentHex: string;
  isHostileStrike: boolean;
  hoverWorld: Point | null;
  friendlyFireWarning: boolean;
}

export interface HellCommandSummary {
  result: 'victory' | 'defeat';
  reason: string;
  seed: number;
  durationSec: number;
  objectivesCompleted: number;
  totalObjectives: number;
  survivors: number;
  enemiesEliminated: number;
  artilleryDestroyed: number;
  creditsRemaining: number;
  creditsSpent: number;
  requestsApproved: number;
  requestsRejected: number;
  stratagemsUsed: number;
  breachesTriggered: number;
  peakThreatLevel: number;
}

export interface HellCommandSnapshot {
  seed: number;
  phase: HellCommandPhase;
  elapsedSec: number;
  remainingSec: number;
  credits: number;
  startingCredits: number;
  creditsSpent: number;
  objectivesCompleted: number;
  totalObjectives: number;
  objectives: Array<{
    id: string;
    label: string;
    progress: number;
    completed: boolean;
    contested: boolean;
  }>;
  extractionUnlocked: boolean;
  extractionApproved: boolean;
  extractionCountdownSec: number;
  reinforcementsRemaining: number;
  maxReinforcements: number;
  aliveCount: number;
  troopers: Array<{
    id: string;
    callsign: string;
    weaponId: WeaponClassId;
    weaponShort: string;
    usesAmmo: boolean;
    hp: number;
    maxHp: number;
    ammo: number;
    maxAmmo: number;
    magAmmo: number;
    magSize: number;
    reloading: boolean;
    state: TrooperState;
    alive: boolean;
  }>;
  enemyCount: number;
  artilleryCount: number;
  enemiesEliminated: number;
  breachAlertText: string | null;
  breachAlertRemainingSec: number;
  threatLevel: number;
  threatTier: number;
  extractionOverdrive: boolean;
  activeSupplyPods: number;
  activeShieldDomes: number;
  requests: CommanderRequest[];
  requestCooldowns: Record<CommanderRequestType, number>;
  stratagemCooldowns: Record<StratagemId, number>;
  targeting: TargetingState | null;
  requestsApproved: number;
  requestsRejected: number;
  stratagemsUsed: number;
  muted: boolean;
  lastEventText: string | null;
  summary: HellCommandSummary | null;
}
