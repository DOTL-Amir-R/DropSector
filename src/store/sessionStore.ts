import {
  BOT_CALLSIGNS,
  FACTION_PALETTE,
  normalizeHex,
} from '@/src/config/factions';
import {
  GAME_CONFIG,
  type DifficultyId,
  type GameModeId,
} from '@/src/config/gameConfig';
import {
  DEFAULT_GRAPHICS_PREFERENCES,
  sanitizeGraphicsPreferences,
  type GraphicsPreferences,
} from '@/src/config/graphicsConfig';
import { resolveTheme } from '@/src/config/theme';
import { resolveWorldPreset } from '@/src/config/worldConfig';
import type { MatchSummary, RosterSlot } from '@/src/engine/types';

import { sanitizeMatchDurationSec, type MatchDurationSec } from '@/src/config/economyConfig';

export interface PlayerSessionConfig {
  mode: GameModeId;
  mapId: string;
  worldSeed: number;
  matchDurationSec: MatchDurationSec;
  themeId: string;
  graphics: GraphicsPreferences;
  muted: boolean;
  roster: RosterSlot[];
}

export interface SessionState {
  config: PlayerSessionConfig;
  lastSummary: MatchSummary | null;
  bestScoreByMode: Record<GameModeId, number>;
  hydrated: boolean;
}

const STORAGE_KEY = 'sector_drop_session_v3';

export function generateMatchSeed(): number {
  return Math.floor(100000 + Math.random() * 899999);
}

export function buildDefaultRoster(): RosterSlot[] {
  return [
    {
      id: 'slot-1',
      type: 'human',
      name: GAME_CONFIG.defaults.playerCallsign,
      colorHex: FACTION_PALETTE[0].hex,
      difficulty: 'medium',
    },
    {
      id: 'slot-2',
      type: 'ai',
      name: BOT_CALLSIGNS[0],
      colorHex: FACTION_PALETTE[1].hex,
      difficulty: 'medium',
    },
    {
      id: 'slot-3',
      type: 'ai',
      name: BOT_CALLSIGNS[1],
      colorHex: FACTION_PALETTE[2].hex,
      difficulty: 'medium',
    },
  ];
}

const DEFAULT_CONFIG: PlayerSessionConfig = {
  mode: GAME_CONFIG.defaults.mode,
  mapId: GAME_CONFIG.defaults.mapId,
  worldSeed: GAME_CONFIG.defaults.worldSeed,
  matchDurationSec: 300,
  themeId: GAME_CONFIG.defaults.themeId,
  graphics: DEFAULT_GRAPHICS_PREFERENCES,
  muted: false,
  roster: buildDefaultRoster(),
};

const SERVER_SNAPSHOT: SessionState = {
  config: DEFAULT_CONFIG,
  lastSummary: null,
  bestScoreByMode: { classic: 0, tactical: 0 },
  hydrated: false,
};

/**
 * Picks the first preset palette hex not currently used by any other slot.
 */
export function findNextAvailableColor(usedHexes: string[]): string {
  const usedSet = new Set(usedHexes.map((h) => normalizeHex(h)));
  const found = FACTION_PALETTE.find((c) => !usedSet.has(normalizeHex(c.hex)));
  return found ? found.hex : FACTION_PALETTE[0].hex;
}

