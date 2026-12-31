import { getAircraftType } from '@/src/config/aircraft';
import { getBuildingType } from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { rgba } from '@/src/config/factions';
import { computeAircraftSpriteDrawSize } from '@/src/config/graphicsConfig';
import { spriteManager } from '../spriteManager';
import { normalVectorRenderer } from './NormalVectorRenderer';
import type {
  DrawAircraftContext,
  DrawAirportContext,
  DrawBuildingContext,
  IEntityRenderer,
} from './types';

function drawPixelMicroBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  fillHex: string,
  borderHex: string,
  backdropHex: string,
) {
  const clamped = Math.max(0, Math.min(1, ratio));
  ctx.fillStyle = backdropHex;
  ctx.fillRect(Math.round(x - w / 2), Math.round(y - h / 2), w, h);
  ctx.fillStyle = fillHex;
  ctx.fillRect(
    Math.round(x - w / 2 + 1),
    Math.round(y - h / 2 + 1),
    Math.round(Math.max(0, (w - 2) * clamped)),
    Math.max(1, h - 2),
  );
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(x - w / 2), Math.round(y - h / 2), w, h);
}

/**
 * 2D Pixel Art entity renderer using metadata-driven top-down animated sprite sheets
 * with cached green-mask team recoloring and crisp nearest-neighbor scaling.
 * Falls back seamlessly to NormalVectorRenderer while sheets are loading.
 */
export class PixelSpriteRenderer implements IEntityRenderer {
  readonly id = 'pixel_2d' as const;

