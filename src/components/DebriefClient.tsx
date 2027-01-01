'use client';

import Link from 'next/link';
import { useEffect, useSyncExternalStore } from 'react';
import { Home, Play, Trophy } from 'lucide-react';
import { authClient } from '@/lib/client/authClient';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import { networkClient } from '@/src/engine/NetworkClient';
import { sessionStore } from '@/src/store/sessionStore';
import { TacticalFrame } from './TacticalFrame';

export function DebriefClient() {
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  const net = useSyncExternalStore(
    networkClient.subscribe,
    networkClient.getSnapshot,
    networkClient.getServerSnapshot,
  );
  const auth = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    authClient.getServerSnapshot,
  );

  const summary = session.lastSummary;
  const cameFromMp = Boolean(net.activeRoom);
  const summarySignature = summary
    ? `${summary.worldSeed}:${summary.mode}:${summary.result}:${summary.durationSec.toFixed(2)}:${summary.playerScore}`
    : '';

  useEffect(() => {
    document.body.dataset.state = 'gameover';
  }, []);

  useEffect(() => {
    if (!summary || !auth.user || !summarySignature) return;
    const playerRow = summary.standings.find((r) => r.isPlayer) ?? summary.standings[0];
    const rivalRow = summary.standings.find((r) => !r.isPlayer);
    void authClient.recordMatch(`sd:${summarySignature}`, {
      mapId: summary.mapId,
      mapName: summary.mapName,
      mode: `sector_drop_${summary.mode}`,
      durationSec: summary.durationSec,
      result: summary.result,
      winnerTeam:
        summary.result === 'draw'
          ? 'DRAW'
          : (summary.standings[0]?.callsign ?? playerRow?.callsign ?? 'VANGUARD'),
      playerFaction: playerRow?.callsign ?? 'VANGUARD',
      enemyFaction: rivalRow?.callsign ?? 'HOSTILE',
      isMultiplayer: cameFromMp,
      participants: summary.standings.map((row) => ({
        slotId: row.id,
        displayName: row.callsign,
        isAi: row.type === 'ai',
        faction: row.callsign,
        team: row.isPlayer ? 'player' : 'rival',
        color: row.colorHex,
        result:
          summary.result === 'draw'
            ? 'draw'
            : row.rank === 1
              ? 'victory'
              : 'defeat',
        unitsEliminated: row.racesWon,
        buildingsConstructed: row.buildingsHeld,
        squadsLost: 0,
        supplyEarned: row.score,
      })),
    });
  }, [auth.user, cameFromMp, summary, summarySignature]);

  if (!summary) {
    return (
      <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
        <TacticalFrame className="flex max-w-md flex-col gap-4 text-center">
          <h1 className="sd-display text-4xl font-bold">No Match Data</h1>
          <p className="text-sm" style={{ color: 'var(--sd-text-muted)' }}>
            Finish a match to view the scoreboard.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Link
              href="/play?autostart=1"
              className="sd-chamfer-sm sd-display flex items-center gap-2 px-5 py-2.5 text-lg font-bold"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              <Play className="h-4 w-4 fill-current" />
              Deploy
            </Link>
            <Link
              href="/"
              onClick={() => void networkClient.leaveRoom()}
              className="sd-chamfer-sm flex items-center gap-2 border px-5 py-2.5 text-sm font-semibold"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <Home className="h-4 w-4" />
              Main Menu
            </Link>
          </div>
        </TacticalFrame>
      </main>
    );
  }

  const isVictory = summary.result === 'victory';
  const isDraw = summary.result === 'draw';
  const outcomeLabel = isVictory ? 'VICTORY' : isDraw ? 'STALEMATE' : 'DEFEAT';
  const outcomeColor = isVictory
    ? 'var(--sd-success)'
    : isDraw
      ? 'var(--sd-warning)'
      : 'var(--sd-danger)';

  return (
    <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-4xl flex-col gap-6">
        <header className="flex flex-col gap-2">
          <div
            className="sd-mono flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold uppercase"
            style={{ color: 'var(--sd-text-muted)' }}
          >
            <span>{cameFromMp ? 'Multiplayer Debrief' : 'Mission Debrief'}</span>
            <span aria-hidden="true">·</span>
            <span>{summary.mapName}</span>
            <span aria-hidden="true">·</span>
            <span>{GAME_CONFIG.modes[summary.mode].label}</span>
            <span aria-hidden="true">·</span>
            <span>Seed #{summary.worldSeed}</span>
            <span aria-hidden="true">·</span>
            <span>{summary.durationSec.toFixed(1)}s</span>
          </div>

          <div className="flex items-center gap-3">
            {isVictory && <Trophy className="h-9 w-9 shrink-0" style={{ color: outcomeColor }} />}
            <h1
              className="sd-display text-5xl font-bold leading-none sm:text-7xl"
              style={{ color: outcomeColor }}
            >
              {outcomeLabel}
            </h1>
          </div>
        </header>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <TacticalFrame className="flex flex-col gap-1 p-4">
            <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Your Score
            </span>
            <span className="sd-mono text-3xl font-bold leading-none" style={{ color: 'var(--sd-accent)' }}>
              {summary.playerScore}
            </span>
          </TacticalFrame>
          <TacticalFrame className="flex flex-col gap-1 p-4">
            <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Accuracy
            </span>
            <span className="sd-mono text-3xl font-bold leading-none">
              {summary.playerAccuracyPct}%
            </span>
          </TacticalFrame>
          <TacticalFrame className="flex flex-col gap-1 p-4">
            <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Sub-Sectors
            </span>
            <span className="sd-mono text-3xl font-bold leading-none">
              {summary.playerSubSectors}/{summary.totalSubSectors}
            </span>
          </TacticalFrame>
          <TacticalFrame className="flex flex-col gap-1 p-4">
            <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Buildings
            </span>
            <span className="sd-mono text-3xl font-bold leading-none">
              {summary.playerBuildings}
            </span>
          </TacticalFrame>
        </div>

        <TacticalFrame className="flex flex-col gap-3">
          <h2 className="sd-display text-2xl font-bold leading-none">Final Standings</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr
                  className="sd-mono border-b text-[11px] uppercase"
                  style={{ borderColor: 'var(--sd-border)', color: 'var(--sd-text-muted)' }}
                >
                  <th className="py-2 pr-3 font-semibold">#</th>
                  <th className="py-2 pr-3 font-semibold">Commander</th>
                  <th className="py-2 pr-3 text-right font-semibold">Sub-Sectors</th>
                  <th className="py-2 pr-3 text-right font-semibold">Races Won</th>
                  <th className="py-2 pr-3 text-right font-semibold">Buildings</th>
                  <th className="py-2 pr-3 text-right font-semibold">Accuracy</th>
                  <th className="py-2 text-right font-semibold">Score</th>
                </tr>
              </thead>
              <tbody>
                {summary.standings.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b last:border-b-0"
                    style={{
                      borderColor: 'var(--sd-border)',
                      backgroundColor: row.isPlayer ? 'var(--sd-surface-alt)' : 'transparent',
                    }}
                  >
                    <td className="sd-mono py-2.5 pr-3 font-bold">{row.rank}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="inline-block h-3 w-3 shrink-0"
                          style={{ backgroundColor: row.colorHex }}
                          aria-hidden="true"
                        />
                        <span className="sd-mono font-semibold">
                          {row.callsign} {row.type === 'human' ? '(HUMAN)' : '(AI)'}
                        </span>
                      </div>
                    </td>
                    <td className="sd-mono py-2.5 pr-3 text-right">{row.subSectorsClaimed}</td>
                    <td className="sd-mono py-2.5 pr-3 text-right">{row.racesWon}</td>
                    <td className="sd-mono py-2.5 pr-3 text-right">{row.buildingsHeld}</td>
                    <td className="sd-mono py-2.5 pr-3 text-right">{row.accuracyPct}%</td>
                    <td
                      className="sd-mono py-2.5 text-right font-bold"
                      style={{ color: row.colorHex }}
                    >
                      {row.score}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TacticalFrame>

        <div className="flex flex-wrap gap-3">
          {!cameFromMp && (
            <Link
              href="/play?autostart=1"
              data-start="true"
              className="sd-chamfer-sm sd-display flex min-h-[48px] flex-1 items-center justify-center gap-2 px-6 py-3 text-xl font-bold transition-transform hover:opacity-95 sm:flex-initial active:scale-[0.98]"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              <Play className="h-4 w-4 fill-current" />
              Deploy Again
            </Link>
          )}
          <Link
            href="/"
            onClick={() => void networkClient.leaveRoom()}
            className="sd-chamfer-sm flex min-h-[48px] flex-1 items-center justify-center gap-2 border px-6 py-3 text-sm font-semibold transition-colors hover:opacity-90 sm:flex-initial"
            style={{
              backgroundColor: cameFromMp ? 'var(--sd-accent)' : 'var(--sd-surface)',
              borderColor: cameFromMp ? 'var(--sd-accent)' : 'var(--sd-border-strong)',
              color: cameFromMp ? 'var(--sd-accent-text)' : 'var(--sd-text)',
            }}
          >
            <Home className="h-4 w-4" />
            Return to Main Menu
          </Link>
        </div>
      </div>
    </main>
  );
}