function sanitizeRoster(raw: unknown): RosterSlot[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return buildDefaultRoster();
  }
  const min = GAME_CONFIG.rosterRange.min;
  const max = GAME_CONFIG.rosterRange.max;
  const usedColors: string[] = [];
  const cleaned: RosterSlot[] = [];

  for (let i = 0; i < Math.min(max, raw.length); i++) {
    const item = raw[i] as Partial<RosterSlot> | undefined;
    const type: RosterSlot['type'] = item?.type === 'human' || item?.type === 'ai' ? item.type : i === 0 ? 'human' : 'ai';
    const difficulty: DifficultyId =
      item?.difficulty === 'easy' || item?.difficulty === 'medium' || item?.difficulty === 'hard'
        ? item.difficulty
        : 'medium';
    const nameRaw = String(item?.name ?? '').trim().slice(0, 14).toUpperCase();
    const fallbackName = type === 'human' ? `PLAYER-${i + 1}` : BOT_CALLSIGNS[Math.min(i, BOT_CALLSIGNS.length - 1)] ?? `BOT-${i + 1}`;
    const candidateHex = normalizeHex(item?.colorHex ?? '', findNextAvailableColor(usedColors));
    const finalHex = usedColors.includes(candidateHex)
      ? findNextAvailableColor(usedColors)
      : candidateHex;
    usedColors.push(finalHex);

    cleaned.push({
      id: typeof item?.id === 'string' && item.id.length > 0 ? item.id : `slot-${i + 1}`,
      type,
      name: nameRaw.length > 0 ? nameRaw : fallbackName,
      colorHex: finalHex,
      difficulty,
    });
  }

  // Ensure at least 1 human exists so the player can always play
  if (!cleaned.some((s) => s.type === 'human')) {
    cleaned[0].type = 'human';
  }

  while (cleaned.length < min) {
    const color = findNextAvailableColor(usedColors);
    usedColors.push(color);
    cleaned.push({
      id: `slot-${cleaned.length + 1}`,
      type: 'ai',
      name: BOT_CALLSIGNS[cleaned.length % BOT_CALLSIGNS.length],
      colorHex: color,
      difficulty: 'medium',
    });
  }

  return cleaned;
}

function sanitizeConfig(raw: Partial<PlayerSessionConfig> | undefined): PlayerSessionConfig {
  const mode: GameModeId =
    raw?.mode === 'classic' || raw?.mode === 'tactical' ? raw.mode : DEFAULT_CONFIG.mode;
  const mapId = resolveWorldPreset(raw?.mapId ?? DEFAULT_CONFIG.mapId).id;
  const themeId = resolveTheme(raw?.themeId ?? DEFAULT_CONFIG.themeId).id;
  const rawSeed = Number(raw?.worldSeed);
  const worldSeed =
    Number.isFinite(rawSeed) && rawSeed > 0 ? Math.floor(rawSeed) : DEFAULT_CONFIG.worldSeed;
  const graphics = sanitizeGraphicsPreferences(raw?.graphics);
  const roster = sanitizeRoster(raw?.roster);
  const matchDurationSec = sanitizeMatchDurationSec(raw?.matchDurationSec);

  return {
    mode,
    mapId,
    worldSeed,
    matchDurationSec,
    themeId,
    graphics,
    muted: Boolean(raw?.muted),
    roster,
  };
}

class SessionStore {
  private state: SessionState = SERVER_SNAPSHOT;
  private listeners = new Set<() => void>();
  private loadedFromStorage = false;

