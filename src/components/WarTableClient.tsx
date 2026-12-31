'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Crosshair,
  Globe,
  Home,
  Minus,
  Pause,
  Plane,
  Play,
  Plus,
  RotateCcw,
  Shield,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  Wrench,
  Zap,
} from 'lucide-react';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import type { AbilityId } from '@/src/config/tacticalRegistry';
import { CHUNK_LABELS } from '@/src/config/worldConfig';
import { GameEngine } from '@/src/engine/GameEngine';
import { soundEngine } from '@/src/engine/sound';
import type { MatchSummary } from '@/src/engine/types';
import { sessionStore } from '@/src/store/sessionStore';
import { SegmentTrayPiece } from './SegmentTrayPiece';

function getAbilityIcon(id: AbilityId) {
  switch (id) {
    case 'artillery-strike':
      return Crosshair;
    case 'emp-jammer':
      return Zap;
    case 'sector-snap':
      return Sparkles;
  }
}

function formatCountdown(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function WarTableClient() {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const initializedRef = useRef(false);
  const pointerDraggedRef = useRef(false);
  const isPanningRef = useRef(false);
  const downOriginRef = useRef<{ x: number; y: number } | null>(null);

  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );

  const [engine] = useState(
    () =>
      new GameEngine({
        mode: sessionStore.getServerSnapshot().config.mode,
        mapId: sessionStore.getServerSnapshot().config.mapId,
        worldSeed: sessionStore.getServerSnapshot().config.worldSeed,
        themeId: sessionStore.getServerSnapshot().config.themeId,
        graphics: sessionStore.getServerSnapshot().config.graphics,
        roster: sessionStore.getServerSnapshot().config.roster,
      }),
  );

  const snapshot = useSyncExternalStore(
    engine.subscribe,
    engine.getSnapshot,
    engine.getSnapshot,
  );

  const handleMatchComplete = useCallback(
    (summary: MatchSummary) => {
      sessionStore.saveMatchSummary(summary);
      router.push('/debrief');
    },
    [router],
  );

  useEffect(() => {
    engine.setOnMatchComplete(handleMatchComplete);

    if (!initializedRef.current) {
      initializedRef.current = true;
      sessionStore.hydrate();
      const latest = sessionStore.getSnapshot().config;
      soundEngine.setMuted(latest.muted);
      engine.configureAndStart({
        mode: latest.mode,
        mapId: latest.mapId,
        worldSeed: latest.worldSeed,
        themeId: latest.themeId,
        graphics: latest.graphics,
        roster: latest.roster,
      });
    }

    if (canvasRef.current) {
      engine.attachCanvas(canvasRef.current);
    }

    return () => {
      engine.detachCanvas();
    };
  }, [engine, handleMatchComplete]);

  useEffect(() => {
    engine.setTheme(session.config.themeId);
    engine.setGraphics(session.config.graphics);
    engine.setMuted(session.config.muted);
  }, [engine, session.config.themeId, session.config.graphics, session.config.muted]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (downOriginRef.current) {
        const dist = Math.hypot(
          e.clientX - downOriginRef.current.x,
          e.clientY - downOriginRef.current.y,
        );
        if (dist > 6) {
          pointerDraggedRef.current = true;
          engine.promoteLineDrag();
        }
      }
      engine.handlePointerMove(e.clientX, e.clientY);
    };

    const onUp = (e: PointerEvent) => {
      if (isPanningRef.current) {
        const downPt = downOriginRef.current;
        const movedDist = downPt ? Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) : 99;
        isPanningRef.current = false;
        engine.endCameraPan();
        // Short right-click clears active cursor line preview / armed targeting
        if (e.button === 2 && movedDist <= 6) {
          engine.cancelSelection();
        }
      }
      const canvas = canvasRef.current;
      let insideCanvas = false;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        insideCanvas =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
      }
      if (pointerDraggedRef.current) {
        engine.handlePointerUp(e.clientX, e.clientY, insideCanvas);
      }
      downOriginRef.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      // Free camera WASD / Arrow panning
      if (
        e.key === 'w' ||
        e.key === 'W' ||
        e.key === 'a' ||
        e.key === 'A' ||
        e.key === 's' ||
        e.key === 'S' ||
        e.key === 'd' ||
        e.key === 'D' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        engine.setPanKey(e.key, true);
        // Prevent arrow keys scrolling viewport
        if (e.key.startsWith('Arrow')) e.preventDefault();
        return;
      }

      if (e.key === 'Escape') {
        const snap = engine.getSnapshot();
        if (
          snap.activeAbility ||
          snap.repairArmed ||
          snap.airportPlacementArmed ||
          snap.aimingAircraftId ||
          snap.selectedLine !== null
        ) {
          engine.cancelSelection();
        } else if (snap.cameraFocusLevel !== 'overview') {
          engine.backToIsland();
        } else {
          engine.togglePause();
        }
        return;
      }
      if (e.key === 'p' || e.key === 'P') {
        engine.togglePause();
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        sessionStore.updateConfig({ muted: !sessionStore.getSnapshot().config.muted });
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        engine.restartMatch();
        return;
      }
      // Chunk quick-jump hotkeys: 1–4 focus chunks, 0 = overview
      if (e.key === '0') engine.showOverview();
      if (e.key === '1') engine.focusChunk(0);
      if (e.key === '2') engine.focusChunk(1);
      if (e.key === '3') engine.focusChunk(2);
      if (e.key === '4') engine.focusChunk(3);
      // Support hotkeys: Q / F / E / H (W reserved for panning)
      if (e.key === 'q' || e.key === 'Q') engine.triggerAbility('artillery-strike');
      if (e.key === 'f' || e.key === 'F') engine.triggerAbility('emp-jammer');
      if (e.key === 'e' || e.key === 'E') engine.triggerAbility('sector-snap');
      if (e.key === 'h' || e.key === 'H') engine.toggleRepairMode();
      // Zoom shortcuts
      if (e.key === '=' || e.key === '+') engine.zoomIn();
      if (e.key === '-') engine.zoomOut();
      // Air Wing hotkeys (active only when enableAirportsAndJets is enabled)
      if (engine.getSnapshot().airportsAndJetsEnabled) {
        if (e.key === 'b' || e.key === 'B') engine.toggleAirportPlacement();
        if (e.key === 'z' || e.key === 'Z') {
          engine.deployAircraft('f-15', engine.getSnapshot().activeHumanFactionId);
        }
        if (e.key === 'x' || e.key === 'X') {
          engine.deployAircraft('f-22', engine.getSnapshot().activeHumanFactionId);
        }
        if (e.key === 'c' || e.key === 'C') {
          engine.deployAircraft('f-35', engine.getSnapshot().activeHumanFactionId);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      engine.setPanKey(e.key, false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [engine]);

  const pointerDownHandledRef = useRef(false);

  const handleTrayPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, lineIndex: number) => {
      if (e.button !== 0) return;
      downOriginRef.current = { x: e.clientX, y: e.clientY };
      pointerDraggedRef.current = false;
      pointerDownHandledRef.current = true;
      engine.beginLineFromTray(lineIndex, e.clientX, e.clientY, false);
    },
    [engine],
  );

  const handleTrayClick = useCallback(
    (lineIndex: number, clientX: number, clientY: number) => {
      if (pointerDownHandledRef.current) {
        pointerDownHandledRef.current = false;
        pointerDraggedRef.current = false;
        return;
      }
      engine.beginLineFromTray(lineIndex, clientX, clientY, false);
    },
    [engine],
  );

  const sortedStandings = [...snapshot.factions].sort((a, b) => b.score - a.score);
  const activeHuman =
    snapshot.factions.find((f) => f.id === snapshot.activeHumanFactionId) ??
    snapshot.factions[0];
  const artilleryArmed = snapshot.activeAbility === 'artillery-strike';
  const sel = snapshot.selectedSubSector;
  const countdownText = formatCountdown(snapshot.remainingSec);
  const timerUrgent = snapshot.remainingSec <= 10;
  const timerWarning = snapshot.remainingSec <= 30 && !timerUrgent;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden lg:flex-row"
      style={{ backgroundColor: 'var(--sd-bg)', color: 'var(--sd-text)' }}
    >
      {/* Left Tactical Sidebar */}
      <aside
        className="flex w-full shrink-0 flex-col gap-2 overflow-y-auto border-b p-2.5 lg:h-full lg:w-[344px] lg:border-r lg:border-b-0"
        style={{
          backgroundColor: 'var(--sd-surface)',
          borderColor: 'var(--sd-border)',
        }}
      >
        {/* Top utility bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="sd-display block truncate text-2xl font-bold leading-none">
              {snapshot.mapName.toUpperCase()}
            </span>
            <span className="sd-mono text-[10.5px]" style={{ color: 'var(--sd-text-muted)' }}>
              Seed #{snapshot.worldSeed} · {snapshot.capturedCount}/{snapshot.totalSubSectors} captured
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              aria-label={session.config.muted ? 'Unmute audio' : 'Mute audio'}
              onClick={(e) => {
                e.currentTarget.blur();
                sessionStore.updateConfig({ muted: !session.config.muted });
              }}
              className="sd-chamfer-sm flex h-8 w-8 items-center justify-center border hover:opacity-80"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              {session.config.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Restart match"
              onClick={(e) => {
                e.currentTarget.blur();
                engine.restartMatch();
              }}
              className="sd-chamfer-sm flex h-8 w-8 items-center justify-center border hover:opacity-80"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label={snapshot.phase === 'paused' ? 'Resume match' : 'Pause match'}
              onClick={(e) => {
                e.currentTarget.blur();
                engine.togglePause();
              }}
              className="sd-chamfer-sm flex h-8 w-8 items-center justify-center border hover:opacity-80"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              {snapshot.phase === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {/* Multi-human switcher */}
        {snapshot.humanFactions.length > 1 && (
          <div className="flex flex-wrap gap-1.5" aria-label="Active human player">
            {snapshot.humanFactions.map((h) => {
              const active = h.id === snapshot.activeHumanFactionId;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => engine.setActiveHumanFaction(h.id)}
                  className="sd-mono flex flex-1 items-center justify-center gap-1.5 border px-2 py-1 text-[11px] font-bold"
                  style={{
                    backgroundColor: active ? h.colorHex : 'var(--sd-bg)',
                    borderColor: active ? h.colorHex : 'var(--sd-border)',
                    color: active ? '#0B0F17' : 'var(--sd-text)',
                  }}
                >
                  {h.callsign}
                </button>
              );
            })}
          </div>
        )}

        {/* Click-to-Select Sub-Sector Border Line Puzzle Tray */}
        <section className="flex flex-col gap-1.5" aria-label="Selected sub-sector border lines">
          <div className="flex items-center justify-between text-[11px]">
            <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              {sel ? `${sel.chunkCode} · ${sel.code}` : 'No Sub-Sector Selected'}
            </span>
            <span className="sd-mono font-semibold" style={{ color: activeHuman?.colorHex ?? 'var(--sd-accent)' }}>
              Streak ×{snapshot.streakMultiplier}
            </span>
          </div>

          {sel ? (
            <>
              {/* Compact sub-sector status + building/owner info */}
              <div
                className="sd-chamfer-sm flex flex-col gap-1.5 border p-2"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: sel.ownerColorHex ?? 'var(--sd-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[10.5px]">
                  <span
                    className="sd-mono font-bold"
                    style={{ color: sel.ownerColorHex ?? 'var(--sd-text)' }}
                  >
                    {sel.ownerCallsign
                      ? `${sel.ownerCallsign} · ${Math.ceil(sel.hp)}/${sel.maxHp} HP`
                      : `SPEED-RACE · ${sel.borderCount} LINES`}
                  </span>
                  {sel.buildingCode && (
                    <span
                      className="sd-mono font-bold"
                      style={{ color: sel.buildingAccentHex ?? 'var(--sd-accent)' }}
                      title={sel.buildingName ?? undefined}
                    >
                      {sel.buildingCode}
                    </span>
                  )}
                </div>

                {/* Live speed-race progress bars while uncaptured */}
                {!sel.ownerId && (
                  <div className="flex flex-col gap-1" data-testid="race-progress-bars">
                    {sel.raceProgress.map((entry) => (
                      <div key={entry.factionId} className="flex items-center gap-2">
                        <span
                          className="sd-mono w-10 truncate text-[9.5px] font-bold"
                          style={{ color: entry.colorHex }}
                        >
                          {entry.isHuman ? 'YOU' : entry.callsign.slice(0, 3)}
                        </span>
                        <div
                          className="h-1.5 flex-1 overflow-hidden"
                          style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}
                        >
                          <div
                            className="h-full transition-all duration-150"
                            style={{
                              width: `${(entry.placed / Math.max(1, entry.total)) * 100}%`,
                              backgroundColor: entry.colorHex,
                            }}
                          />
                        </div>
                        <span className="sd-mono w-7 text-right text-[9.5px]" style={{ color: 'var(--sd-text-muted)' }}>
                          {entry.placed}/{entry.total}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {sel.ownerId && (
                  <div className="sd-mono flex items-center justify-between text-[10px]" style={{ color: 'var(--sd-text-muted)' }}>
                    <span>Armor: {sel.armor}</span>
                    <span>
                      {snapshot.airportsAndJetsEnabled
                        ? sel.hasAirport
                          ? 'Airport Active'
                          : 'No Airport'
                        : sel.buildingName ?? 'Fortified'}
                    </span>
                  </div>
                )}
              </div>

              {/* 4–8 irregular border line pieces */}
              <div className="grid grid-cols-4 gap-1.5 lg:grid-cols-2" data-testid="segment-tray">
                {sel.trayLines.map((slot) => (
                  <SegmentTrayPiece
                    key={`${slot.subSectorId}-${slot.lineIndex}`}
                    line={sel.borderLineData[slot.lineIndex]}
                    slot={slot}
                    playerColorHex={activeHuman?.colorHex ?? '#FACC15'}
                    onPointerDown={handleTrayPointerDown}
                    onClickSelect={handleTrayClick}
                  />
                ))}
              </div>
            </>
          ) : (
            <div
              data-testid="empty-tray-prompt"
              title="Click any landmass to zoom in, then click a sub-sector to load its borders"
              className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2.5"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor: 'var(--sd-border)',
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Globe className="h-4 w-4 shrink-0" style={{ color: 'var(--sd-accent)' }} />
                <span className="sd-mono truncate text-[11px] font-semibold" style={{ color: 'var(--sd-text-muted)' }}>
                  {snapshot.cameraFocusLevel === 'island'
                    ? `${snapshot.focusedLandmassLabel ?? 'ISLAND'} · PICK SECTOR`
                    : 'CLICK ISLAND → SECTOR'}
                </span>
              </div>
              {snapshot.cameraFocusLevel === 'island' && (
                <button
                  type="button"
                  data-testid="back-overview-sidebar-btn"
                  title="Return to full world overview"
                  onClick={() => engine.showOverview()}
                  className="sd-chamfer-sm sd-mono flex shrink-0 items-center gap-1 border px-2 py-1 text-[10px] font-bold hover:opacity-90 whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--sd-surface-alt)',
                    borderColor: 'var(--sd-border-strong)',
                    color: 'var(--sd-text)',
                  }}
                >
                  <ArrowLeft className="h-3 w-3" />
                  MAP
                </button>
              )}
            </div>
          )}
        </section>

        {/* Tactical Support (Q / F / E / H) */}
        {snapshot.mode === 'tactical' && (
          <section
            className="flex flex-col gap-1.5 border-t pt-2"
            style={{ borderColor: 'var(--sd-border)' }}
            aria-label="Tactical support actions"
          >
            <div className="flex items-baseline justify-between">
              <span className="sd-mono text-[11px] font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                REQ
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="sd-mono text-xl font-bold leading-none tabular-nums" style={{ color: 'var(--sd-accent)' }}>
                  {snapshot.requisition}
                </span>
                <span className="sd-mono text-[10px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                  +{snapshot.reqPerSec}/s
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1">
              {snapshot.abilities.map((ab) => {
                const Icon = getAbilityIcon(ab.id);
                const enabled = ab.canAfford && ab.canUse && snapshot.phase === 'playing';
                return (
                  <button
                    key={ab.id}
                    type="button"
                    data-testid={`ability-${ab.id}`}
                    title={`${ab.label} [${ab.hotkey}] — ${ab.description}`}
                    disabled={!enabled && !ab.isArmed}
                    onClick={() => engine.triggerAbility(ab.id)}
                    className="sd-chamfer-sm flex items-center justify-between gap-1.5 border px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                    style={{
                      backgroundColor: ab.isArmed
                        ? 'var(--sd-danger)'
                        : enabled
                          ? 'var(--sd-surface-alt)'
                          : 'var(--sd-bg)',
                      borderColor: ab.isArmed
                        ? 'var(--sd-danger)'
                        : enabled
                          ? 'var(--sd-accent-border)'
                          : 'var(--sd-border)',
                      color: ab.isArmed ? '#FFFFFF' : 'var(--sd-text)',
                    }}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate text-[11px] font-bold uppercase">{ab.shortLabel}</span>
                    </span>
                    <span
                      className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums"
                      style={{ color: ab.isArmed ? '#FFFFFF' : ab.discounted ? '#38BDF8' : 'var(--sd-accent)' }}
                    >
                      {ab.cost}
                    </span>
                  </button>
                );
              })}

              {/* Sector Repair [H] */}
              <button
                type="button"
                data-testid="repair-sector-btn"
                title={`Repair friendly sub-sector (+${Math.round(COMBAT_CONFIG.repair.healFraction * 100)}% HP) [${COMBAT_CONFIG.repair.hotkey}]`}
                disabled={!snapshot.canRepair && !snapshot.repairArmed}
                onClick={() => engine.toggleRepairMode()}
                className="sd-chamfer-sm flex items-center justify-between gap-1.5 border px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                style={{
                  backgroundColor: snapshot.repairArmed
                    ? 'var(--sd-success)'
                    : snapshot.canRepair
                      ? 'var(--sd-surface-alt)'
                      : 'var(--sd-bg)',
                  borderColor: snapshot.repairArmed
                    ? 'var(--sd-success)'
                    : snapshot.canRepair
                      ? 'var(--sd-success)'
                      : 'var(--sd-border)',
                  color: snapshot.repairArmed ? '#0B0F17' : 'var(--sd-text)',
                }}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Wrench className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate text-[11px] font-bold uppercase">Repair</span>
                </span>
                <span
                  className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums"
                  style={{ color: snapshot.repairArmed ? '#0B0F17' : 'var(--sd-success)' }}
                >
                  {snapshot.repairCost}
                </span>
              </button>
            </div>

            {/* Air Wing & Airports (B / Z / X / C) */}
            {snapshot.airportsAndJetsEnabled && (
              <div
                className="mt-0.5 flex flex-col gap-1 border-t pt-1.5"
                style={{ borderColor: 'var(--sd-border)' }}
                aria-label="Air wing and airports"
                data-testid="air-wing-section"
              >
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                    Air Wing
                  </span>
                  <span
                    className="sd-mono tabular-nums"
                    style={{
                      color:
                        snapshot.playerAirportCount > 0 &&
                        snapshot.playerHangarUsed >= snapshot.playerHangarCap
                          ? 'var(--sd-warning)'
                          : 'var(--sd-text-muted)',
                    }}
                    data-testid="hangar-capacity"
                  >
                    {snapshot.playerAirportCount > 0
                      ? `${snapshot.playerHangarUsed}/${snapshot.playerHangarCap}`
                      : '0 Bases'}
                    {snapshot.activeEnemyJetCount > 0 ? ` · ${snapshot.activeEnemyJetCount} Hostile` : ''}
                  </span>
                </div>

                <button
                  type="button"
                  data-testid="build-airport-btn"
                  title={`Build 4-pad Airbase in a captured sector (max ${snapshot.maxJetsPerAirport} jets/base) [B]`}
                  disabled={!snapshot.canBuildAirport && !snapshot.airportPlacementArmed}
                  onClick={() => engine.toggleAirportPlacement()}
                  className="sd-chamfer-sm flex items-center justify-between gap-2 border px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                  style={{
                    backgroundColor: snapshot.airportPlacementArmed
                      ? 'var(--sd-accent)'
                      : snapshot.canBuildAirport
                        ? 'var(--sd-surface-alt)'
                        : 'var(--sd-bg)',
                    borderColor: snapshot.airportPlacementArmed
                      ? 'var(--sd-accent)'
                      : snapshot.canBuildAirport
                        ? 'var(--sd-accent-border)'
                        : 'var(--sd-border)',
                    color: snapshot.airportPlacementArmed ? 'var(--sd-accent-text)' : 'var(--sd-text)',
                  }}
                >
                  <span className="flex items-center gap-1.5">
                    <Plane className="h-3.5 w-3.5 shrink-0" />
                    <span className="text-[11px] font-bold uppercase">
                      {snapshot.airportPlacementArmed ? 'Pick Sector' : 'Airbase'}
                    </span>
                  </span>
                  <span
                    className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums"
                    style={{
                      color: snapshot.airportPlacementArmed
                        ? 'var(--sd-accent-text)'
                        : 'var(--sd-accent)',
                    }}
                  >
                    {snapshot.airportCost}
                  </span>
                </button>

                {snapshot.playerAirportCount > 0 && (
                  <div className="flex flex-col gap-1" data-testid="aircraft-roster">
                    {snapshot.aircraft.map((jet) => (
                      <div key={jet.id} className="flex items-stretch gap-1">
                        <button
                          type="button"
                          data-testid={`deploy-${jet.id}`}
                          title={`${jet.name} (${jet.roleLabel}) [${jet.hotkey}] — ${jet.description}`}
                          disabled={!jet.canDeploy}
                          onClick={() => engine.deployAircraft(jet.id, snapshot.activeHumanFactionId)}
                          className="sd-chamfer-sm flex min-w-0 flex-1 items-center justify-between gap-2 border px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                          style={{
                            backgroundColor: jet.canDeploy ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                            borderColor: jet.canDeploy ? jet.accentHex : 'var(--sd-border)',
                            color: 'var(--sd-text)',
                          }}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Plane className="h-3 w-3 shrink-0" style={{ color: jet.accentHex }} />
                            <span className="truncate text-[11px] font-bold">
                              {jet.shortCode} · {jet.roleLabel}
                            </span>
                            {jet.activeCount > 0 && (
                              <span className="sd-mono text-[10px]" style={{ color: 'var(--sd-text-muted)' }}>
                                ×{jet.activeCount}
                              </span>
                            )}
                          </span>
                          <span
                            className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums"
                            style={{ color: jet.accentHex }}
                          >
                            {jet.cost}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-testid={`aim-${jet.id}`}
                          aria-label={`Direct ${jet.name} target`}
                          aria-pressed={jet.isAiming}
                          disabled={!jet.canDeploy && !jet.isAiming}
                          onClick={() => engine.toggleAircraftAim(jet.id)}
                          className="sd-chamfer-sm flex w-7 shrink-0 items-center justify-center border transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                          style={{
                            backgroundColor: jet.isAiming ? 'var(--sd-danger)' : 'var(--sd-bg)',
                            borderColor: jet.isAiming ? 'var(--sd-danger)' : 'var(--sd-border)',
                            color: jet.isAiming ? '#FFFFFF' : jet.accentHex,
                          }}
                          title={`Assign ${jet.shortCode} strike target`}
                        >
                          <Crosshair className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(snapshot.playerAccuracyBonusPct > 0 ||
              snapshot.playerScorePerSec > 0 ||
              snapshot.supportCostMultiplier < 1 ||
              snapshot.botsJammedRemainingSec > 0) && (
              <div className="sd-mono flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px]">
                {snapshot.playerScorePerSec > 0 && (
                  <span style={{ color: '#F59E0B' }}>CIT +{snapshot.playerScorePerSec}/s</span>
                )}
                {snapshot.playerAccuracyBonusPct > 0 && (
                  <span style={{ color: '#38BDF8' }}>ACC +{snapshot.playerAccuracyBonusPct}%</span>
                )}
                {snapshot.supportCostMultiplier < 1 && (
                  <span style={{ color: '#38BDF8' }}>UPL -30%</span>
                )}
                {snapshot.botsJammedRemainingSec > 0 && (
                  <span style={{ color: '#38BDF8' }}>
                    EMP {snapshot.botsJammedRemainingSec.toFixed(1)}s
                  </span>
                )}
              </div>
            )}
          </section>
        )}

        {/* Standings strip */}
        <section
          className="mt-auto flex flex-col gap-0.5 border-t pt-2"
          style={{ borderColor: 'var(--sd-border)' }}
          aria-label="Live standings"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Standings
            </span>
            <Shield className="h-3 w-3" style={{ color: 'var(--sd-text-muted)' }} />
          </div>
          <div className="flex flex-col gap-0.5">
            {sortedStandings.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between px-2 py-0.5 text-xs"
                style={{
                  backgroundColor: f.id === snapshot.activeHumanFactionId ? 'var(--sd-surface-alt)' : 'transparent',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0"
                    style={{ backgroundColor: f.colorHex }}
                  />
                  <span className="sd-mono truncate font-semibold">
                    {f.callsign}
                    {f.isPlayer ? ' ★' : ''}
                  </span>
                </div>
                <div className="sd-mono flex shrink-0 items-center gap-2.5 tabular-nums">
                  <span className="text-[10px]" style={{ color: 'var(--sd-text-muted)' }}>
                    {f.subSectorsClaimed}s·{f.buildingsHeld}b
                  </span>
                  <span className="font-bold" style={{ color: f.colorHex }}>
                    {f.score}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </aside>

      {/* Right Column: Home + Chunk Bar + Match Timer + Free Camera Canvas */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <nav
          aria-label="Chunk navigation"
          data-testid="chunk-selector-bar"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-2.5 py-2"
          style={{
            backgroundColor: 'var(--sd-surface)',
            borderColor: 'var(--sd-border)',
          }}
        >
          <button
            type="button"
            data-testid="home-btn"
            aria-label="Return to Lobby"
            title="Return to Lobby"
            onClick={() => {
              engine.detachCanvas();
              router.push('/');
            }}
            className="sd-chamfer-sm flex h-9 w-9 shrink-0 items-center justify-center border transition-colors hover:opacity-90"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border-strong)',
              color: 'var(--sd-text)',
            }}
          >
            <Home className="h-4 w-4" />
          </button>

          <button
            type="button"
            data-testid="overview-btn"
            title="World Overview [0]"
            onClick={() => engine.showOverview()}
            className="sd-chamfer-sm flex shrink-0 items-center gap-1.5 border px-2.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap hover:opacity-90"
            style={{
              backgroundColor:
                snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent)' : 'var(--sd-surface-alt)',
              borderColor:
                snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent)' : 'var(--sd-accent-border)',
              color:
                snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent-text)' : 'var(--sd-accent)',
            }}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>MAP</span>
          </button>

          {snapshot.cameraFocusLevel === 'subSector' && (
            <button
              type="button"
              data-testid="back-to-island-btn"
              title="Back to Island [Esc]"
              onClick={() => engine.backToIsland()}
              className="sd-chamfer-sm flex shrink-0 items-center gap-1.5 border px-2.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap hover:opacity-90"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>ISLAND</span>
            </button>
          )}

          {snapshot.chunks.map((ch) => {
            const isSelectedChunk = sel?.chunkIndex === ch.chunkIndex;
            return (
              <button
                key={ch.chunkIndex}
                type="button"
                data-testid={`chunk-tab-${ch.chunkIndex}`}
                title={`Focus ${ch.code} (${CHUNK_LABELS[ch.archetype]}) [${ch.chunkIndex + 1}]`}
                onClick={() => engine.focusChunk(ch.chunkIndex)}
                className="sd-chamfer-sm flex min-w-[115px] flex-1 flex-col gap-1 border px-2.5 py-1 text-left transition-colors hover:opacity-90"
                style={{
                  backgroundColor: isSelectedChunk ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                  borderColor: isSelectedChunk ? 'var(--sd-accent)' : 'var(--sd-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="sd-mono truncate text-[10.5px] font-bold">
                    [{ch.chunkIndex + 1}] {CHUNK_LABELS[ch.archetype]}
                  </span>
                  <span className="sd-mono shrink-0 text-[10px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                    {ch.capturedSubSectors}/{ch.totalSubSectors}
                  </span>
                </div>
                <div
                  className="flex h-1.5 w-full overflow-hidden"
                  style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}
                >
                  {ch.factionCounts.map((fc) => (
                    <div
                      key={fc.factionId}
                      style={{
                        width: `${(fc.count / Math.max(1, ch.totalSubSectors)) * 100}%`,
                        backgroundColor: fc.colorHex,
                      }}
                    />
                  ))}
                </div>
              </button>
            );
          })}

          {/* 5-Minute Match Countdown Timer */}
          <div
            data-testid="match-timer"
            title="Remaining match time"
            className="sd-chamfer-sm sd-mono flex h-9 shrink-0 items-center gap-1.5 border px-3 text-sm font-bold tabular-nums whitespace-nowrap"
            style={{
              backgroundColor: 'var(--sd-bg)',
              borderColor: timerUrgent
                ? 'var(--sd-danger)'
                : timerWarning
                  ? 'var(--sd-warning)'
                  : 'var(--sd-border-strong)',
              color: timerUrgent
                ? 'var(--sd-danger)'
                : timerWarning
                  ? 'var(--sd-warning)'
                  : 'var(--sd-text)',
            }}
          >
            <Timer className="h-3.5 w-3.5 shrink-0" />
            <span>{countdownText}</span>
          </div>
        </nav>

        {/* Interactive 2048×2048 Free Camera Canvas */}
        <main className="relative min-h-[300px] min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            data-testid="game-canvas"
            aria-label="Sector Drop 2048 by 2048 tactical map canvas"
            onContextMenu={(e) => e.preventDefault()}
            onWheel={(e) => {
              e.preventDefault();
              engine.handleWheel(e.clientX, e.clientY, e.deltaY);
            }}
            onPointerDown={(e) => {
              if (e.button === 1 || e.button === 2) {
                e.preventDefault();
                downOriginRef.current = { x: e.clientX, y: e.clientY };
                isPanningRef.current = true;
                engine.beginCameraPan(e.clientX, e.clientY);
              }
            }}
            onClick={(e) => {
              if (e.button === 0) engine.handleCanvasClick(e.clientX, e.clientY);
            }}
            className="absolute inset-0 h-full w-full touch-none select-none"
            style={{
              cursor:
                artilleryArmed ||
                snapshot.repairArmed ||
                snapshot.aimingAircraftId ||
                snapshot.airportPlacementArmed
                  ? 'crosshair'
                  : snapshot.selectedLine !== null
                    ? 'none'
                    : 'grab',
            }}
          />

          {/* Floating Chamfered Zoom Controls (+ / - / %) */}
          <div
            className="absolute right-3 bottom-3 flex flex-col items-stretch gap-1"
            data-testid="zoom-controls"
          >
            <button
              type="button"
              data-testid="zoom-in-btn"
              aria-label="Zoom in"
              onClick={() => engine.zoomIn()}
              className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border hover:opacity-90"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-text)',
              }}
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="zoom-reset-btn"
              aria-label="Reset camera to full world overview"
              onClick={() => engine.showOverview()}
              className="sd-chamfer-sm sd-mono flex h-7 w-9 items-center justify-center border text-[10px] font-bold hover:opacity-90"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-accent)',
              }}
            >
              <span data-testid="zoom-pct-readout">{snapshot.zoomPct}%</span>
            </button>
            <button
              type="button"
              data-testid="zoom-out-btn"
              aria-label="Zoom out"
              onClick={() => engine.zoomOut()}
              className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border hover:opacity-90"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-text)',
              }}
            >
              <Minus className="h-4 w-4" />
            </button>
          </div>

          {/* Subtle control hint strip in bottom-left */}
          <div
            className="sd-chamfer-sm sd-mono pointer-events-none absolute bottom-3 left-3 border px-2.5 py-1 text-[10px]"
            style={{
              backgroundColor: 'var(--sd-surface)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text-muted)',
            }}
          >
            WASD/Drag: Pan · Wheel: Zoom · Esc: Cancel
          </div>

          {(artilleryArmed ||
            snapshot.repairArmed ||
            snapshot.airportPlacementArmed ||
            snapshot.aimingAircraftId !== null ||
            snapshot.selectedLine !== null) && (
            <div
              className="sd-chamfer-sm sd-mono pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 border px-3.5 py-1 text-xs font-bold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: snapshot.repairArmed
                  ? 'var(--sd-success)'
                  : artilleryArmed || snapshot.aimingAircraftId
                    ? 'var(--sd-danger)'
                    : 'var(--sd-accent)',
                color: snapshot.repairArmed
                  ? 'var(--sd-success)'
                  : artilleryArmed || snapshot.aimingAircraftId
                    ? 'var(--sd-danger)'
                    : 'var(--sd-accent)',
              }}
            >
              {artilleryArmed
                ? 'ARTILLERY · Click enemy sector'
                : snapshot.repairArmed
                  ? 'REPAIR · Click friendly sector'
                  : snapshot.airportPlacementArmed
                    ? 'AIRBASE · Click friendly sector'
                    : snapshot.aimingAircraftId
                      ? `${snapshot.aimingAircraftId.toUpperCase()} · Click target`
                      : `${sel?.code ?? 'SECTOR'} · Click matching border`}
            </div>
          )}

          {snapshot.phase === 'paused' && (
            <div
              className="absolute inset-0 flex items-center justify-center p-4"
              style={{ backgroundColor: 'var(--sd-overlay)' }}
            >
              <div
                className="sd-chamfer flex w-full max-w-sm flex-col gap-5 border p-6"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                }}
              >
                <div className="flex flex-col gap-1">
                  <h2 className="sd-display text-4xl font-bold leading-none">Paused</h2>
                  <p className="sd-mono text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    {snapshot.mapName} · {snapshot.capturedCount}/{snapshot.totalSubSectors} captured
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => engine.togglePause()}
                    className="sd-chamfer-sm sd-display flex items-center justify-center gap-2 py-2.5 text-lg font-bold"
                    style={{
                      backgroundColor: 'var(--sd-accent)',
                      color: 'var(--sd-accent-text)',
                    }}
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => engine.restartMatch()}
                    className="sd-chamfer-sm flex items-center justify-center gap-2 border py-2.5 text-sm font-semibold"
                    style={{
                      backgroundColor: 'var(--sd-surface-alt)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  >
                    <RotateCcw className="h-4 w-4" />
                    Restart Match
                  </button>
                  <Link
                    href="/"
                    className="sd-chamfer-sm flex items-center justify-center gap-2 border py-2.5 text-sm font-semibold"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text-muted)',
                    }}
                  >
                    <Home className="h-4 w-4" />
                    Return to Lobby
                  </Link>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
