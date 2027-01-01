'use client';

import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronUp,
  Clock,
  Dices,
  Flame,
  Globe,
  LogIn,
  LogOut,
  Monitor,
  Palette,
  Play,
  Plus,
  Swords,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { resolveApiUrl } from '@/backend/clientConfig';
import { authClient } from '@/lib/client/authClient';
import { MATCH_DURATION_LABELS, MATCH_DURATION_OPTIONS } from '@/src/config/economyConfig';
import { FACTION_PALETTE } from '@/src/config/factions';
import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { GRAPHICS_MODES, type GraphicsModeId } from '@/src/config/graphicsConfig';
import { WORLD_PRESET_LIST } from '@/src/config/worldConfig';
import { networkClient } from '@/src/engine/NetworkClient';
import { generateWorld } from '@/src/engine/worldGenerator';
import { sessionStore } from '@/src/store/sessionStore';
import { ArchipelagoPreview } from './ArchipelagoPreviewCanvas';
import { TacticalFrame } from './TacticalFrame';

export function MainMenuClient() {
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  const auth = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    authClient.getServerSnapshot,
  );
  const net = useSyncExternalStore(
    networkClient.subscribe,
    networkClient.getSnapshot,
    networkClient.getServerSnapshot,
  );

  const [mounted, setMounted] = useState(false);
  const [campaignChoice, setCampaignChoice] = useState<'sector_drop' | 'hell_command'>('sector_drop');
  const [skirmishOpen, setSkirmishOpen] = useState(false);
  const [serverHealthy, setServerHealthy] = useState<boolean | null>(null);
  const [openRoomsCount, setOpenRoomsCount] = useState<number>(0);

  const effectiveSession = mounted ? session : sessionStore.getServerSnapshot();
  const effectiveAuth = mounted ? auth : authClient.getServerSnapshot();
  const effectiveNet = mounted ? net : networkClient.getServerSnapshot();
  const { config } = effectiveSession;
  const activeMap =
    WORLD_PRESET_LIST.find((m) => m.id === config.mapId) ?? WORLD_PRESET_LIST[0];
  const previewWorld = generateWorld(config.mapId, config.mode, config.worldSeed);
  const primaryPlayerColor = mounted
    ? (config.roster.find((s) => s.type === 'human')?.colorHex ??
      GAME_CONFIG.defaults.playerColorHex)
    : GAME_CONFIG.defaults.playerColorHex;

  const pendingNotifications =
    effectiveAuth.pendingFriendRequests + effectiveAuth.pendingInvites;
  const modes = Object.values(GAME_CONFIG.modes);
  const difficulties = Object.values(GAME_CONFIG.difficulties);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setMounted(true);
    });
    document.body.dataset.state = 'lobby';
    sessionStore.hydrate();
    void authClient.refresh();

    const pollStatus = async () => {
      try {
        const [healthRes, presenceRes] = await Promise.all([
          fetch(resolveApiUrl('/api/health'), { cache: 'no-store' }).catch(() => null),
          fetch(resolveApiUrl('/api/presence'), { cache: 'no-store' }).catch(() => null),
        ]);
        if (cancelled) return;
        setServerHealthy(Boolean(healthRes && healthRes.ok));
        if (presenceRes && presenceRes.ok) {
          const pData = (await presenceRes.json().catch(() => null)) as {
            onlineCount?: number;
            openRoomsCount?: number;
          } | null;
          if (pData && typeof pData.openRoomsCount === 'number') {
            setOpenRoomsCount(pData.openRoomsCount);
          }
        }
      } catch {
        if (!cancelled) setServerHealthy(false);
      }
      if (!cancelled) {
        void networkClient.pingPresence(authClient.getSnapshot().user?.username);
      }
    };

    void pollStatus();
    const timer = setInterval(() => void pollStatus(), 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const deployHref =
    campaignChoice === 'hell_command' ? '/hell-command' : '/play?autostart=1';

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-6 lg:px-10 lg:py-8">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
        {/* Top Command Bar */}
        <header
          className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div className="flex items-center gap-3">
            <h1 className="sd-display text-3xl font-bold leading-none sm:text-5xl">
              SECTOR DROP
            </h1>
            <span
              className="sd-mono border px-2 py-0.5 text-[11px] font-bold uppercase whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border-strong)',
                color: 'var(--sd-accent)',
              }}
            >
              Archipelago Command
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Live Presence & Server Health */}
            <div
              className="sd-chamfer-sm sd-mono flex h-10 items-center gap-3 border px-3 text-xs tabular-nums whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text-muted)',
              }}
            >
              <span className="flex items-center gap-1.5" style={{ color: 'var(--sd-text)' }}>
                <Users className="h-3.5 w-3.5" style={{ color: 'var(--sd-accent)' }} />
                {effectiveNet.onlineCount} Online
              </span>
              <span aria-hidden="true">·</span>
              <span className="flex items-center gap-1.5">
                <Activity
                  className="h-3.5 w-3.5"
                  style={{
                    color:
                      serverHealthy === true
                        ? 'var(--sd-success)'
                        : serverHealthy === false
                          ? 'var(--sd-danger)'
                          : 'var(--sd-text-muted)',
                  }}
                />
                {serverHealthy === true
                  ? 'Server Online'
                  : serverHealthy === false
                    ? 'Server Offline'
                    : 'Checking'}
              </span>
            </div>

            {effectiveAuth.user ? (
              <div className="flex items-center gap-1.5">
                <Link
                  href="/profile"
                  data-testid="nav-commander-profile"
                  className="sd-chamfer-sm sd-mono flex h-10 items-center gap-2 border px-3 text-xs font-bold whitespace-nowrap shrink-0 hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--sd-surface-alt)',
                    borderColor: 'var(--sd-accent-border)',
                    color: 'var(--sd-text)',
                  }}
                >
                  <User className="h-3.5 w-3.5" style={{ color: 'var(--sd-accent)' }} />
                  <span>{effectiveAuth.user.username}</span>
                  {pendingNotifications > 0 && (
                    <span
                      className="px-1.5 py-0.5 text-[10px] font-bold"
                      style={{
                        backgroundColor: 'var(--sd-accent)',
                        color: 'var(--sd-accent-text)',
                      }}
                    >
                      {pendingNotifications}
                    </span>
                  )}
                </Link>
                <button
                  type="button"
                  aria-label="Log out"
                  title="Log out"
                  onClick={() => void authClient.logout()}
                  className="sd-chamfer-sm flex h-10 w-10 shrink-0 items-center justify-center border hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text-muted)',
                  }}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <Link
                href="/auth"
                data-testid="nav-login-btn"
                className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-3.5 text-xs font-bold uppercase whitespace-nowrap shrink-0 hover:opacity-90"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-accent-border)',
                  color: 'var(--sd-accent)',
                }}
              >
                <LogIn className="h-3.5 w-3.5" />
                Login / Register
              </Link>
            )}
          </div>
        </header>

        {/* Main 2-Column Command Deck */}
        <div className="grid items-stretch gap-6 lg:grid-cols-12">
          {/* Left: Game Menu Actions & Solo Deployment */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            {/* Solo / Campaign Panel */}
            <TacticalFrame className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="sd-display text-2xl font-bold leading-none">
                  Solo &amp; Campaign
                </h2>
                <span
                  className="sd-mono text-xs tabular-nums"
                  style={{ color: 'var(--sd-text-muted)' }}
                >
                  Guest Play Ready
                </span>
              </div>

              {/* Theater Mode Picker: Sector Drop vs Hell Command */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="select-mode-sector-drop"
                  onClick={() => setCampaignChoice('sector_drop')}
                  className="sd-chamfer-sm flex flex-col gap-1 border p-3 text-left transition-colors"
                  style={{
                    backgroundColor:
                      campaignChoice === 'sector_drop' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                    borderColor:
                      campaignChoice === 'sector_drop' ? 'var(--sd-accent)' : 'var(--sd-border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Swords
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--sd-accent)' }}
                    />
                    <span className="sd-display text-xl font-bold leading-none">
                      SECTOR DROP
                    </span>
                  </div>
                  <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    Archipelago conquest, borders &amp; combined arms.
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="select-mode-hell-command"
                  onClick={() => setCampaignChoice('hell_command')}
                  className="sd-chamfer-sm flex flex-col gap-1 border p-3 text-left transition-colors"
                  style={{
                    backgroundColor:
                      campaignChoice === 'hell_command'
                        ? 'rgba(244, 63, 94, 0.14)'
                        : 'var(--sd-bg)',
                    borderColor:
                      campaignChoice === 'hell_command' ? '#F43F5E' : 'var(--sd-border)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <Flame className="h-4 w-4 shrink-0" style={{ color: '#F43F5E' }} />
                    <span className="sd-display text-xl font-bold leading-none">
                      HELL COMMAND
                    </span>
                  </div>
                  <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    Orbital stratagems, AI squad requests &amp; exfil.
                  </span>
                </button>
              </div>

              {/* Match Timer + Graphics Quick Toggle */}
              <div className="grid gap-3 sm:grid-cols-2">
                {campaignChoice === 'sector_drop' && (
                  <div className="flex flex-col gap-1.5">
                    <span
                      className="sd-mono flex items-center gap-1.5 text-[11px] uppercase"
                      style={{ color: 'var(--sd-text-muted)' }}
                    >
                      <Clock className="h-3 w-3" />
                      Match Timer
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {MATCH_DURATION_OPTIONS.map((sec) => {
                        const active = config.matchDurationSec === sec;
                        return (
                          <button
                            key={sec}
                            type="button"
                            onClick={() => sessionStore.updateConfig({ matchDurationSec: sec })}
                            className="sd-chamfer-sm sd-mono h-9 border text-xs font-bold tabular-nums whitespace-nowrap shrink-0"
                            style={{
                              backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                              borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                              color: active ? 'var(--sd-accent)' : 'var(--sd-text)',
                            }}
                          >
                            {MATCH_DURATION_LABELS[sec]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div
                  className={`flex flex-col gap-1.5 ${campaignChoice === 'hell_command' ? 'sm:col-span-2' : ''}`}
                >
                  <span
                    className="sd-mono flex items-center gap-1.5 text-[11px] uppercase"
                    style={{ color: 'var(--sd-text-muted)' }}
                  >
                    <Monitor className="h-3 w-3" />
                    Graphics Tier
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(Object.keys(GRAPHICS_MODES) as GraphicsModeId[]).map((gId) => {
                      const g = GRAPHICS_MODES[gId];
                      const active = config.graphics.mode === gId;
                      return (
                        <button
                          key={gId}
                          type="button"
                          onClick={() =>
                            sessionStore.updateConfig({
                              graphics: { ...config.graphics, mode: gId },
                            })
                          }
                          className="sd-chamfer-sm sd-mono h-9 border px-2 text-[11px] font-bold uppercase whitespace-nowrap shrink-0"
                          style={{
                            backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                            borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                            color: active ? 'var(--sd-accent)' : 'var(--sd-text)',
                          }}
                        >
                          {g.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Primary Deploy CTA + Skirmish Setup Toggle */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Link
                  href={deployHref}
                  data-testid="deploy-solo-btn"
                  className="sd-chamfer-sm sd-display flex min-h-[50px] flex-1 items-center justify-center gap-2 px-6 text-2xl font-bold transition-transform hover:opacity-95 whitespace-nowrap shrink-0 active:scale-[0.98]"
                  style={{
                    backgroundColor:
                      campaignChoice === 'hell_command' ? '#F43F5E' : 'var(--sd-accent)',
                    color:
                      campaignChoice === 'hell_command' ? '#FFF1F2' : 'var(--sd-accent-text)',
                  }}
                >
                  <Play className="h-5 w-5 fill-current" />
                  {campaignChoice === 'hell_command' ? 'Launch Hell Command' : 'Deploy Solo'}
                </Link>

                {campaignChoice === 'sector_drop' && (
                  <button
                    type="button"
                    data-testid="toggle-skirmish-setup"
                    onClick={() => setSkirmishOpen((v) => !v)}
                    className="sd-chamfer-sm sd-mono flex min-h-[50px] items-center gap-1.5 border px-4 text-xs font-bold uppercase whitespace-nowrap shrink-0 hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border-strong)',
                      color: 'var(--sd-text)',
                    }}
                  >
                    <span>Skirmish Setup</span>
                    {skirmishOpen ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                )}
              </div>

              {/* Collapsible Solo Skirmish Setup */}
              {campaignChoice === 'sector_drop' && skirmishOpen && (
                <div
                  className="flex flex-col gap-3 border-t pt-3"
                  style={{ borderColor: 'var(--sd-border)' }}
                >
                  {/* Sub-Mode + Seed */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      {modes.map((m) => {
                        const active = config.mode === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => sessionStore.updateConfig({ mode: m.id as GameModeId })}
                            className="sd-chamfer-sm sd-mono h-9 border px-3 text-xs font-bold uppercase whitespace-nowrap shrink-0"
                            style={{
                              backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                              borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                              color: active ? 'var(--sd-accent)' : 'var(--sd-text)',
                            }}
                          >
                            {m.label}
                          </button>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => sessionStore.rerollWorldSeed()}
                      className="sd-chamfer-sm sd-mono flex h-9 items-center gap-1.5 border px-3 text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-border)',
                        color: 'var(--sd-accent)',
                      }}
                    >
                      <Dices className="h-3.5 w-3.5" />
                      Seed #{config.worldSeed}
                    </button>
                  </div>

                  {/* Theatre Preset */}
                  <div className="grid grid-cols-3 gap-1.5">
                    {WORLD_PRESET_LIST.map((preset) => {
                      const active = config.mapId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => sessionStore.updateConfig({ mapId: preset.id })}
                          className="sd-chamfer-sm h-9 truncate border px-2 text-xs font-semibold"
                          style={{
                            backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                            borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                            color: active ? 'var(--sd-text)' : 'var(--sd-text-muted)',
                          }}
                        >
                          {preset.name}
                        </button>
                      );
                    })}
                  </div>

                  {/* Combatant Roster */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span
                        className="sd-mono text-[11px] uppercase"
                        style={{ color: 'var(--sd-text-muted)' }}
                      >
                        Combatant Roster ({config.roster.length}/{GAME_CONFIG.rosterRange.max})
                      </span>
                      {config.roster.length < GAME_CONFIG.rosterRange.max && (
                        <button
                          type="button"
                          onClick={() => sessionStore.addRosterSlot()}
                          className="sd-mono flex items-center gap-1 text-xs font-bold uppercase"
                          style={{ color: 'var(--sd-accent)' }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add AI
                        </button>
                      )}
                    </div>
                    {config.roster.map((slot) => (
                      <div
                        key={slot.id}
                        className="sd-chamfer-sm flex items-center justify-between gap-2 border px-2.5 py-1.5"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                        }}
                      >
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
                          <span className="sd-mono truncate text-xs font-bold">{slot.name}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Color for ${slot.name}`}
                            value={slot.colorHex}
                            onChange={(e) =>
                              sessionStore.updateRosterSlot(slot.id, { colorHex: e.target.value })
                            }
                            className="sd-mono h-7 border px-1 text-[11px]"
                            style={{
                              backgroundColor: 'var(--sd-surface)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text)',
                            }}
                          >
                            {FACTION_PALETTE.map((c) => (
                              <option key={c.id} value={c.hex}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          {slot.type === 'ai' && (
                            <select
                              aria-label={`Difficulty for ${slot.name}`}
                              value={slot.difficulty}
                              onChange={(e) =>
                                sessionStore.updateRosterSlot(slot.id, {
                                  difficulty: e.target.value as DifficultyId,
                                })
                              }
                              className="sd-mono h-7 border px-1 text-[11px]"
                              style={{
                                backgroundColor: 'var(--sd-surface)',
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
                          )}
                          {config.roster.length > GAME_CONFIG.rosterRange.min && slot.type === 'ai' && (
                            <button
                              type="button"
                              aria-label={`Remove ${slot.name}`}
                              onClick={() => sessionStore.removeRosterSlot(slot.id)}
                              className="flex h-7 w-7 items-center justify-center border"
                              style={{
                                borderColor: 'var(--sd-border)',
                                color: 'var(--sd-text-muted)',
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </TacticalFrame>

            {/* Primary Menu Navigation Destinations */}
            <div className="grid gap-3 sm:grid-cols-3">
              <Link
                href="/multiplayer"
                data-testid="nav-multiplayer-hub"
                className="sd-chamfer flex flex-col justify-between gap-2 border p-4 transition-colors hover:opacity-95"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <Globe className="h-5 w-5" style={{ color: 'var(--sd-accent)' }} />
                  <span
                    className="sd-mono text-xs font-bold tabular-nums"
                    style={{ color: 'var(--sd-accent)' }}
                  >
                    {openRoomsCount} Open
                  </span>
                </div>
                <div>
                  <div className="sd-display text-2xl font-bold leading-none">MULTIPLAYER</div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    Host rooms, join codes &amp; battle rivals live.
                  </p>
                </div>
              </Link>

              <Link
                href="/profile"
                data-testid="nav-profile-friends"
                className="sd-chamfer flex flex-col justify-between gap-2 border p-4 transition-colors hover:opacity-95"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <Users className="h-5 w-5" style={{ color: 'var(--sd-success)' }} />
                  {pendingNotifications > 0 && (
                    <span
                      className="sd-mono px-1.5 py-0.5 text-[10px] font-bold tabular-nums"
                      style={{
                        backgroundColor: 'var(--sd-accent)',
                        color: 'var(--sd-accent-text)',
                      }}
                    >
                      {pendingNotifications} New
                    </span>
                  )}
                </div>
                <div>
                  <div className="sd-display text-2xl font-bold leading-none">
                    PROFILE &amp; FRIENDS
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    Match history, friend roster &amp; room invites.
                  </p>
                </div>
              </Link>

              <Link
                href="/customize"
                data-testid="nav-customize"
                className="sd-chamfer flex flex-col justify-between gap-2 border p-4 transition-colors hover:opacity-95"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border-strong)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <Palette className="h-5 w-5" style={{ color: 'var(--sd-warning)' }} />
                  <span
                    className="h-3.5 w-3.5 border"
                    style={{
                      backgroundColor: primaryPlayerColor,
                      borderColor: 'rgba(255,255,255,0.25)',
                    }}
                  />
                </div>
                <div>
                  <div className="sd-display text-2xl font-bold leading-none">CUSTOMIZE</div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    Colors, callsigns, themes &amp; 3D voxel mode.
                  </p>
                </div>
              </Link>
            </div>
          </div>

          {/* Right: Live 4-Island Archipelago Preview */}
          <div className="flex flex-col lg:col-span-6">
            <div
              className="sd-chamfer flex min-h-[280px] flex-1 flex-col overflow-hidden border sm:min-h-[420px] lg:min-h-[540px]"
              style={{ borderColor: 'var(--sd-border)' }}
            >
              <ArchipelagoPreview
                mapId={config.mapId}
                worldSeed={config.worldSeed}
                themeId={config.themeId}
                mode={config.mode}
                roster={config.roster}
                className="flex-1 p-3"
              />
              <div
                className="sd-mono flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[11px] tabular-nums"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text-muted)',
                }}
              >
                <span className="font-semibold" style={{ color: 'var(--sd-text)' }}>
                  {activeMap.name} · Seed #{config.worldSeed}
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
