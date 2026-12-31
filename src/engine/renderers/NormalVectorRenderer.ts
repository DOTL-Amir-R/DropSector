import { getAircraftType } from '@/src/config/aircraft';
import { getBuildingType } from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { rgba } from '@/src/config/factions';
import type {
  DrawAircraftContext,
  DrawAirportContext,
  DrawBuildingContext,
  IEntityRenderer,
} from './types';

function drawMicroBar(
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
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.fillStyle = fillHex;
  ctx.fillRect(x - w / 2 + 1, y - h / 2 + 1, Math.max(0, (w - 2) * clamped), h - 2);
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
}

/**
 * Procedural tactical vector renderer for F-15/F-22/F-35 silhouettes,
 * strategic buildings, and airbases. Also serves as fallback while sprite sheets load.
 */
export class NormalVectorRenderer implements IEntityRenderer {
  readonly id = 'normal_canvas' as const;

  drawAircraft({ ctx, jet, theme, timeSec, zoom }: DrawAircraftContext): void {
    const def = getAircraftType(jet.aircraftId);
    const scale = Math.max(0.85, 1.05 / Math.max(0.75, Math.min(1.25, zoom)));
    const flicker = 0.72 + 0.28 * Math.sin(timeSec * 28 + jet.x * 0.1);

    // Contrails render exclusively in normal_canvas mode while airborne
    if (
      jet.trail.length > 1 &&
      jet.state !== 'REFUELING' &&
      jet.state !== 'LAUNCHING' &&
      jet.state !== 'LANDING' &&
      jet.state !== 'CRASHING'
    ) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(jet.trail[0].x, jet.trail[0].y);
      for (let i = 1; i < jet.trail.length; i++) {
        ctx.lineTo(jet.trail[i].x, jet.trail[i].y);
      }
      ctx.strokeStyle = rgba(jet.colorHex, def.stealthTrail ? 0.35 : 0.45);
      ctx.lineWidth = 1.8;
      if (def.stealthTrail) ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(jet.x, jet.y);
    ctx.rotate(jet.angle);

    if (jet.state === 'CRASHING') {
      const shrink = Math.max(0.35, 1 - jet.animTimeSec / 2.2);
      ctx.scale(scale * shrink, scale * shrink);
      ctx.rotate(jet.animTimeSec * 4.2);
      ctx.globalAlpha = Math.max(0.15, shrink);
    } else {
      ctx.scale(scale, scale);
      ctx.globalAlpha =
        jet.state === 'REFUELING'
          ? 0.55 + 0.25 * Math.sin(timeSec * 8)
          : def.stealthTrail
            ? COMBAT_CONFIG.airCombat.stealthAlpha
            : 1;
    }

    // Engine afterburner glow while airborne on mission / RTB / launching
    if (jet.state !== 'REFUELING' && jet.state !== 'CRASHING') {
      const boostFactor = jet.animName === 'fly_boost' ? 1.45 : 1;
      const burnLen = (5.5 + 4.5 * flicker) * boostFactor;
      if (jet.aircraftId === 'f-15' || jet.aircraftId === 'f-22') {
        ctx.fillStyle = rgba('#F59E0B', 0.85);
        ctx.beginPath();
        ctx.moveTo(-9, -3.2);
        ctx.lineTo(-9 - burnLen, -2.2);
        ctx.lineTo(-9, -1.2);
        ctx.moveTo(-9, 1.2);
        ctx.lineTo(-9 - burnLen, 2.2);
        ctx.lineTo(-9, 3.2);
        ctx.fill();
      } else {
        ctx.fillStyle = rgba('#38BDF8', 0.88);
        ctx.beginPath();
        ctx.moveTo(-8.5, -2.2);
        ctx.lineTo(-8.5 - burnLen * 1.15, 0);
        ctx.lineTo(-8.5, 2.2);
        ctx.closePath();
        ctx.fill();
      }
    }

    const traceSilhouette = (pad = 0) => {
      const s = 1 + pad;
      ctx.beginPath();
      if (jet.aircraftId === 'f-15') {
        ctx.moveTo(14 * s, 0);
        ctx.lineTo(8 * s, -2.1 * s);
        ctx.lineTo(3 * s, -2.8 * s);
        ctx.lineTo(-2 * s, -12.2 * s);
        ctx.lineTo(-5.8 * s, -11.4 * s);
        ctx.lineTo(-4.8 * s, -4.4 * s);
        ctx.lineTo(-7.2 * s, -4.2 * s);
        ctx.lineTo(-11.2 * s, -7.8 * s);
        ctx.lineTo(-12.4 * s, -6.2 * s);
        ctx.lineTo(-9.8 * s, -2.4 * s);
        ctx.lineTo(-9.2 * s, 0);
        ctx.lineTo(-9.8 * s, 2.4 * s);
        ctx.lineTo(-12.4 * s, 6.2 * s);
        ctx.lineTo(-11.2 * s, 7.8 * s);
        ctx.lineTo(-7.2 * s, 4.2 * s);
        ctx.lineTo(-4.8 * s, 4.4 * s);
        ctx.lineTo(-5.8 * s, 11.4 * s);
        ctx.lineTo(-2 * s, 12.2 * s);
        ctx.lineTo(3 * s, 2.8 * s);
        ctx.lineTo(8 * s, 2.1 * s);
      } else if (jet.aircraftId === 'f-22') {
        ctx.moveTo(14.5 * s, 0);
        ctx.lineTo(7.5 * s, -2.4 * s);
        ctx.lineTo(3.8 * s, -3.2 * s);
        ctx.lineTo(-1.2 * s, -11.2 * s);
        ctx.lineTo(-4.6 * s, -10.8 * s);
        ctx.lineTo(-5.2 * s, -4.8 * s);
        ctx.lineTo(-10.4 * s, -8.2 * s);
        ctx.lineTo(-11.6 * s, -6.0 * s);
        ctx.lineTo(-9.0 * s, -2.4 * s);
        ctx.lineTo(-10.2 * s, 0);
        ctx.lineTo(-9.0 * s, 2.4 * s);
        ctx.lineTo(-11.6 * s, 6.0 * s);
        ctx.lineTo(-10.4 * s, 8.2 * s);
        ctx.lineTo(-5.2 * s, 4.8 * s);
        ctx.lineTo(-4.6 * s, 10.8 * s);
        ctx.lineTo(-1.2 * s, 11.2 * s);
        ctx.lineTo(3.8 * s, 3.2 * s);
        ctx.lineTo(7.5 * s, 2.4 * s);
      } else {
        ctx.moveTo(12.2 * s, 0);
        ctx.lineTo(6.2 * s, -2.5 * s);
        ctx.lineTo(2.4 * s, -3.0 * s);
        ctx.lineTo(-1.5 * s, -9.4 * s);
        ctx.lineTo(-4.8 * s, -9.0 * s);
        ctx.lineTo(-4.6 * s, -4.2 * s);
        ctx.lineTo(-8.8 * s, -6.6 * s);
        ctx.lineTo(-9.8 * s, -4.4 * s);
        ctx.lineTo(-8.4 * s, -1.8 * s);
        ctx.lineTo(-9.4 * s, 0);
        ctx.lineTo(-8.4 * s, 1.8 * s);
        ctx.lineTo(-9.8 * s, 4.4 * s);
        ctx.lineTo(-8.8 * s, 6.6 * s);
        ctx.lineTo(-4.6 * s, 4.2 * s);
        ctx.lineTo(-4.8 * s, 9.0 * s);
        ctx.lineTo(-1.5 * s, 9.4 * s);
        ctx.lineTo(2.4 * s, 3.0 * s);
        ctx.lineTo(6.2 * s, 2.5 * s);
      }
      ctx.closePath();
    };

    ctx.fillStyle = theme.canvas.popupBackdrop;
    traceSilhouette(0.12);
    ctx.fill();

    ctx.fillStyle = jet.damageFlashTimer > 0 ? '#FFFFFF' : jet.state === 'CRASHING' ? theme.ui.danger : jet.colorHex;
    ctx.strokeStyle = def.accentHex;
    ctx.lineWidth = 1.15;
    traceSilhouette(0);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.beginPath();
    ctx.ellipse(4.8, 0, 3.1, 1.25, 0, 0, Math.PI * 2);
    ctx.fill();

    if (jet.aircraftId === 'f-15') {
      ctx.strokeStyle = rgba(theme.canvas.popupBackdrop, 0.72);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-6, -3.5);
      ctx.lineTo(-10.5, -6.4);
      ctx.moveTo(-6, 3.5);
      ctx.lineTo(-10.5, 6.4);
      ctx.stroke();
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
    const r = Math.max(12, 13 / Math.max(0.75, Math.min(1.25, zoom)));
    const borderColor = owner ? owner.colorHex : def.accentHex;

    ctx.save();
    ctx.translate(building.x, building.y);

    if (owner || building.pulseTimer > 0) {
      const pulseR =
        r + 4 + (building.pulseTimer > 0 ? (1 - building.pulseTimer) * 14 : Math.sin(timeSec * 3.2) * 2.5);
      ctx.strokeStyle = rgba(borderColor, building.pulseTimer > 0 ? 0.65 * building.pulseTimer : 0.35);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, pulseR, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 ${Math.round(r * 0.68)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = building.damageFlashTimer > 0 ? theme.ui.danger : def.accentHex;
    ctx.fillText(def.shortCode, 0, 0.5);

    if (building.shieldCharges > 0) {
      ctx.fillStyle = '#A855F7';
      ctx.beginPath();
      ctx.arc(r * 0.78, -r * 0.78, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (building.hp < building.maxHp - 0.5 && sub.ownerId) {
      drawMicroBar(
        ctx,
        0,
        r + 7,
        28,
        4.5,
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
    const strokeScale = Math.max(1, 1 / Math.max(0.55, Math.min(1.15, zoom)));
    const borderColor = airport.damageFlashTimer > 0 ? theme.ui.danger : ownerColorHex;

    ctx.save();
    ctx.translate(airport.x, airport.y);

    if (airport.pulseTimer > 0) {
      const expand = 8 * (1 - airport.pulseTimer);
      ctx.strokeStyle = rgba(ownerColorHex, airport.pulseTimer * 0.72);
      ctx.lineWidth = 2 * strokeScale;
      ctx.strokeRect(-bw - expand, -bh - expand, (bw + expand) * 2, (bh + expand) * 2);
    }

    // Main airbase apron
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1.9 * strokeScale;
    ctx.fillRect(-bw, -bh, bw * 2, bh * 2);
    ctx.strokeRect(-bw, -bh, bw * 2, bh * 2);

    // Subtle corner chamfer brackets
    ctx.fillStyle = rgba(ownerColorHex, 0.22);
    ctx.fillRect(-bw, -bh, 8, 2);
    ctx.fillRect(-bw, -bh, 2, 8);
    ctx.fillRect(bw - 8, -bh, 8, 2);
    ctx.fillRect(bw - 2, -bh, 2, 8);
    ctx.fillRect(-bw, bh - 2, 8, 2);
    ctx.fillRect(-bw, bh - 8, 2, 8);
    ctx.fillRect(bw - 8, bh - 2, 8, 2);
    ctx.fillRect(bw - 2, bh - 8, 2, 8);

    // Central vertical runway strip
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-rw, -bh + 3, rw * 2, (bh - 3) * 2);
    ctx.strokeStyle = rgba(theme.canvas.popupText, 0.35);
    ctx.lineWidth = 1;
    ctx.strokeRect(-rw, -bh + 3, rw * 2, (bh - 3) * 2);

    // Runway threshold bars
    ctx.fillStyle = rgba(theme.canvas.popupText, 0.72);
    for (let tx = -rw + 2; tx <= rw - 3; tx += 3) {
      ctx.fillRect(tx, -bh + 6, 1.5, 4);
      ctx.fillRect(tx, bh - 10, 1.5, 4);
    }

    // Runway dashed centerline
    ctx.strokeStyle = rgba(theme.canvas.popupText, 0.65);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, -bh + 13);
    ctx.lineTo(0, bh - 13);
    ctx.stroke();
    ctx.setLineDash([]);

    // Taxiway connectors + 4 flanking parking pads (P1-P4)
    for (const pad of padOffsets) {
      const signX = pad.x < 0 ? -1 : 1;
      const taxiStartX = signX * rw;
      const taxiEndX = pad.x - signX * pw;

      ctx.strokeStyle = rgba(ownerColorHex, 0.4);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(taxiStartX, pad.y);
      ctx.lineTo(taxiEndX, pad.y);
      ctx.stroke();

      // Pad tarmac bay
      ctx.fillStyle = '#0F172A';
      ctx.strokeStyle = rgba(ownerColorHex, 0.75);
      ctx.lineWidth = 1.3;
      ctx.fillRect(pad.x - pw, pad.y - ph, pw * 2, ph * 2);
      ctx.strokeRect(pad.x - pw, pad.y - ph, pw * 2, ph * 2);

      // Subtle inner parking cross-guides
      ctx.strokeStyle = rgba(theme.canvas.popupText, 0.25);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(pad.x - pw * 0.45, pad.y);
      ctx.lineTo(pad.x + pw * 0.45, pad.y);
      ctx.moveTo(pad.x, pad.y - ph * 0.45);
      ctx.lineTo(pad.x, pad.y + ph * 0.45);
      ctx.stroke();

      // Pad label (P1..P4)
      ctx.font = '700 7px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = rgba(ownerColorHex, 0.88);
      ctx.fillText(pad.label, pad.x - pw + 2.5, pad.y - ph + 1.5);
    }

    // Flashing tower beacon at top edge of runway
    ctx.fillStyle = Math.sin(timeSec * 6) > 0 ? ownerColorHex : rgba(ownerColorHex, 0.3);
    ctx.beginPath();
    ctx.arc(0, -bh + 3, 2.6, 0, Math.PI * 2);
    ctx.fill();

    if (airport.hp < airport.maxHp - 0.5) {
      drawMicroBar(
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

export const normalVectorRenderer = new NormalVectorRenderer();
