'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  Flame,
  Home,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { HellCommandEngine } from '@/src/engine/hellCommand/HellCommandEngine';
import { sessionStore } from '@/src/store/sessionStore';
import { RequestSidebar } from './RequestSidebar';

function formatCountdown(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function HellCommandClient() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [engine] = useState(() => new HellCommandEngine());

  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot,
  );

  useEffect(() => {
    sessionStore.hydrate();
    engine.setMuted(sessionStore.getSnapshot().config.muted);
    const canvas = canvasRef.current;
    if (canvas) {
      engine.attachCanvas(canvas);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
        engine.togglePause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      engine.detachCanvas();
    };
  }, [engine]);

  const handleToggleMute = () => {
    const next = !snapshot.muted;
    sessionStore.updateConfig({ muted: next });
    engine.setMuted(next);
  };

  const handleReturnHome = () => {
    engine.detachCanvas();
    router.push('/');
  };

  const timerUrgent = snapshot.remainingSec <= 30;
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
            <p className="sd-mono hidden text-[10.5px] tabular-nums sm:block" style={{ color: 'var(--sd-text-muted)' }}>
              Seed #{snapshot.seed} · Obj {snapshot.objectivesCompleted}/{snapshot.totalObjectives} · Reinforce {snapshot.reinforcementsRemaining}/{snapshot.maxReinforcements}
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

      {/* Main Split Viewport: Tactical Map (left) + Approval Queue Sidebar (right) */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="relative min-h-[260px] flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            data-testid="hc-canvas"
            aria-label="Hell Command orbital tactical map"
            className="h-full w-full block"
          />

          {/* Breach Alert Strip */}
          {snapshot.breachAlertText && (
            <div
              data-testid="hc-breach-alert"
              role="alert"
              className="sd-chamfer-sm sd-mono absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 border px-4 py-1.5 text-xs font-bold uppercase whitespace-nowrap"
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

          {/* Compact Bottom Legend Overlay */}
          <div
            className="sd-mono pointer-events-none absolute bottom-2.5 left-3 hidden items-center gap-3 text-[10.5px] sm:flex"
            style={{ color: 'var(--sd-text-muted)' }}
          >
            <span style={{ color: '#4ADE80' }}>● Squad V1–V4</span>
            <span style={{ color: '#38BDF8' }}>■ Objectives</span>
            <span style={{ color: '#FACC15' }}>◎ Extraction</span>
            <span style={{ color: '#FB7185' }}>● Hostiles</span>
          </div>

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
                    style={{ color: snapshot.summary.result === 'victory' ? '#4ADE80' : '#FB7185' }}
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
                    <span style={{ color: 'var(--sd-text-muted)' }}>Hostiles Eliminated</span>
                    <div className="text-base font-bold">{snapshot.summary.enemiesEliminated}</div>
                  </div>
                  <div>
                    <span style={{ color: 'var(--sd-text-muted)' }}>Requests (OK / NO)</span>
                    <div className="text-base font-bold">
                      {snapshot.summary.requestsApproved} / {snapshot.summary.requestsRejected}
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

        {/* Right-Side Orbital Ship Commander Approval Queue */}
        <RequestSidebar
          snapshot={snapshot}
          onApprove={(id) => engine.approveRequest(id)}
          onReject={(id) => engine.rejectRequest(id)}
        />
      </div>
    </div>
  );
}
