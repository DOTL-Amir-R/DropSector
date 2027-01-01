'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crosshair,
  Dices,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  MapPin,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Swords,
  Timer,
  Trash2,
  Unlock,
  User,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ALL_PLAYER_SLOTS, type PlayerSlotId } from '@/backend/types';
import { MATCH_DURATION_OPTIONS, type MatchDurationSec } from '@/src/config/economyConfig';
import { FACTION_PALETTE } from '@/src/config/factions';
import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { resolveTheme } from '@/src/config/theme';
import { WORLD_PRESET_LIST } from '@/src/config/worldConfig';
import { networkClient } from '@/src/engine/NetworkClient';
import { environmentBaker } from '@/src/engine/environment/EnvironmentBaker';
import { soundEngine } from '@/src/engine/sound';
import type { RosterSlot } from '@/src/engine/types';
import { generateWorld } from '@/src/engine/worldGenerator';
import { sessionStore } from '@/src/store/sessionStore';
import { ArchipelagoPreview } from './ArchipelagoPreviewCanvas';
import { GameModeSwitcher } from './GameModeSwitcher';
import { GraphicsModeSelector } from './GraphicsModeSelector';
import { TacticalFrame } from './TacticalFrame';

export function LobbyClient() {
  const router = useRouter();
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

  const [lobbyTab, setLobbyTab] = useState<'solo' | 'multiplayer'>('solo');
  const [roomNameInput, setRoomNameInput] = useState('');
  const [createPrivate, setCreatePrivate] = useState(false);
  const [createPassword, setCreatePassword] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinPasswordTarget, setJoinPasswordTarget] = useState<string | null>(null);
  const [joinPasswordInput, setJoinPasswordInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const { config, bestScoreByMode } = session;
  const activeTheme = resolveTheme(config.themeId);
  const modes = Object.values(GAME_CONFIG.modes);
  const difficulties = Object.values(GAME_CONFIG.difficulties);
  const canAddSlot = config.roster.length < GAME_CONFIG.rosterRange.max;
  const canRemoveSlot = config.roster.length > GAME_CONFIG.rosterRange.min;
  const humanCount = config.roster.filter((s) => s.type === 'human').length;

  const primaryPlayer = config.roster.find((s) => s.type === 'human') ?? config.roster[0];
  const activeRoom = net.activeRoom;
  const isMultiplayer = lobbyTab === 'multiplayer' || Boolean(activeRoom);
  const isHost = Boolean(activeRoom && net.localSlot === activeRoom.hostSlot);

  useEffect(() => {
    document.body.dataset.state = 'title';
    soundEngine.setMuted(config.muted);
    void environmentBaker.ensureLoaded();
  }, [config.muted]);

  // Connect WebSocket & poll rooms while in Multiplayer tab or inside an active room
  useEffect(() => {
    if (!isMultiplayer) return;
    networkClient.connect();
    void networkClient.refreshRooms();
    void networkClient.pingPresence(primaryPlayer?.name);

    const refreshInterval = setInterval(() => {
      if (!networkClient.getSnapshot().activeRoom) {
        void networkClient.refreshRooms();
      }
      void networkClient.pingPresence(primaryPlayer?.name);
    }, 6000);

    return () => clearInterval(refreshInterval);
  }, [isMultiplayer, primaryPlayer?.name]);

  // Auto-navigate all room members when MATCH_LAUNCHED fires
  useEffect(() => {
    const unsubscribe = networkClient.subscribeEvents((evt) => {
      if (evt.type === 'MATCH_LAUNCHED') {
        router.push('/play?mp=1');
      }
    });
    return unsubscribe;
  }, [router]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Enter' && !isMultiplayer) {
        e.preventDefault();
        sessionStore.rerollWorldSeed();
        router.push('/play?autostart=1');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router, isMultiplayer]);

  const effectiveMode = activeRoom ? activeRoom.mode : config.mode;
  const effectiveMapId = activeRoom ? activeRoom.mapId : config.mapId;
  const effectiveSeed = activeRoom ? activeRoom.worldSeed : config.worldSeed;
  const effectiveDuration: MatchDurationSec = activeRoom
    ? activeRoom.matchDurationSec
    : config.matchDurationSec;

  const effectiveRoster: RosterSlot[] = useMemo(() => {
    if (!activeRoom) return config.roster;
    const out: RosterSlot[] = [];
    for (const slotId of ALL_PLAYER_SLOTS) {
      const slot = activeRoom.slots[slotId];
      if (!slot) continue;
      out.push({
        id: slot.slot,
        type: slot.type,
        name: slot.name,
        colorHex: slot.colorHex,
        difficulty: slot.difficulty,
      });
    }
    return out;
  }, [activeRoom, config.roster]);

  const handleMode = (mode: GameModeId) => {
    if (activeRoom) {
      if (isHost) void networkClient.updateSlot({ mode });
      return;
    }
    sessionStore.updateConfig({ mode });
  };

  const handleMap = (mapId: string) => {
    if (activeRoom) {
      if (isHost) void networkClient.updateSlot({ mapId });
      return;
    }
    sessionStore.updateConfig({ mapId });
  };

  const handleRerollSeed = () => {
    if (activeRoom) {
      if (isHost) {
        const nextSeed = Math.floor(100000 + Math.random() * 899999);
        void networkClient.updateSlot({ worldSeed: nextSeed });
      }
      return;
    }
    sessionStore.rerollWorldSeed();
  };

  const handleDuration = (matchDurationSec: MatchDurationSec) => {
    if (activeRoom) {
      if (isHost) void networkClient.updateSlot({ matchDurationSec });
      return;
    }
    sessionStore.updateConfig({ matchDurationSec });
  };

  const handleToggleMute = () => sessionStore.updateConfig({ muted: !config.muted });

  const handleCreateRoom = async () => {
    await networkClient.createRoom({
      hostName: primaryPlayer?.name || GAME_CONFIG.defaults.playerCallsign,
      colorHex: primaryPlayer?.colorHex || GAME_CONFIG.defaults.playerColorHex,
      roomName: roomNameInput.trim() || `${primaryPlayer?.name || 'ALPHA'}'S SECTOR`,
      isPrivate: createPrivate,
      password: createPrivate ? createPassword : undefined,
      mode: config.mode,
      mapId: config.mapId,
      worldSeed: config.worldSeed,
      matchDurationSec: config.matchDurationSec,
    });
  };

  const handleJoinRoom = async (code: string, requiresPw = false) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    if (requiresPw && joinPasswordTarget !== clean) {
      setJoinPasswordTarget(clean);
      setJoinPasswordInput('');
      return;
    }
    const res = await networkClient.joinRoom({
      code: clean,
      guestName: primaryPlayer?.name || GAME_CONFIG.defaults.playerCallsign,
      colorHex: primaryPlayer?.colorHex || GAME_CONFIG.defaults.playerColorHex,
      password: joinPasswordTarget === clean ? joinPasswordInput : undefined,
    });
    if (!res.ok && res.requiresPassword) {
      setJoinPasswordTarget(clean);
    } else if (res.ok) {
      setJoinPasswordTarget(null);
      setJoinPasswordInput('');
      setJoinCodeInput('');
    }
  };

  const handleCopyRoomCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const activeMap =
    WORLD_PRESET_LIST.find((m) => m.id === effectiveMapId) ?? WORLD_PRESET_LIST[0];
  const previewWorld = useMemo(
    () => generateWorld(effectiveMapId, effectiveMode, effectiveSeed),
    [effectiveMapId, effectiveMode, effectiveSeed],
  );
  const archetypeSummary = [
    previewWorld.archetypeCounts.continent > 0
      ? `${previewWorld.archetypeCounts.continent} Continent`
      : null,
    previewWorld.archetypeCounts.archipelago > 0
      ? `${previewWorld.archetypeCounts.archipelago} Archipelago`
      : null,
    previewWorld.archetypeCounts.mixed > 0
      ? `${previewWorld.archetypeCounts.mixed} Mixed`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const myRoomSlot = activeRoom && net.localSlot ? activeRoom.slots[net.localSlot] : null;
  const unreadyHumanExists = Boolean(
    activeRoom &&
      ALL_PLAYER_SLOTS.some((s) => {
        const entry = activeRoom.slots[s];
        return entry && entry.type === 'human' && s !== activeRoom.hostSlot && !entry.ready;
      }),
  );
  const canHostLaunch = Boolean(
    isHost && activeRoom && activeRoom.playerCount >= 2 && !unreadyHumanExists && !net.busy,
  );

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5">
        {/* Top Lobby Title Strip */}
        <header
          className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div className="flex items-center gap-3">
            <svg width="40" height="40" viewBox="0 0 42 42" fill="none" aria-hidden="true">
              <polygon
                points="21,2 38,11.5 38,30.5 21,40 4,30.5 4,11.5"
                stroke="var(--sd-accent)"
                strokeWidth="2.5"
                fill="var(--sd-accent-soft)"
              />
              <path
                d="M12 25 L19 14 L27 20 L31 15"
                stroke="var(--sd-text)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line
                x1="12"
                y1="25"
                x2="31"
                y2="15"
                stroke="var(--sd-accent)"
                strokeWidth="1.5"
                strokeDasharray="3 2"
              />
            </svg>
            <div>
              <h1
                className="sd-display text-4xl font-bold leading-none sm:text-5xl"
                style={{ color: 'var(--sd-text)' }}
              >
                SECTOR DROP
              </h1>
              <p className="sd-mono text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                {activeTheme.name} · Best {GAME_CONFIG.modes[config.mode].label}:{' '}
                {bestScoreByMode[config.mode]}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Config-driven Modes / Events Menu */}
            <GameModeSwitcher activeModeId="sector-drop" />

            {/* Solo / Multiplayer Segmented Toggle */}
            <div
              className="sd-chamfer-sm flex border p-0.5"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor: 'var(--sd-border-strong)',
              }}
              role="tablist"
              aria-label="Play mode"
            >
              <button
                type="button"
                role="tab"
                data-testid="tab-solo"
                aria-selected={!isMultiplayer}
                disabled={Boolean(activeRoom)}
                onClick={() => setLobbyTab('solo')}
                className="sd-mono flex min-h-[38px] items-center gap-1.5 px-3 text-xs font-bold uppercase transition-colors disabled:opacity-50 whitespace-nowrap sm:min-h-[34px]"
                style={{
                  backgroundColor: !isMultiplayer ? 'var(--sd-accent)' : 'transparent',
                  color: !isMultiplayer ? 'var(--sd-accent-text)' : 'var(--sd-text-muted)',
                }}
              >
                <User className="h-3.5 w-3.5" />
                Solo
              </button>
              <button
                type="button"
                role="tab"
                data-testid="tab-multiplayer"
                aria-selected={isMultiplayer}
                onClick={() => setLobbyTab('multiplayer')}
                className="sd-mono flex min-h-[38px] items-center gap-1.5 px-3 text-xs font-bold uppercase transition-colors whitespace-nowrap sm:min-h-[34px]"
                style={{
                  backgroundColor: isMultiplayer ? 'var(--sd-accent)' : 'transparent',
                  color: isMultiplayer ? 'var(--sd-accent-text)' : 'var(--sd-text-muted)',
                }}
              >
                <Users className="h-3.5 w-3.5" />
                Multiplayer
              </button>
            </div>

            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={config.muted ? 'Unmute audio' : 'Mute audio'}
              className="sd-chamfer-sm flex h-11 w-11 items-center justify-center border transition-colors hover:opacity-85 sm:h-10 sm:w-10"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              {config.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <Link
              href="/customize"
              className="sd-chamfer-sm flex min-h-[44px] items-center gap-2 border px-4 text-sm font-semibold transition-colors hover:opacity-90 whitespace-nowrap sm:min-h-[40px]"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-text)',
              }}
            >
              <Palette className="h-4 w-4" />
              Themes
            </Link>
            {!isMultiplayer && (
              <button
                type="button"
                data-start="true"
                onClick={() => {
                  sessionStore.rerollWorldSeed();
                  router.push('/play?autostart=1');
                }}
                className="sd-chamfer-sm sd-display flex min-h-[44px] items-center gap-2 px-6 text-xl font-bold transition-transform hover:opacity-95 whitespace-nowrap active:scale-[0.98] sm:min-h-[40px]"
                style={{
                  backgroundColor: 'var(--sd-accent)',
                  color: 'var(--sd-accent-text)',
                }}
              >
                <Play className="h-4 w-4 fill-current" />
                Deploy
              </button>
            )}
          </div>
        </header>

        {/* Main 2-column Staging Layout */}
        <div className="grid items-stretch gap-5 lg:grid-cols-12">
          {/* Left Column: Mode, Map, Graphics, Roster / Multiplayer Room */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            {/* Mode Selector (editable solo or by multiplayer host) */}
            <TacticalFrame className="flex flex-col gap-2.5 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Swords className="h-4 w-4" style={{ color: 'var(--sd-accent)' }} />
                  <h2 className="sd-display text-2xl font-bold leading-none">Mode</h2>
                </div>
                <span className="sd-mono text-[11px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                  4 Chunks · {previewWorld.totalSubSectors} Sectors
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {modes.map((m) => {
                  const active = effectiveMode === m.id;
                  const locked = Boolean(activeRoom && !isHost);
                  const ModeIcon = m.id === 'classic' ? Globe : Crosshair;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={m.summary}
                      disabled={locked}
                      onClick={() => handleMode(m.id)}
                      aria-pressed={active}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-2 border px-3.5 py-2.5 text-left transition-colors disabled:opacity-75 whitespace-nowrap"
                      style={{
                        backgroundColor: active ? 'var(--sd-accent)' : 'var(--sd-surface-alt)',
                        borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                        color: active ? 'var(--sd-accent-text)' : 'var(--sd-text)',
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <ModeIcon className="h-4 w-4 shrink-0" />
                        <span className="sd-display text-lg font-bold leading-none">{m.label}</span>
                      </span>
                      <span
                        className="sd-mono text-[10px] font-semibold uppercase"
                        style={{
                          color: active ? 'var(--sd-accent-text)' : 'var(--sd-text-muted)',
                          opacity: active ? 0.85 : 1,
                        }}
                      >
                        {m.id === 'classic' ? 'Borders' : 'Full Ops'}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div
                className="flex items-center justify-between gap-2 border-t pt-2"
                style={{ borderColor: 'var(--sd-border)' }}
              >
                <span className="sd-mono flex items-center gap-1.5 text-[11px] font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                  <Timer className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sd-accent)' }} />
                  Match Time
                </span>
                <div className="flex items-center gap-1" role="group" aria-label="Match duration">
                  {MATCH_DURATION_OPTIONS.map((sec) => {
                    const active = effectiveDuration === sec;
                    const locked = Boolean(activeRoom && !isHost);
                    return (
                      <button
                        key={sec}
                        type="button"
                        data-testid={`duration-${sec}`}
                        disabled={locked}
                        aria-pressed={active}
                        onClick={() => handleDuration(sec)}
                        className="sd-chamfer-sm sd-mono min-h-[36px] min-w-[46px] border px-2.5 text-xs font-bold tabular-nums transition-colors disabled:opacity-65 sm:min-h-[32px]"
                        style={{
                          backgroundColor: active ? 'var(--sd-accent)' : 'var(--sd-surface-alt)',
                          borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                          color: active ? 'var(--sd-accent-text)' : 'var(--sd-text)',
                        }}
                      >
                        {sec / 60}m
                      </button>
                    );
                  })}
                </div>
              </div>
            </TacticalFrame>

            {/* Chunked World Preset Selector & Seed Re-roll */}
            <TacticalFrame className="flex flex-col gap-2.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4" style={{ color: 'var(--sd-accent)' }} />
                  <h2 className="sd-display text-2xl font-bold leading-none">Map Preset</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    data-testid="world-seed-value"
                    className="sd-mono text-[11px] font-semibold tabular-nums"
                    style={{ color: 'var(--sd-text-muted)' }}
                  >
                    #{effectiveSeed}
                  </span>
                  <button
                    type="button"
                    data-testid="reroll-seed-btn"
                    title="Generate a new random map seed"
                    disabled={Boolean(activeRoom && !isHost)}
                    onClick={handleRerollSeed}
                    className="sd-chamfer-sm sd-mono flex items-center gap-1.5 border px-2.5 py-1 text-[11px] font-bold transition-colors hover:opacity-85 disabled:opacity-45 whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--sd-surface-alt)',
                      borderColor: 'var(--sd-accent-border)',
                      color: 'var(--sd-accent)',
                    }}
                  >
                    <Dices className="h-3.5 w-3.5" />
                    Seed
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2" data-testid="map-selector">
                {WORLD_PRESET_LIST.map((m) => {
                  const active = effectiveMapId === m.id;
                  const locked = Boolean(activeRoom && !isHost);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-testid={`map-option-${m.id}`}
                      title={m.description}
                      disabled={locked}
                      onClick={() => handleMap(m.id)}
                      aria-pressed={active}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-2 border px-3 py-2 text-left transition-colors disabled:opacity-75 whitespace-nowrap"
                      style={{
                        backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                        color: 'var(--sd-text)',
                      }}
                    >
                      <span className="truncate text-xs font-bold">{m.name}</span>
                      <span className="sd-mono text-[10px]" style={{ color: 'var(--sd-text-muted)' }}>
                        {m.subSectorCountRange[0]}–{m.subSectorCountRange[1]}S
                      </span>
                    </button>
                  );
                })}
              </div>
            </TacticalFrame>

            {/* Modular Graphics Mode Switcher (Default: 2D Pixel Art) */}
            <GraphicsModeSelector
              compact
              value={config.graphics}
              onChange={(graphics) => sessionStore.updateConfig({ graphics })}
            />

            {/* SOLO MODE: Local Roster Builder */}
            {!isMultiplayer && (
              <TacticalFrame className="flex flex-1 flex-col gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="sd-display text-2xl font-bold leading-none">
                    Factions ({config.roster.length}/{GAME_CONFIG.rosterRange.max})
                  </h2>
                  <button
                    type="button"
                    data-testid="add-roster-slot"
                    disabled={!canAddSlot}
                    onClick={() => sessionStore.addRosterSlot()}
                    className="sd-chamfer-sm flex items-center gap-1 border px-3 py-1.5 text-xs font-bold transition-colors hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--sd-surface-alt)',
                      borderColor: 'var(--sd-accent-border)',
                      color: 'var(--sd-accent)',
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Slot
                  </button>
                </div>

                <div className="flex flex-col gap-2" data-testid="roster-list">
                  {config.roster.map((slot, idx) => {
                    const isOnlyHuman = slot.type === 'human' && humanCount <= 1;
                    return (
                      <div
                        key={slot.id}
                        data-testid={`roster-slot-${idx}`}
                        className="sd-chamfer-sm flex flex-col gap-2 border p-2.5"
                        style={{
                          backgroundColor: 'var(--sd-surface-alt)',
                          borderColor: 'var(--sd-border)',
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            aria-label={`Toggle slot ${idx + 1} between Human and AI`}
                            disabled={isOnlyHuman}
                            onClick={() =>
                              sessionStore.updateRosterSlot(slot.id, {
                                type: slot.type === 'human' ? 'ai' : 'human',
                              })
                            }
                            className="sd-mono flex min-h-[38px] items-center gap-1 border px-2.5 py-1 text-[11px] font-bold uppercase transition-colors disabled:opacity-75 whitespace-nowrap sm:min-h-[28px] sm:px-2"
                            style={{
                              backgroundColor:
                                slot.type === 'human' ? slot.colorHex : 'var(--sd-bg)',
                              borderColor: slot.type === 'human' ? slot.colorHex : 'var(--sd-border)',
                              color: slot.type === 'human' ? '#0B0F17' : 'var(--sd-text)',
                            }}
                          >
                            {slot.type === 'human' ? (
                              <User className="h-3 w-3" />
                            ) : (
                              <Bot className="h-3 w-3" />
                            )}
                            {slot.type}
                          </button>

                          <input
                            type="text"
                            aria-label={`Callsign for slot ${idx + 1}`}
                            value={slot.name}
                            maxLength={14}
                            onChange={(e) =>
                              sessionStore.updateRosterSlot(slot.id, { name: e.target.value })
                            }
                            className="sd-mono h-9 min-w-[110px] flex-1 border px-2 text-xs font-semibold uppercase focus-visible:outline-2 sm:h-7"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text)',
                              outlineColor: slot.colorHex,
                            }}
                          />

                          {slot.type === 'ai' && (
                            <select
                              aria-label={`Difficulty for ${slot.name}`}
                              value={slot.difficulty}
                              onChange={(e) =>
                                sessionStore.updateRosterSlot(slot.id, {
                                  difficulty: e.target.value as DifficultyId,
                                })
                              }
                              className="sd-mono h-9 border px-2 text-[11px] font-semibold focus-visible:outline-2 sm:h-7"
                              style={{
                                backgroundColor: 'var(--sd-bg)',
                                borderColor: 'var(--sd-border)',
                                color: 'var(--sd-text)',
                                outlineColor: slot.colorHex,
                              }}
                            >
                              {difficulties.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                          )}

                          <button
                            type="button"
                            aria-label={`Remove slot ${slot.name}`}
                            disabled={!canRemoveSlot}
                            onClick={() => sessionStore.removeRosterSlot(slot.id)}
                            className="flex h-9 w-9 items-center justify-center border transition-colors hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-30 sm:h-7 sm:w-7"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text-muted)',
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="sd-mono mr-1 text-[10px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                            Color:
                          </span>
                          {FACTION_PALETTE.map((c) => {
                            const selected = slot.colorHex.toUpperCase() === c.hex.toUpperCase();
                            return (
                              <button
                                key={c.id}
                                type="button"
                                aria-label={`Assign ${c.name} to ${slot.name}`}
                                aria-pressed={selected}
                                onClick={() =>
                                  sessionStore.updateRosterSlot(slot.id, { colorHex: c.hex })
                                }
                                className="h-7 w-7 transition-transform hover:scale-110 sm:h-5 sm:w-5"
                                style={{
                                  backgroundColor: c.hex,
                                  border: selected
                                    ? '2px solid var(--sd-text)'
                                    : '1px solid rgba(255,255,255,0.2)',
                                  transform: selected ? 'scale(1.12)' : undefined,
                                }}
                                title={c.name}
                              />
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </TacticalFrame>
            )}

            {/* MULTIPLAYER MODE: Online Lobby / Room Browser / Staging Room */}
            {isMultiplayer && (
              <TacticalFrame className="flex flex-1 flex-col gap-3 p-4" data-testid="multiplayer-panel">
                {/* Online Count + Socket Status Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4" style={{ color: 'var(--sd-accent)' }} />
                    <h2 className="sd-display text-2xl font-bold leading-none">
                      {activeRoom ? `Room · ${activeRoom.code}` : 'Online Theatre'}
                    </h2>
                  </div>
                  <div className="sd-mono flex items-center gap-2 text-[11px]">
                    <span
                      data-testid="online-count"
                      className="flex items-center gap-1 font-semibold tabular-nums"
                      style={{ color: 'var(--sd-text-muted)' }}
                    >
                      <Users className="h-3 w-3" />
                      {net.onlineCount} Online
                    </span>
                    <span
                      data-testid="ws-status"
                      className="flex items-center gap-1 border px-2 py-0.5 font-bold tabular-nums"
                      style={{
                        borderColor:
                          net.connectionStatus === 'connected'
                            ? 'var(--sd-success)'
                            : 'var(--sd-border)',
                        color:
                          net.connectionStatus === 'connected'
                            ? 'var(--sd-success)'
                            : 'var(--sd-text-muted)',
                      }}
                    >
                      {net.connectionStatus === 'connected' ? (
                        <Wifi className="h-3 w-3" />
                      ) : (
                        <WifiOff className="h-3 w-3" />
                      )}
                      {net.connectionStatus === 'connected'
                        ? net.pingMs !== null
                          ? `${net.pingMs}ms`
                          : 'LIVE'
                        : net.connectionStatus.toUpperCase()}
                    </span>
                  </div>
                </div>

                {/* Inline Error or Room Closed Notice */}
                {(net.lastError || net.roomClosedReason) && (
                  <div
                    className="sd-chamfer-sm sd-mono flex items-center justify-between gap-2 border px-3 py-2 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-danger)',
                      color: 'var(--sd-danger)',
                    }}
                  >
                    <span>{net.lastError || net.roomClosedReason}</span>
                    <button
                      type="button"
                      aria-label="Dismiss notice"
                      onClick={() => networkClient.clearError()}
                      className="p-0.5 hover:opacity-80"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {!activeRoom ? (
                  <>
                    {/* Local Commander Identity */}
                    <div
                      className="sd-chamfer-sm flex flex-wrap items-center gap-2 border p-2.5"
                      style={{
                        backgroundColor: 'var(--sd-surface-alt)',
                        borderColor: 'var(--sd-border)',
                      }}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ backgroundColor: primaryPlayer?.colorHex ?? FACTION_PALETTE[0].hex }}
                      />
                      <input
                        type="text"
                        aria-label="Commander Callsign"
                        value={primaryPlayer?.name ?? ''}
                        maxLength={14}
                        onChange={(e) =>
                          primaryPlayer &&
                          sessionStore.updateRosterSlot(primaryPlayer.id, { name: e.target.value })
                        }
                        placeholder="CALLSIGN"
                        className="sd-mono h-9 min-w-[120px] flex-1 border px-2 text-xs font-bold uppercase focus-visible:outline-2"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                          color: 'var(--sd-text)',
                        }}
                      />
                      <div className="flex items-center gap-1">
                        {FACTION_PALETTE.slice(0, 6).map((c) => {
                          const selected =
                            primaryPlayer?.colorHex.toUpperCase() === c.hex.toUpperCase();
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-label={`Select ${c.name}`}
                              onClick={() =>
                                primaryPlayer &&
                                sessionStore.updateRosterSlot(primaryPlayer.id, { colorHex: c.hex })
                              }
                              className="h-6 w-6 transition-transform hover:scale-110"
                              style={{
                                backgroundColor: c.hex,
                                border: selected
                                  ? '2px solid var(--sd-text)'
                                  : '1px solid rgba(255,255,255,0.2)',
                              }}
                              title={c.name}
                            />
                          );
                        })}
                      </div>
                    </div>

                    {/* Create Room Panel */}
                    <div
                      className="sd-chamfer-sm flex flex-col gap-2 border p-3"
                      style={{
                        backgroundColor: 'var(--sd-surface-alt)',
                        borderColor: 'var(--sd-border)',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          data-testid="create-room-name"
                          aria-label="Room Name"
                          value={roomNameInput}
                          maxLength={36}
                          onChange={(e) => setRoomNameInput(e.target.value)}
                          placeholder={`${primaryPlayer?.name || 'ALPHA'}'S SECTOR`}
                          className="sd-mono h-10 min-w-0 flex-1 border px-2.5 text-xs font-semibold focus-visible:outline-2"
                          style={{
                            backgroundColor: 'var(--sd-bg)',
                            borderColor: 'var(--sd-border)',
                            color: 'var(--sd-text)',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="create-room-privacy-toggle"
                          aria-pressed={createPrivate}
                          title={createPrivate ? 'Private (Password required)' : 'Public room'}
                          onClick={() => setCreatePrivate((v) => !v)}
                          className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1 border px-2.5 text-xs font-bold whitespace-nowrap"
                          style={{
                            backgroundColor: createPrivate ? 'var(--sd-accent)' : 'var(--sd-bg)',
                            borderColor: createPrivate ? 'var(--sd-accent)' : 'var(--sd-border)',
                            color: createPrivate ? 'var(--sd-accent-text)' : 'var(--sd-text-muted)',
                          }}
                        >
                          {createPrivate ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                          {createPrivate ? 'Private' : 'Open'}
                        </button>
                      </div>

                      {createPrivate && (
                        <input
                          type="password"
                          data-testid="create-room-password"
                          aria-label="Room Password"
                          value={createPassword}
                          maxLength={64}
                          onChange={(e) => setCreatePassword(e.target.value)}
                          placeholder="Room password (min 2 chars)"
                          className="sd-mono h-9 border px-2.5 text-xs focus-visible:outline-2"
                          style={{
                            backgroundColor: 'var(--sd-bg)',
                            borderColor: 'var(--sd-accent-border)',
                            color: 'var(--sd-text)',
                          }}
                        />
                      )}

                      <button
                        type="button"
                        data-testid="create-room-btn"
                        disabled={net.busy}
                        onClick={() => void handleCreateRoom()}
                        className="sd-chamfer-sm sd-display flex min-h-[44px] items-center justify-center gap-2 text-lg font-bold transition-opacity hover:opacity-95 disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--sd-accent)',
                          color: 'var(--sd-accent-text)',
                        }}
                      >
                        <Plus className="h-4 w-4" />
                        Create Room
                      </button>
                    </div>

                    {/* Join by Code + Room Browser */}
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          data-testid="join-code-input"
                          aria-label="Join by Room Code"
                          value={joinCodeInput}
                          maxLength={8}
                          onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                          placeholder="ROOM CODE"
                          className="sd-mono h-10 min-w-0 flex-1 border px-2.5 text-xs font-bold uppercase focus-visible:outline-2"
                          style={{
                            backgroundColor: 'var(--sd-bg)',
                            borderColor: 'var(--sd-border)',
                            color: 'var(--sd-text)',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="join-code-btn"
                          disabled={net.busy || !joinCodeInput.trim()}
                          onClick={() => void handleJoinRoom(joinCodeInput)}
                          className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-4 text-xs font-bold uppercase disabled:opacity-40 whitespace-nowrap"
                          style={{
                            backgroundColor: 'var(--sd-surface-alt)',
                            borderColor: 'var(--sd-accent-border)',
                            color: 'var(--sd-accent)',
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Join
                        </button>
                        <button
                          type="button"
                          aria-label="Refresh rooms"
                          onClick={() => void networkClient.refreshRooms()}
                          className="sd-chamfer-sm flex h-10 w-10 items-center justify-center border hover:opacity-85"
                          style={{
                            backgroundColor: 'var(--sd-bg)',
                            borderColor: 'var(--sd-border)',
                            color: 'var(--sd-text-muted)',
                          }}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {joinPasswordTarget && (
                        <div
                          className="sd-chamfer-sm flex items-center gap-2 border p-2"
                          style={{
                            backgroundColor: 'var(--sd-surface-alt)',
                            borderColor: 'var(--sd-accent)',
                          }}
                        >
                          <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sd-accent)' }} />
                          <input
                            type="password"
                            data-testid="join-password-input"
                            aria-label="Enter room password"
                            value={joinPasswordInput}
                            onChange={(e) => setJoinPasswordInput(e.target.value)}
                            placeholder={`Password for ${joinPasswordTarget}`}
                            className="sd-mono h-8 min-w-0 flex-1 border px-2 text-xs"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text)',
                            }}
                          />
                          <button
                            type="button"
                            data-testid="submit-join-password-btn"
                            onClick={() => void handleJoinRoom(joinPasswordTarget, false)}
                            className="sd-chamfer-sm sd-mono h-8 px-3 text-xs font-bold uppercase"
                            style={{
                              backgroundColor: 'var(--sd-accent)',
                              color: 'var(--sd-accent-text)',
                            }}
                          >
                            Enter
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel password prompt"
                            onClick={() => {
                              setJoinPasswordTarget(null);
                              setJoinPasswordInput('');
                            }}
                            className="p-1"
                            style={{ color: 'var(--sd-text-muted)' }}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="flex max-h-[210px] flex-col gap-1.5 overflow-y-auto" data-testid="room-browser">
                        {net.rooms.length === 0 ? (
                          <div
                            className="sd-mono border px-3 py-4 text-center text-xs"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text-muted)',
                            }}
                          >
                            No open rooms yet — create one to host.
                          </div>
                        ) : (
                          net.rooms.map((r) => (
                            <div
                              key={r.code}
                              data-testid={`room-row-${r.code}`}
                              className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                              style={{
                                backgroundColor: 'var(--sd-bg)',
                                borderColor: 'var(--sd-border)',
                              }}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  {r.isPrivate && (
                                    <Lock
                                      className="h-3 w-3 shrink-0"
                                      style={{ color: 'var(--sd-warning)' }}
                                    />
                                  )}
                                  <span className="sd-mono truncate text-xs font-bold">
                                    {r.roomName}
                                  </span>
                                  <span
                                    className="sd-mono text-[10px]"
                                    style={{ color: 'var(--sd-text-muted)' }}
                                  >
                                    #{r.code}
                                  </span>
                                </div>
                                <div
                                  className="sd-mono text-[10px]"
                                  style={{ color: 'var(--sd-text-muted)' }}
                                >
                                  {r.playerCount}/{r.maxPlayers} · {GAME_CONFIG.modes[r.mode].label} · Seed #{r.worldSeed}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={net.busy || r.playerCount >= r.maxPlayers}
                                onClick={() => void handleJoinRoom(r.code, r.isPrivate)}
                                className="sd-chamfer-sm sd-mono min-h-[36px] shrink-0 border px-3 text-xs font-bold uppercase disabled:opacity-40"
                                style={{
                                  backgroundColor: 'var(--sd-surface-alt)',
                                  borderColor: 'var(--sd-accent-border)',
                                  color: 'var(--sd-accent)',
                                }}
                              >
                                Join
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  /* ACTIVE ROOM STAGING LOBBY */
                  <div className="flex flex-col gap-3" data-testid="room-staging">
                    <div
                      className="sd-chamfer-sm flex flex-wrap items-center justify-between gap-2 border px-3 py-2"
                      style={{
                        backgroundColor: 'var(--sd-surface-alt)',
                        borderColor: 'var(--sd-accent-border)',
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {activeRoom.isPrivate && (
                          <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sd-warning)' }} />
                        )}
                        <span className="sd-mono truncate text-xs font-bold">
                          {activeRoom.roomName}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyRoomCode(activeRoom.code)}
                        className="sd-chamfer-sm sd-mono flex items-center gap-1.5 border px-2.5 py-1 text-xs font-bold"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                          color: 'var(--sd-accent)',
                        }}
                      >
                        {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {activeRoom.code}
                      </button>
                    </div>

                    {/* 4 Combatant Staging Slots */}
                    <div className="flex flex-col gap-2">
                      {ALL_PLAYER_SLOTS.map((slotId: PlayerSlotId, idx) => {
                        const slot = activeRoom.slots[slotId];
                        const isMine = slotId === net.localSlot;
                        const isRoomHost = slotId === activeRoom.hostSlot;

                        if (!slot) {
                          return (
                            <div
                              key={slotId}
                              className="sd-chamfer-sm flex min-h-[46px] items-center justify-between border border-dashed px-3 py-2"
                              style={{
                                backgroundColor: 'var(--sd-bg)',
                                borderColor: 'var(--sd-border)',
                              }}
                            >
                              <span
                                className="sd-mono text-xs"
                                style={{ color: 'var(--sd-text-muted)' }}
                              >
                                SLOT {idx + 1} · Open
                              </span>
                              {isHost && (
                                <button
                                  type="button"
                                  data-testid={`add-bot-${slotId}`}
                                  onClick={() =>
                                    void networkClient.updateSlot({
                                      targetSlot: slotId,
                                      slotType: 'ai',
                                      difficulty: 'medium',
                                    })
                                  }
                                  className="sd-chamfer-sm sd-mono flex items-center gap-1 border px-2.5 py-1 text-[11px] font-bold uppercase"
                                  style={{
                                    backgroundColor: 'var(--sd-surface-alt)',
                                    borderColor: 'var(--sd-accent-border)',
                                    color: 'var(--sd-accent)',
                                  }}
                                >
                                  <Bot className="h-3 w-3" />
                                  + AI Bot
                                </button>
                              )}
                            </div>
                          );
                        }

                        return (
                          <div
                            key={slotId}
                            data-testid={`mp-slot-${slotId}`}
                            className="sd-chamfer-sm flex flex-col gap-1.5 border p-2.5"
                            style={{
                              backgroundColor: 'var(--sd-surface-alt)',
                              borderColor: isMine ? slot.colorHex : 'var(--sd-border)',
                            }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-3 w-3 shrink-0"
                                  style={{ backgroundColor: slot.colorHex }}
                                />
                                {slot.type === 'human' ? (
                                  <User className="h-3.5 w-3.5 shrink-0" />
                                ) : (
                                  <Bot className="h-3.5 w-3.5 shrink-0" />
                                )}
                                <span className="sd-mono truncate text-xs font-bold">
                                  {slot.name}
                                </span>
                                {isRoomHost && (
                                  <span
                                    className="sd-mono border px-1.5 py-0.5 text-[9px] font-bold"
                                    style={{
                                      borderColor: 'var(--sd-accent)',
                                      color: 'var(--sd-accent)',
                                    }}
                                  >
                                    HOST
                                  </span>
                                )}
                                {slot.type === 'human' && !isRoomHost && (
                                  <span
                                    className="sd-mono text-[10px] font-bold uppercase"
                                    style={{
                                      color: slot.ready ? 'var(--sd-success)' : 'var(--sd-warning)',
                                    }}
                                  >
                                    {slot.ready ? 'READY' : 'WAITING'}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                {slot.type === 'ai' && isHost && (
                                  <>
                                    <select
                                      aria-label={`Difficulty for ${slot.name}`}
                                      value={slot.difficulty}
                                      onChange={(e) =>
                                        void networkClient.updateSlot({
                                          targetSlot: slotId,
                                          difficulty: e.target.value as DifficultyId,
                                        })
                                      }
                                      className="sd-mono h-8 border px-1.5 text-[10.5px] font-semibold"
                                      style={{
                                        backgroundColor: 'var(--sd-bg)',
                                        borderColor: 'var(--sd-border)',
                                        color: 'var(--sd-text)',
                                      }}
                                    >
                                      {difficulties.map((d) => (
                                        <option key={d.id} value={d.id}>
                                          {d.label}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      aria-label={`Remove AI ${slot.name}`}
                                      onClick={() =>
                                        void networkClient.updateSlot({
                                          targetSlot: slotId,
                                          slotType: 'open',
                                        })
                                      }
                                      className="flex h-8 w-8 items-center justify-center border"
                                      style={{
                                        backgroundColor: 'var(--sd-bg)',
                                        borderColor: 'var(--sd-border)',
                                        color: 'var(--sd-text-muted)',
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {(isMine || (slot.type === 'ai' && isHost)) && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {FACTION_PALETTE.map((c) => {
                                  const selected =
                                    slot.colorHex.toUpperCase() === c.hex.toUpperCase();
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      aria-label={`Color ${c.name}`}
                                      onClick={() =>
                                        void networkClient.updateSlot({
                                          targetSlot: slotId,
                                          colorHex: c.hex,
                                        })
                                      }
                                      className="h-6 w-6 sm:h-5 sm:w-5"
                                      style={{
                                        backgroundColor: c.hex,
                                        border: selected
                                          ? '2px solid var(--sd-text)'
                                          : '1px solid rgba(255,255,255,0.2)',
                                      }}
                                      title={c.name}
                                    />
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Staging Actions: Ready / Deploy / Leave / Close */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {isHost ? (
                        <>
                          <button
                            type="button"
                            data-testid="launch-mp-btn"
                            disabled={!canHostLaunch}
                            onClick={() => void networkClient.launchMatch()}
                            className="sd-chamfer-sm sd-display flex min-h-[46px] flex-1 items-center justify-center gap-2 px-5 text-xl font-bold transition-transform hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                            style={{
                              backgroundColor: 'var(--sd-accent)',
                              color: 'var(--sd-accent-text)',
                            }}
                          >
                            <Play className="h-4 w-4 fill-current" />
                            Deploy Match
                          </button>
                          <button
                            type="button"
                            data-testid="close-room-btn"
                            onClick={() => void networkClient.closeRoom()}
                            className="sd-chamfer-sm sd-mono flex min-h-[46px] items-center gap-1.5 border px-4 text-xs font-bold uppercase"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-danger)',
                              color: 'var(--sd-danger)',
                            }}
                          >
                            <X className="h-4 w-4" />
                            Close
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid="toggle-ready-btn"
                            onClick={() =>
                              void networkClient.updateSlot({
                                ready: !myRoomSlot?.ready,
                              })
                            }
                            className="sd-chamfer-sm sd-display flex min-h-[46px] flex-1 items-center justify-center gap-2 px-5 text-xl font-bold"
                            style={{
                              backgroundColor: myRoomSlot?.ready
                                ? 'var(--sd-success)'
                                : 'var(--sd-accent)',
                              color: '#0B0F17',
                            }}
                          >
                            <Check className="h-4 w-4" />
                            {myRoomSlot?.ready ? 'Ready' : 'Mark Ready'}
                          </button>
                          <button
                            type="button"
                            data-testid="leave-room-btn"
                            onClick={() => void networkClient.leaveRoom()}
                            className="sd-chamfer-sm sd-mono flex min-h-[46px] items-center gap-1.5 border px-4 text-xs font-bold uppercase"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border-strong)',
                              color: 'var(--sd-text)',
                            }}
                          >
                            <LogOut className="h-4 w-4" />
                            Leave
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </TacticalFrame>
            )}
          </div>

          {/* Right: Live 4-Island Archipelago Preview */}
          <div className="flex flex-col lg:col-span-6">
            <div
              className="sd-chamfer flex min-h-[260px] flex-1 flex-col overflow-hidden border sm:min-h-[400px] lg:min-h-[580px]"
              style={{ borderColor: 'var(--sd-border)' }}
            >
              <ArchipelagoPreview
                mapId={effectiveMapId}
                worldSeed={effectiveSeed}
                themeId={config.themeId}
                mode={effectiveMode}
                roster={effectiveRoster}
                className="flex-1 p-3"
              />
              <div
                className="sd-mono flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text-muted)',
                }}
              >
                <span className="font-semibold" style={{ color: 'var(--sd-text)' }}>
                  {activeMap.name} · {archetypeSummary}
                </span>
                <span>
                  {previewWorld.totalSubSectors} Sub-Sectors · {previewWorld.totalBuildings} Buildings
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
