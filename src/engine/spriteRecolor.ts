import { SPRITE_CONFIG } from '@/src/config/graphicsConfig';

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export function hexToRgbTuple(hex: string): RgbTuple {
  const cleaned = hex.trim().replace(/^#/, '');
  const full =
    cleaned.length === 3
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 250, g: 204, b: 21 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

/**
 * Gradual luminance-preserving green-mask team recoloring for a single RGBA pixel.
 * Non-green pixels (fuselage, canopy, flames, missiles) pass through completely untouched.
 */
export function recolorGreenMaskPixel(
  r: number,
  g: number,
  b: number,
  a: number,
  targetRgb: RgbTuple,
): [number, number, number, number] {
  if (a === 0) return [r, g, b, a];

  const { maskGreenMin, maskDominanceRatio, maskAlphaDivisor } = SPRITE_CONFIG;
  if (g > maskGreenMin && g > r * maskDominanceRatio && g > b * maskDominanceRatio) {
    const rawAlpha = (g - Math.max(r, b)) / maskAlphaDivisor;
    const maskAlpha = Math.max(0, Math.min(1, rawAlpha));
    const lum = g / 255;

    const targetR = targetRgb.r * lum;
    const targetG = targetRgb.g * lum;
    const targetB = targetRgb.b * lum;

    return [
      Math.round(r * (1 - maskAlpha) + targetR * maskAlpha),
      Math.round(g * (1 - maskAlpha) + targetG * maskAlpha),
      Math.round(b * (1 - maskAlpha) + targetB * maskAlpha),
      a,
    ];
  }

  return [r, g, b, a];
}

const recoloredCanvasCache = new Map<string, HTMLCanvasElement>();

/**
 * Returns a cached offscreen <canvas> containing the sprite sheet recolored for a specific
 * faction hex color. Keyed by `${sheetFile}_${factionHex}`. Never runs inside the 60fps loop
 * once cached for a sheet + faction combination.
 */
export function getRecoloredSheetCanvas(
  sheetFile: string,
  sourceImage: HTMLImageElement,
  factionHex: string,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;

  const normalizedHex = factionHex.trim().toUpperCase();
  const cacheKey = `${sheetFile}_${normalizedHex}`;
  const cached = recoloredCanvasCache.get(cacheKey);
  if (cached) return cached;

  const width = sourceImage.naturalWidth || sourceImage.width;
  const height = sourceImage.naturalHeight || sourceImage.height;
  if (width <= 0 || height <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(sourceImage, 0, 0, width, height);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, width, height);
  } catch {
    recoloredCanvasCache.set(cacheKey, canvas);
    return canvas;
  }

  const data = imageData.data;
  const targetRgb = hexToRgbTuple(normalizedHex);
  for (let i = 0; i < data.length; i += 4) {
    const [nr, ng, nb, na] = recolorGreenMaskPixel(
      data[i],
      data[i + 1],
      data[i + 2],
      data[i + 3],
      targetRgb,
    );
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
    data[i + 3] = na;
  }

  ctx.putImageData(imageData, 0, 0);
  recoloredCanvasCache.set(cacheKey, canvas);
  return canvas;
}

export function clearRecoloredSpriteCache() {
  recoloredCanvasCache.clear();
}
