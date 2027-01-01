import type { EnemyKind } from '../config/hellCommandConfig';
import type { WeaponClassId } from '../config/weaponsConfig';

/**
 * Crisp tactical Canvas icon renderers for squad weapon classes and enemy archetypes.
 * Zero dependency on plain dots — every role has an instantly readable silhouette.
 */
export function drawSquadUnitIcon(
  ctx: CanvasRenderingContext2D,
  weaponId: WeaponClassId,
  x: number,
  y: number,
  angle: number,
  colorHex: string,
  flash: boolean,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  const fill = flash ? '#FFFFFF' : colorHex;
  const dark = '#070B12';

  // High-contrast backing disc
  ctx.beginPath();
  ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = fill;
  ctx.strokeStyle = fill;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (weaponId) {
    case 'smg': {
      // Rapid chevron + triple burst pips
      ctx.beginPath();
      ctx.moveTo(6.5, 0);
      ctx.lineTo(-3.5, -5.2);
      ctx.lineTo(-1.2, 0);
      ctx.lineTo(-3.5, 5.2);
      ctx.closePath();
      ctx.fill();
      // Tiny burst ticks ahead
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(8.5, -2.5);
      ctx.lineTo(11, -2.5);
      ctx.moveTo(8.5, 2.5);
      ctx.lineTo(11, 2.5);
      ctx.stroke();
      break;
    }
    case 'sniper': {
      // Precision crosshair reticle
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 4.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-7.5, 0);
      ctx.lineTo(-2.5, 0);
      ctx.moveTo(2.5, 0);
      ctx.lineTo(8.5, 0);
      ctx.moveTo(0, -7.5);
      ctx.lineTo(0, -2.5);
      ctx.moveTo(0, 2.5);
      ctx.lineTo(0, 7.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'shotgun': {
      // 3-pellet spread cone wedge
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-5.5, 0);
      ctx.lineTo(4.8, -5.2);
      ctx.moveTo(-5.5, 0);
      ctx.lineTo(6.0, 0);
      ctx.moveTo(-5.5, 0);
      ctx.lineTo(4.8, 5.2);
      ctx.stroke();
      for (const [px, py] of [
        [5.2, -5.2],
        [6.4, 0],
        [5.2, 5.2],
      ]) {
        ctx.beginPath();
        ctx.arc(px, py, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'melee': {
      // Angular blade + vanguard shield
      ctx.beginPath();
      ctx.moveTo(7.5, 0);
      ctx.lineTo(-1, -5.5);
      ctx.lineTo(1.2, 0);
      ctx.lineTo(-1, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-4.5, -5.5);
      ctx.lineTo(-6.2, 0);
      ctx.lineTo(-4.5, 5.5);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

export function drawEnemyIcon(
  ctx: CanvasRenderingContext2D,
  kind: EnemyKind,
  x: number,
  y: number,
  angle: number,
  colorHex: string,
  flash: boolean,
  stunned: boolean,
) {
  ctx.save();
  ctx.translate(x, y);

  const fill = flash ? '#FFFFFF' : stunned ? '#C084FC' : colorHex;
  const dark = '#070B12';

  switch (kind) {
    case 'raider': {
      // Sharp diamond hostile glyph
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(0, -6.5);
      ctx.lineTo(-6.5, 0);
      ctx.lineTo(0, 6.5);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      break;
    }
    case 'brute': {
      // Heavy armored hexagon with inner skull/cross bar
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
        const px = Math.cos(a) * 10.5;
        const py = Math.sin(a) * 10.5;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(0, -1, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-3.5, 2.5, 7, 2.4);
      break;
    }
    case 'marksman': {
      // Narrow hostile chevron/scope triangle
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(9.5, 0);
      ctx.lineTo(-7, -5.5);
      ctx.lineTo(-3.5, 0);
      ctx.lineTo(-7, 5.5);
      ctx.closePath();
      ctx.fillStyle = dark;
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(1.5, 0, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      break;
    }
    case 'artillery': {
      // Distinct mortar battery: outer tripod ring + thick cannon barrel
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Inner turret hatch
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      // Barrel
      ctx.rotate(angle);
      ctx.fillStyle = '#FED7AA';
      ctx.fillRect(2, -2.5, 11.5, 5);
      ctx.strokeStyle = dark;
      ctx.lineWidth = 1;
      ctx.strokeRect(2, -2.5, 11.5, 5);

      // Tiny cross tripod ticks
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(-6.5, 0);
      ctx.moveTo(0, -11);
      ctx.lineTo(0, -6.5);
      ctx.moveTo(0, 11);
      ctx.lineTo(0, 6.5);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

export function drawSupplyPodIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  charges: number,
  maxCharges: number,
) {
  ctx.save();
  ctx.translate(x, y);

  // Subtle green drop ring
  ctx.beginPath();
  ctx.arc(0, 0, 17, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(74, 222, 128, 0.65)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Crate body
  ctx.fillStyle = '#052E16';
  ctx.fillRect(-8, -8, 16, 16);
  ctx.strokeStyle = '#4ADE80';
  ctx.lineWidth = 2;
  ctx.strokeRect(-8, -8, 16, 16);

  // Cross med/ammo glyph
  ctx.fillStyle = '#4ADE80';
  ctx.fillRect(-2, -5.5, 4, 11);
  ctx.fillRect(-5.5, -2, 11, 4);

  // Charge pips above crate
  const pipGap = 6;
  const startX = -((maxCharges - 1) * pipGap) * 0.5;
  for (let i = 0; i < maxCharges; i++) {
    ctx.beginPath();
    ctx.arc(startX + i * pipGap, -13, 2, 0, Math.PI * 2);
    ctx.fillStyle = i < charges ? '#4ADE80' : 'rgba(148, 163, 184, 0.35)';
    ctx.fill();
  }

  ctx.restore();
}
