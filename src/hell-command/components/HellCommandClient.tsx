'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Flame,
  Home,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Skull,
  Timer,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { authClient } from '@/lib/client/authClient';
import { networkClient } from '@/src/engine/NetworkClient';
import { HellCommandEngine } from '../engine/HellCommandEngine';
import { CommandSidebar } from './CommandSidebar';
import { sessionStore } from '@/src/store/sessionStore';
import { environmentBaker } from '@/src/engine/environment/EnvironmentBaker';

function formatCountdown(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function HellCommandClient() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const voxelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rotateDragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const [engine] = useState(() => new HellCommandEngine());
  const [terrainReady, setTerrainReady] = useState(() => environmentBaker.isReady());

  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  const graphicsMode = session.config.graphics.mode;

  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot,
  );

  useEffect(() => {
    sessionStore.hydrate();
    const cfg = sessionStore.getSnapshot().config;
    engine.setMuted(cfg.muted);
    engine.setGraphicsMode(cfg.graphics.mode);
    const canvas = canvasRef.current;
    if (canvas) engine.attachCanvas(canvas);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (engine.targeting) engine.cancelTargeting();
        else engine.togglePause();
      } else if (e.key.toLowerCase() === 'p') {
        engine.togglePause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      engine.detachCanvas();
    };
  }, [engine]);

  useEffect(() => {
    engine.setGraphicsMode(graphicsMode);
    if (graphicsMode === 'voxel_3d' && voxelCanvasRef.current) {
      engine.attachVoxelCanvas(voxelCanvasRef.current);
    } else {
      engine.detachVoxelCanvas();
    }
  }, [engine, graphicsMode]);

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

  const summarySignature = snapshot.summary
    ? `hc:${snapshot.seed}:${snapshot.summary.result}:${snapshot.summary.durationSec.toFixed(2)}:${snapshot.summary.objectivesCompleted}`
    : '';

  useEffect(() => {
    const isMpQuery =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('mp') === '1';
    if (!isMpQuery) return;
    void networkClient.restoreActiveRoomIfNeeded();
  }, []);

  useEffect(() => {
    if (!snapshot.summary || !auth.user || !summarySignature) return;
    if (snapshot.phase !== 'victory' && snapshot.phase !== 'defeat') return;
    void authClient.recordMatch(summarySignature, {
      mapId: `hell-command-${snapshot.seed}`,
      mapName: 'Hell Command Sector',
      mode: 'hell_command',
      durationSec: snapshot.summary.durationSec,
      result: snapshot.summary.result,
      winnerTeam: snapshot.summary.result === 'victory' ? auth.user.username : 'HOSTILES',
      playerFaction: auth.user.username,
      enemyFaction: 'HOSTILE LEGION',
      isMultiplayer: Boolean(net.activeRoom),
      participants: [
        {
          slotId: 'slot-1',
          displayName: auth.user.username,
          isAi: false,
          faction: 'HELL COMMAND',
          team: 'squad',
          color: '#F43F5E',
          result: snapshot.summary.result,
          unitsEliminated: snapshot.summary.enemiesEliminated,
          buildingsConstructed: snapshot.summary.objectivesCompleted,
          squadsLost: Math.max(0, 4 - snapshot.summary.survivors),
          supplyEarned: snapshot.summary.creditsRemaining,
        },
      ],
    });
  }, [auth.user, net.activeRoom, snapshot.phase, snapshot.seed, snapshot.summary, summarySignature]);

  useEffect(() => {
    if (terrainReady) return;
    let cancelled = false;
    void environmentBaker.whenReady().then(() => {
      if (!cancelled) setTerrainReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [terrainReady]);

  const handleToggleMute = () => {
    const next = !snapshot.muted;
    sessionStore.updateConfig({ muted: next });
    engine.setMuted(next);
  };

  const handleReturnHome = () => {
    engine.detachCanvas();
    if (net.activeRoom) {
      void networkClient.leaveRoom();
    }
    router.push('/');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (rotateDragRef.current && e.pointerId === rotateDragRef.current.pointerId) {
      const dx = e.clientX - rotateDragRef.current.lastX;
      const dy = e.clientY - rotateDragRef.current.lastY;
      rotateDragRef.current.lastX = e.clientX;
      rotateDragRef.current.lastY = e.clientY;
      engine.rotateBy(dx * 0.42, dy * 0.28);
      return;
    }
    if (!engine.targeting) return;
    const pt = engine.screenToWorld(e.clientX, e.clientY);
    if (pt) engine.updateTargetingHover(pt.x, pt.y);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (graphicsMode === 'voxel_3d' && e.ctrlKey && e.pointerType === 'mouse') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      rotateDragRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      return;
    }
    if (!engine.targeting) return;
    const pt = engine.screenToWorld(e.clientX, e.clientY);
    if (pt) {
      e.preventDefault();
      engine.confirmTargetAt(pt.x, pt.y);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (rotateDragRef.current && e.pointerId === rotateDragRef.current.pointerId) {
      rotateDragRef.current = null;
    }
  };

  const timerUrgent = snapshot.remainingSec <= 45;
  const countdownText = formatCountdown(snapshot.remainingSec);

  return (
    <div
      className="flex h-[100dvh] w-screen flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--sd-bg)', color: 'var(--sd-text)' }}
    >
      {/* Top Orbital Command Header */}
      <header
        className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3"
        style={{
          backgroundColor: 'var(--sd-surface)',
          borderColor: 'var(--sd-border)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            data-testid="hc-home-btn"
            aria-label="Return to lobby"
            onClick={handleReturnHome}
            className="sd-chamfer-sm flex h-11 w-11 shrink-0 items-center justify-center border transition-colors hover:opacity-90 sm:h-10 sm:w-10"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border-strong)',
              color: 'var(--sd-text)',
            }}
          >
            <Home className="h-4 w-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Flame className="h-4 w-4 shrink-0" style={{ color: '#F43F5E' }} />
              <h1 className="sd-display truncate text-2xl font-bold leading-none">
                HELL COMMAND
              </h1>
            </div>
            <p
              className="sd-mono hidden text-[10px] tabular-nums sm:block"
              style={{ color: 'var(--sd-text-muted)' }}
            >
              Seed #{snapshot.seed} · Budget {snapshot.credits} CR · Reinforce {snapshot.reinforcementsRemaining}/{snapshot.maxReinforcements}
            </p>
          </div>
        </div>

        {/* Center Compact Status Counters */}
        <div className="sd-mono hidden items-center gap-4 text-xs font-bold tabular-nums md:flex">
          <span style={{ color: '#38BDF8' }}>
            OBJ {snapshot.objectivesCompleted}/{snapshot.totalObjectives}
          </span>
          <span className="flex items-center gap-1.5" style={{ color: '#4ADE80' }}>
            <Users className="h-3.5 w-3.5" />
            {snapshot.aliveCount}/4
          </span>
          <span style={{ color: '#FB923C' }}>
            MORTAR {snapshot.artilleryCount}
          </span>
          <span style={{ color: snapshot.extractionUnlocked ? '#FACC15' : 'var(--sd-text-muted)' }}>
            {snapshot.extractionApproved
              ? `EXFIL ${snapshot.extractionCountdownSec}s`
              : snapshot.extractionUnlocked
                ? 'EXFIL OPEN'
                : 'EXFIL LOCKED'}
          </span>
        </div>

        {/* Right Utility Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div
            data-testid="hc-reinforce-badge"
            title="Remaining free reinforcement pods"
            className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-2.5 text-xs font-bold tabular-nums whitespace-nowrap"
            style={{
              backgroundColor: 'var(--sd-bg)',
              borderColor:
                snapshot.reinforcementsRemaining === 0
                  ? '#F43F5E'
                  : snapshot.reinforcementsRemaining <= 2
                    ? '#F59E0B'
                    : '#38BDF8',
              color:
                snapshot.reinforcementsRemaining === 0
                  ? '#FB7185'
                  : snapshot.reinforcementsRemaining <= 2
                    ? '#FCD34D'
                    : '#7DD3FC',
            }}
          >
            <UserPlus className="h-3.5 w-3.5 shrink-0" />
            <span>
              {snapshot.reinforcementsRemaining}/{snapshot.maxReinforcements}
            </span>
          </div>

          <div
            data-testid="hc-threat-badge"
            title={
              snapshot.extractionOverdrive
                ? 'EXTRACTION OVERDRIVE ACTIVE'
                : `Threat Level ${snapshot.threatLevel.toFixed(1)}`
            }
            className={`sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-2.5 text-xs font-bold tabular-nums whitespace-nowrap ${
              snapshot.extractionOverdrive ? 'animate-pulse' : ''
            }`}
            style={{
              backgroundColor: snapshot.extractionOverdrive
                ? 'rgba(159, 18, 57, 0.92)'
                : 'var(--sd-bg)',
              borderColor: snapshot.extractionOverdrive
                ? '#F43F5E'
                : snapshot.threatTier >= 4
                  ? '#F97316'
                  : 'var(--sd-border-strong)',
              color: snapshot.extractionOverdrive
                ? '#FFE4E6'
                : snapshot.threatTier >= 4
                  ? '#FDBA74'
                  : 'var(--sd-text)',
            }}
          >
            <Skull className="h-3.5 w-3.5 shrink-0" />
            <span>
              {snapshot.extractionOverdrive ? `OVR · LVL ${snapshot.threatTier}` : `LVL ${snapshot.threatTier}`}
            </span>
          </div>

          <div
            data-testid="hc-timer"
            className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-2.5 text-sm font-bold tabular-nums whitespace-nowrap"
            style={{
              backgroundColor: 'var(--sd-bg)',
              borderColor: timerUrgent ? '#F43F5E' : 'var(--sd-border-strong)',
              color: timerUrgent ? '#FB7185' : 'var(--sd-text)',
            }}
          >
            <Timer className="h-3.5 w-3.5 shrink-0" />
            <span>{countdownText}</span>
          </div>

          <button
            type="button"
            aria-label={snapshot.muted ? 'Unmute audio' : 'Mute audio'}
            onClick={handleToggleMute}
            className="sd-chamfer-sm flex h-10 w-10 items-center justify-center border hover:opacity-85"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
            }}
          >
            {snapshot.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            aria-label={snapshot.phase === 'paused' ? 'Resume mission' : 'Pause mission'}
            onClick={() => engine.togglePause()}
            className="sd-chamfer-sm flex h-10 w-10 items-center justify-center border hover:opacity-85"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
            }}
          >
            {snapshot.phase === 'paused' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>

          <button
            type="button"
            data-testid="hc-restart-btn"
            aria-label="Redeploy with new seed"
            title="Redeploy with new seed"
            onClick={() => engine.restartMatch()}
            className="sd-chamfer-sm flex h-10 w-10 items-center justify-center border hover:opacity-85"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
            }}
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Split Viewport */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="relative min-h-[260px] flex-1 overflow-hidden">
          {graphicsMode === 'voxel_3d' && (
            <canvas
              ref={voxelCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          )}
          <canvas
            ref={canvasRef}
            data-testid="hc-canvas"
            aria-label="Hell Command orbital tactical map"
            onPointerMove={handlePointerMove}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 block h-full w-full touch-none"
            style={{ cursor: snapshot.targeting ? 'crosshair' : 'default' }}
          />

          {/* Loading Terrain Gate */}
          {!terrainReady && (
            <div
              data-testid="hc-terrain-loading"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              style={{ backgroundColor: 'rgba(10, 20, 32, 0.92)' }}
            >
              <div
                className="sd-chamfer-sm sd-mono border px-5 py-3 text-xs font-bold tracking-widest uppercase"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                  color: '#FACC15',
                }}
              >
                LOADING TERRAIN...
              </div>
            </div>
          )}

          {/* 3D Voxel Camera Rotation Controls */}
          {graphicsMode === 'voxel_3d' && (
            <div
              className="absolute right-3 bottom-3 flex flex-col gap-1"
              data-testid="hc-voxel-cam-controls"
            >
              <button
                type="button"
                aria-label="Rotate camera left 45 degrees"
                title="Rotate left 45°"
                onClick={() => engine.rotateStep45(-1)}
                className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border hover:opacity-90"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                  color: '#FACC15',
                }}
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Rotate camera right 45 degrees"
                title="Rotate right 45°"
                onClick={() => engine.rotateStep45(1)}
                className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border hover:opacity-90"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                  color: '#FACC15',
                }}
              >
                <RotateCw className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Reset camera orientation"
                title="Reset view"
                onClick={() => engine.resetOrientation()}
                className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border hover:opacity-90"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                  color: 'var(--sd-text)',
                }}
              >
                <Crosshair className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* Breach Alert Strip */}
          {snapshot.breachAlertText && (
            <div
              data-testid="hc-breach-alert"
              role="alert"
              className="sd-chamfer-sm sd-mono pointer-events-none absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 border px-4 py-1.5 text-xs font-bold uppercase whitespace-nowrap"
              style={{
                backgroundColor: 'rgba(136, 19, 55, 0.92)',
                borderColor: '#F43F5E',
                color: '#FFE4E6',
              }}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{snapshot.breachAlertText}</span>
            </div>
          )}

          {/* Interactive Drop-Zone Targeting Banner */}
          {snapshot.targeting && (
            <div
              data-testid="hc-targeting-banner"
              className="sd-chamfer-sm sd-mono absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 border px-3.5 py-2 text-xs font-bold uppercase whitespace-nowrap"
              style={{
                backgroundColor: 'rgba(11, 15, 23, 0.94)',
                borderColor: snapshot.targeting.friendlyFireWarning
                  ? '#F97316'
                  : snapshot.targeting.accentHex,
                color: snapshot.targeting.friendlyFireWarning
                  ? '#FED7AA'
                  : snapshot.targeting.accentHex,
              }}
            >
              <Crosshair className="h-4 w-4 shrink-0" />
              <span>
                Click map to drop {snapshot.targeting.label} ({snapshot.targeting.creditCost} CR)
              </span>
              <button
                type="button"
                onClick={() => engine.cancelTargeting()}
                className="flex min-h-[28px] items-center gap-1 border px-2 text-[10.5px] hover:opacity-85"
                style={{ borderColor: 'var(--sd-border-strong)', color: 'var(--sd-text)' }}
              >
                <X className="h-3 w-3" />
                Cancel
              </button>
            </div>
          )}

          {/* Pause Overlay */}
          {snapshot.phase === 'paused' && (
            <div
              className="absolute inset-0 flex items-center justify-center p-4"
              style={{ backgroundColor: 'rgba(9, 13, 20, 0.72)' }}
            >
              <div
                className="sd-chamfer flex w-full max-w-xs flex-col gap-4 border p-6 text-center"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                }}
              >
                <h2 className="sd-display text-3xl font-bold">Paused</h2>
                <button
                  type="button"
                  onClick={() => engine.togglePause()}
                  className="sd-chamfer-sm min-h-[44px] text-sm font-bold uppercase"
                  style={{ backgroundColor: 'var(--sd-accent)', color: 'var(--sd-accent-text)' }}
                >
                  Resume
                </button>
                <button
                  type="button"
                  onClick={handleReturnHome}
                  className="sd-chamfer-sm min-h-[44px] border text-sm font-bold uppercase"
                  style={{ borderColor: 'var(--sd-border-strong)', color: 'var(--sd-text)' }}
                >
                  Return to Lobby
                </button>
              </div>
            </div>
          )}

          {/* Victory / Defeat Overlay */}
          {(snapshot.phase === 'victory' || snapshot.phase === 'defeat') && snapshot.summary && (
            <div
              data-testid="hc-debrief-overlay"
              className="absolute inset-0 flex items-center justify-center p-4"
              style={{ backgroundColor: 'rgba(9, 13, 20, 0.82)' }}
            >
              <div
                className="sd-chamfer flex w-full max-w-md flex-col gap-4 border p-6"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: snapshot.summary.result === 'victory' ? '#22C55E' : '#F43F5E',
                }}
              >
                <div>
                  <h2
                    className="sd-display text-4xl font-bold leading-none"
                    style={{
                      color: snapshot.summary.result === 'victory' ? '#4ADE80' : '#FB7185',
                    }}
                  >
                    {snapshot.summary.result === 'victory' ? 'EXTRACTION COMPLETE' : 'SQUAD LOST'}
                  </h2>
                  <p className="mt-1.5 text-sm" style={{ color: 'var(--sd-text-muted)' }}>
                    {snapshot.summary.reason}
                  </p>
                </div>

                <div
                  className="sd-mono grid grid-cols-2 gap-3 border-y py-3 text-xs tabular-nums"
                  style={{ borderColor: 'var(--sd-border)' }}
                >
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Objectives</span>
                    <div className="text-base font-bold">
                      {snapshot.summary.objectivesCompleted}/{snapshot.summary.totalObjectives}
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Survivors</span>
                    <div className="text-base font-bold">{snapshot.summary.survivors}/4</div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Budget Left</span>
                    <div className="text-base font-bold" style={{ color: '#FACC15' }}>
                      {snapshot.summary.creditsRemaining} CR
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Mortars Destroyed</span>
                    <div className="text-base font-bold" style={{ color: '#FB923C' }}>
                      {snapshot.summary.artilleryDestroyed}
                    </div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Hostiles Eliminated</span>
                    <div className="text-base font-bold">{snapshot.summary.enemiesEliminated}</div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Stratagems / OK / NO</span>
                    <div className="text-base font-bold">
                      {snapshot.summary.stratagemsUsed} / {snapshot.summary.requestsApproved} /{' '}
                      {snapshot.summary.requestsRejected}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    data-testid="hc-play-again"
                    onClick={() => engine.restartMatch()}
                    className="sd-chamfer-sm min-h-[44px] text-sm font-bold uppercase"
                    style={{ backgroundColor: '#FACC15', color: '#0B0F17' }}
                  >
                    Redeploy
                  </button>
                  <button
                    type="button"
                    onClick={handleReturnHome}
                    className="sd-chamfer-sm min-h-[44px] border text-sm font-bold uppercase"
                    style={{ borderColor: 'var(--sd-border-strong)', color: 'var(--sd-text)' }}
                  >
                    Lobby
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right-Side Command Sidebar */}
        <CommandSidebar
          snapshot={snapshot}
          onApprove={(id) => engine.approveRequest(id)}
          onReject={(id) => engine.rejectRequest(id)}
          onSelectStratagem={(id) => engine.beginStratagemTargeting(id)}
          onCancelTargeting={() => engine.cancelTargeting()}
        />
      </div>
    </div>
  );
}
