import { HELL_COMMAND_CONFIG } from '../config/hellCommandConfig';
import { WEAPON_CLASSES } from '../config/weaponsConfig';
import { drawEnemyIcon, drawSquadUnitIcon, drawSupplyPodIcon } from '../icons/unitIcons';
import type { HellCommandEngine } from './HellCommandEngine';
import { environmentBaker } from '@/src/engine/environment/EnvironmentBaker';
import { buildHellCommandExclusionZones } from '@/src/engine/environment/ObstaclePlacer';
import { applyIsoGroundTransform } from '@/src/engine/isometric';

function drawPolygon(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>) {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

/**
 * Clean tactical canvas renderer for HELL COMMAND.
 * - Zero dashed blue movement/route preview lines.
 * - Distinct weapon-class & enemy-type tactical icons via unitIcons.ts.
 * - Enemy artillery ballistic arcs & pulsing red warning zones.
 * - Active Supply Pods, Shield Domes, EMP shockwaves, and Drop-Zone Targeting reticle.
 */
export function renderHellCommandCanvas(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  engine: HellCommandEngine,
) {
  const { map } = engine;
  const nowSec = engine.getElapsedSec();
  const mode = engine.getGraphicsMode();
  const isIso = mode === 'voxel_3d';

  if (isIso) {
    ctx.clearRect(0, 0, viewW, viewH);
  } else {
    ctx.fillStyle = mode === 'normal_canvas' ? '#0c1f31' : '#0f4c75';
    ctx.fillRect(0, 0, viewW, viewH);
  }

  const scale = engine.computeViewportScale(viewW, viewH);

  ctx.save();
  if (isIso) {
    ctx.translate(viewW * 0.5, viewH * 0.5);
    ctx.scale(scale, scale);
    applyIsoGroundTransform(ctx, engine.yawDeg, engine.pitchDeg);
    ctx.translate(-map.width * 0.5, -map.height * 0.5);
  } else {
    const offsetX = (viewW - map.width * scale) * 0.5;
    const offsetY = (viewH - map.height * scale) * 0.5;
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    // Tile deep ocean GLB terrain seamlessly behind and outside the map bounds
    environmentBaker.drawDeepOceanBackdrop(
      ctx,
      -offsetX / Math.max(0.01, scale),
      -offsetY / Math.max(0.01, scale),
      viewW / Math.max(0.01, scale),
      viewH / Math.max(0.01, scale),
    );

    const clearZones = buildHellCommandExclusionZones(map);
    const baked = environmentBaker.getOrBakeLandmassCanvas(
      map.seed,
      map.width,
      map.height,
      map.landmass,
      clearZones,
      mode,
    );
    if (baked) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(baked.canvas, 0, 0, map.width, map.height);
      ctx.restore();
    } else {
      drawPolygon(ctx, map.landmass);
      ctx.fillStyle = '#141D2A';
      ctx.fill();
    }
  }

  // Faint orbital radar grid over ground plane
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1 / Math.max(0.2, scale);
  for (let x = 0; x <= map.width; x += 100) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, map.height);
    ctx.stroke();
  }
  for (let y = 0; y <= map.height; y += 100) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(map.width, y);
    ctx.stroke();
  }

  // Crisp coastline outline + clipped subtle section grid
  drawPolygon(ctx, map.landmass);
  ctx.strokeStyle = isIso ? 'rgba(203, 213, 225, 0.62)' : 'rgba(148, 163, 184, 0.52)';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.save();
  drawPolygon(ctx, map.landmass);
  ctx.clip();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.08)';
  ctx.lineWidth = 1;
  for (const sec of map.sections) {
    ctx.strokeRect(sec.x, sec.y, sec.width, sec.height);
  }
  ctx.restore();

  // Safe Drop Zone
  const dz = map.dropZone;
  ctx.save();
  ctx.beginPath();
  ctx.arc(dz.x, dz.y, dz.radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(34, 197, 94, 0.07)';
  ctx.fill();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(134, 239, 172, 0.72)';
  ctx.font = '700 10px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('DROP ZONE', dz.x, dz.y + dz.radiusPx + 14);
  ctx.restore();

  // Yellow Extraction Zone (locked until all Blue Objectives complete)
  const ext = map.extractionZone;
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 4.5);
  ctx.beginPath();
  ctx.arc(ext.x, ext.y, ext.radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = ext.unlocked
    ? `rgba(250, 204, 21, ${0.14 + pulse * 0.12})`
    : 'rgba(250, 204, 21, 0.06)';
  ctx.fill();
  ctx.setLineDash([10, 6]);
  ctx.lineDashOffset = ext.unlocked ? -nowSec * 24 : 0;
  ctx.strokeStyle = ext.unlocked ? '#FACC15' : 'rgba(250, 204, 21, 0.44)';
  ctx.lineWidth = ext.unlocked ? 3.2 : 2.2;
  ctx.stroke();
  ctx.setLineDash([]);

  if (ext.shuttleApproved) {
    const frac = Math.max(0, Math.min(1, 1 - ext.countdownSec / ext.maxCountdownSec));
    ctx.beginPath();
    ctx.arc(ext.x, ext.y, ext.radiusPx + 8, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  ctx.fillStyle = ext.unlocked ? '#FDE047' : 'rgba(250, 204, 21, 0.62)';
  ctx.font = '700 12px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    ext.shuttleApproved
      ? `EXFIL ${Math.ceil(ext.countdownSec)}s`
      : ext.unlocked
        ? 'EXTRACT'
        : 'LOCKED',
    ext.x,
    ext.y,
  );
  ctx.restore();

  // Blue Objective Rectangles with slower live progress bars (0% -> 100%)
  for (const obj of map.objectives) {
    const left = obj.x - obj.width * 0.5;
    const top = obj.y - obj.height * 0.5;
    ctx.save();
    ctx.fillStyle = obj.completed
      ? 'rgba(56, 189, 248, 0.14)'
      : obj.contested
        ? 'rgba(249, 115, 22, 0.22)'
        : 'rgba(56, 189, 248, 0.2)';
    ctx.fillRect(left, top, obj.width, obj.height);

    ctx.strokeStyle = obj.completed
      ? 'rgba(56, 189, 248, 0.52)'
      : obj.contested
        ? '#F97316'
        : '#38BDF8';
    ctx.lineWidth = obj.completed ? 1.8 : 2.6;
    ctx.strokeRect(left, top, obj.width, obj.height);

    ctx.fillStyle = obj.completed ? 'rgba(186, 230, 253, 0.72)' : '#E0F2FE';
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    const pct = Math.round(obj.progress * 100);
    ctx.fillText(obj.completed ? `${obj.label} ✓` : `${obj.label} ${pct}%`, obj.x, obj.y - 7);

    const barW = obj.width - 18;
    const barH = 7;
    const barX = obj.x - barW * 0.5;
    const barY = obj.y + 8;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = obj.completed ? '#22C55E' : obj.contested ? '#F97316' : '#38BDF8';
    ctx.fillRect(barX, barY, barW * obj.progress, barH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);
    ctx.restore();
  }

  // Active Supply Pods (persistent crates units actively walk to!)
  for (const sp of engine.supplyPods) {
    drawSupplyPodIcon(ctx, sp.x, sp.y, sp.chargesRemaining, sp.maxCharges);
  }

  // Active Shield Domes (blocks gunfire & mortar shells)
  for (const sd of engine.shieldDomes) {
    const frac = Math.max(0, sd.remainingSec / sd.maxDurationSec);
    ctx.save();
    ctx.beginPath();
    ctx.arc(sd.x, sd.y, sd.radiusPx, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.1)';
    ctx.fill();
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.42 + 0.25 * Math.sin(nowSec * 6)})`;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sd.x, sd.y, sd.radiusPx + 5, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = '#7DD3FC';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  // Enemy Artillery Warning Circles & Ballistic Mortar Arcs
  for (const sh of engine.artilleryShells) {
    if (sh.elapsedSec < 0) continue;
    ctx.save();
    if (!sh.detonated) {
      const p = Math.max(0, Math.min(1, sh.elapsedSec / sh.flightSec));
      const warnPulse = 0.5 + 0.5 * Math.sin(nowSec * 12);

      // Pulsing red danger circle
      ctx.beginPath();
      ctx.arc(sh.targetX, sh.targetY, sh.radiusPx, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(249, 115, 22, ${0.12 + warnPulse * 0.14})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(244, 63, 94, ${0.72 + warnPulse * 0.28})`;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Shrinking impact timer ring
      ctx.beginPath();
      ctx.arc(sh.targetX, sh.targetY, Math.max(4, sh.radiusPx * (1 - p)), 0, Math.PI * 2);
      ctx.strokeStyle = '#FED7AA';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Visible parabolic ballistic arc from mortar battery to target
      const midX = (sh.originX + sh.targetX) * 0.5;
      const midY = (sh.originY + sh.targetY) * 0.5 - Math.min(190, Math.hypot(sh.targetX - sh.originX, sh.targetY - sh.originY) * 0.34);

      ctx.setLineDash([5, 6]);
      ctx.strokeStyle = 'rgba(251, 146, 60, 0.34)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sh.originX, sh.originY);
      ctx.quadraticCurveTo(midX, midY, sh.targetX, sh.targetY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving shell dot along parabola
      const sx = (1 - p) * (1 - p) * sh.originX + 2 * (1 - p) * p * midX + p * p * sh.targetX;
      const sy = (1 - p) * (1 - p) * sh.originY + 2 * (1 - p) * p * midY + p * p * sh.targetY;
      ctx.beginPath();
      ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = '#FDBA74';
      ctx.fill();
      ctx.strokeStyle = '#7C2D12';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else if (!sh.blockedByShield) {
      const a = Math.max(0, sh.scorchTimerSec / HELL_COMMAND_CONFIG.artillery.scorchDurationSec);
      ctx.beginPath();
      ctx.arc(sh.targetX, sh.targetY, sh.radiusPx * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(2, 6, 23, ${a * 0.5})`;
      ctx.fill();
    }
    ctx.restore();
  }

  // Friendly Orbital Strikes & EMP Pulses
  for (const s of engine.strikes) {
    ctx.save();
    if (!s.detonated) {
      const frac = 1 - Math.max(0, s.remainingSec / s.totalSec);
      const col = s.isEmp ? '#C084FC' : '#F43F5E';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx, 0, Math.PI * 2);
      ctx.fillStyle = s.isEmp
        ? `rgba(192, 132, 252, ${0.08 + frac * 0.14})`
        : `rgba(244, 63, 94, ${0.08 + frac * 0.16})`;
      ctx.fill();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(8, s.radiusPx * (1 - frac)), 0, Math.PI * 2);
      ctx.strokeStyle = s.isEmp ? '#E9D5FF' : '#FDA4AF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '700 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${s.isEmp ? 'EMP' : 'STRIKE'} ${s.remainingSec.toFixed(1)}s`,
        s.x,
        s.y + 4,
      );
    } else if (s.isEmp) {
      const alpha = Math.max(0, s.scorchTimerSec / 2.2);
      const expand = 1 - alpha * 0.35;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx * expand, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(192, 132, 252, ${alpha * 0.78})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    } else {
      const alpha = Math.max(0, s.scorchTimerSec / 6.5);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx * 0.8, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(2, 6, 23, ${alpha * 0.56})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(251, 146, 60, ${alpha * 0.45})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Pulsing Red Breach Flares
  for (const fl of engine.flares) {
    const t = fl.ageSec / fl.durationSec;
    const wave = (nowSec * 1.6) % 1;
    ctx.save();
    ctx.beginPath();
    ctx.arc(fl.x, fl.y, 18 + wave * 68, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(244, 63, 94, ${(1 - wave) * (1 - t * 0.4) * 0.9})`;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fl.x, fl.y, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = '#F43F5E';
    ctx.fill();

    ctx.fillStyle = '#FFE4E6';
    ctx.font = '700 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('BREACH', fl.x, fl.y - 16);
    ctx.restore();
  }

  // Incoming Orbital Drop Pods (Troopers, Supply, Shield, Reinforce)
  for (const pod of engine.pods) {
    const p = Math.max(0, Math.min(1, pod.progress));
    const alt = (1 - p) * 145;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pod.x, pod.y, 9 + (1 - p) * 18, 0, Math.PI * 2);
    ctx.strokeStyle = pod.colorHex;
    ctx.globalAlpha = 0.35 + p * 0.45;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.strokeStyle = pod.colorHex;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(pod.x + alt * 0.32, pod.y - alt);
    ctx.lineTo(pod.x, pod.y - alt * 0.14);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pod.x, pod.y - alt * 0.14, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
  }

  // Melee Cleave Arc VFX
  for (const cl of engine.cleaves) {
    const a = 1 - cl.ageSec / cl.durationSec;
    ctx.save();
    ctx.globalAlpha = a * 0.9;
    ctx.strokeStyle = cl.colorHex;
    ctx.lineWidth = 7 * a;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cl.x, cl.y, cl.radiusPx * (0.72 + (1 - a) * 0.28), cl.angle - 1.0, cl.angle + 1.0);
    ctx.stroke();
    ctx.restore();
  }

  // Weapon Tracers (SMG rapid stream, Sniper beam, Shotgun pellets)
  for (const tr of engine.tracers) {
    const a = 1 - tr.ageSec / tr.durationSec;
    ctx.save();
    ctx.strokeStyle = tr.colorHex;
    ctx.globalAlpha = a;
    ctx.lineWidth = tr.width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tr.x1, tr.y1);
    ctx.lineTo(tr.x2, tr.y2);
    ctx.stroke();
    ctx.restore();
  }

  // Enemy Units with distinct tactical icons (Raider, Brute, Marksman, Artillery)
  for (const en of engine.enemies) {
    const arch = HELL_COMMAND_CONFIG.enemies.archetypes[en.kind];
    drawEnemyIcon(
      ctx,
      en.kind,
      en.x,
      en.y,
      en.angle,
      arch.colorHex,
      en.damageFlashTimer > 0.25,
      en.stunTimerSec > 0,
    );

    if (en.hp < en.maxHp) {
      const bw = en.kind === 'artillery' || en.kind === 'brute' ? 24 : 16;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(en.x - bw * 0.5, en.y - en.radiusPx - 8, bw, 3.5);
      ctx.fillStyle = en.kind === 'artillery' ? '#FB923C' : '#FB7185';
      ctx.fillRect(en.x - bw * 0.5, en.y - en.radiusPx - 8, bw * Math.max(0, en.hp / en.maxHp), 3.5);
    }

    if (en.kind === 'artillery') {
      ctx.fillStyle = '#FDBA74';
      ctx.font = '700 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(en.stunTimerSec > 0 ? 'EMP' : 'MORTAR', en.x, en.y + 22);
    }
  }

  // 4 Autonomous Squad Specialists with distinct weapon icons (SMG, Sniper, Shotgun, Melee)
  for (const tr of engine.troopers) {
    if (!tr.alive || tr.state === 'dropping') continue;
    const wep = WEAPON_CLASSES[tr.weaponId];

    if (tr.buffTimerSec > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, 15.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    drawSquadUnitIcon(
      ctx,
      tr.weaponId,
      tr.x,
      tr.y,
      tr.angle,
      wep.colorHex,
      tr.damageFlashTimer > 0.25,
    );

    // Micro HP bar
    const bw = 24;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(tr.x - bw * 0.5, tr.y - 18, bw, 4);
    const hpRatio = Math.max(0, tr.hp / tr.maxHp);
    ctx.fillStyle = hpRatio > 0.5 ? '#4ADE80' : hpRatio > 0.25 ? '#FACC15' : '#F43F5E';
    ctx.fillRect(tr.x - bw * 0.5, tr.y - 18, bw * hpRatio, 4);

    // Callsign + weapon short label
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 9.5px monospace';
    ctx.textAlign = 'center';
    const label = tr.reloadTimerSec > 0 ? `${tr.callsign} RLD` : `${tr.callsign} ${wep.shortLabel}`;
    ctx.fillText(label, tr.x, tr.y + 21);
  }

  // Interactive Drop-Zone Targeting Reticle (follows mouse/touch!)
  if (engine.targeting?.hoverWorld) {
    const t = engine.targeting;
    const { x, y } = engine.targeting.hoverWorld;
    const ringColor = t.friendlyFireWarning ? '#F97316' : t.accentHex;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, t.radiusPx, 0, Math.PI * 2);
    ctx.fillStyle = t.friendlyFireWarning
      ? 'rgba(249, 115, 22, 0.14)'
      : 'rgba(255, 255, 255, 0.06)';
    ctx.fill();
    ctx.setLineDash([8, 5]);
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.setLineDash([]);

    // Precision crosshair
    ctx.beginPath();
    ctx.moveTo(x - 14, y);
    ctx.lineTo(x + 14, y);
    ctx.moveTo(x, y - 14);
    ctx.lineTo(x, y + 14);
    ctx.stroke();

    ctx.fillStyle = ringColor;
    ctx.font = '700 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      t.friendlyFireWarning ? 'DANGER CLOSE · CLICK TO DROP' : `${t.label.toUpperCase()} · CLICK TO DROP`,
      x,
      y - t.radiusPx - 10,
    );
    ctx.restore();
  }

  // Floating tactical popups
  for (const pop of engine.popups) {
    const t = pop.ageSec / pop.durationSec;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.fillStyle = pop.colorHex;
    ctx.font = '700 11.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(pop.text, pop.x, pop.y - t * 24);
    ctx.restore();
  }

  ctx.restore();
}
