export type GameModeRegistryId = 'sector-drop' | 'hell-command';
export type GameModeKind = 'standard' | 'event';
export type GameModeIconName = 'globe' | 'flame' | 'crosshair' | 'skull';

export interface IGameModeEntry {
  id: GameModeRegistryId;
  name: string;
  shortLabel: string;
  kind: GameModeKind;
  route: string;
  accentHex: string;
  iconName: GameModeIconName;
  tagline: string;
  available: boolean;
}

/**
 * Config-driven Modes & Events Registry.
 * Add new event modes here — the Lobby switcher renders them automatically without UI edits.
 */
export const GAME_MODES: Record<GameModeRegistryId, IGameModeEntry> = {
  'sector-drop': {
    id: 'sector-drop',
    name: 'Sector Drop',
    shortLabel: 'Sector Drop',
    kind: 'standard',
    route: '/',
    accentHex: '#FACC15',
    iconName: 'globe',
    tagline: '2048×2048 combined-arms border capture',
    available: true,
  },
  'hell-command': {
    id: 'hell-command',
    name: 'Hell Command',
    shortLabel: 'Hell Command',
    kind: 'event',
    route: '/hell-command',
    accentHex: '#F43F5E',
    iconName: 'flame',
    tagline: 'Orbital ship command · Approve 4-unit AI squad requests',
    available: true,
  },
};

export const GAME_MODE_LIST: IGameModeEntry[] = Object.values(GAME_MODES);

export function getGameMode(id: GameModeRegistryId): IGameModeEntry {
  return GAME_MODES[id];
}
