import { deriveFactionTokens, rgba } from './factions';

export interface IThemeConfig {
  id: string;
  name: string;
  description: string;
  isLight: boolean;
  ui: {
    bg: string;
    surface: string;
    surfaceAlt: string;
    border: string;
    borderStrong: string;
    text: string;
    textMuted: string;
    danger: string;
    success: string;
    warning: string;
    chamferPx: number;
  };
  canvas: {
    background: string;
    vignetteColor: string;
    gridMajor: string;
    gridMinor: string;
    chunkBorder: string;
    landFill: string;
    landInnerContour: string;
    landGlow: string;
    coastline: string;
    coastlineWidth: number;
    subSectorBorder: string;
    subSectorHoverStroke: string;
    subSectorSelectedStroke: string;
    /** Muted translucent faction fill opacity for fully captured sub-sectors (15%-20%) */
    subSectorFillAlpha: number;
    subSectorHatchAlpha: number;
    coordText: string;
    popupBackdrop: string;
    popupText: string;
    jammedColor: string;
  };
}

export const THEMES: Record<string, IThemeConfig> = {
  'war-table': {
    id: 'war-table',
    name: 'Dark Tactical',
    description: 'Deep space slate, crisp static chunk grid, and muted tactical fills.',
    isLight: false,
    ui: {
      bg: '#090D16',
      surface: '#0F172A',
      surfaceAlt: '#152038',
      border: 'rgba(148, 163, 184, 0.22)',
      borderStrong: 'rgba(226, 232, 240, 0.36)',
      text: '#F1F5F9',
      textMuted: '#94A3B8',
      danger: '#EF4444',
      success: '#22C55E',
      warning: '#F59E0B',
      chamferPx: 10,
    },
    canvas: {
      background: '#080C15',
      vignetteColor: 'rgba(2, 6, 23, 0.65)',
      gridMajor: 'rgba(148, 163, 184, 0.14)',
      gridMinor: 'rgba(148, 163, 184, 0.05)',
      chunkBorder: 'rgba(148, 163, 184, 0.28)',
      landFill: '#121A2A',
      landInnerContour: 'rgba(148, 163, 184, 0.11)',
      landGlow: 'rgba(148, 163, 184, 0.22)',
      coastline: '#CBD5E1',
      coastlineWidth: 2.6,
      subSectorBorder: 'rgba(148, 163, 184, 0.34)',
      subSectorHoverStroke: 'rgba(241, 245, 249, 0.72)',
      subSectorSelectedStroke: '#FACC15',
      subSectorFillAlpha: 0.18,
      subSectorHatchAlpha: 0.15,
      coordText: 'rgba(148, 163, 184, 0.5)',
      popupBackdrop: 'rgba(9, 13, 22, 0.92)',
      popupText: '#F8FAFC',
      jammedColor: '#38BDF8',
    },
  },
  blueprint: {
    id: 'blueprint',
    name: 'Tactical Blueprint',
    description: 'Surveyor cobalt drafting table with crisp white technical coastlines.',
    isLight: false,
    ui: {
      bg: '#08172B',
      surface: '#0C2340',
      surfaceAlt: '#123157',
      border: 'rgba(186, 230, 253, 0.24)',
      borderStrong: 'rgba(224, 242, 254, 0.48)',
      text: '#F0F9FF',
      textMuted: '#93C5FD',
      danger: '#FB7185',
      success: '#4ADE80',
      warning: '#FCD34D',
      chamferPx: 4,
    },
    canvas: {
      background: '#071526',
      vignetteColor: 'rgba(4, 12, 24, 0.52)',
      gridMajor: 'rgba(186, 230, 253, 0.20)',
      gridMinor: 'rgba(186, 230, 253, 0.08)',
      chunkBorder: 'rgba(186, 230, 253, 0.36)',
      landFill: '#102C50',
      landInnerContour: 'rgba(224, 242, 254, 0.14)',
      landGlow: 'rgba(186, 230, 253, 0.22)',
      coastline: '#E0F2FE',
      coastlineWidth: 2.5,
      subSectorBorder: 'rgba(186, 230, 253, 0.42)',
      subSectorHoverStroke: 'rgba(240, 249, 255, 0.8)',
      subSectorSelectedStroke: '#FCD34D',
      subSectorFillAlpha: 0.19,
      subSectorHatchAlpha: 0.16,
      coordText: 'rgba(186, 230, 253, 0.6)',
      popupBackdrop: 'rgba(8, 23, 43, 0.92)',
      popupText: '#F0F9FF',
      jammedColor: '#7DD3FC',
    },
  },
  'high-contrast-ink': {
    id: 'high-contrast-ink',
    name: 'High-Contrast Ink',
    description: 'Archival drafting paper with bold obsidian coastlines and muted ink washes.',
    isLight: true,
    ui: {
      bg: '#F3EFE6',
      surface: '#FFFFFF',
      surfaceAlt: '#E8E2D5',
      border: 'rgba(15, 23, 42, 0.18)',
      borderStrong: 'rgba(15, 23, 42, 0.42)',
      text: '#0F172A',
      textMuted: '#475569',
      danger: '#B91C1C',
      success: '#15803D',
      warning: '#B45309',
      chamferPx: 6,
    },
    canvas: {
      background: '#F3EFE6',
      vignetteColor: 'rgba(15, 23, 42, 0.06)',
      gridMajor: 'rgba(15, 23, 42, 0.12)',
      gridMinor: 'rgba(15, 23, 42, 0.05)',
      chunkBorder: 'rgba(15, 23, 42, 0.28)',
      landFill: '#E2DBCC',
      landInnerContour: 'rgba(15, 23, 42, 0.10)',
      landGlow: 'rgba(15, 23, 42, 0.14)',
      coastline: '#111827',
      coastlineWidth: 2.9,
      subSectorBorder: 'rgba(15, 23, 42, 0.32)',
      subSectorHoverStroke: 'rgba(15, 23, 42, 0.78)',
      subSectorSelectedStroke: '#B45309',
      subSectorFillAlpha: 0.17,
      subSectorHatchAlpha: 0.14,
      coordText: 'rgba(15, 23, 42, 0.52)',
      popupBackdrop: 'rgba(255, 255, 255, 0.94)',
      popupText: '#0F172A',
      jammedColor: '#0284C7',
    },
  },
};

