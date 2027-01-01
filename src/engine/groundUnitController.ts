import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import { NAVIGATION_CONFIG } from '@/src/config/navigationConfig';
import { getGroundUnitType, type GroundUnitId } from '@/src/config/units';
import {
  resolveCircleAgainstBuildings,
  type BuildingCollider,
  type ObstacleSpatialGrid,
} from './collision/ObstacleCollision';
import { applyDamageToTarget } from './combatMath';
import { findLandmassAtPoint, findLandmassById, findNearestCoastPointOnLandmass } from './combatSystem';
import { pointInPolygon } from './geometry';
import type { NavGrid } from './navigation/NavGrid';
import type { Pathfinder } from './navigation/Pathfinder';
import type {
  AirportInstance,
  ChunkRuntimeState,
  GroundTargetRef,
  GroundUnit,
  NavalUnit,
  Point,
  StructureInstance,
  SubSectorRuntimeState,
} from './types';

export interface GroundCombatCallbacks {
  onDamageSubSector: (
    subSectorId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    sourceLabel: string,
  ) => void;
  onDamageStructure: (
    structureId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
  ) => void;
  onDamageAirport: (
    airportId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
  ) => void;
  onSquadEmbarked?: (squad: GroundUnit, ship: NavalUnit) => void;
  onSquadDestroyed?: (squad: GroundUnit) => void;
  onFireTracer?: (ownerId: string, colorHex: string, x1: number, y1: number, x2: number, y2: number) => void;
}

/**
 * Pure TypeScript controller for 10-dot Infantry Squads.
 * Each squad is 1 logical entity (`hp`, `dps`, `x`, `y`, `target`) whose visible dots
 * scale cleanly as `Math.ceil((hp / maxHp) * 10)`.
 */
export class GroundUnitController {
  squads: GroundUnit[] = [];
  private idSeq = 1;

  clear() {
    this.squads = [];
    this.idSeq = 1;
  }

  countByFaction(factionId: string): number {
    let c = 0;
    for (const s of this.squads) {
      if (s.ownerId === factionId) c += 1;
    }
    return c;
  }

  countByBarracks(barracksId: string): number {
    let c = 0;
    for (const s of this.squads) {
      if (s.homeBarracksId === barracksId) c += 1;
    }
    return c;
  }

  getSquadById(id: string): GroundUnit | undefined {
    return this.squads.find((s) => s.id === id);
  }

  spawnSquad(params: {
    unitId: GroundUnitId;
    ownerId: string;
    colorHex: string;
    barracks: StructureInstance;
    landmassId: string;
    navGrid?: NavGrid;
    landmassOutline?: readonly Point[];
  }): GroundUnit {
    const spec = getGroundUnitType(params.unitId);
    const angle = (this.idSeq * 1.1) % (Math.PI * 2);
    const spawnPt = params.navGrid
      ? params.navGrid.findSafeBarracksSpawn(
          params.barracks.x,
          params.barracks.y,
          angle,
          params.landmassOutline,
        )
      : {
          x: params.barracks.x + Math.cos(angle) * 16,
          y: params.barracks.y + Math.sin(angle) * 16,
        };
    const squad: GroundUnit = {
      id: `sq-${this.idSeq++}`,
      unitId: params.unitId,
      ownerId: params.ownerId,
      colorHex: params.colorHex,
      homeBarracksId: params.barracks.id,
      landmassId: params.landmassId,
      x: spawnPt.x,
      y: spawnPt.y,
      angle: 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      armor: spec.armor,
      dotCount: spec.dotCount,
      state: 'IDLE',
      target: null,
      embarkedShipId: null,
      fireCooldownSec: 0.2,
      damageFlashTimer: 0,
    };
    this.squads.push(squad);
    return squad;
  }

  commandSquad(
    squadId: string,
    ownerId: string,
    target: GroundTargetRef,
    pathfinder?: Pathfinder,
  ): boolean {
    const squad = this.squads.find((s) => s.id === squadId && s.ownerId === ownerId);
    if (!squad || squad.state === 'EMBARKED') return false;
    squad.target = target;
    squad.state = target.kind === 'ship' ? 'BOARDING' : 'MOVING';
    pathfinder?.clearEntity(squad.id);
    return true;
  }