  drawAircraft(params: DrawAircraftContext): void {
    const { ctx, jet, timeSec, zoom } = params;
    const def = getAircraftType(jet.aircraftId);
    const loop = jet.animName !== 'death_crash';

    const frame = spriteManager.getFrameDrawInfo(
      def.spritePackId,
      jet.animName,
      jet.animTimeSec,
      jet.colorHex,
      loop,
    );

    if (!frame) {
      normalVectorRenderer.drawAircraft(params);
      return;
    }

    const drawSize = computeAircraftSpriteDrawSize(def.renderScale, zoom);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(jet.x, jet.y);
    // Sprite sheets face UP (-Y); add +PI/2 so nose aligns with heading angle (0 = +X)
    ctx.rotate(jet.angle + Math.PI / 2);

    if (jet.state === 'CRASHING') {
      const ratio = Math.max(0.2, 1 - jet.animTimeSec / Math.max(0.5, frame.durationSec));
      ctx.globalAlpha = Math.min(1, ratio + 0.15);
    } else if (jet.state === 'REFUELING') {
      ctx.globalAlpha = 0.88 + 0.12 * Math.sin(timeSec * 6);
    } else if (def.stealthTrail) {
      ctx.globalAlpha = COMBAT_CONFIG.airCombat.stealthAlpha;
    }

    ctx.drawImage(
      frame.canvas,
      frame.sx,
      frame.sy,
      frame.sw,
      frame.sh,
      -drawSize / 2,
      -drawSize / 2,
      drawSize,
      drawSize,
    );

    if (jet.damageFlashTimer > 0.25 && jet.state !== 'CRASHING') {
      const flash = spriteManager.getHitFlashCanvas(
        `${def.spritePackId}_${jet.animName}_${jet.colorHex}`,
        frame.canvas,
        frame.sx,
        frame.sy,
        frame.sw,
        frame.sh,
      );
      if (flash) {
        ctx.globalAlpha = Math.min(0.85, jet.damageFlashTimer);
        ctx.drawImage(flash, 0, 0, frame.sw, frame.sh, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
      }
    }

    ctx.restore();
  }

  drawBuilding({
    ctx,
    building,
    sub,
    factionMap,
    theme,
    timeSec,
    zoom,
  }: DrawBuildingContext): void {
    const def = getBuildingType(building.buildingId);
    const owner = building.ownerId ? factionMap.get(building.ownerId) : null;
    const s = Math.max(11, Math.round(12 / Math.max(0.75, Math.min(1.25, zoom))));
    const accent = owner ? owner.colorHex : def.accentHex;

    // Pixel-styled stepped octagonal pad with corner notches (ready for optional spritePackId assets)
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(building.x), Math.round(building.y));

    if (owner || building.pulseTimer > 0) {
      const expand = building.pulseTimer > 0 ? Math.round((1 - building.pulseTimer) * 10) : Math.sin(timeSec * 3.5) > 0 ? 2 : 0;
      const pr = s + 3 + expand;
      ctx.strokeStyle = rgba(accent, building.pulseTimer > 0 ? 0.65 * building.pulseTimer : 0.35);
      ctx.lineWidth = 2;
      ctx.strokeRect(-pr, -pr, pr * 2, pr * 2);
    }

    // Outer pixel border + inner solid dark fill
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.fillRect(-s, -s + 2, s * 2, s * 2 - 4);
    ctx.fillRect(-s + 2, -s, s * 2 - 4, s * 2);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(-s + 1, -s + 1, s * 2 - 2, s * 2 - 2);

    // Pixel corner rivets
    ctx.fillStyle = def.accentHex;
    ctx.fillRect(-s + 3, -s + 3, 2, 2);
    ctx.fillRect(s - 5, -s + 3, 2, 2);
    ctx.fillRect(-s + 3, s - 5, 2, 2);
    ctx.fillRect(s - 5, s - 5, 2, 2);

    // Building 3-letter pixel badge
    ctx.font = `700 ${Math.round(s * 0.72)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = building.damageFlashTimer > 0 ? theme.ui.danger : def.accentHex;
    ctx.fillText(def.shortCode, 0, 1);

    if (building.shieldCharges > 0) {
      ctx.fillStyle = '#A855F7';
      ctx.fillRect(s - 3, -s - 2, 6, 6);
    }

    if (building.hp < building.maxHp - 0.5 && sub.ownerId) {
      drawPixelMicroBar(
        ctx,
        0,
        s + 7,
        28,
        5,
        building.hp / building.maxHp,
        theme.ui.warning,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }

    ctx.restore();
  }

  drawAirport({
    ctx,
    airport,
    ownerColorHex,
    theme,
    timeSec,
    zoom,
  }: DrawAirportContext): void {
    const {
      baseHalfWidth: bw,
      baseHalfHeight: bh,
      runwayHalfWidth: rw,
      padHalfWidth: pw,
      padHalfHeight: ph,
      padOffsets,
    } = COMBAT_CONFIG.airport.layout;
    const strokeW = Math.max(2, Math.round(1.8 / Math.max(0.55, Math.min(1.15, zoom))));
    const borderColor = airport.damageFlashTimer > 0 ? theme.ui.danger : ownerColorHex;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(airport.x), Math.round(airport.y));

    if (airport.pulseTimer > 0) {
      const expand = Math.round(8 * (1 - airport.pulseTimer));
      ctx.strokeStyle = rgba(ownerColorHex, airport.pulseTimer * 0.72);
      ctx.lineWidth = strokeW;
      ctx.strokeRect(-bw - expand, -bh - expand, (bw + expand) * 2, (bh + expand) * 2);
    }

    // Crisp pixel tarmac apron
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.fillRect(-bw, -bh, bw * 2, bh * 2);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = strokeW;
    ctx.strokeRect(-bw, -bh, bw * 2, bh * 2);

    // Pixel corner rivets
    ctx.fillStyle = ownerColorHex;
    ctx.fillRect(-bw + 2, -bh + 2, 3, 3);
    ctx.fillRect(bw - 5, -bh + 2, 3, 3);
    ctx.fillRect(-bw + 2, bh - 5, 3, 3);
    ctx.fillRect(bw - 5, bh - 5, 3, 3);

    // Central runway strip
    ctx.fillStyle = '#334155';
    ctx.fillRect(-rw, -bh + 3, rw * 2, (bh - 3) * 2);
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1;
    ctx.strokeRect(-rw, -bh + 3, rw * 2, (bh - 3) * 2);

    // Pixel threshold blocks
    ctx.fillStyle = theme.canvas.popupText;
    for (let tx = -rw + 2; tx <= rw - 4; tx += 4) {
      ctx.fillRect(tx, -bh + 5, 2, 4);
      ctx.fillRect(tx, bh - 9, 2, 4);
    }

    // Pixel dashed centerline
    ctx.fillStyle = theme.canvas.popupText;
    for (let ry = -bh + 13; ry < bh - 13; ry += 7) {
      ctx.fillRect(-1, ry, 2, 4);
    }

    // Taxiway connectors + 4 distinct parking pads (P1-P4)
    for (const pad of padOffsets) {
      const signX = pad.x < 0 ? -1 : 1;
      const x1 = Math.round(signX * rw);
      const x2 = Math.round(pad.x - signX * pw);
      const tx = Math.min(x1, x2);
      const tw = Math.abs(x2 - x1);

      ctx.fillStyle = '#475569';
      ctx.fillRect(tx, Math.round(pad.y - 3), tw, 6);
      ctx.fillStyle = rgba(ownerColorHex, 0.55);
      ctx.fillRect(tx, Math.round(pad.y), tw, 1);

      const px = Math.round(pad.x - pw);
      const py = Math.round(pad.y - ph);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(px, py, pw * 2, ph * 2);
      ctx.strokeStyle = rgba(ownerColorHex, 0.8);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px, py, pw * 2, ph * 2);

      // Pixel bay corner ticks
      ctx.fillStyle = ownerColorHex;
      ctx.fillRect(px, py, 3, 2);
      ctx.fillRect(px + pw * 2 - 3, py, 3, 2);
      ctx.fillRect(px, py + ph * 2 - 2, 3, 2);
      ctx.fillRect(px + pw * 2 - 3, py + ph * 2 - 2, 3, 2);

      // Pad label (P1..P4)
      ctx.font = '700 7px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = ownerColorHex;
      ctx.fillText(pad.label, px + 2, py + 2);
    }

    // Flashing pixel beacon at runway north edge
    ctx.fillStyle = Math.sin(timeSec * 6) > 0 ? ownerColorHex : rgba(ownerColorHex, 0.25);
    ctx.fillRect(-2, -bh + 1, 4, 4);

    if (airport.hp < airport.maxHp - 0.5) {
      drawPixelMicroBar(
        ctx,
        0,
        bh + 7,
        46,
        5,
        airport.hp / airport.maxHp,
        theme.ui.danger,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }

    ctx.restore();
  }
}

export const pixelSpriteRenderer = new PixelSpriteRenderer();
