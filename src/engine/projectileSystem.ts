import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import type { Point } from './types';

export interface ArtilleryShell {
  id: string;
  attackerId: string;
  colorHex: string;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  targetSubSectorId: string;
  rawDamage: number;
  armorPiercing: number;
  progress: number;
  durationSec: number;
  arcHeightPx: number;
  trail: Point[];
}

export class ProjectileSystem {
  readonly shells: ArtilleryShell[] = [];
  private seq = 1;

  clear() {
    this.shells.length = 0;
  }

  launchShell(params: {
    attackerId: string;
    colorHex: string;
    origin: Point;
    target: Point;
    targetSubSectorId: string;
    rawDamage?: number;
    armorPiercing?: number;
  }): ArtilleryShell {
    const dist = Math.hypot(params.target.x - params.origin.x, params.target.y - params.origin.y);
    const speed = Math.max(120, COMBAT_CONFIG.artillery.speedPxPerSec);
    const durationSec = Math.max(0.32, dist / speed);
    const arcHeightPx = Math.max(
      COMBAT_CONFIG.artillery.minArcHeightPx,
      dist * COMBAT_CONFIG.artillery.arcHeightFactor,
    );

    const shell: ArtilleryShell = {
      id: `art-${this.seq++}`,
      attackerId: params.attackerId,
      colorHex: params.colorHex,
      originX: params.origin.x,
      originY: params.origin.y,
      targetX: params.target.x,
      targetY: params.target.y,
      targetSubSectorId: params.targetSubSectorId,
      rawDamage: params.rawDamage ?? COMBAT_CONFIG.artillery.rawDamage,
      armorPiercing: params.armorPiercing ?? COMBAT_CONFIG.artillery.armorPiercing,
      progress: 0,
      durationSec,
      arcHeightPx,
      trail: [{ x: params.origin.x, y: params.origin.y }],
    };
    this.shells.push(shell);
    return shell;
  }

  static evaluatePosition(shell: ArtilleryShell): {
    groundX: number;
    groundY: number;
    x: number;
    y: number;
    angle: number;
  } {
    const t = Math.max(0, Math.min(1, shell.progress));
    const dx = shell.targetX - shell.originX;
    const dy = shell.targetY - shell.originY;
    const groundX = shell.originX + dx * t;
    const groundY = shell.originY + dy * t;
    const arcOffset = Math.sin(Math.PI * t) * shell.arcHeightPx;
    const x = groundX;
    const y = groundY - arcOffset;

    // Velocity tangent along parabolic arc for crisp shell nose orientation
    const vx = dx;
    const vy = dy - Math.PI * Math.cos(Math.PI * t) * shell.arcHeightPx;
    const angle = Math.atan2(vy, vx);
    return { groundX, groundY, x, y, angle };
  }

  update(dt: number, onImpact: (shell: ArtilleryShell) => void) {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const shell = this.shells[i];
      shell.progress = Math.min(1, shell.progress + dt / Math.max(0.05, shell.durationSec));
      const pos = ProjectileSystem.evaluatePosition(shell);
      shell.trail.push({ x: pos.x, y: pos.y });
      if (shell.trail.length > COMBAT_CONFIG.artillery.trailMaxPoints) {
        shell.trail.shift();
      }
      if (shell.progress >= 1) {
        this.shells.splice(i, 1);
        onImpact(shell);
      }
    }
  }
}
