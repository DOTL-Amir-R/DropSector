import { SPRITE_CONFIG } from '@/src/config/graphicsConfig';
import { getRecoloredSheetCanvas } from './spriteRecolor';
import type { AircraftAnimName } from './types';

export interface SpriteSheetMetaEntry {
  animation: AircraftAnimName;
  file: string;
  durationSec: number;
  cols: number;
  rows: number;
  width: number;
  height: number;
}

export interface AircraftSpritePackMeta {
  vehicleId: string;
  directionMode: string;
  directions: string[];
  frameSize: number;
  framesPerAnim: number;
  teamColorMask: string;
  maskKeyColor: string;
  sheets: SpriteSheetMetaEntry[];
}

export interface SpriteFrameDrawInfo {
  canvas: HTMLCanvasElement;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  frameIndex: number;
  frameCount: number;
  durationSec: number;
}

interface LoadedSheetEntry {
  meta: SpriteSheetMetaEntry;
  image: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
}

interface LoadedPackEntry {
  meta: AircraftSpritePackMeta;
  sheets: Map<AircraftAnimName, LoadedSheetEntry>;
}

/**
 * Pure frame index calculation for looping or one-shot animations.
 */
export function computeSpriteFrameIndex(
  animTimeSec: number,
  durationSec: number,
  frameCount: number,
  loop: boolean,
): number {
  const safeCount = Math.max(1, Math.floor(frameCount));
  const safeDur = Math.max(0.05, durationSec);
  const progress = loop
    ? ((animTimeSec % safeDur) + safeDur) % safeDur / safeDur
    : Math.max(0, Math.min(0.9999, animTimeSec / safeDur));
  return Math.min(safeCount - 1, Math.floor(progress * safeCount));
}

class SpriteManager {
  private packs = new Map<string, LoadedPackEntry>();
  private loadingPacks = new Set<string>();
  private failedPacks = new Set<string>();
  private whiteFlashCanvasCache = new Map<string, HTMLCanvasElement>();

  preloadPack(packId: string) {
    if (typeof window === 'undefined' || !packId) return;
    if (this.packs.has(packId) || this.loadingPacks.has(packId) || this.failedPacks.has(packId)) {
      return;
    }

    this.loadingPacks.add(packId);
    const baseUrl = `${SPRITE_CONFIG.aircraftBasePath}/${packId}`;
    const metaUrl = `${baseUrl}/${packId}_top_down_256px_meta.json`;

    void fetch(metaUrl)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch sprite meta: ${res.status}`);
        return res.json() as Promise<AircraftSpritePackMeta>;
      })
      .then((meta) => {
        const sheets = new Map<AircraftAnimName, LoadedSheetEntry>();
        const pack: LoadedPackEntry = { meta, sheets };
        this.packs.set(packId, pack);

        for (const sheetMeta of meta.sheets) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          const entry: LoadedSheetEntry = {
            meta: sheetMeta,
            image: img,
            loaded: false,
            failed: false,
          };
          img.onload = () => {
            entry.loaded = true;
          };
          img.onerror = () => {
            entry.failed = true;
          };
          img.src = `${baseUrl}/${sheetMeta.file}`;
          sheets.set(sheetMeta.animation, entry);
        }
      })
      .catch(() => {
        this.failedPacks.add(packId);
      })
      .finally(() => {
        this.loadingPacks.delete(packId);
      });
  }

  getAnimMeta(packId: string, animName: AircraftAnimName): SpriteSheetMetaEntry | null {
    return this.packs.get(packId)?.sheets.get(animName)?.meta ?? null;
  }

  getFrameDrawInfo(
    packId: string,
    animName: AircraftAnimName,
    animTimeSec: number,
    factionHex: string,
    loop = true,
  ): SpriteFrameDrawInfo | null {
    if (typeof window === 'undefined') return null;
    const pack = this.packs.get(packId);
    if (!pack) {
      this.preloadPack(packId);
      return null;
    }

    const entry = pack.sheets.get(animName) ?? pack.sheets.get('fly_cruise');
    if (!entry || !entry.loaded || entry.failed) return null;

    const recolored = getRecoloredSheetCanvas(entry.meta.file, entry.image, factionHex);
    if (!recolored) return null;

    const cols = Math.max(1, entry.meta.cols);
    const rows = Math.max(1, entry.meta.rows);
    const totalFrames = Math.max(1, pack.meta.framesPerAnim || cols * rows);
    const frameIndex = computeSpriteFrameIndex(animTimeSec, entry.meta.durationSec, totalFrames, loop);
    const col = frameIndex % cols;
    const row = Math.floor(frameIndex / cols);
    const sw = pack.meta.frameSize || entry.meta.width / cols;
    const sh = pack.meta.frameSize || entry.meta.height / rows;

    return {
      canvas: recolored,
      sx: col * sw,
      sy: row * sh,
      sw,
      sh,
      frameIndex,
      frameCount: totalFrames,
      durationSec: entry.meta.durationSec,
    };
  }

  /** Optional cached white flash tint for crisp pixel hit feedback without per-frame filters */
  getHitFlashCanvas(sourceKey: string, source: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const key = `${sourceKey}_${sx}_${sy}`;
    const existing = this.whiteFlashCanvasCache.get(key);
    if (existing) return existing;
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, sw, sh);
    this.whiteFlashCanvasCache.set(key, c);
    return c;
  }

  isPackReady(packId: string): boolean {
    const pack = this.packs.get(packId);
    if (!pack) return false;
    const cruise = pack.sheets.get('fly_cruise');
    return Boolean(cruise?.loaded && !cruise.failed);
  }
}

export const spriteManager = new SpriteManager();