  damageSquad(squadId: string, attackerId: string, rawDamage: number, armorPiercing: number): boolean {
    const idx = this.squads.findIndex((s) => s.id === squadId);
    if (idx === -1) return false;
    const sq = this.squads[idx];
    if (sq.ownerId === attackerId || sq.state === 'EMBARKED') return false;
    const out = applyDamageToTarget(sq.hp, sq.armor, rawDamage, armorPiercing);
    sq.hp = out.nextHp;
    sq.damageFlashTimer = 1;
    if (out.destroyed) {
      this.squads.splice(idx, 1);
      return true;
    }
    return false;
  }

  /** Computes visible dots (1..10) remaining for a squad based on current HP ratio. */
  static getVisibleDotCount(squad: Pick<GroundUnit, 'hp' | 'maxHp' | 'dotCount'>): number {
    if (squad.hp <= 0 || squad.maxHp <= 0) return 0;
    return Math.max(1, Math.min(squad.dotCount, Math.ceil((squad.hp / squad.maxHp) * squad.dotCount)));
  }

  private findAutoTarget(
    squad: GroundUnit,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    rangeLimit = 360,
  ): GroundTargetRef | null {
    // Priority 1: Enemy squads on same landmass
    let bestSquad: GroundUnit | null = null;
    let bestSquadDist = rangeLimit;
    for (const other of this.squads) {
      if (other.ownerId === squad.ownerId || other.state === 'EMBARKED') continue;
      if (other.landmassId !== squad.landmassId) continue;
      const d = Math.hypot(other.x - squad.x, other.y - squad.y);
      if (d < bestSquadDist) {
        bestSquadDist = d;
        bestSquad = other;
      }
    }
    if (bestSquad) return { kind: 'squad', squadId: bestSquad.id };

    // Priority 2: Enemy structures on same landmass
    let bestStruct: StructureInstance | null = null;
    let bestStructDist = rangeLimit;
    for (const ch of chunks) {
      for (const st of ch.structures) {
        if (st.ownerId === squad.ownerId) continue;
        const sub = subSectorMap.get(st.subSectorId);
        if (!sub || sub.data.landmassId !== squad.landmassId) continue;
        const d = Math.hypot(st.x - squad.x, st.y - squad.y);
        if (d < bestStructDist) {
          bestStructDist = d;
          bestStruct = st;
        }
      }
    }
    if (bestStruct) return { kind: 'structure', structureId: bestStruct.id };

    // Priority 3: Enemy airports on same landmass
    let bestAirport: AirportInstance | null = null;
    let bestApDist = rangeLimit;
    for (const ch of chunks) {
      for (const ap of ch.airports) {
        if (ap.ownerId === squad.ownerId) continue;
        const sub = subSectorMap.get(ap.subSectorId);
        if (!sub || sub.data.landmassId !== squad.landmassId) continue;
        const d = Math.hypot(ap.x - squad.x, ap.y - squad.y);
        if (d < bestApDist) {
          bestApDist = d;
          bestAirport = ap;
        }
      }
    }
    if (bestAirport) return { kind: 'airport', airportId: bestAirport.id };

    // Priority 4: Enemy sub-sectors on same landmass
    let bestSub: SubSectorRuntimeState | null = null;
    let bestSubDist = Infinity;
    for (const sub of subSectorMap.values()) {
      if (!sub.ownerId || sub.ownerId === squad.ownerId) continue;
      if (sub.data.landmassId !== squad.landmassId) continue;
      const d = Math.hypot(sub.data.centroid.x - squad.x, sub.data.centroid.y - squad.y);
      if (d < bestSubDist) {
        bestSubDist = d;
        bestSub = sub;
      }
    }
    return bestSub ? { kind: 'subSector', subSectorId: bestSub.data.id } : null;
  }

