import { getNavalUnitType, type NavalUnitId } from '@/src/config/navalUnits';
import { NAVIGATION_CONFIG } from '@/src/config/navigationConfig';
import { applyDamageToTarget } from './combatMath';
import {
  computeWaterWaypoints,
  findLandmassById,
  findNearestCoastPointOnLandmass,
  findNearestOpenWaterPoint,
  isPointInAnyLandmass,
} from './combatSystem';
import type { WaterObstacle } from './environment/ObstaclePlacer';
import type { NavGrid } from './navigation/NavGrid';
import type { Pathfinder } from './navigation/Pathfinder';
import type {
  AirUnit,
  ChunkRuntimeState,
  GroundUnit,
  NavalTargetRef,
  NavalUnit,
  Point,
  SubSectorRuntimeState,
} from './types';

function hitsWaterObstacle(
  pt: Point,
  waterObstacles?: readonly WaterObstacle[],
  shipRadius = 10,
): boolean {
  if (!waterObstacles || waterObstacles.length === 0) return false;
  for (let i = 0; i < waterObstacles.length; i++) {
    const o = waterObstacles[i];
    const minDist = o.collisionRadius + shipRadius;
    const dx = pt.x - o.x;
    const dy = pt.y - o.y;
    if (dx * dx + dy * dy < minDist * minDist) return true;
  }
  return false;
}

export interface NavalCombatCallbacks {
  onDamageSubSector: (
    subSectorId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    sourceLabel: string,
  ) => void;
  onDamageJet: (
    jetId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
  ) => void;
  onShipDestroyed?: (ship: NavalUnit) => void;
  onSquadsUnloaded?: (ship: NavalUnit, squadIds: string[], landingPt: Point) => void;
  onFireTracer?: (ownerId: string, colorHex: string, x1: number, y1: number, x2: number, y2: number) => void;
}

function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Pure TypeScript controller for the 4-ship combined-arms Navy Fleet:
 *  - Aircraft Carrier (mobile 4-pad sea airbase)
 *  - Navy Transporter (carries 2 Infantry Squads & auto-unloads at beaches)
 *  - AA Frigate (high fleet anti-air defense)
 *  - Destroyer / Warship (heavy anti-ship & shore bombardment)
 */
export class NavalUnitController {
  ships: NavalUnit[] = [];
  private idSeq = 1;

  clear() {
    this.ships = [];
    this.idSeq = 1;
  }

  countByFaction(factionId: string): number {
    let c = 0;
    for (const s of this.ships) {
      if (s.ownerId === factionId) c += 1;
    }
    return c;
  }

  countByYard(yardId: string): number {
    let c = 0;
    for (const s of this.ships) {
      if (s.homeYardId === yardId) c += 1;
    }
    return c;
  }

  getShipById(id: string): NavalUnit | undefined {
    return this.ships.find((s) => s.id === id);
  }

  getFriendlyCarriers(factionId: string): NavalUnit[] {
    return this.ships.filter((s) => s.ownerId === factionId && s.unitId === 'carrier');
  }

  spawnShip(params: {
    unitId: NavalUnitId;
    ownerId: string;
    colorHex: string;
    yardId: string;
    spawnPt: Point;
    chunks: ChunkRuntimeState[];
    navGrid?: NavGrid;
  }): NavalUnit {
    const spec = getNavalUnitType(params.unitId);
    let finalPt: Point;
    if (params.navGrid) {
      finalPt = params.navGrid.findSafeNavalSpawn(
        params.spawnPt.x,
        params.spawnPt.y,
        this.ships,
        NAVIGATION_CONFIG.navalSeparationRadiusPx,
      );
    } else {
      const openPt = findNearestOpenWaterPoint(params.spawnPt, params.chunks);
      finalPt = openPt;
      for (let attempt = 0; attempt < 8; attempt++) {
        const occupied = this.ships.some(
          (s) => Math.hypot(s.x - finalPt.x, s.y - finalPt.y) < 26,
        );
        if (!occupied) break;
        const ang = (attempt / 8) * Math.PI * 2;
        const cand = { x: openPt.x + Math.cos(ang) * 32, y: openPt.y + Math.sin(ang) * 32 };
        finalPt = findNearestOpenWaterPoint(cand, params.chunks);
      }
    }

    const ship: NavalUnit = {
      id: `ship-${this.idSeq++}`,
      unitId: params.unitId,
      ownerId: params.ownerId,
      colorHex: params.colorHex,
      homeYardId: params.yardId,
      x: finalPt.x,
      y: finalPt.y,
      angle: 0,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      armor: spec.armor,
      state: 'IDLE',
      target: null,
      waypoints: [],
      embarkedSquadIds: [],
      navalFireCooldownSec: 0.2,
      aaFireCooldownSec: 0.2,
      damageFlashTimer: 0,
      pulseTimer: 0.75,
    };
    this.ships.push(ship);
    return ship;
  }

