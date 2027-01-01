'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Anchor,
  ArrowLeft,
  Building2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Footprints,
  Globe,
  Home,
  Layers,
  Map as MapIcon,
  Minus,
  Pause,
  Plane,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Shield,
  Ship,
  Sparkles,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { ALL_PLAYER_SLOTS } from '@/backend/types';
import {
  getStructureMeta,
  STRUCTURE_LIST,
  type BuildableStructureId,
} from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import { NAVAL_UNIT_LIST } from '@/src/config/navalUnits';
import type { AbilityId } from '@/src/config/tacticalRegistry';
import { GROUND_UNIT_LIST } from '@/src/config/units';
import { CHUNK_LABELS } from '@/src/config/worldConfig';
import { GameEngine } from '@/src/engine/GameEngine';
import { environmentBaker } from '@/src/engine/environment/EnvironmentBaker';
import { networkClient } from '@/src/engine/NetworkClient';
import { soundEngine } from '@/src/engine/sound';
import type { MatchSummary, RosterSlot } from '@/src/engine/types';
import { sessionStore } from '@/src/store/sessionStore';
import { SegmentTrayPiece } from './SegmentTrayPiece';

type MobileTabId = 'borders' | 'ops' | 'chunks' | 'ranks';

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
  const voxelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const initializedRef = useRef(false);

  // Desktop mouse pan, Ctrl+Drag 3D orbit, & tray drag tracking
  const mousePanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    button: number;
  } | null>(null);
  const rotateDragRef = useRef<{
    pointerId: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const trayDragPointerRef = useRef<{
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    dragged: boolean;
  } | null>(null);
  const trayClickSuppressedRef = useRef(false);

  // Mobile multi-touch canvas pan + pinch-zoom tracking
  const canvasPointersRef = useRef<
    Map<
      number,
      { x: number; y: number; startX: number; startY: number; pointerType: string }
    >
  >(new Map());
  const pinchPrevRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const canvasTouchGestureRef = useRef<'none' | 'pan' | 'pinch'>('none');
  const lastTouchHandledMsRef = useRef(0);

  // Minimal UI-only state for the mobile bottom thumb dock & terrain preload gate
  const [mobileTab, setMobileTab] = useState<MobileTabId>('borders');
  const [mobileDockOpen, setMobileDockOpen] = useState(true);
  const [terrainReady, setTerrainReady] = useState(() => environmentBaker.isReady());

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

  const netSnapshot = useSyncExternalStore(
    networkClient.subscribe,
    networkClient.getSnapshot,
    networkClient.getServerSnapshot,
  );

  const handleMatchComplete = useCallback(
    (summary: MatchSummary) => {
      sessionStore.saveMatchSummary(summary);
      router.push(engine.getSnapshot().isMultiplayer ? '/debrief?mp=1' : '/debrief');
    },
    [engine, router],
  );

  const handleReturnToLobby = useCallback(() => {
    const isMp = engine.getSnapshot().isMultiplayer;
    engine.detachMultiplayer();
    engine.detachCanvas();
    if (isMp) {
      void networkClient.leaveRoom();
    }
    router.push('/');
  }, [engine, router]);

  const handleCanvasAction = useCallback(
    (clientX: number, clientY: number) => {
      const prevSubId = engine.getSnapshot().selectedSubSector?.id ?? null;
      engine.handleCanvasClick(clientX, clientY);
      const nextSub = engine.getSnapshot().selectedSubSector;
      if (nextSub && nextSub.id !== prevSubId) {
        setMobileTab('borders');
        setMobileDockOpen(true);
      }
    },
    [engine],
  );

  useEffect(() => {
    engine.setOnMatchComplete(handleMatchComplete);
    let cancelled = false;
    let unsubscribeNet: (() => void) | null = null;

    const isMpQuery =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('mp') === '1';

    if (!initializedRef.current) {
      initializedRef.current = true;
      sessionStore.hydrate();
      const latest = sessionStore.getSnapshot().config;
      soundEngine.setMuted(latest.muted);

      if (isMpQuery) {
        void networkClient.restoreActiveRoomIfNeeded().then((restored) => {
          if (cancelled) return;
          if (!restored) {
            router.push('/');
            return;
          }
          const { room, slot, delta } = restored;
          const roster: RosterSlot[] = [];
          for (const slotId of ALL_PLAYER_SLOTS) {
            const s = room.slots[slotId];
            if (!s) continue;
            roster.push({
              id: s.slot,
              type: s.type,
              name: s.name,
              colorHex: s.colorHex,
              difficulty: s.difficulty,
            });
          }
          engine.configureAndStart({
            mode: room.mode,
            mapId: room.mapId,
            worldSeed: room.worldSeed,
            matchDurationSec: room.matchDurationSec,
            themeId: latest.themeId,
            graphics: latest.graphics,
            roster,
            multiplayer: {
              roomCode: room.code,
              localSlot: slot,
            },
          });
          engine.attachMultiplayer(networkClient, slot);
          if (delta) {
            engine.applyServerStateDelta(delta);
          }
        });
      } else {
        engine.detachMultiplayer();
        engine.configureAndStart({
          mode: latest.mode,
          mapId: latest.mapId,
          worldSeed: latest.worldSeed,
          matchDurationSec: latest.matchDurationSec,
          themeId: latest.themeId,
          graphics: latest.graphics,
          roster: latest.roster,
        });
      }
    }

    if (isMpQuery) {
      unsubscribeNet = networkClient.subscribeEvents((evt) => {
        if (evt.type === 'STATE_DELTA') {
          engine.applyServerStateDelta(evt.delta);
        } else if (evt.type === 'MATCH_ENDED') {
          if (evt.delta) {
            engine.applyServerStateDelta(evt.delta);
          }
        } else if (evt.type === 'ROOM_CLOSED') {
          engine.detachMultiplayer();
          engine.detachCanvas();
          router.push('/');
        }
      });
    }

    if (canvasRef.current) {
      engine.attachCanvas(canvasRef.current);
    }

    return () => {
      cancelled = true;
      unsubscribeNet?.();
      engine.detachMultiplayer();
      engine.detachCanvas();
    };
  }, [engine, handleMatchComplete, router]);

  useEffect(() => {
    engine.setTheme(session.config.themeId);
    engine.setGraphics(session.config.graphics);
    engine.setMuted(session.config.muted);
    if (session.config.graphics.mode === 'voxel_3d' && voxelCanvasRef.current) {
      engine.attachVoxelCanvas(voxelCanvasRef.current);
    } else {
      engine.detachVoxelCanvas();
    }
  }, [engine, session.config.themeId, session.config.graphics, session.config.muted]);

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

  useEffect(() => {
    const getCanvasRect = () => canvasRef.current?.getBoundingClientRect() ?? null;

    const isInsideRect = (rect: DOMRect | null, x: number, y: number) =>
      Boolean(rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);

    const onMove = (e: PointerEvent) => {
      // 1. Active tray drag (mouse or touch with vertical lift offset)
      const trayDrag = trayDragPointerRef.current;
      if (trayDrag && e.pointerId === trayDrag.pointerId) {
        const dist = Math.hypot(e.clientX - trayDrag.startX, e.clientY - trayDrag.startY);
        if (dist > GAME_CONFIG.input.dragThresholdPx) {
          trayDrag.dragged = true;
          engine.promoteLineDrag();
        }
        const isTouch = trayDrag.pointerType === 'touch';
        if (isTouch && trayDrag.dragged) {
          const liftedY = Math.max(4, e.clientY - GAME_CONFIG.input.touchDragOffsetYPx);
          engine.handlePointerMove(e.clientX, liftedY, { x: e.clientX, y: e.clientY });
        } else {
          engine.handlePointerMove(e.clientX, e.clientY);
        }
        return;
      }

      // 1b. Ctrl + Mouse Drag 3D isometric orbit (yaw & pitch)
      if (rotateDragRef.current && e.pointerId === rotateDragRef.current.pointerId) {
        const dx = e.clientX - rotateDragRef.current.lastX;
        const dy = e.clientY - rotateDragRef.current.lastY;
        rotateDragRef.current.lastX = e.clientX;
        rotateDragRef.current.lastY = e.clientY;
        engine.rotateCameraBy(dx * 0.42, dy * 0.28);
        return;
      }

      // 2. Desktop right/middle mouse camera pan
      if (mousePanRef.current && e.pointerId === mousePanRef.current.pointerId) {
        engine.handlePointerMove(e.clientX, e.clientY);
        return;
      }

      // 3. Touch/Pen canvas multi-pointer pan & 2-finger pinch-zoom
      if (canvasPointersRef.current.has(e.pointerId)) {
        const tracked = canvasPointersRef.current.get(e.pointerId)!;
        tracked.x = e.clientX;
        tracked.y = e.clientY;

        if (canvasPointersRef.current.size >= 2) {
          const pts = Array.from(canvasPointersRef.current.values());
          const p0 = pts[0];
          const p1 = pts[1];
          const dist = Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y));
          const midX = (p0.x + p1.x) / 2;
          const midY = (p0.y + p1.y) / 2;
          if (pinchPrevRef.current) {
            const factor = dist / Math.max(12, pinchPrevRef.current.dist);
            const panDx = midX - pinchPrevRef.current.midX;
            const panDy = midY - pinchPrevRef.current.midY;
            engine.handlePinchZoom(factor, midX, midY, panDx, panDy);
          }
          pinchPrevRef.current = { dist, midX, midY };
          canvasTouchGestureRef.current = 'pinch';
          return;
        }

        if (canvasPointersRef.current.size === 1) {
          if (canvasTouchGestureRef.current === 'none') {
            const moved = Math.hypot(e.clientX - tracked.startX, e.clientY - tracked.startY);
            if (moved > 8) {
              canvasTouchGestureRef.current = 'pan';
              engine.beginCameraPan(tracked.startX, tracked.startY);
              engine.handlePointerMove(e.clientX, e.clientY);
            }
          } else if (canvasTouchGestureRef.current === 'pan') {
            engine.handlePointerMove(e.clientX, e.clientY);
          }
          return;
        }
      }

      // 4. Desktop hover cursor preview
      if (e.pointerType === 'mouse') {
        engine.handlePointerMove(e.clientX, e.clientY);
      }
    };

    const onUpOrCancel = (e: PointerEvent) => {
      const cancelled = e.type === 'pointercancel';

      // 1. Finish tray drag / tap
      const trayDrag = trayDragPointerRef.current;
      if (trayDrag && e.pointerId === trayDrag.pointerId) {
        trayDragPointerRef.current = null;
        if (cancelled) {
          if (trayDrag.dragged) engine.cancelSelection();
          engine.clearPointer();
          return;
        }
        const isTouch = trayDrag.pointerType === 'touch';
        if (trayDrag.dragged) {
          const dropY = isTouch
            ? Math.max(4, e.clientY - GAME_CONFIG.input.touchDragOffsetYPx)
            : e.clientY;
          const insideCanvas = isInsideRect(getCanvasRect(), e.clientX, dropY);
          engine.handlePointerUp(e.clientX, dropY, insideCanvas);
          if (isTouch) engine.clearPointer();
        } else if (isTouch) {
          engine.clearPointer();
        }
        return;
      }

      // 1b. Finish Ctrl + Mouse Drag 3D orbit
      if (rotateDragRef.current && e.pointerId === rotateDragRef.current.pointerId) {
        rotateDragRef.current = null;
        return;
      }

      // 2. Finish desktop right/middle mouse pan
      if (mousePanRef.current && e.pointerId === mousePanRef.current.pointerId) {
        const downPt = mousePanRef.current;
        const movedDist = Math.hypot(e.clientX - downPt.startX, e.clientY - downPt.startY);
        mousePanRef.current = null;
        engine.endCameraPan();
        if (!cancelled && downPt.button === 2 && movedDist <= 6) {
          engine.cancelSelection();
        }
        return;
      }

      // 3. Finish touch/pen canvas tap, pan, or pinch
      if (canvasPointersRef.current.has(e.pointerId)) {
        const isSingleTap =
          !cancelled &&
          canvasPointersRef.current.size === 1 &&
          canvasTouchGestureRef.current === 'none';

        canvasPointersRef.current.delete(e.pointerId);
        if (canvasPointersRef.current.size < 2) {
          pinchPrevRef.current = null;
        }

        if (canvasPointersRef.current.size === 0) {
          const prevGesture = canvasTouchGestureRef.current;
          canvasTouchGestureRef.current = 'none';
          engine.endCameraPan();
          lastTouchHandledMsRef.current = performance.now();

          if (isSingleTap && prevGesture === 'none') {
            handleCanvasAction(e.clientX, e.clientY);
          }
          engine.clearPointer();
        } else if (canvasPointersRef.current.size === 1) {
          // One finger remains after lifting second finger of a pinch
          const remaining = Array.from(canvasPointersRef.current.values())[0];
          remaining.startX = remaining.x;
          remaining.startY = remaining.y;
          canvasTouchGestureRef.current = 'pinch';
        }
      }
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
      if (e.key === '0') engine.showOverview();
      if (e.key === '1') engine.focusChunk(0);
      if (e.key === '2') engine.focusChunk(1);
      if (e.key === '3') engine.focusChunk(2);
      if (e.key === '4') engine.focusChunk(3);
      if (e.key === 'q' || e.key === 'Q') engine.triggerAbility('artillery-strike');
      if (e.key === 'f' || e.key === 'F') engine.triggerAbility('emp-jammer');
      if (e.key === 'e' || e.key === 'E') engine.triggerAbility('sector-snap');
      if (e.key === 'h' || e.key === 'H') engine.toggleRepairMode();
      if (e.key === '=' || e.key === '+') engine.zoomIn();
      if (e.key === '-') engine.zoomOut();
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
    window.addEventListener('pointerup', onUpOrCancel);
    window.addEventListener('pointercancel', onUpOrCancel);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUpOrCancel);
      window.removeEventListener('pointercancel', onUpOrCancel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [engine, handleCanvasAction]);

  const handleTrayPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, lineIndex: number) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      trayDragPointerRef.current = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        dragged: false,
      };
      trayClickSuppressedRef.current = true;
      engine.beginLineFromTray(
        lineIndex,
        e.clientX,
        e.clientY,
        false,
        e.pointerType === 'touch',
      );
    },
    [engine],
  );

  const handleTrayClick = useCallback(
    (lineIndex: number, clientX: number, clientY: number) => {
      if (trayClickSuppressedRef.current) {
        trayClickSuppressedRef.current = false;
        return;
      }
      engine.beginLineFromTray(lineIndex, clientX, clientY, false, false);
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
  const hasArmedMode =
    artilleryArmed ||
    snapshot.repairArmed ||
    snapshot.airportPlacementArmed ||
    snapshot.activeBuildStructure !== null ||
    snapshot.aimingAircraftId !== null ||
    snapshot.selectedLine !== null;

  return (
    <div
      className="flex h-[100dvh] w-screen flex-col overflow-hidden lg:flex-row"
      style={{ backgroundColor: 'var(--sd-bg)', color: 'var(--sd-text)' }}
    >
      {/* Mobile Compact Top HUD (< lg) */}
      <header
        className="order-1 flex h-12 shrink-0 items-center justify-between gap-2 border-b px-2 lg:hidden"
        style={{
          backgroundColor: 'var(--sd-surface)',
          borderColor: 'var(--sd-border)',
        }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Return to Lobby"
            onClick={handleReturnToLobby}
            className="sd-chamfer-sm flex h-9 w-9 shrink-0 items-center justify-center border"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border-strong)',
              color: 'var(--sd-text)',
            }}
          >
            <Home className="h-4 w-4" />
          </button>

          {snapshot.cameraFocusLevel === 'subSector' ? (
            <button
              type="button"
              onClick={() => engine.backToIsland()}
              className="sd-chamfer-sm sd-mono flex h-9 shrink-0 items-center gap-1 border px-2 text-[11px] font-bold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              ISLAND
            </button>
          ) : snapshot.cameraFocusLevel === 'island' ? (
            <button
              type="button"
              onClick={() => engine.showOverview()}
              className="sd-chamfer-sm sd-mono flex h-9 shrink-0 items-center gap-1 border px-2 text-[11px] font-bold whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-accent-border)',
                color: 'var(--sd-accent)',
              }}
            >
              <Globe className="h-3.5 w-3.5" />
              MAP
            </button>
          ) : null}
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <div
            className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2 text-xs font-bold tabular-nums whitespace-nowrap"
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

          {snapshot.isMultiplayer && (
            <div
              data-testid="mp-mobile-ping"
              className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-1.5 text-[10.5px] font-bold tabular-nums whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor:
                  netSnapshot.connectionStatus === 'connected'
                    ? 'var(--sd-success)'
                    : 'var(--sd-danger)',
                color:
                  netSnapshot.connectionStatus === 'connected'
                    ? 'var(--sd-success)'
                    : 'var(--sd-danger)',
              }}
            >
              {netSnapshot.connectionStatus === 'connected' ? (
                <Wifi className="h-3 w-3 shrink-0" />
              ) : (
                <WifiOff className="h-3 w-3 shrink-0" />
              )}
              <span>
                {netSnapshot.connectionStatus === 'connected'
                  ? netSnapshot.pingMs !== null
                    ? `${netSnapshot.pingMs}ms`
                    : 'LIVE'
                  : 'OFF'}
              </span>
            </div>
          )}

          {snapshot.mode === 'tactical' && (
            <span
              className="sd-mono text-xs font-bold tabular-nums whitespace-nowrap"
              style={{ color: 'var(--sd-accent)' }}
            >
              {snapshot.requisition} REQ
            </span>
          )}

          <span
            className="sd-mono hidden text-[11px] tabular-nums sm:inline"
            style={{ color: 'var(--sd-text-muted)' }}
          >
            {snapshot.capturedCount}/{snapshot.totalSubSectors}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={session.config.muted ? 'Unmute audio' : 'Mute audio'}
            onClick={() => sessionStore.updateConfig({ muted: !session.config.muted })}
            className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
            }}
          >
            {session.config.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          {!snapshot.isMultiplayer && (
            <>
              <button
                type="button"
                aria-label="Restart match"
                onClick={() => engine.restartMatch()}
                className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border"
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
                aria-label={snapshot.phase === 'paused' ? 'Resume match' : 'Pause match'}
                onClick={() => engine.togglePause()}
                className="sd-chamfer-sm flex h-9 w-9 items-center justify-center border"
                style={{
                  backgroundColor: 'var(--sd-surface-alt)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text)',
                }}
              >
                {snapshot.phase === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              </button>
            </>
          )}
        </div>
      </header>

      {/* Left Tactical Sidebar on Desktop (lg:) / Bottom Thumb Dock on Mobile (< lg) */}
      <aside
        className="order-3 flex w-full shrink-0 flex-col border-t lg:order-1 lg:h-full lg:w-[344px] lg:gap-2 lg:overflow-y-auto lg:border-t-0 lg:border-r lg:p-2.5"
        style={{
          backgroundColor: 'var(--sd-surface)',
          borderColor: 'var(--sd-border)',
        }}
      >
        {/* Mobile Bottom Dock Tab Bar (< lg) */}
        <div
          className="flex h-11 shrink-0 items-stretch border-b px-1.5 lg:hidden"
          style={{ borderColor: 'var(--sd-border)', backgroundColor: 'var(--sd-bg)' }}
        >
          <button
            type="button"
            data-testid="mobile-tab-borders"
            onClick={() => {
              setMobileTab('borders');
              setMobileDockOpen(true);
            }}
            className="sd-mono flex flex-1 items-center justify-center gap-1.5 border-b-2 px-1 text-[11px] font-bold uppercase whitespace-nowrap"
            style={{
              borderColor: mobileTab === 'borders' && mobileDockOpen ? 'var(--sd-accent)' : 'transparent',
              color: mobileTab === 'borders' && mobileDockOpen ? 'var(--sd-accent)' : 'var(--sd-text-muted)',
            }}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span>{sel ? sel.code : 'Borders'}</span>
          </button>

          {snapshot.mode === 'tactical' && (
            <button
              type="button"
              data-testid="mobile-tab-ops"
              onClick={() => {
                setMobileTab('ops');
                setMobileDockOpen(true);
              }}
              className="sd-mono flex flex-1 items-center justify-center gap-1.5 border-b-2 px-1 text-[11px] font-bold uppercase whitespace-nowrap"
              style={{
                borderColor: mobileTab === 'ops' && mobileDockOpen ? 'var(--sd-accent)' : 'transparent',
                color: mobileTab === 'ops' && mobileDockOpen ? 'var(--sd-accent)' : 'var(--sd-text-muted)',
              }}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" />
              <span>Ops</span>
            </button>
          )}

          <button
            type="button"
            data-testid="mobile-tab-chunks"
            onClick={() => {
              setMobileTab('chunks');
              setMobileDockOpen(true);
            }}
            className="sd-mono flex flex-1 items-center justify-center gap-1.5 border-b-2 px-1 text-[11px] font-bold uppercase whitespace-nowrap"
            style={{
              borderColor: mobileTab === 'chunks' && mobileDockOpen ? 'var(--sd-accent)' : 'transparent',
              color: mobileTab === 'chunks' && mobileDockOpen ? 'var(--sd-accent)' : 'var(--sd-text-muted)',
            }}
          >
            <MapIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Chunks</span>
          </button>

          <button
            type="button"
            data-testid="mobile-tab-ranks"
            onClick={() => {
              setMobileTab('ranks');
              setMobileDockOpen(true);
            }}
            className="sd-mono flex flex-1 items-center justify-center gap-1.5 border-b-2 px-1 text-[11px] font-bold uppercase whitespace-nowrap"
            style={{
              borderColor: mobileTab === 'ranks' && mobileDockOpen ? 'var(--sd-accent)' : 'transparent',
              color: mobileTab === 'ranks' && mobileDockOpen ? 'var(--sd-accent)' : 'var(--sd-text-muted)',
            }}
          >
            <Trophy className="h-3.5 w-3.5 shrink-0" />
            <span>Ranks</span>
          </button>

          <button
            type="button"
            data-testid="mobile-dock-toggle"
            aria-label={mobileDockOpen ? 'Collapse bottom panel' : 'Expand bottom panel'}
            onClick={() => setMobileDockOpen((v) => !v)}
            className="flex w-10 shrink-0 items-center justify-center"
            style={{ color: 'var(--sd-text-muted)' }}
          >
            {mobileDockOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>

        {/* Scrollable Dock / Sidebar Content */}
        <div
          className={`${
            mobileDockOpen ? 'flex max-h-[38dvh] overflow-y-auto p-2' : 'hidden'
          } flex-col gap-2 lg:flex lg:max-h-none lg:flex-1 lg:overflow-visible lg:p-0`}
        >
          {/* Desktop Top Utility Bar */}
          <div className="hidden items-center justify-between gap-2 lg:flex">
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
              {!snapshot.isMultiplayer && (
                <>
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
                </>
              )}
            </div>
          </div>

          {/* Multi-human switcher */}
          {snapshot.humanFactions.length > 1 && (
            <div
              className={`${
                mobileTab === 'borders' || mobileTab === 'ranks' ? 'flex' : 'hidden lg:flex'
              } flex-wrap gap-1.5`}
              aria-label="Active human player"
            >
              {snapshot.humanFactions.map((h) => {
                const active = h.id === snapshot.activeHumanFactionId;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => engine.setActiveHumanFaction(h.id)}
                    className="sd-mono flex min-h-[36px] flex-1 items-center justify-center gap-1.5 border px-2 py-1 text-[11px] font-bold lg:min-h-0"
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

          {/* Sub-Sector Border Line Puzzle Tray */}
          <section
            className={`${mobileTab === 'borders' ? 'flex' : 'hidden lg:flex'} flex-col gap-1.5`}
            aria-label="Selected sub-sector border lines"
          >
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
                <div
                  className="sd-chamfer-sm flex flex-col gap-1 border p-1.5 lg:gap-1.5 lg:p-2"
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

                {/* 4–8 irregular border line pieces (4-col on mobile so all fit without scrolling!) */}
                <div className="grid touch-none grid-cols-4 gap-1.5 lg:grid-cols-2" data-testid="segment-tray">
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
                title="Tap any landmass to zoom in, then tap a sub-sector to load its borders"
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
                      : 'TAP ISLAND → SECTOR'}
                  </span>
                </div>
                {snapshot.cameraFocusLevel === 'island' && (
                  <button
                    type="button"
                    data-testid="back-overview-sidebar-btn"
                    title="Return to full world overview"
                    onClick={() => engine.showOverview()}
                    className="sd-chamfer-sm sd-mono flex min-h-[36px] shrink-0 items-center gap-1 border px-2.5 py-1 text-[10px] font-bold hover:opacity-90 whitespace-nowrap lg:min-h-0"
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
              className={`${mobileTab === 'ops' ? 'flex' : 'hidden lg:flex'} flex-col gap-1.5 lg:border-t lg:pt-2`}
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

              <div className="grid grid-cols-2 gap-1.5 lg:gap-1">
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
                      onClick={() => {
                        engine.triggerAbility(ab.id);
                        if (ab.requiresTarget && !ab.isArmed) {
                          setMobileDockOpen(false);
                        }
                      }}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-1.5 border px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0 lg:px-2"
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
                  onClick={() => {
                    const wasArmed = snapshot.repairArmed;
                    engine.toggleRepairMode();
                    if (!wasArmed) setMobileDockOpen(false);
                  }}
                  className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-1.5 border px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0 lg:px-2"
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

              {/* Combined-Arms Structures Grid */}
              <div
                className="mt-0.5 flex flex-col gap-1 border-t pt-1.5"
                style={{ borderColor: 'var(--sd-border)' }}
                aria-label="Combined arms structures"
                data-testid="structures-section"
              >
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                    Build · 10×
                  </span>
                  <span className="sd-mono tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                    {snapshot.playerAaTurretCount} AA · {snapshot.playerBarracksCount} BAR · {snapshot.playerNavalYardCount} NAV
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {STRUCTURE_LIST.filter(
                    (st) => st.id !== 'airport' || snapshot.airportsAndJetsEnabled,
                  ).map((st) => {
                    const cost = snapshot.buildStructureCosts[st.id] ?? snapshot.airportCost;
                    const armed =
                      st.id === 'airport'
                        ? snapshot.airportPlacementArmed
                        : snapshot.activeBuildStructure === st.id;
                    const canAfford = snapshot.requisition >= cost;
                    const StructIcon =
                      st.id === 'airport'
                        ? Plane
                        : st.id === 'barracks'
                          ? Building2
                          : st.id === 'naval-yard'
                            ? Anchor
                            : Shield;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        data-testid={`build-structure-${st.id}`}
                        title={st.description}
                        disabled={!canAfford && !armed}
                        onClick={() => {
                          const wasArmed = armed;
                          engine.toggleStructurePlacement(st.id as BuildableStructureId);
                          if (!wasArmed) setMobileDockOpen(false);
                        }}
                        className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-1.5 border px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0"
                        style={{
                          backgroundColor: armed
                            ? st.accentHex
                            : canAfford
                              ? 'var(--sd-surface-alt)'
                              : 'var(--sd-bg)',
                          borderColor: armed
                            ? st.accentHex
                            : canAfford
                              ? st.accentHex
                              : 'var(--sd-border)',
                          color: armed ? '#0B0F17' : 'var(--sd-text)',
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-1">
                          <StructIcon className="h-3.5 w-3.5 shrink-0" style={{ color: armed ? '#0B0F17' : st.accentHex }} />
                          <span className="truncate text-[10.5px] font-bold uppercase">
                            {armed ? 'Pick' : st.shortCode}
                            {st.requiresCoastline && !armed ? ' ~' : ''}
                          </span>
                        </span>
                        <span
                          className="sd-mono shrink-0 text-[10px] font-bold tabular-nums"
                          style={{ color: armed ? '#0B0F17' : st.accentHex }}
                        >
                          {cost}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Air Wing Jets (when enabled & at least one airbase built) */}
              {snapshot.airportsAndJetsEnabled && snapshot.playerAirportCount > 0 && (
                <div
                  className="flex flex-col gap-1 border-t pt-1.5"
                  style={{ borderColor: 'var(--sd-border)' }}
                  aria-label="Air wing"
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
                          snapshot.playerHangarUsed >= snapshot.playerHangarCap
                            ? 'var(--sd-warning)'
                            : 'var(--sd-text-muted)',
                      }}
                      data-testid="hangar-capacity"
                    >
                      {snapshot.playerHangarUsed}/{snapshot.playerHangarCap}
                      {snapshot.activeEnemyJetCount > 0 ? ` · ${snapshot.activeEnemyJetCount} Hostile` : ''}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1" data-testid="aircraft-roster">
                    {snapshot.aircraft.map((jet) => (
                      <div key={jet.id} className="flex items-stretch gap-1">
                        <button
                          type="button"
                          data-testid={`deploy-${jet.id}`}
                          title={`${jet.name} (${jet.roleLabel}) [${jet.hotkey}] — ${jet.description}`}
                          disabled={!jet.canDeploy}
                          onClick={() => engine.deployAircraft(jet.id, snapshot.activeHumanFactionId)}
                          className="sd-chamfer-sm flex min-h-[40px] min-w-0 flex-1 items-center justify-between gap-2 border px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0"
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
                          onClick={() => {
                            const wasAiming = jet.isAiming;
                            engine.toggleAircraftAim(jet.id);
                            if (!wasAiming) setMobileDockOpen(false);
                          }}
                          className="sd-chamfer-sm flex w-10 shrink-0 items-center justify-center border transition-colors disabled:cursor-not-allowed disabled:opacity-40 lg:w-7"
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
                </div>
              )}

              {/* Ground Infantry Squads */}
              {snapshot.playerBarracksCount > 0 && (
                <div
                  className="flex flex-col gap-1 border-t pt-1.5"
                  style={{ borderColor: 'var(--sd-border)' }}
                  aria-label="Ground units"
                  data-testid="ground-units-section"
                >
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                      Ground
                    </span>
                    <span className="sd-mono tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                      {snapshot.playerSquadCount}/{snapshot.playerSquadCap}
                    </span>
                  </div>
                  {GROUND_UNIT_LIST.map((unit) => {
                    const canTrain =
                      snapshot.requisition >= unit.cost &&
                      snapshot.playerSquadCount < snapshot.playerSquadCap;
                    return (
                      <button
                        key={unit.id}
                        type="button"
                        data-testid={`produce-ground-${unit.id}`}
                        title={unit.description}
                        disabled={!canTrain}
                        onClick={() => engine.produceGroundUnit(unit.id)}
                        className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-2 border px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0"
                        style={{
                          backgroundColor: canTrain ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                          borderColor: canTrain ? unit.accentHex : 'var(--sd-border)',
                          color: 'var(--sd-text)',
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Footprints className="h-3 w-3 shrink-0" style={{ color: unit.accentHex }} />
                          <span className="truncate text-[11px] font-bold">
                            {unit.shortCode} · 10-Dot
                          </span>
                        </span>
                        <span className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums" style={{ color: unit.accentHex }}>
                          {unit.cost}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Navy Fleet */}
              {snapshot.playerNavalYardCount > 0 && (
                <div
                  className="flex flex-col gap-1 border-t pt-1.5"
                  style={{ borderColor: 'var(--sd-border)' }}
                  aria-label="Naval fleet"
                  data-testid="naval-units-section"
                >
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="sd-mono font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                      Navy Fleet
                    </span>
                    <span className="sd-mono tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                      {snapshot.playerShipCount}/{snapshot.playerShipCap}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {NAVAL_UNIT_LIST.map((ship) => {
                      const canLaunch =
                        snapshot.requisition >= ship.cost &&
                        snapshot.playerShipCount < snapshot.playerShipCap;
                      return (
                        <button
                          key={ship.id}
                          type="button"
                          data-testid={`produce-naval-${ship.id}`}
                          title={`${ship.name} — ${ship.description}`}
                          disabled={!canLaunch}
                          onClick={() => engine.produceNavalUnit(ship.id)}
                          className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-1 border px-2 py-1 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-0"
                          style={{
                            backgroundColor: canLaunch ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                            borderColor: canLaunch ? ship.accentHex : 'var(--sd-border)',
                            color: 'var(--sd-text)',
                          }}
                        >
                          <span className="flex min-w-0 items-center gap-1">
                            <Ship className="h-3 w-3 shrink-0" style={{ color: ship.accentHex }} />
                            <span className="truncate text-[10.5px] font-bold">{ship.shortCode}</span>
                          </span>
                          <span className="sd-mono shrink-0 text-[10px] font-bold tabular-nums" style={{ color: ship.accentHex }}>
                            {ship.cost}
                          </span>
                        </button>
                      );
                    })}
                  </div>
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

          {/* Mobile Chunk Jump Panel (< lg only) */}
          <section
            className={`${mobileTab === 'chunks' ? 'flex' : 'hidden'} flex-col gap-1.5 lg:hidden`}
            aria-label="Mobile chunk navigation"
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  engine.showOverview();
                  setMobileDockOpen(false);
                }}
                className="sd-chamfer-sm sd-mono flex min-h-[40px] flex-1 items-center justify-center gap-1.5 border px-3 text-xs font-bold whitespace-nowrap"
                style={{
                  backgroundColor:
                    snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent)' : 'var(--sd-bg)',
                  borderColor:
                    snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent)' : 'var(--sd-accent-border)',
                  color:
                    snapshot.cameraFocusLevel === 'overview' ? 'var(--sd-accent-text)' : 'var(--sd-accent)',
                }}
              >
                <Globe className="h-3.5 w-3.5" />
                WORLD MAP
              </button>
              {snapshot.cameraFocusLevel === 'subSector' && (
                <button
                  type="button"
                  onClick={() => engine.backToIsland()}
                  className="sd-chamfer-sm sd-mono flex min-h-[40px] flex-1 items-center justify-center gap-1.5 border px-3 text-xs font-bold whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--sd-surface-alt)',
                    borderColor: 'var(--sd-border-strong)',
                    color: 'var(--sd-text)',
                  }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  ISLAND
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {snapshot.chunks.map((ch) => {
                const isSelectedChunk = sel?.chunkIndex === ch.chunkIndex;
                return (
                  <button
                    key={ch.chunkIndex}
                    type="button"
                    onClick={() => {
                      engine.focusChunk(ch.chunkIndex);
                      setMobileDockOpen(false);
                    }}
                    className="sd-chamfer-sm flex min-h-[48px] flex-col justify-center gap-1 border px-2.5 py-1.5 text-left"
                    style={{
                      backgroundColor: isSelectedChunk ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                      borderColor: isSelectedChunk ? 'var(--sd-accent)' : 'var(--sd-border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="sd-mono truncate text-[10.5px] font-bold">
                        {ch.code} · {CHUNK_LABELS[ch.archetype]}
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
            </div>
          </section>

          {/* Standings strip */}
          <section
            className={`${mobileTab === 'ranks' ? 'flex' : 'hidden lg:flex'} flex-col gap-0.5 lg:mt-auto lg:border-t lg:pt-2`}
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
                  className="flex items-center justify-between px-2 py-1 text-xs lg:py-0.5"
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
        </div>
      </aside>

      {/* Right Column on Desktop / Center Map on Mobile */}
      <div className="order-2 flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Desktop Top Navigation: Home + Chunk Bar + Match Timer */}
        <nav
          aria-label="Chunk navigation"
          data-testid="chunk-selector-bar"
          className="hidden shrink-0 items-center gap-1.5 overflow-x-auto border-b px-2.5 py-2 lg:flex"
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
            onClick={handleReturnToLobby}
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

          {snapshot.isMultiplayer && (
            <div
              data-testid="mp-connection-badge"
              title={`Room ${snapshot.mpRoomCode ?? ''} · Server 10Hz`}
              className="sd-chamfer-sm sd-mono flex h-9 shrink-0 items-center gap-1.5 border px-2.5 text-xs font-bold tabular-nums whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor:
                  netSnapshot.connectionStatus === 'connected'
                    ? 'var(--sd-success)'
                    : 'var(--sd-danger)',
                color:
                  netSnapshot.connectionStatus === 'connected'
                    ? 'var(--sd-success)'
                    : 'var(--sd-danger)',
              }}
            >
              {netSnapshot.connectionStatus === 'connected' ? (
                <Wifi className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {netSnapshot.connectionStatus === 'connected'
                  ? netSnapshot.pingMs !== null
                    ? `${netSnapshot.pingMs}ms`
                    : 'LIVE'
                  : 'RECONNECTING'}
              </span>
            </div>
          )}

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

        {/* Interactive 2048×2048 Free Camera & Touch Canvas */}
        <main className="relative min-h-[200px] min-w-0 flex-1 overflow-hidden">
          {session.config.graphics.mode === 'voxel_3d' && (
            <canvas
              ref={voxelCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          )}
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
              if (e.pointerType === 'mouse') {
                if (session.config.graphics.mode === 'voxel_3d' && e.ctrlKey) {
                  e.preventDefault();
                  rotateDragRef.current = {
                    pointerId: e.pointerId,
                    lastX: e.clientX,
                    lastY: e.clientY,
                  };
                  return;
                }
                if (e.button === 1 || e.button === 2) {
                  e.preventDefault();
                  mousePanRef.current = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    button: e.button,
                  };
                  engine.beginCameraPan(e.clientX, e.clientY);
                }
                return;
              }

              // Touch / Pen gesture handling (1-finger tap, 1-finger pan, 2-finger pinch-zoom)
              if (trayDragPointerRef.current) return;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              canvasPointersRef.current.set(e.pointerId, {
                x: e.clientX,
                y: e.clientY,
                startX: e.clientX,
                startY: e.clientY,
                pointerType: e.pointerType,
              });

              if (canvasPointersRef.current.size === 1) {
                canvasTouchGestureRef.current = 'none';
                pinchPrevRef.current = null;
              } else if (canvasPointersRef.current.size >= 2) {
                engine.endCameraPan();
                canvasTouchGestureRef.current = 'pinch';
                const pts = Array.from(canvasPointersRef.current.values());
                const p0 = pts[0];
                const p1 = pts[1];
                pinchPrevRef.current = {
                  dist: Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
                  midX: (p0.x + p1.x) / 2,
                  midY: (p0.y + p1.y) / 2,
                };
              }
            }}
            onClick={(e) => {
              if (e.button !== 0) return;
              if (performance.now() - lastTouchHandledMsRef.current < 450) return;
              handleCanvasAction(e.clientX, e.clientY);
            }}
            className="absolute inset-0 h-full w-full touch-none select-none"
            style={{
              cursor:
                artilleryArmed ||
                snapshot.repairArmed ||
                snapshot.aimingAircraftId ||
                snapshot.airportPlacementArmed ||
                snapshot.activeBuildStructure !== null ||
                snapshot.selectedUnit !== null
                  ? 'crosshair'
                  : snapshot.selectedLine !== null
                    ? 'none'
                    : 'grab',
            }}
          />

          {/* Loading Terrain Gate (prevents startup fallback flash) */}
          {!terrainReady && (
            <div
              data-testid="terrain-loading-overlay"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              style={{ backgroundColor: 'rgba(10, 20, 32, 0.92)' }}
            >
              <div
                className="sd-chamfer-sm sd-mono border px-5 py-3 text-xs font-bold tracking-widest uppercase"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                  color: 'var(--sd-accent)',
                }}
              >
                LOADING TERRAIN...
              </div>
            </div>
          )}

          {/* Floating Chamfered Zoom & 3D Voxel Camera Controls */}
          <div
            className="absolute right-2.5 bottom-2.5 flex flex-col items-stretch gap-1 lg:right-3 lg:bottom-3"
            data-testid="zoom-controls"
          >
            {session.config.graphics.mode === 'voxel_3d' && (
              <>
                <button
                  type="button"
                  data-testid="cam-rotate-left-btn"
                  aria-label="Rotate camera left 45 degrees"
                  title="Rotate left 45°"
                  onClick={() => engine.rotateCameraStep(-1)}
                  className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border hover:opacity-90 lg:h-9 lg:w-9"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border-strong)',
                    color: 'var(--sd-accent)',
                  }}
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  data-testid="cam-rotate-right-btn"
                  aria-label="Rotate camera right 45 degrees"
                  title="Rotate right 45°"
                  onClick={() => engine.rotateCameraStep(1)}
                  className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border hover:opacity-90 lg:h-9 lg:w-9"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border-strong)',
                    color: 'var(--sd-accent)',
                  }}
                >
                  <RotateCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  data-testid="cam-reset-view-btn"
                  aria-label="Reset 3D camera view"
                  title="Reset view"
                  onClick={() => engine.resetCameraView()}
                  className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border hover:opacity-90 lg:h-9 lg:w-9"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border-strong)',
                    color: 'var(--sd-text)',
                  }}
                >
                  <Crosshair className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              type="button"
              data-testid="zoom-in-btn"
              aria-label="Zoom in"
              onClick={() => engine.zoomIn()}
              className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border hover:opacity-90 lg:h-9 lg:w-9"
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
              className="sd-chamfer-sm sd-mono flex h-8 w-11 items-center justify-center border text-[10px] font-bold hover:opacity-90 lg:h-7 lg:w-9"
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
              className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border hover:opacity-90 lg:h-9 lg:w-9"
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
            className="sd-chamfer-sm sd-mono pointer-events-none absolute bottom-3 left-3 hidden border px-2.5 py-1 text-[10px] lg:block"
            style={{
              backgroundColor: 'var(--sd-surface)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text-muted)',
            }}
          >
            {session.config.graphics.mode === 'voxel_3d'
              ? 'WASD/Drag: Pan · Ctrl+Drag: Orbit · Wheel: Zoom · Esc: Cancel'
              : 'WASD/Drag: Pan · Wheel: Zoom · Esc: Cancel'}
          </div>
          <div
            className="sd-chamfer-sm sd-mono pointer-events-none absolute bottom-2.5 left-2.5 border px-2 py-1 text-[10px] lg:hidden"
            style={{
              backgroundColor: 'var(--sd-surface)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text-muted)',
            }}
          >
            Drag: Pan · Pinch: Zoom
          </div>

          {/* Active Armed Action / Selected Line Banner (with touch Cancel button) */}
          {hasArmedMode && (
            <div
              className="sd-chamfer-sm sd-mono absolute top-2.5 left-1/2 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 border px-3 py-1 text-xs font-bold whitespace-nowrap lg:top-3"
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
              <span className="truncate">
                {artilleryArmed
                  ? 'ARTILLERY · Tap enemy sector'
                  : snapshot.repairArmed
                    ? 'REPAIR · Tap friendly sector'
                    : snapshot.activeBuildStructure
                      ? (() => {
                          const meta = getStructureMeta(snapshot.activeBuildStructure);
                          return `${meta.shortCode} · Tap ${meta.requiresCoastline ? 'COASTAL ' : ''}sector`;
                        })()
                      : snapshot.airportPlacementArmed
                        ? 'AIRBASE · Tap friendly sector'
                        : snapshot.aimingAircraftId
                          ? `${snapshot.aimingAircraftId.toUpperCase()} · Tap target`
                          : `${sel?.code ?? 'SECTOR'} · Drag or tap border`}
              </span>
              <button
                type="button"
                aria-label="Cancel selection"
                onClick={() => engine.cancelSelection()}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border hover:opacity-80"
                style={{
                  borderColor: 'currentColor',
                  color: 'currentColor',
                }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Selected Ground/Naval Unit Command Pill */}
          {!hasArmedMode && snapshot.selectedUnit && (
            <div
              data-testid="selected-unit-banner"
              className="sd-chamfer-sm sd-mono absolute top-2.5 left-1/2 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 border px-3 py-1 text-xs font-bold whitespace-nowrap lg:top-3"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-accent)',
                color: 'var(--sd-text)',
              }}
            >
              <span style={{ color: 'var(--sd-accent)' }}>
                {snapshot.selectedUnitLabel ?? snapshot.selectedUnit.kind.toUpperCase()}
              </span>
              {snapshot.selectedUnitDetail && (
                <span className="truncate text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                  · {snapshot.selectedUnitDetail}
                </span>
              )}
              <button
                type="button"
                aria-label="Deselect unit"
                onClick={() => engine.selectUnit(null)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border hover:opacity-80"
                style={{
                  borderColor: 'var(--sd-border-strong)',
                  color: 'var(--sd-text-muted)',
                }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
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
                    className="sd-chamfer-sm sd-display flex min-h-[44px] items-center justify-center gap-2 py-2.5 text-lg font-bold"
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
                    className="sd-chamfer-sm flex min-h-[44px] items-center justify-center gap-2 border py-2.5 text-sm font-semibold"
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
                    className="sd-chamfer-sm flex min-h-[44px] items-center justify-center gap-2 border py-2.5 text-sm font-semibold"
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