  private resolveTargetPos(
    squad: GroundUnit,
    target: GroundTargetRef,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    ships: NavalUnit[],
  ): { pos: Point; attackable: boolean } | null {
    switch (target.kind) {
      case 'point':
        return { pos: { x: target.x, y: target.y }, attackable: false };
      case 'squad': {
        const s = this.squads.find(
          (x) => x.id === target.squadId && x.ownerId !== squad.ownerId && x.state !== 'EMBARKED',
        );
        return s ? { pos: { x: s.x, y: s.y }, attackable: true } : null;
      }
      case 'structure': {
        for (const ch of chunks) {
          const st = ch.structures.find((x) => x.id === target.structureId && x.ownerId !== squad.ownerId);
          if (st) return { pos: { x: st.x, y: st.y }, attackable: true };
        }
        return null;
      }
      case 'airport': {
        for (const ch of chunks) {
          const ap = ch.airports.find((x) => x.id === target.airportId && x.ownerId !== squad.ownerId);
          if (ap) return { pos: { x: ap.x, y: ap.y }, attackable: true };
        }
        return null;
      }
      case 'subSector': {
        const sub = subSectorMap.get(target.subSectorId);
        if (!sub || !sub.ownerId || sub.ownerId === squad.ownerId) return null;
        return { pos: { x: sub.data.centroid.x, y: sub.data.centroid.y }, attackable: true };
      }
      case 'ship': {
        const ship = ships.find(
          (x) => x.id === target.shipId && x.ownerId === squad.ownerId && x.unitId === 'transporter',
        );
        if (!ship) return null;
        return { pos: { x: ship.x, y: ship.y }, attackable: false };
      }
    }
  }

