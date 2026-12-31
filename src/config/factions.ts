export interface IFactionColor {
  id: string;
  name: string;
  hex: string;
  emblem: string;
}

export const FACTION_PALETTE: IFactionColor[] = [
  { id: 'vanguard-gold', name: 'Vanguard Gold', hex: '#FACC15', emblem: 'VG' },
  { id: 'cobalt-cyan', name: 'Cobalt Cyan', hex: '#22D3EE', emblem: 'CC' },
  { id: 'crimson-red', name: 'Crimson Red', hex: '#EF4444', emblem: 'CR' },
  { id: 'emerald-green', name: 'Emerald Green', hex: '#22C55E', emblem: 'EG' },
  { id: 'violet-pulse', name: 'Violet Pulse', hex: '#A855F7', emblem: 'VP' },
  { id: 'amber-flare', name: 'Amber Flare', hex: '#F97316', emblem: 'AF' },
];

export const BOT_CALLSIGNS = ['CRIMSON-1', 'EMERALD-2', 'COBALT-3'] as const;

export interface ColorDerivedTokens {
  hex: string;
  rgb: [number, number, number];
  glowRgba: string;
  fillRgba: string;
  borderRgba: string;
  contrastText: string;
}

export function normalizeHex(input: string, fallback = '#FACC15'): string {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[0] + cleaned[0];
    const g = cleaned[1] + cleaned[1];
    const b = cleaned[2] + cleaned[2];
    return `#${r}${g}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

export function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex);
  const value = parseInt(norm.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function deriveFactionTokens(rawHex: string): ColorDerivedTokens {
  const hex = normalizeHex(rawHex);
  const rgb = hexToRgb(hex);
  const lum = relativeLuminance(hex);
  const contrastText = lum > 0.42 ? '#0B0F17' : '#F8FAFC';
  return {
    hex,
    rgb,
    glowRgba: rgba(hex, 0.48),
    fillRgba: rgba(hex, 0.28),
    borderRgba: rgba(hex, 0.85),
    contrastText,
  };
}

function rgbToHue(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return (h * 60 + 360) % 360;
}

function colorDistance(hexA: string, hexB: string): number {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const rgbDist = Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2) / 441.67;
  const h1 = rgbToHue(r1, g1, b1);
  const h2 = rgbToHue(r2, g2, b2);
  const hueDiff = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2)) / 180;
  return rgbDist * 0.55 + hueDiff * 0.45;
}

const MIN_COLLISION_DISTANCE = 0.22;

/**
 * Selects distinct bot faction colors that stay visually separated from the
 * player's chosen color (even a custom hex) and from each other.
 */
export function assignBotColors(playerHex: string, botCount: number): IFactionColor[] {
  const normalizedPlayer = normalizeHex(playerHex);
  const chosen: IFactionColor[] = [];
  const candidates = [...FACTION_PALETTE];

  for (const candidate of candidates) {
    if (chosen.length >= botCount) break;
    const farFromPlayer = colorDistance(normalizedPlayer, candidate.hex) >= MIN_COLLISION_DISTANCE;
    const farFromChosen = chosen.every(
      (c) => colorDistance(c.hex, candidate.hex) >= MIN_COLLISION_DISTANCE,
    );
    if (farFromPlayer && farFromChosen) {
      chosen.push(candidate);
    }
  }

  // Fallback pass if a custom color sat near many presets
  if (chosen.length < botCount) {
    const sorted = candidates
      .filter((c) => !chosen.some((x) => x.id === c.id))
      .sort(
        (a, b) =>
          colorDistance(normalizedPlayer, b.hex) - colorDistance(normalizedPlayer, a.hex),
      );
    for (const c of sorted) {
      if (chosen.length >= botCount) break;
      chosen.push(c);
    }
  }

  return chosen;
}
