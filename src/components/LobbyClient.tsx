'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  Bot,
  Crosshair,
  Dices,
  Globe,
  MapPin,
  Palette,
  Play,
  Plus,
  Swords,
  Trash2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { FACTION_PALETTE } from '@/src/config/factions';
import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { resolveTheme } from '@/src/config/theme';
import { WORLD_PRESET_LIST } from '@/src/config/worldConfig';
import { soundEngine } from '@/src/engine/sound';
import { generateWorld } from '@/src/engine/worldGenerator';
import { sessionStore } from '@/src/store/sessionStore';
import { ArchipelagoPreview } from './ArchipelagoPreviewCanvas';
import { GraphicsModeSelector } from './GraphicsModeSelector';
import { TacticalFrame } from './TacticalFrame';

export function LobbyClient() {
  const router = useRouter();
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );

  const { config, bestScoreByMode } = session;
  const activeTheme = resolveTheme(config.themeId);
  const modes = Object.values(GAME_CONFIG.modes);
  const difficulties = Object.values(GAME_CONFIG.difficulties);
  const canAddSlot = config.roster.length < GAME_CONFIG.rosterRange.max;
  const canRemoveSlot = config.roster.length > GAME_CONFIG.rosterRange.min;
  const humanCount = config.roster.filter((s) => s.type === 'human').length;

  useEffect(() => {
    document.body.dataset.state = 'title';
    soundEngine.setMuted(config.muted);
  }, [config.muted]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        router.push('/play?autostart=1');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router]);

  const handleMode = (mode: GameModeId) => sessionStore.updateConfig({ mode });
  const handleMap = (mapId: string) => sessionStore.updateConfig({ mapId });
  const handleToggleMute = () => sessionStore.updateConfig({ muted: !config.muted });

  const activeMap =
    WORLD_PRESET_LIST.find((m) => m.id === config.mapId) ?? WORLD_PRESET_LIST[0];
  const previewWorld = useMemo(
    () => generateWorld(config.mapId, config.mode, config.worldSeed),
    [config.mapId, config.mode, config.worldSeed],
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
            <Link
              href="/play?autostart=1"
              data-start="true"
              className="sd-chamfer-sm sd-display flex min-h-[44px] items-center gap-2 px-6 text-xl font-bold transition-transform hover:opacity-95 whitespace-nowrap active:scale-[0.98] sm:min-h-[40px]"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              <Play className="h-4 w-4 fill-current" />
              Deploy
            </Link>
          </div>
        </header>

        {/* Main 2-column Staging Layout */}
        <div className="grid items-stretch gap-5 lg:grid-cols-12">
          {/* Left: Mode, Map Selector & Dynamic Roster Builder */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            {/* Mode Selector */}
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
                  const active = config.mode === m.id;
                  const ModeIcon = m.id === 'classic' ? Globe : Crosshair;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={m.summary}
                      onClick={() => handleMode(m.id)}
                      aria-pressed={active}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-2 border px-3.5 py-2.5 text-left transition-colors whitespace-nowrap"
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
                    #{config.worldSeed}
                  </span>
                  <button
                    type="button"
                    data-testid="reroll-seed-btn"
                    title="Generate a new random map seed"
                    onClick={() => sessionStore.rerollWorldSeed()}
                    className="sd-chamfer-sm sd-mono flex items-center gap-1.5 border px-2.5 py-1 text-[11px] font-bold transition-colors hover:opacity-85 whitespace-nowrap"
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
                  const active = config.mapId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-testid={`map-option-${m.id}`}
                      title={m.description}
                      onClick={() => handleMap(m.id)}
                      aria-pressed={active}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-2 border px-3 py-2 text-left transition-colors whitespace-nowrap"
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

            {/* Dynamic Roster Builder (2–4 Combatants) */}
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
                        {/* Type Toggle */}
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

                        {/* Editable callsign */}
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

                        {/* AI Difficulty */}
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

                        {/* Remove slot */}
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

                      {/* Color palette swatches */}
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
          </div>

          {/* Right: Live 4-Island Archipelago Preview */}
          <div className="flex flex-col lg:col-span-6">
            <div
              className="sd-chamfer flex min-h-[260px] flex-1 flex-col overflow-hidden border sm:min-h-[400px] lg:min-h-[580px]"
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