  update(
    dt: number,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    ships: NavalUnit[],
    callbacks: GroundCombatCallbacks,
    obstacles?: ObstacleSpatialGrid,
    pathfinder?: Pathfinder,
    buildings?: readonly BuildingCollider[],
    nowSec = 0,
  ) {
    const squadRadius = ENVIRONMENT_CONFIG.collision.unitRadii.sectorDropSquad;
    const arrivalPx = NAVIGATION_CONFIG.waypointArrivalPx.ground;
    for (let i = this.squads.length - 1; i >= 0; i--) {
      const squad = this.squads[i];
      if (!squad) continue;
      if (squad.damageFlashTimer > 0) {
        squad.damageFlashTimer = Math.max(0, squad.damageFlashTimer - dt * 3.5);
      }
      if (squad.fireCooldownSec > 0) {
        squad.fireCooldownSec = Math.max(0, squad.fireCooldownSec - dt);
      }

      if (squad.state === 'EMBARKED') {
        const ship = ships.find((s) => s.id === squad.embarkedShipId);
        if (!ship) {
          // Transporter destroyed while carrying squad -> squad lost at sea
          this.squads.splice(i, 1);
          pathfinder?.clearEntity(squad.id);
          callbacks.onSquadDestroyed?.(squad);
        } else {
          squad.x = ship.x;
          squad.y = ship.y;
        }
        continue;
      }

      const spec = getGroundUnitType(squad.unitId);

      // Re-resolve current target or pick an auto-target on the same landmass
      let resolved = squad.target
        ? this.resolveTargetPos(squad, squad.target, chunks, subSectorMap, ships)
        : null;
      if (!resolved) {
        squad.target = this.findAutoTarget(squad, chunks, subSectorMap);
        resolved = squad.target
          ? this.resolveTargetPos(squad, squad.target, chunks, subSectorMap, ships)
          : null;
        if (!resolved) {
          squad.state = 'IDLE';
          continue;
        }
      }

      const dx = resolved.pos.x - squad.x;
      const dy = resolved.pos.y - squad.y;
      const dist = Math.hypot(dx, dy);

      // Boarding a friendly Navy Transporter
      if (squad.target?.kind === 'ship') {
        const ship = ships.find(
          (s) => s.id === (squad.target as { kind: 'ship'; shipId: string }).shipId && s.ownerId === squad.ownerId,
        );
        if (!ship || ship.embarkedSquadIds.length >= 2) {
          squad.target = null;
          squad.state = 'IDLE';
          continue;
        }
        squad.state = 'BOARDING';
        const lm = findLandmassById(squad.landmassId, chunks);
        const boardPoint = lm ? findNearestCoastPointOnLandmass(lm, ship) : resolved.pos;
        const distToShip = Math.hypot(ship.x - squad.x, ship.y - squad.y);
        const distToCoast = Math.hypot(boardPoint.x - squad.x, boardPoint.y - squad.y);
        if (distToShip <= spec.boardRangePx + 24 || (distToCoast <= 18 && distToShip <= 95)) {
          squad.state = 'EMBARKED';
          squad.embarkedShipId = ship.id;
          squad.target = null;
          squad.x = ship.x;
          squad.y = ship.y;
          if (!ship.embarkedSquadIds.includes(squad.id)) {
            ship.embarkedSquadIds.push(squad.id);
          }
          pathfinder?.clearEntity(squad.id);
          callbacks.onSquadEmbarked?.(squad, ship);
          continue;
        }
        let moveGoal = boardPoint;
        if (pathfinder) {
          pathfinder.requestPath(squad.id, squad, boardPoint, 'land', nowSec);
          moveGoal = pathfinder.advanceEntityPath(squad.id, squad, arrivalPx) ?? boardPoint;
        }
        this.moveSquadOnLand(
          squad,
          moveGoal,
          spec.speedPxPerSec * dt,
          chunks,
          obstacles,
          buildings,
        );
        continue;
      }

      // Move-to-point order
      if (squad.target?.kind === 'point') {
        if (dist <= 8) {
          squad.target = null;
          squad.state = 'IDLE';
          pathfinder?.clearEntity(squad.id);
          continue;
        }
        squad.state = 'MOVING';
        let moveGoal = resolved.pos;
        if (pathfinder) {
          pathfinder.requestPath(squad.id, squad, resolved.pos, 'land', nowSec);
          moveGoal = pathfinder.advanceEntityPath(squad.id, squad, arrivalPx) ?? resolved.pos;
        }
        this.moveSquadOnLand(
          squad,
          moveGoal,
          spec.speedPxPerSec * dt,
          chunks,
          obstacles,
          buildings,
        );
        continue;
      }

      // Combat engagement against enemy squad, structure, airport, or sub-sector
      if (resolved.attackable && dist <= spec.attackRangePx) {
        squad.state = 'ATTACKING';
        squad.angle = Math.atan2(dy, dx);
        pathfinder?.clearEntity(squad.id);
        if (squad.fireCooldownSec <= 0 && squad.target) {
          squad.fireCooldownSec = spec.fireRateSec;
          callbacks.onFireTracer?.(
            squad.ownerId,
            squad.colorHex,
            squad.x,
            squad.y,
            resolved.pos.x,
            resolved.pos.y,
          );
          if (squad.target.kind === 'squad') {
            const destroyed = this.damageSquad(
              squad.target.squadId,
              squad.ownerId,
              spec.damage,
              spec.armorPiercing,
            );
            if (destroyed) {
              pathfinder?.clearEntity(squad.target.squadId);
              squad.target = null;
            }
          } else if (squad.target.kind === 'structure') {
            callbacks.onDamageStructure(
              squad.target.structureId,
              squad.ownerId,
              spec.damage,
              spec.armorPiercing,
            );
          } else if (squad.target.kind === 'airport') {
            callbacks.onDamageAirport(
              squad.target.airportId,
              squad.ownerId,
              spec.damage,
              spec.armorPiercing,
            );
          } else if (squad.target.kind === 'subSector') {
            callbacks.onDamageSubSector(
              squad.target.subSectorId,
              squad.ownerId,
              spec.damage,
              spec.armorPiercing,
              'INFANTRY',
            );
          }
        }
      } else {
        squad.state = 'MOVING';
        let moveGoal = resolved.pos;
        if (pathfinder) {
          pathfinder.requestPath(squad.id, squad, resolved.pos, 'land', nowSec);
          moveGoal = pathfinder.advanceEntityPath(squad.id, squad, arrivalPx) ?? resolved.pos;
        }
        this.moveSquadOnLand(
          squad,
          moveGoal,
          spec.speedPxPerSec * dt,
          chunks,
          obstacles,
          buildings,
        );
      }
    }

    // Gentle sibling squad separation + final building clamp so squads never stack
    const sepRadius = NAVIGATION_CONFIG.groundSeparationRadiusPx;
    for (let i = 0; i < this.squads.length; i++) {
      const a = this.squads[i];
      if (!a || a.state === 'EMBARKED') continue;
      for (let j = i + 1; j < this.squads.length; j++) {
        const b = this.squads[j];
        if (!b || b.state === 'EMBARKED' || a.landmassId !== b.landmassId) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = dx * dx + dy * dy;
        if (dSq >= sepRadius * sepRadius) continue;
        const d = Math.sqrt(dSq) || 0.01;
        const push = (sepRadius - d) * 0.25;
        const nx = dx / d;
        const ny = dy / d;
        const lm = findLandmassById(a.landmassId, chunks);
        const ax = a.x - nx * push;
        const ay = a.y - ny * push;
        const bx = b.x + nx * push;
        const by = b.y + ny * push;
        if (!lm || pointInPolygon({ x: ax, y: ay }, lm.outline)) {
          a.x = ax;
          a.y = ay;
        }
        if (!lm || pointInPolygon({ x: bx, y: by }, lm.outline)) {
          b.x = bx;
          b.y = by;
        }
      }
      if (obstacles) {
        obstacles.resolveCircleWithBuildings(a, squadRadius, buildings ?? []);
      } else if (buildings && buildings.length > 0) {
        resolveCircleAgainstBuildings(a, squadRadius, buildings);
      }
    }
  }