  private loadIfNeeded() {
    if (this.loadedFromStorage || typeof window === 'undefined') return;
    this.loadedFromStorage = true;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SessionState>;
        this.state = {
          config: sanitizeConfig(parsed.config),
          lastSummary: parsed.lastSummary ?? null,
          bestScoreByMode: {
            classic: Number(parsed.bestScoreByMode?.classic ?? 0) || 0,
            tactical: Number(parsed.bestScoreByMode?.tactical ?? 0) || 0,
          },
          hydrated: true,
        };
      } else {
        this.state = { ...this.state, hydrated: true };
      }
    } catch {
      this.state = { ...this.state, hydrated: true };
    }
  }

  private persist() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          config: this.state.config,
          lastSummary: this.state.lastSummary,
          bestScoreByMode: this.state.bestScoreByMode,
        }),
      );
    } catch {
      // Ignore quota / privacy mode errors
    }
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.loadIfNeeded();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): SessionState => {
    this.loadIfNeeded();
    return this.state;
  };

  getServerSnapshot = (): SessionState => SERVER_SNAPSHOT;

  hydrate() {
    const before = this.state.hydrated;
    this.loadIfNeeded();
    if (!before && this.state.hydrated) {
      this.emit();
    }
  }

  updateConfig(patch: Partial<PlayerSessionConfig>) {
    this.loadIfNeeded();
    const nextConfig = sanitizeConfig({ ...this.state.config, ...patch });
    this.state = { ...this.state, config: nextConfig, hydrated: true };
    this.persist();
    this.emit();
  }

  rerollWorldSeed() {
    this.loadIfNeeded();
    let nextSeed = generateMatchSeed();
    if (nextSeed === this.state.config.worldSeed) {
      nextSeed = nextSeed + 1;
    }
    this.updateConfig({ worldSeed: nextSeed });
  }

  updateRosterSlot(slotId: string, patch: Partial<RosterSlot>) {
    this.loadIfNeeded();
    const roster = [...this.state.config.roster];
    const idx = roster.findIndex((s) => s.id === slotId);
    if (idx === -1) return;

    const current = roster[idx];
    const next: RosterSlot = { ...current, ...patch };

    // Prevent switching the only human slot to AI
    if (
      patch.type === 'ai' &&
      current.type === 'human' &&
      roster.filter((s) => s.type === 'human').length <= 1
    ) {
      return;
    }

    // Automatic duplicate-color prevention (swap with occupant if user clicks a taken color)
    if (patch.colorHex) {
      const normalized = normalizeHex(patch.colorHex);
      const occupantIdx = roster.findIndex(
        (s, i) => i !== idx && normalizeHex(s.colorHex) === normalized,
      );
      if (occupantIdx !== -1) {
        roster[occupantIdx] = { ...roster[occupantIdx], colorHex: current.colorHex };
      }
      next.colorHex = normalized;
    }

    if (typeof patch.name === 'string') {
      next.name = patch.name.slice(0, 14).toUpperCase();
    }

    roster[idx] = next;
    this.updateConfig({ roster });
  }

  addRosterSlot() {
    this.loadIfNeeded();
    const current = this.state.config.roster;
    if (current.length >= GAME_CONFIG.rosterRange.max) return;
    const usedColors = current.map((s) => s.colorHex);
    const usedNames = new Set(current.map((s) => s.name.toUpperCase()));
    const nextIdx = current.length;
    const availableCallsign =
      BOT_CALLSIGNS.find((name) => !usedNames.has(name.toUpperCase())) ??
      `IRON-${nextIdx + 1}`;
    const newSlot: RosterSlot = {
      id: `slot-${Date.now().toString(36)}-${nextIdx}`,
      type: 'ai',
      name: availableCallsign,
      colorHex: findNextAvailableColor(usedColors),
      difficulty: 'medium',
    };
    this.updateConfig({ roster: [...current, newSlot] });
  }

  removeRosterSlot(slotId: string) {
    this.loadIfNeeded();
    const current = this.state.config.roster;
    if (current.length <= GAME_CONFIG.rosterRange.min) return;
    const target = current.find((s) => s.id === slotId);
    if (!target) return;
    const remaining = current.filter((s) => s.id !== slotId);
    if (!remaining.some((s) => s.type === 'human')) {
      remaining[0] = { ...remaining[0], type: 'human' };
    }
    this.updateConfig({ roster: remaining });
  }

  saveMatchSummary(summary: MatchSummary) {
    this.loadIfNeeded();
    const currentBest = this.state.bestScoreByMode[summary.mode] ?? 0;
    const nextBest = Math.max(currentBest, summary.playerScore);
    this.state = {
      ...this.state,
      lastSummary: summary,
      bestScoreByMode: {
        ...this.state.bestScoreByMode,
        [summary.mode]: nextBest,
      },
      hydrated: true,
    };
    this.persist();
    this.emit();
  }

  getPrimaryPlayerColor(): string {
    this.loadIfNeeded();
    return (
      this.state.config.roster.find((s) => s.type === 'human')?.colorHex ??
      GAME_CONFIG.defaults.playerColorHex
    );
  }
}

export const sessionStore = new SessionStore();
