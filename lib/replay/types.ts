export interface MatchParticipantRecord {
  id?: string;
  userId?: string | null;
  slotId: string;
  displayName: string;
  isAi: boolean;
  faction: string;
  team: string;
  color: string;
  result: 'victory' | 'defeat' | 'draw';
  unitsEliminated: number;
  buildingsConstructed: number;
  squadsLost: number;
  supplyEarned: number;
}

export interface MatchHistoryRecord {
  id: string;
  mapId: string;
  mapName: string;
  mode: string;
  durationSec: number;
  result: 'victory' | 'defeat' | 'draw';
  winnerTeam: string;
  playerFaction: string;
  enemyFaction: string;
  isMultiplayer: boolean;
  hasReplay: boolean;
  startedAt: number;
  endedAt: number;
  participants: MatchParticipantRecord[];
}

export interface RecordMatchRequestBody {
  mapId: string;
  mapName?: string;
  mode?: string;
  durationSec: number;
  result: 'victory' | 'defeat' | 'draw';
  winnerTeam?: string;
  playerFaction?: string;
  enemyFaction?: string;
  isMultiplayer?: boolean;
  startedAt?: number;
  endedAt?: number;
  participants?: MatchParticipantRecord[];
}