  commandShip(
    shipId: string,
    ownerId: string,
    target: NavalTargetRef,
    chunks: ChunkRuntimeState[],
    pathfinder?: Pathfinder,
  ): boolean {
    const ship = this.ships.find((s) => s.id === shipId && s.ownerId === ownerId);
    if (!ship) return false;
    ship.target = target;
    ship.state = target.kind === 'beach' ? 'UNLOADING' : 'MOVING';

    if (target.kind === 'beach') {
      ship.waypoints = pathfinder
        ? pathfinder.findCoastalDockPath({ x: ship.x, y: ship.y }, target).waypoints
        : computeWaterWaypoints({ x: ship.x, y: ship.y }, target, chunks);
    } else if (target.kind === 'point') {
      ship.waypoints = pathfinder
        ? pathfinder.findWaterPath({ x: ship.x, y: ship.y }, target)
        : computeWaterWaypoints({ x: ship.x, y: ship.y }, target, chunks);
    } else if (target.kind === 'ship') {
      const enemy = this.ships.find((s) => s.id === target.shipId);
      ship.waypoints = enemy
        ? pathfinder
          ? pathfinder.findWaterPath({ x: ship.x, y: ship.y }, { x: enemy.x, y: enemy.y })
          : computeWaterWaypoints({ x: ship.x, y: ship.y }, { x: enemy.x, y: enemy.y }, chunks)
        : [];
    } else {
      ship.waypoints = [];
    }
    return true;
  }

  damageShip(
    shipId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    damageMultiplier = 1,
  ): NavalUnit | null {
    const idx = this.ships.findIndex((s) => s.id === shipId);
    if (idx === -1) return null;
    const ship = this.ships[idx];
    if (ship.ownerId === attackerId) return null;
    const out = applyDamageToTarget(ship.hp, ship.armor, rawDamage, armorPiercing, damageMultiplier);
    ship.hp = out.nextHp;
    ship.damageFlashTimer = 1;
    if (out.destroyed) {
      this.ships.splice(idx, 1);
      return ship;
    }
    return null;
  }

  unloadSquadsAtBeach(
    ship: NavalUnit,
    landmassId: string,
    chunks: ChunkRuntimeState[],
    squads: GroundUnit[],
    navGrid?: NavGrid,
  ): string[] {
    if (ship.embarkedSquadIds.length === 0) return [];
    const lm = findLandmassById(landmassId, chunks);
    if (!lm) return [];
    const landingPt = navGrid
      ? navGrid.findAdjacentBeachLandingPoint({ x: ship.x, y: ship.y }, lm.outline)
      : findNearestCoastPointOnLandmass(lm, { x: ship.x, y: ship.y });
    const unloadedIds: string[] = [];

    ship.embarkedSquadIds.forEach((sqId, idx) => {
      const sq = squads.find((s) => s.id === sqId);
      if (!sq) return;
      sq.state = 'IDLE';
      sq.embarkedShipId = null;
      sq.landmassId = landmassId;
      sq.target = null;
      const ox = landingPt.x + (idx % 2 === 0 ? -8 : 8);
      const oy = landingPt.y + (idx >= 2 ? 8 : -4);
      if (navGrid && navGrid.isWorldPointTraversable(ox, oy, 'land')) {
        sq.x = ox;
        sq.y = oy;
      } else {
        sq.x = landingPt.x;
        sq.y = landingPt.y;
      }
      unloadedIds.push(sqId);
    });
    ship.embarkedSquadIds = [];
    ship.pulseTimer = 0.8;
    return unloadedIds;
  }