  private moveSquadOnLand(
    squad: GroundUnit,
    goal: Point,
    maxStep: number,
    chunks: ChunkRuntimeState[],
    obstacles?: ObstacleSpatialGrid,
    buildings?: readonly BuildingCollider[],
  ) {
    const dx = goal.x - squad.x;
    const dy = goal.y - squad.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-3) return;
    const squadRadius = ENVIRONMENT_CONFIG.collision.unitRadii.sectorDropSquad;
    let dirX = dx / dist;
    let dirY = dy / dist;
    if (obstacles) {
      const rep = obstacles.computeSteeringRepulsion(squad.x, squad.y, squadRadius, dirX, dirY);
      const svx = dirX + rep.x * 0.65;
      const svy = dirY + rep.y * 0.65;
      const svLen = Math.hypot(svx, svy) || 1;
      dirX = svx / svLen;
      dirY = svy / svLen;
    }

    const step = Math.min(dist, maxStep);
    const prevX = squad.x;
    const prevY = squad.y;
    const nx = squad.x + dirX * step;
    const ny = squad.y + dirY * step;
    squad.angle = Math.atan2(dirY, dirX);

    const lm = findLandmassById(squad.landmassId, chunks);
    if (!lm || pointInPolygon({ x: nx, y: ny }, lm.outline)) {
      squad.x = nx;
      squad.y = ny;
    } else {
      // Slide safely along the coastline toward goal instead of walking into the ocean
      const hitOther = findLandmassAtPoint({ x: nx, y: ny }, chunks);
      if (hitOther && hitOther.id === squad.landmassId) {
        squad.x = nx;
        squad.y = ny;
      } else {
        const tryX = { x: nx, y: squad.y };
        const tryY = { x: squad.x, y: ny };
        if (pointInPolygon(tryX, lm.outline)) {
          squad.x = nx;
        } else if (pointInPolygon(tryY, lm.outline)) {
          squad.y = ny;
        } else {
          // Abort unreachable point outside landmass
          if (squad.target?.kind === 'point') {
            squad.target = null;
            squad.state = 'IDLE';
          }
        }
      }
    }

    const hitStaticOrBld = obstacles
      ? obstacles.resolveCircleWithBuildings(squad, squadRadius, buildings ?? [])
      : buildings && buildings.length > 0
        ? resolveCircleAgainstBuildings(squad, squadRadius, buildings)
        : false;
    if (hitStaticOrBld) {
      if (lm && !pointInPolygon({ x: squad.x, y: squad.y }, lm.outline)) {
        // Keep squad inside its landmass if obstacle push touched the shoreline
        if (pointInPolygon({ x: prevX, y: squad.y }, lm.outline)) {
          squad.x = prevX;
        } else if (pointInPolygon({ x: squad.x, y: prevY }, lm.outline)) {
          squad.y = prevY;
        } else {
          squad.x = prevX;
          squad.y = prevY;
        }
      }
    }
  }
}
