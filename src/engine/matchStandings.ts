import type { MatchConfig, MatchStanding, MatchSummary, FactionState } from './types';

export function buildMatchStandings(
  factions: FactionState[],
  totalSubSectors: number,
  mode: MatchConfig['mode'],
  mapId: string,
  mapName: string,
  worldSeed: number,
  themeId: string,
  durationSec: number,
  perspectiveFactionId?: string,
): MatchSummary {
  const standings: MatchStanding[] = [...factions]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.subSectorsClaimed !== a.subSectorsClaimed) {
        return b.subSectorsClaimed - a.subSectorsClaimed;
      }
      return b.buildingsHeld - a.buildingsHeld;
    })
    .map((f, idx) => ({
      id: f.id,
      callsign: f.callsign,
      colorHex: f.colorHex,
      isPlayer: perspectiveFactionId ? f.id === perspectiveFactionId : f.isPlayer,
      type: f.type,
      score: Math.round(f.score),
      subSectorsClaimed: f.subSectorsClaimed,
      buildingsHeld: f.buildingsHeld,
      racesWon: f.racesWon,
      accuracyPct: f.attempts > 0 ? Math.round(f.totalAccuracy / f.attempts) : 0,
      perfectCount: f.perfectCount,
      goodCount: f.goodCount,
      missCount: f.missCount,
      bestStreak: f.bestStreak,
      rank: idx + 1,
    }));

  const primaryPlayer =
    (perspectiveFactionId ? standings.find((s) => s.id === perspectiveFactionId) : undefined) ??
    standings.find((s) => s.isPlayer) ??
    standings[0];
  const topScore = standings[0]?.score ?? 0;
  const ties = standings.filter((s) => s.score === topScore).length;
  let result: MatchSummary['result'] = 'defeat';
  if (primaryPlayer && primaryPlayer.score === topScore) {
    result = ties > 1 ? 'draw' : 'victory';
  }

  return {
    result,
    mode,
    mapId,
    mapName,
    worldSeed,
    themeId,
    durationSec,
    standings,
    playerScore: primaryPlayer?.score ?? 0,
    playerAccuracyPct: primaryPlayer?.accuracyPct ?? 0,
    playerSubSectors: primaryPlayer?.subSectorsClaimed ?? 0,
    playerBuildings: primaryPlayer?.buildingsHeld ?? 0,
    totalSubSectors,
    timestamp: Date.now(),
  };
}
