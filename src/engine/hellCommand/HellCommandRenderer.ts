import type { HellCommandEngine } from './HellCommandEngine';

function drawPolygon(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>) {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

/**
 * Pure canvas renderer for HELL COMMAND orbital tactical display.
 * Scales the 1400×900 world cleanly inside any desktop or mobile viewport.
 */
export function renderHellCommandCanvas(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  engine: HellCommandEngine,
) {
  const { map } = engine;
  const nowSec = engine.getElapsedSec();

  // Deep tactical sea backdrop
  ctx.fillStyle = '#090D14';
  ctx.fillRect(0, 0, viewW, viewH);

  // Compute responsive letterbox-free fit scale
  const pad = 16;
  const scale = Math.min((viewW - pad * 2) / map.width, (viewH - pad * 2) / map.height);
  const offsetX = (viewW - map.width * scale) * 0.5;
  const offsetY = (viewH - map.height * scale) * 0.5;

  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  // Subtle orbital radar grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1 / scale;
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

  // Soft coastal glow ring
  drawPolygon(ctx, map.landmass);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.lineWidth = 18;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Landmass fill
  drawPolygon(ctx, map.landmass);
  ctx.fillStyle = '#151E2B';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Inner elevation contour
  drawPolygon(ctx, map.contour);
  ctx.fillStyle = 'rgba(30, 41, 59, 0.52)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Subtle patrol route lines (faint red dashed)
  ctx.save();
  ctx.setLineDash([5, 7]);
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.14)';
  ctx.lineWidth = 1.4;
  for (const route of map.patrolRoutes) {
    if (route.length < 2) continue;
    ctx.beginPath();
    ctx.moveTo(route[0].x, route[0].y);
    for (let i = 1; i < route.length; i++) ctx.lineTo(route[i].x, route[i].y);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  // Safe Drop Zone
  const dz = map.dropZone;
  ctx.save();
  ctx.beginPath();
  ctx.arc(dz.x, dz.y, dz.radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(34, 197, 94, 0.08)';
  ctx.fill();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.5)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(134, 239, 172, 0.78)';
  ctx.font = '700 11px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('DROP', dz.x, dz.y + dz.radiusPx + 14);
  ctx.restore();

  // Yellow Extraction Zone (locked until all Blue Objectives complete)
  const ext = map.extractionZone;
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 5);
  ctx.beginPath();
  ctx.arc(ext.x, ext.y, ext.radiusPx, 0, Math.PI * 2);
  ctx.fillStyle = ext.unlocked
    ? `rgba(250, 204, 21, ${0.14 + pulse * 0.12})`
    : 'rgba(250, 204, 21, 0.06)';
  ctx.fill();
  ctx.setLineDash([10, 6]);
  ctx.lineDashOffset = ext.unlocked ? -nowSec * 28 : 0;
  ctx.strokeStyle = ext.unlocked ? '#FACC15' : 'rgba(250, 204, 21, 0.45)';
  ctx.lineWidth = ext.unlocked ? 3.2 : 2.2;
  ctx.stroke();
  ctx.setLineDash([]);

  // Outer countdown progress ring when shuttle approved
  if (ext.shuttleApproved) {
    const frac = Math.max(0, Math.min(1, 1 - ext.countdownSec / ext.maxCountdownSec));
    ctx.beginPath();
    ctx.arc(ext.x, ext.y, ext.radiusPx + 8, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
    ctx.strokeStyle = '#FACC15';
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  ctx.fillStyle = ext.unlocked ? '#FDE047' : 'rgba(250, 204, 21, 0.65)';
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

  // Blue Objective Rectangles with live progress bars (0% -> 100%)
  for (const obj of map.objectives) {
    const left = obj.x - obj.width * 0.5;
    const top = obj.y - obj.height * 0.5;
    ctx.save();
    ctx.fillStyle = obj.completed
      ? 'rgba(56, 189, 248, 0.14)'
      : obj.contested
        ? 'rgba(249, 115, 22, 0.2)'
        : 'rgba(56, 189, 248, 0.22)';
    ctx.fillRect(left, top, obj.width, obj.height);

    ctx.strokeStyle = obj.completed
      ? 'rgba(56, 189, 248, 0.5)'
      : obj.contested
        ? '#F97316'
        : '#38BDF8';
    ctx.lineWidth = obj.completed ? 1.8 : 2.6;
    ctx.strokeRect(left, top, obj.width, obj.height);

    // Label
    ctx.fillStyle = obj.completed ? 'rgba(186, 230, 253, 0.7)' : '#E0F2FE';
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(obj.completed ? `${obj.label} ✓` : obj.label, obj.x, obj.y - 6);

    // Progress bar inside objective rectangle
    const barW = obj.width - 18;
    const barH = 7;
    const barX = obj.x - barW * 0.5;
    const barY = obj.y + 8;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = obj.completed ? '#22C55E' : obj.contested ? '#F97316' : '#38BDF8';
    ctx.fillRect(barX, barY, barW * obj.progress, barH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX, barY, barW, barH);
    ctx.restore();
  }

  // Orbital strike scorch craters & warning reticles
  for (const s of engine.strikes) {
    ctx.save();
    if (!s.detonated) {
      const frac = 1 - Math.max(0, s.remainingSec / s.totalSec);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(244, 63, 94, ${0.09 + frac * 0.16})`;
      ctx.fill();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = '#F43F5E';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.setLineDash([]);

      // Shrinking lock ring
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx * Math.max(0.1, 1 - frac), 0, Math.PI * 2);
      ctx.strokeStyle = '#FDA4AF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#FFE4E6';
      ctx.font = '700 12px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`STRIKE ${s.remainingSec.toFixed(1)}s`, s.x, s.y + 4);
    } else {
      const alpha = Math.max(0, s.scorchTimerSec / 6);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radiusPx * 0.85, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(2, 6, 23, ${alpha * 0.55})`;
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
    const wave = (nowSec * 1.8) % 1;
    ctx.save();
    ctx.beginPath();
    ctx.arc(fl.x, fl.y, 18 + wave * 68, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(244, 63, 94, ${(1 - wave) * (1 - t * 0.4) * 0.9})`;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(fl.x, fl.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#F43F5E';
    ctx.fill();

    ctx.fillStyle = '#FFE4E6';
    ctx.font = '700 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('BREACH', fl.x, fl.y - 16);
    ctx.restore();
  }

  // Dashed blue movement routes from each alive squad trooper to its current goal
  // plus faint curved tactical route chain through remaining objectives -> extraction
  ctx.save();
  const incompleteObjs = map.objectives.filter((o) => !o.completed);
  const aliveTroopers = engine.troopers.filter((t) => t.alive && t.state !== 'dropping');
  if (aliveTroopers.length > 0 && (incompleteObjs.length > 0 || ext.unlocked)) {
    const squadCenter = aliveTroopers.reduce(
      (acc, t) => ({ x: acc.x + t.x / aliveTroopers.length, y: acc.y + t.y / aliveTroopers.length }),
      { x: 0, y: 0 },
    );
    const drawCurvedArrow = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      alpha: number,
      dashOffset: number,
    ) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dist = Math.hypot(dx, dy);
      if (dist < 24) return;
      const nx = -dy / dist;
      const ny = dx / dist;
      const curve = Math.min(34, dist * 0.12);
      const cx = (ax + bx) * 0.5 + nx * curve;
      const cy = (ay + by) * 0.5 + ny * curve;

      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = dashOffset;
      ctx.strokeStyle = `rgba(56, 189, 248, ${alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(cx, cy, bx, by);
      ctx.stroke();

      // Arrowhead near destination
      const t = 0.86;
      const px = (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx;
      const py = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by;
      const ang = Math.atan2(by - cy, bx - cx);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - Math.cos(ang - 0.5) * 9, py - Math.sin(ang - 0.5) * 9);
      ctx.moveTo(px, py);
      ctx.lineTo(px - Math.cos(ang + 0.5) * 9, py - Math.sin(ang + 0.5) * 9);
      ctx.stroke();
    };

    const waypoints = [...incompleteObjs.map((o) => ({ x: o.x, y: o.y }))];
    if (waypoints.length === 0 && ext.unlocked) {
      waypoints.push({ x: ext.x, y: ext.y });
    }
    let prev = squadCenter;
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      drawCurvedArrow(
        prev.x,
        prev.y,
        wp.x,
        wp.y,
        i === 0 ? 0.58 : 0.28,
        i === 0 ? -nowSec * 22 : 0,
      );
      prev = wp;
    }
  }

  ctx.setLineDash([5, 5]);
  ctx.lineDashOffset = 0;
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
  ctx.lineWidth = 1.4;
  for (const tr of engine.troopers) {
    if (!tr.alive || !tr.targetPos || tr.state === 'dropping') continue;
    ctx.beginPath();
    ctx.moveTo(tr.x, tr.y);
    ctx.lineTo(tr.targetPos.x, tr.targetPos.y);
    ctx.stroke();
  }
  ctx.restore();

  // Incoming Orbital Drop Pods
  for (const pod of engine.pods) {
    const p = Math.max(0, Math.min(1, pod.progress));
    const alt = (1 - p) * 140;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pod.x, pod.y, 8 + (1 - p) * 18, 0, Math.PI * 2);
    ctx.strokeStyle = pod.colorHex;
    ctx.globalAlpha = 0.35 + p * 0.45;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.strokeStyle = pod.colorHex;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(pod.x + alt * 0.35, pod.y - alt);
    ctx.lineTo(pod.x, pod.y - alt * 0.15);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(pod.x, pod.y - alt * 0.15, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();
  }

  // Weapon Tracers
  for (const tr of engine.tracers) {
    const a = 1 - tr.ageSec / tr.durationSec;
    ctx.save();
    ctx.strokeStyle = tr.colorHex;
    ctx.globalAlpha = a;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tr.x1, tr.y1);
    ctx.lineTo(tr.x2, tr.y2);
    ctx.stroke();
    ctx.restore();
  }

  // Red Enemy Patrol / Breach Units
  for (const en of engine.enemies) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(en.x, en.y, en.isBreachWave ? 6.5 : 5.5, 0, Math.PI * 2);
    ctx.fillStyle = en.damageFlashTimer > 0.25 ? '#FFFFFF' : '#F43F5E';
    ctx.fill();
    ctx.strokeStyle = '#090D14';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (en.hp < en.maxHp) {
      const bw = 14;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(en.x - bw * 0.5, en.y - 11, bw, 3);
      ctx.fillStyle = '#FB7185';
      ctx.fillRect(en.x - bw * 0.5, en.y - 11, bw * Math.max(0, en.hp / en.maxHp), 3);
    }
    ctx.restore();
  }

  // 4 Green Autonomous Squad Units (V1..V4) with micro HP bars & callsigns
  for (const tr of engine.troopers) {
    if (!tr.alive || tr.state === 'dropping') continue;
    ctx.save();
    if (tr.buffTimerSec > 0) {
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, 13, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.6)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    // Crisp green dot
    ctx.beginPath();
    ctx.arc(tr.x, tr.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = tr.damageFlashTimer > 0.25 ? '#FFFFFF' : '#22C55E';
    ctx.fill();
    ctx.strokeStyle = '#DCFCE7';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Micro HP bar
    const bw = 22;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(tr.x - bw * 0.5, tr.y - 16, bw, 4);
    const hpRatio = Math.max(0, tr.hp / tr.maxHp);
    ctx.fillStyle = hpRatio > 0.5 ? '#4ADE80' : hpRatio > 0.25 ? '#FACC15' : '#F43F5E';
    ctx.fillRect(tr.x - bw * 0.5, tr.y - 16, bw * hpRatio, 4);

    // Callsign
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(tr.callsign, tr.x, tr.y + 19);
    ctx.restore();
  }

  // Floating tactical popups
  for (const pop of engine.popups) {
    const t = pop.ageSec / pop.durationSec;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - t);
    ctx.fillStyle = pop.colorHex;
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(pop.text, pop.x, pop.y - t * 24);
    ctx.restore();
  }

  ctx.restore();
}