export const THEME_LIST: IThemeConfig[] = Object.values(THEMES);

export function resolveTheme(themeId: string): IThemeConfig {
  return THEMES[themeId] ?? THEMES['war-table'];
}

export function themeToCssVars(
  theme: IThemeConfig,
  playerColorHex: string,
): Record<string, string> {
  const accent = deriveFactionTokens(playerColorHex);
  return {
    '--sd-bg': theme.ui.bg,
    '--sd-surface': theme.ui.surface,
    '--sd-surface-alt': theme.ui.surfaceAlt,
    '--sd-border': theme.ui.border,
    '--sd-border-strong': theme.ui.borderStrong,
    '--sd-text': theme.ui.text,
    '--sd-text-muted': theme.ui.textMuted,
    '--sd-danger': theme.ui.danger,
    '--sd-success': theme.ui.success,
    '--sd-warning': theme.ui.warning,
    '--sd-chamfer': `${theme.ui.chamferPx}px`,
    '--sd-accent': accent.hex,
    '--sd-accent-glow': accent.glowRgba,
    '--sd-accent-soft': accent.fillRgba,
    '--sd-accent-text': accent.contrastText,
    '--sd-accent-border': accent.borderRgba,
    '--sd-grid': theme.canvas.gridMajor,
    '--sd-overlay': rgba(theme.isLight ? '#FFFFFF' : '#020617', theme.isLight ? 0.88 : 0.82),
  };
}
