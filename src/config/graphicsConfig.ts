export type GraphicsModeId = 'normal_canvas' | 'pixel_2d' | 'voxel_3d';

export interface IGraphicsModeDefinition {
  id: GraphicsModeId;
  label: string;
  shortLabel: string;
  description: string;
  available: boolean;
  badge?: string;
}

export interface GraphicsPreferences {
  mode: GraphicsModeId;
  jetsOverride: GraphicsModeId | null;
  buildingsOverride: GraphicsModeId | null;
}

export const DEFAULT_GRAPHICS_MODE: GraphicsModeId = 'pixel_2d';

export const DEFAULT_GRAPHICS_PREFERENCES: GraphicsPreferences = {
  mode: DEFAULT_GRAPHICS_MODE,
  jetsOverride: null,
  buildingsOverride: null,
};

export const GRAPHICS_MODES: Record<GraphicsModeId, IGraphicsModeDefinition> = {
  pixel_2d: {
    id: 'pixel_2d',
    label: '2D Pixel Art',
    shortLabel: 'Pixel',
    description: 'Raw unmodified top-down voxel forest & water tiles with crisp nearest-neighbor zoom.',
    available: true,
    badge: 'DEFAULT',
  },
  normal_canvas: {
    id: 'normal_canvas',
    label: 'Normal Canvas',
    shortLabel: 'Canvas',
    description: 'Crisp blocky tactical terrain with sharp mountain blocks and clean coastlines.',
    available: true,
  },
  voxel_3d: {
    id: 'voxel_3d',
    label: '3D Voxel',
    shortLabel: 'Voxel',
    description: 'Real-time 2.5D isometric WebGL voxel world with interactive camera rotation.',
    available: true,
    badge: '3D ISO',
  },
};

export const GRAPHICS_MODE_LIST: IGraphicsModeDefinition[] = Object.values(GRAPHICS_MODES);

export function resolveAvailableGraphicsMode(modeId: string | null | undefined): GraphicsModeId {
  if (modeId && modeId in GRAPHICS_MODES) {
    const def = GRAPHICS_MODES[modeId as GraphicsModeId];
    if (def.available) return def.id;
  }
  return DEFAULT_GRAPHICS_MODE;
}

export function sanitizeGraphicsPreferences(
  raw: Partial<GraphicsPreferences> | undefined,
): GraphicsPreferences {
  const mode = resolveAvailableGraphicsMode(raw?.mode);
  const jetsOverride =
    raw?.jetsOverride && raw.jetsOverride in GRAPHICS_MODES && GRAPHICS_MODES[raw.jetsOverride].available
      ? raw.jetsOverride
      : null;
  const buildingsOverride =
    raw?.buildingsOverride &&
    raw.buildingsOverride in GRAPHICS_MODES &&
    GRAPHICS_MODES[raw.buildingsOverride].available
      ? raw.buildingsOverride
      : null;
  return { mode, jetsOverride, buildingsOverride };
}

export function getEffectiveJetGraphicsMode(prefs: GraphicsPreferences): GraphicsModeId {
  return resolveAvailableGraphicsMode(prefs.jetsOverride ?? prefs.mode);
}

export function getEffectiveBuildingGraphicsMode(prefs: GraphicsPreferences): GraphicsModeId {
  return resolveAvailableGraphicsMode(prefs.buildingsOverride ?? prefs.mode);
}

export const SPRITE_CONFIG = {
  /** Base public path for aircraft sprite packs */
  aircraftBasePath: '/sprites/aircraft',
  /** Base public path for building sprite packs (optional future packs) */
  buildingBasePath: '/sprites/buildings',
  /**
   * World-space size at scale 1.0 when rendering a padded 256px aircraft sprite frame.
   * Sized generously (~144 world units) because each 256x256 frame contains transparent padding
   * for missile salvos and crash animations.
   */
  aircraftBaseDrawSizePx: 144,
  /** Minimum rendered frame size in screen pixels so jets stay readable even in full world overview */
  minAircraftScreenSizePx: 64,
  /** Fraction of rendered frame size used to position micro fuel bar / ammo pips around visible jet body */
  aircraftHudOffsetFactor: 0.24,
  /** Green-mask chroma detection thresholds for gradual luminance-preserving team recoloring */
  maskGreenMin: 60,
  maskDominanceRatio: 1.35,
  maskAlphaDivisor: 180,
  /** Transition durations for parked_open launch/landing states (seconds) */
  launchDurationSec: 0.65,
  landingDurationSec: 0.55,
  /** Fallback crash duration if metadata sheet is absent (seconds) */
  defaultCrashDurationSec: 2.2,
  /** Distance multiplier beyond attackRangePx where jets kick into fly_boost */
  boostDistanceMultiplier: 1.15,
} as const;

/**
 * Shared single-source-of-truth world draw size for an aircraft sprite frame at a given camera zoom.
 */
export function computeAircraftSpriteDrawSize(renderScale: number, zoom: number): number {
  const safeZoom = Math.max(0.15, zoom);
  const worldSize = SPRITE_CONFIG.aircraftBaseDrawSizePx * renderScale;
  const minWorldForScreen = (SPRITE_CONFIG.minAircraftScreenSizePx * renderScale) / safeZoom;
  return Math.max(worldSize, minWorldForScreen);
}