  update(
    dt: number,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    jets: AirUnit[],
    squads: GroundUnit[],
    callbacks: NavalCombatCallbacks,
    pathfinder?: Pathfinder,
    waterObstacles?: readonly WaterObstacle[],
  ) {
    const navGrid = pathfinder?.getGrid();
    const arrivalPx = NAVIGATION_CONFIG.waypointArrivalPx.naval;
    for (let i = this.ships.length - 1; i >= 0; i--) {
      const ship = this.ships[i];
      if (!ship) continue;
      const spec = getNavalUnitType(ship.unitId);

      if (ship.damageFlashTimer > 0) {
        ship.damageFlashTimer = Math.max(0, ship.damageFlashTimer - dt * 3.2);
      }
      if (ship.pulseTimer > 0) {
        ship.pulseTimer = Math.max(0, ship.pulseTimer - dt * 2.0);
      }
      if (ship.navalFireCooldownSec > 0) {
        ship.navalFireCooldownSec = Math.max(0, ship.navalFireCooldownSec - dt);
      }
      if (ship.aaFireCooldownSec > 0) {
        ship.aaFireCooldownSec = Math.max(0, ship.aaFireCooldownSec - dt);
      }

      // 1. Auto anti-air defense (AA Frigate excels; Destroyer & Carrier have point-defense)
      if (spec.aaRangePx > 0 && spec.aaDamage > 0 && ship.aaFireCooldownSec <= 0) {
        let bestJet: AirUnit | null = null;
        let bestDist = spec.aaRangePx;
        for (const jet of jets) {
          if (jet.ownerId === ship.ownerId) continue;
          if (jet.state === 'CRASHING' || jet.state === 'REFUELING' || jet.state === 'LANDING') {
            continue;
          }
          const d = Math.hypot(jet.x - ship.x, jet.y - ship.y);
          if (d <= bestDist) {
            bestDist = d;
            bestJet = jet;
          }
        }
        if (bestJet) {
          ship.aaFireCooldownSec = spec.aaFireRateSec;
          ship.pulseTimer = 0.45;
          callbacks.onFireTracer?.(
            ship.ownerId,
            ship.colorHex,
            ship.x,
            ship.y,
            bestJet.x,
            bestJet.y,
          );
          callbacks.onDamageJet(bestJet.id, ship.ownerId, spec.aaDamage, spec.aaArmorPiercing);
        }
      }

      // 2. Auto / manual anti-ship naval cannons (Destroyer hunts enemy fleets)
      let combatShipTarget: NavalUnit | null = null;
      if (spec.navalRangePx > 0 && spec.navalDamage > 0) {
        if (ship.target?.kind === 'ship') {
          const explicit = this.ships.find(
            (s) => s.id === (ship.target as { kind: 'ship'; shipId: string }).shipId && s.ownerId !== ship.ownerId,
          );
          if (explicit) combatShipTarget = explicit;
          else ship.target = null;
        }
        if (!combatShipTarget) {
          let bestDist = spec.navalRangePx;
          for (const other of this.ships) {
            if (other.ownerId === ship.ownerId) continue;
            const d = Math.hypot(other.x - ship.x, other.y - ship.y);
            if (d <= bestDist) {
              bestDist = d;
              combatShipTarget = other;
            }
          }
        }

        if (
          combatShipTarget &&
          ship.navalFireCooldownSec <= 0 &&
          Math.hypot(combatShipTarget.x - ship.x, combatShipTarget.y - ship.y) <= spec.navalRangePx
        ) {
          ship.navalFireCooldownSec = spec.navalFireRateSec;
          ship.pulseTimer = 0.5;
          callbacks.onFireTracer?.(
            ship.ownerId,
            ship.colorHex,
            ship.x,
            ship.y,
            combatShipTarget.x,
            combatShipTarget.y,
          );
          const destroyed = this.damageShip(
            combatShipTarget.id,
            ship.ownerId,
            spec.navalDamage,
            spec.navalArmorPiercing,
            spec.antiShipMultiplier,
          );
          if (destroyed) {
            callbacks.onShipDestroyed?.(destroyed);
            if (ship.target?.kind === 'ship' && ship.target.shipId === destroyed.id) {
              ship.target = null;
            }
          }
        } else if (
          ship.navalFireCooldownSec <= 0 &&
          spec.shoreBombardMultiplier > 0 &&
          ship.target?.kind === 'subSector'
        ) {
          const sub = subSectorMap.get(ship.target.subSectorId);
          if (sub && sub.ownerId && sub.ownerId !== ship.ownerId) {
            const d = Math.hypot(sub.data.centroid.x - ship.x, sub.data.centroid.y - ship.y);
            if (d <= spec.navalRangePx + 30) {
              ship.navalFireCooldownSec = spec.navalFireRateSec;
              callbacks.onFireTracer?.(
                ship.ownerId,
                ship.colorHex,
                ship.x,
                ship.y,
                sub.data.centroid.x,
                sub.data.centroid.y,
              );
              callbacks.onDamageSubSector(
                sub.data.id,
                ship.ownerId,
                spec.navalDamage * spec.shoreBombardMultiplier,
                spec.navalArmorPiercing,
                'WARSHIP',
              );
            }
          }
        }
      }

      // 3. Movement along water-only waypoints
      if (ship.target?.kind === 'beach') {
        const dest = ship.waypoints[0] ?? ship.target;
        const distToGoal = Math.hypot(dest.x - ship.x, dest.y - ship.y);
        const lm = findLandmassById(ship.target.landmassId, chunks);
        const coastPt = lm ? findNearestCoastPointOnLandmass(lm, ship) : ship.target;
        const distToCoast = Math.hypot(coastPt.x - ship.x, coastPt.y - ship.y);

        if (distToCoast <= Math.max(46, spec.unloadCoastDistancePx + 14) || distToGoal <= 24) {
          const unloaded = this.unloadSquadsAtBeach(
            ship,
            ship.target.landmassId,
            chunks,
            squads,
            navGrid,
          );
          if (unloaded.length > 0) {
            callbacks.onSquadsUnloaded?.(ship, unloaded, coastPt);
          }
          ship.target = null;
          ship.waypoints = [];
          ship.state = 'IDLE';
          continue;
        }
      }

      if (ship.target?.kind === 'ship' && combatShipTarget) {
        const d = Math.hypot(combatShipTarget.x - ship.x, combatShipTarget.y - ship.y);
        if (d > spec.navalRangePx * 0.85) {
          if (ship.waypoints.length === 0) {
            ship.waypoints = pathfinder
              ? pathfinder.findWaterPath(
                  { x: ship.x, y: ship.y },
                  { x: combatShipTarget.x, y: combatShipTarget.y },
                )
              : computeWaterWaypoints(
                  { x: ship.x, y: ship.y },
                  { x: combatShipTarget.x, y: combatShipTarget.y },
                  chunks,
                );
          }
        } else {
          ship.waypoints = [];
          ship.state = 'ENGAGING';
          ship.angle = Math.atan2(combatShipTarget.y - ship.y, combatShipTarget.x - ship.x);
          continue;
        }
      }

      if (ship.waypoints.length > 0) {
        const wp = ship.waypoints[0];
        const dx = wp.x - ship.x;
        const dy = wp.y - ship.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= arrivalPx) {
          ship.waypoints.shift();
          if (ship.waypoints.length === 0 && ship.target?.kind === 'point') {
            ship.target = null;
            ship.state = 'IDLE';
          }
          continue;
        }
        const desiredAngle = Math.atan2(dy, dx);
        const maxTurn = spec.turnRateRadPerSec * dt;
        const diff = angleDiff(ship.angle, desiredAngle);
        ship.angle += Math.max(-maxTurn, Math.min(maxTurn, diff));
        const step = Math.min(dist, spec.speedPxPerSec * dt);
        const nx = ship.x + Math.cos(ship.angle) * step;
        const ny = ship.y + Math.sin(ship.angle) * step;
        if (
          !isPointInAnyLandmass({ x: nx, y: ny }, chunks) &&
          !hitsWaterObstacle({ x: nx, y: ny }, waterObstacles, 10)
        ) {
          ship.x = nx;
          ship.y = ny;
        } else {
          // Re-route cleanly around landmass or sea rock if turn radius grazed an obstacle
          const lastGoal = ship.waypoints[ship.waypoints.length - 1];
          ship.waypoints = pathfinder
            ? pathfinder.findWaterPath({ x: ship.x, y: ship.y }, lastGoal)
            : computeWaterWaypoints({ x: ship.x, y: ship.y }, lastGoal, chunks);
        }
      } else if (ship.state !== 'ENGAGING') {
        ship.state = 'IDLE';
      }
    }

