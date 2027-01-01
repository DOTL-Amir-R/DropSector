import type { CommanderRequestType } from '@/src/config/hellCommandConfig';
import type { BoundingBox, Point } from '@/src/engine/types';

export type HellCommandPhase = 'dropping' | 'playing' | 'extracting' | 'victory' | 'defeat' | 'paused';

export interface ObjectiveZone {
  id: string;
  label: string;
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

export interface HellCommandMapData {
  seed: number;
  width: number;
  height: number;
  center: Point;
  landmass: Point[];
  contour: Point[];
  bounds: BoundingBox;
  dropZone: DropZone;
  objectives: ObjectiveZone[];
  extractionZone: ExtractionZone;
  patrolRoutes: Point[][];
}

export type TrooperState = 'dropping' | 'moving' | 'holding' | 'fighting' | 'extracting' | 'dead';

export interface SquadTrooper {
  id: string;
  callsign: string; // V1..V4
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  ammo: number;
  maxAmmo: number;
  state: TrooperState;
  dropTimerSec: number;
  fireCooldownSec: number;
  damageFlashTimer: number;
  buffTimerSec: number;
  targetPos: Point | null;
  targetObjectiveId: string | null;
  alive: boolean;
  downedAtSec: number;
  reinforceRequested: boolean;
}

export type EnemyState = 'patrol' | 'alert' | 'attacking';

export interface EnemyUnit {
  id: string;
  groupId: string;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  fireCooldownSec: number;
  damageFlashTimer: number;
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
  detonated: boolean;
  scorchTimerSec: number;
}

export interface DropPodEvent {
  id: string;
  kind: 'trooper' | 'resupply' | 'reinforce';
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
  title: string;
  detail: string;
  targetX: number;
  targetY: number;
  targetObjectiveId?: string;
  energyCost: number;
  remainingSec: number;
  maxDurationSec: number;
  createdAtSec: number;
  friendlyFireRisk: boolean;
  urgent: boolean;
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
  requestsApproved: number;
  requestsRejected: number;
  breachesTriggered: number;
}

export interface HellCommandSnapshot {
  seed: number;
  phase: HellCommandPhase;
  elapsedSec: number;
  remainingSec: number;
  energy: number;
  maxEnergy: number;
  energyRegenPerSec: number;
  objectivesCompleted: number;
  totalObjectives: number;
  objectives: Array<{
    id: string;
    label: string;
    progress: number;
    completed: boolean;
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
    hp: number;
    maxHp: number;
    ammo: number;
    maxAmmo: number;
    state: TrooperState;
    alive: boolean;
  }>;
  enemyCount: number;
  enemiesEliminated: number;
  breachAlertText: string | null;
  breachAlertRemainingSec: number;
  requests: CommanderRequest[];
  cooldowns: Record<CommanderRequestType, number>;
  requestsApproved: number;
  requestsRejected: number;
  muted: boolean;
  lastEventText: string | null;
  summary: HellCommandSummary | null;
}