    // Gentle ship-to-ship separation keeping fleets cleanly spaced in open water
    const sepRadius = NAVIGATION_CONFIG.navalSeparationRadiusPx;
    for (let i = 0; i < this.ships.length; i++) {
      const a = this.ships[i];
      if (!a) continue;
      for (let j = i + 1; j < this.ships.length; j++) {
        const b = this.ships[j];
        if (!b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = dx * dx + dy * dy;
        if (dSq >= sepRadius * sepRadius) continue;
        const d = Math.sqrt(dSq) || 0.01;
        const push = (sepRadius - d) * 0.25;
        const nx = dx / d;
        const ny = dy / d;
        const ax = a.x - nx * push;
        const ay = a.y - ny * push;
        const bx = b.x + nx * push;
        const by = b.y + ny * push;
        if (
          !isPointInAnyLandmass({ x: ax, y: ay }, chunks) &&
          !hitsWaterObstacle({ x: ax, y: ay }, waterObstacles, 10)
        ) {
          a.x = ax;
          a.y = ay;
        }
        if (
          !isPointInAnyLandmass({ x: bx, y: by }, chunks) &&
          !hitsWaterObstacle({ x: bx, y: by }, waterObstacles, 10)
        ) {
          b.x = bx;
          b.y = by;
        }
      }
    }
  }
}
