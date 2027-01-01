import {
  AIRCRAFT_SPEED_MULTIPLIER,
  getAircraftType,
  type AircraftId,
  type AircraftTargetPriority,
} from '@/src/config/aircraft';
import { COMBAT_CONFIG, getAirportPadWorldPosition } from '@/src/config/combatConfig';
import { getCarrierPadWorldPosition } from '@/src/config/navalUnits';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import { SPRITE_CONFIG } from '@/src/config/graphicsConfig';
import { applyDamageToTarget } from './combatMath';
import { spriteManager } from './spriteManager';
import type {
  AircraftAnimName,
  AircraftTargetRef,
  AirProjectile,
  AirUnit,
  AirportInstance,
  BuildingInstance,
  ChunkRuntimeState,
  NavalUnit,
  Point,
  SubSectorRuntimeState,
} from './types';

export interface AirCombatCallbacks {
  onDamageSubSector: (
    subSectorId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    sourceLabel: string,
  ) => void;
  onDamageAirport: (
    airportId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number,
  ) => void;
  onDamageBuilding: (
    subSectorId: string,
    buildingId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
    structureMultiplier: number,
  ) => void;
  onJetDestroyed: (jet: AirUnit, reason?: 'combat' | 'fuel') => void;
  onJetRelaunched?: (jet: AirUnit) => void;
  onImpactVfx: (x: number, y: number, colorHex: string, kind: 'missile' | 'tracer' | 'precision') => void;
  onFireSfx: (aircraftId: AircraftId) => void;
}

function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function findAirportById(chunks: ChunkRuntimeState[], id: string): AirportInstance | null {
  for (const ch of chunks) {
    const found = ch.airports.find((a) => a.id === id);
    if (found) return found;
  }
  return null;
}

function findSubSectorById(
  subSectorMap: Map<string, SubSectorRuntimeState>,
  id: string,
): SubSectorRuntimeState | null {
  return subSectorMap.get(id) ?? null;
}

function findBuildingById(
  subSectorMap: Map<string, SubSectorRuntimeState>,
  subSectorId: string,
  buildingId: string,
): BuildingInstance | null {
  const sub = subSectorMap.get(subSectorId);
  if (!sub || !sub.building || sub.building.id !== buildingId) return null;
  return sub.building;
}

function setJetAnim(jet: AirUnit, nextAnim: AircraftAnimName) {
  if (jet.animName !== nextAnim) {
    jet.animName = nextAnim;
    jet.animTimeSec = 0;
  }
}

/**
 * Pure TypeScript controller for fighter jets flying across the full 2048x2048 (4-chunk) map,
 * enforcing hangar caps (4 assigned parking pads/airport), fuel & ammo consumption, Winchester RTB,
 * simultaneous refuel+rearm (parked_open), airborne flight (fly_cruise / fly_boost), and death_crash.
 */
export class AirUnitController {
  jets: AirUnit[] = [];
  projectiles: AirProjectile[] = [];
  private idSeq = 1;

  clear() {
    this.jets = [];
    this.projectiles = [];
    this.idSeq = 1;
  }

  countByFaction(factionId: string): number {
    let c = 0;
    for (const j of this.jets) {
      if (j.ownerId === factionId && j.state !== 'CRASHING') c += 1;
    }
    return c;
  }

  countByFactionAndType(factionId: string, aircraftId: AircraftId): number {
    let c = 0;
    for (const j of this.jets) {
      if (j.ownerId === factionId && j.aircraftId === aircraftId && j.state !== 'CRASHING') c += 1;
    }
    return c;
  }

  countRefuelingByFactionAndType(factionId: string, aircraftId: AircraftId): number {
    let c = 0;
    for (const j of this.jets) {
      if (
        j.ownerId === factionId &&
        j.aircraftId === aircraftId &&
        (j.state === 'REFUELING' || j.state === 'LANDING')
      ) {
        c += 1;
      }
    }
    return c;
  }

  countByAirport(airportId: string): number {
    let c = 0;
    for (const j of this.jets) {
      if (j.homeAirportId === airportId && j.state !== 'CRASHING') c += 1;
    }
    return c;
  }

  private findFreePadIndex(airportId: string, excludeJetId?: string): number {
    const padCount = Math.min(
      GAME_CONFIG.airWing.maxJetsPerAirport,
      COMBAT_CONFIG.airport.layout.padOffsets.length,
    );
    const used = new Set<number>();
    for (const j of this.jets) {
      if (j.id !== excludeJetId && j.homeAirportId === airportId && j.state !== 'CRASHING') {
        used.add(j.padIndex);
      }
    }
    for (let idx = 0; idx < padCount; idx++) {
      if (!used.has(idx)) return idx;
    }
    return 0;
  }

  private beginCrash(jet: AirUnit, reason: 'combat' | 'fuel') {
    if (jet.state === 'CRASHING') return;
    const spec = getAircraftType(jet.aircraftId);
    const metaDur = spriteManager.getAnimMeta(spec.spritePackId, 'death_crash')?.durationSec;
    jet.state = 'CRASHING';
    jet.crashReason = reason;
    jet.target = null;
    jet.manualTarget = false;
    jet.stateTimerSec = metaDur ?? SPRITE_CONFIG.defaultCrashDurationSec;
    setJetAnim(jet, 'death_crash');
  }

  /** Allows AA turrets, AA frigates, and warships to damage airborne jets into CRASHING. */
  damageJet(
    jetId: string,
    attackerId: string,
    rawDamage: number,
    armorPiercing: number,
  ): boolean {
    const targetJet = this.jets.find(
      (j) => j.id === jetId && j.ownerId !== attackerId && j.state !== 'CRASHING',
    );
    if (!targetJet) return false;
    const outcome = applyDamageToTarget(targetJet.hp, targetJet.armor, rawDamage, armorPiercing);
    targetJet.hp = outcome.nextHp;
    targetJet.damageFlashTimer = 1;
    if (outcome.destroyed) {
      this.beginCrash(targetJet, 'combat');
      return true;
    }
    return false;
  }

  countByCarrier(carrierId: string): number {
    let c = 0;
    for (const j of this.jets) {
      if (j.homeCarrierId === carrierId && j.state !== 'CRASHING') c += 1;
    }
    return c;
  }

  private findNearestFriendlyCarrier(
    jet: AirUnit,
    ships: NavalUnit[],
  ): NavalUnit | null {
    let best: NavalUnit | null = null;
    let bestDist = Infinity;
    for (const s of ships) {
      if (s.ownerId !== jet.ownerId || s.unitId !== 'carrier') continue;
      if (this.countByCarrier(s.id) >= 4 && jet.homeCarrierId !== s.id) continue;
      const d = Math.hypot(s.x - jet.x, s.y - jet.y);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  reassignJetsFromAirport(
    destroyedAirportId: string,
    ownerId: string,
    chunks: ChunkRuntimeState[],
  ) {
    const cap = GAME_CONFIG.airWing.maxJetsPerAirport;
    const candidates: AirportInstance[] = [];
    for (const ch of chunks) {
      for (const ap of ch.airports) {
        if (ap.ownerId === ownerId && ap.id !== destroyedAirportId) {
          candidates.push(ap);
        }
      }
    }

    for (const jet of this.jets) {
      if (jet.homeAirportId !== destroyedAirportId || jet.state === 'CRASHING') continue;

      let bestOpen: AirportInstance | null = null;
      let bestOpenDist = Infinity;
      let bestAny: AirportInstance | null = null;
      let bestAnyDist = Infinity;

      for (const ap of candidates) {
        const d = Math.hypot(ap.x - jet.x, ap.y - jet.y);
        if (d < bestAnyDist) {
          bestAnyDist = d;
          bestAny = ap;
        }
        if (this.countByAirport(ap.id) < cap && d < bestOpenDist) {
          bestOpenDist = d;
          bestOpen = ap;
        }
      }

      const nextHome = bestOpen ?? bestAny;
      if (nextHome) {
        jet.homeAirportId = nextHome.id;
        jet.originChunkIndex = nextHome.chunkIndex;
        jet.padIndex = this.findFreePadIndex(nextHome.id, jet.id);
        if (jet.state === 'REFUELING' || jet.state === 'LANDING') {
          jet.state = 'RTB';
          setJetAnim(jet, 'fly_cruise');
          jet.trail = [{ x: jet.x, y: jet.y }];
        }
      } else {
        jet.homeAirportId = '';
        if (jet.state === 'REFUELING' || jet.state === 'LANDING' || jet.state === 'RTB') {
          jet.state = 'MISSION';
          setJetAnim(jet, 'fly_cruise');
        }
      }
    }
  }

  spawnJet(params: {
    aircraftId: AircraftId;
    ownerId: string;
    colorHex: string;
    airport: AirportInstance;
    initialTarget?: AircraftTargetRef | null;
  }): AirUnit | null {
    const { aircraftId, ownerId, colorHex, airport, initialTarget } = params;
    if (this.countByAirport(airport.id) >= GAME_CONFIG.airWing.maxJetsPerAirport) {
      return null;
    }
    const spec = getAircraftType(aircraftId);
    const orbitDir: 1 | -1 = this.idSeq % 2 === 0 ? 1 : -1;
    const padIndex = this.findFreePadIndex(airport.id);
    const padPos = getAirportPadWorldPosition(airport, padIndex);
    const jet: AirUnit = {
      id: `jet-${this.idSeq++}`,
      aircraftId,
      ownerId,
      colorHex,
      homeAirportId: airport.id,
      padIndex,
      state: 'LAUNCHING',
      fuel: spec.maxFuel,
      maxFuel: spec.maxFuel,
      ammo: spec.maxAmmo,
      maxAmmo: spec.maxAmmo,
      isWinchester: false,
      animName: 'parked_open',
      animTimeSec: 0,
      stateTimerSec: SPRITE_CONFIG.launchDurationSec,
      attackAnimTimerSec: 0,
      x: padPos.x,
      y: padPos.y,
      angle: -Math.PI / 2,
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      armor: spec.armor,
      fireCooldownSec: 0.25,
      damageFlashTimer: 0,
      target: initialTarget ?? null,
      manualTarget: Boolean(initialTarget),
      orbitDir,
      trail: [{ x: padPos.x, y: padPos.y }],
      originChunkIndex: airport.chunkIndex,
    };
    this.jets.push(jet);
    return jet;
  }

  resolveTargetPosition(
    target: AircraftTargetRef,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    ownerId: string,
  ): Point | null {
    switch (target.kind) {
      case 'air': {
        const enemy = this.jets.find(
          (j) => j.id === target.jetId && j.ownerId !== ownerId && j.state !== 'CRASHING',
        );
        return enemy ? { x: enemy.x, y: enemy.y } : null;
      }
      case 'airport': {
        const ap = findAirportById(chunks, target.airportId);
        return ap && ap.ownerId !== ownerId ? { x: ap.x, y: ap.y } : null;
      }
      case 'building': {
        const b = findBuildingById(subSectorMap, target.subSectorId, target.buildingId);
        return b && b.ownerId && b.ownerId !== ownerId ? { x: b.x, y: b.y } : null;
      }
      case 'subSector': {
        const sub = findSubSectorById(subSectorMap, target.subSectorId);
        if (!sub || !sub.ownerId || sub.ownerId === ownerId) return null;
        return { x: sub.data.centroid.x, y: sub.data.centroid.y };
      }
    }
  }

  private findBestByPriority(
    jet: AirUnit,
    priority: AircraftTargetPriority,
    chunks: ChunkRuntimeState[],
  ): AircraftTargetRef | null {
    if (priority === 'air') {
      let best: AirUnit | null = null;
      let bestDist = Infinity;
      for (const other of this.jets) {
        if (other.ownerId === jet.ownerId || other.state === 'CRASHING') continue;
        const d = Math.hypot(other.x - jet.x, other.y - jet.y);
        if (d < bestDist) {
          bestDist = d;
          best = other;
        }
      }
      return best ? { kind: 'air', jetId: best.id } : null;
    }

    if (priority === 'structure') {
      let best: AircraftTargetRef | null = null;
      let bestScore = Infinity;
      for (const ch of chunks) {
        for (const ap of ch.airports) {
          if (ap.ownerId === jet.ownerId) continue;
          const d = Math.hypot(ap.x - jet.x, ap.y - jet.y) * 0.72;
          if (d < bestScore) {
            bestScore = d;
            best = { kind: 'airport', airportId: ap.id };
          }
        }
        for (const sub of ch.subSectors) {
          const b = sub.building;
          if (!b || !b.ownerId || b.ownerId === jet.ownerId) continue;
          const d = Math.hypot(b.x - jet.x, b.y - jet.y);
          if (d < bestScore) {
            bestScore = d;
            best = { kind: 'building', subSectorId: sub.data.id, buildingId: b.id };
          }
        }
      }
      return best;
    }

    let best: AircraftTargetRef | null = null;
    let bestScore = Infinity;
    for (const ch of chunks) {
      for (const sub of ch.subSectors) {
        if (!sub.ownerId || sub.ownerId === jet.ownerId) continue;
        const d = Math.hypot(sub.data.centroid.x - jet.x, sub.data.centroid.y - jet.y);
        const damagedBonus = sub.hp < sub.maxHp ? 180 : 0;
        const sameChunkBonus = sub.data.chunkIndex === jet.originChunkIndex ? 140 : 0;
        const score = d - damagedBonus - sameChunkBonus;
        if (score < bestScore) {
          bestScore = score;
          best = { kind: 'subSector', subSectorId: sub.data.id };
        }
      }
    }
    return best;
  }

  private selectTargetForJet(jet: AirUnit, chunks: ChunkRuntimeState[]): AircraftTargetRef | null {
    const spec = getAircraftType(jet.aircraftId);
    for (const pri of spec.preferredTargets) {
      const pick = this.findBestByPriority(jet, pri, chunks);
      if (pick) return pick;
    }
    return null;
  }

  update(
    dt: number,
    chunks: ChunkRuntimeState[],
    subSectorMap: Map<string, SubSectorRuntimeState>,
    callbacks: AirCombatCallbacks,
    ships: NavalUnit[] = [],
  ) {
    for (let i = this.jets.length - 1; i >= 0; i--) {
      const jet = this.jets[i];
      const spec = getAircraftType(jet.aircraftId);

      jet.animTimeSec += dt;
      if (jet.damageFlashTimer > 0) jet.damageFlashTimer = Math.max(0, jet.damageFlashTimer - dt * 3.5);
      if (jet.fireCooldownSec > 0) jet.fireCooldownSec = Math.max(0, jet.fireCooldownSec - dt);
      if (jet.attackAnimTimerSec > 0) jet.attackAnimTimerSec = Math.max(0, jet.attackAnimTimerSec - dt);

      // 1. One-shot death_crash animation before removing jet
      if (jet.state === 'CRASHING') {
        setJetAnim(jet, 'death_crash');
        jet.stateTimerSec -= dt;
        const driftSpeed = spec.cruiseSpeedPxPerSec * AIRCRAFT_SPEED_MULTIPLIER * 0.4;
        jet.x += Math.cos(jet.angle) * driftSpeed * dt;
        jet.y += Math.sin(jet.angle) * driftSpeed * dt;
        if (jet.stateTimerSec <= 0) {
          const reason = jet.crashReason ?? 'combat';
          this.jets.splice(i, 1);
          callbacks.onJetDestroyed(jet, reason);
        }
        continue;
      }

      let homeAirport = jet.homeAirportId ? findAirportById(chunks, jet.homeAirportId) : null;
      if (homeAirport && homeAirport.ownerId !== jet.ownerId) homeAirport = null;
      if (!homeAirport && jet.homeAirportId) {
        this.reassignJetsFromAirport(jet.homeAirportId, jet.ownerId, chunks);
        homeAirport = jet.homeAirportId ? findAirportById(chunks, jet.homeAirportId) : null;
      }

      // Check friendly Aircraft Carriers as mobile sea airbases (use closer carrier during RTB/refuel!)
      let activeCarrier: NavalUnit | null = null;
      if (ships.length > 0) {
        const nearestCarrier = this.findNearestFriendlyCarrier(jet, ships);
        if (nearestCarrier) {
          const apDist = homeAirport ? Math.hypot(homeAirport.x - jet.x, homeAirport.y - jet.y) : Infinity;
          const cvDist = Math.hypot(nearestCarrier.x - jet.x, nearestCarrier.y - jet.y);
          if (!homeAirport || jet.homeCarrierId === nearestCarrier.id || cvDist < apDist * 0.85) {
            activeCarrier = nearestCarrier;
            jet.homeCarrierId = nearestCarrier.id;
          }
        }
      }

      const hasHomeBase = Boolean(homeAirport || activeCarrier);
      const padPos = activeCarrier
        ? getCarrierPadWorldPosition(activeCarrier, jet.padIndex)
        : homeAirport
          ? getAirportPadWorldPosition(homeAirport, jet.padIndex)
          : null;

      // 2. LAUNCHING (parked_open spool-up on assigned pad before liftoff)
      if (jet.state === 'LAUNCHING') {
        setJetAnim(jet, 'parked_open');
        jet.stateTimerSec -= dt;
        if (padPos) {
          jet.x = padPos.x;
          jet.y = padPos.y;
          jet.angle = -Math.PI / 2;
          jet.trail = [{ x: padPos.x, y: padPos.y }];
        }
        if (jet.stateTimerSec <= 0) {
          jet.state = 'MISSION';
          setJetAnim(jet, 'fly_cruise');
        }
        continue;
      }

      // 3. LANDING (parked_open touchdown on assigned pad or carrier deck)
      if (jet.state === 'LANDING') {
        setJetAnim(jet, 'parked_open');
        if (!hasHomeBase || !padPos) {
          jet.state = 'MISSION';
          setJetAnim(jet, 'fly_cruise');
        } else {
          jet.x = padPos.x;
          jet.y = padPos.y;
          jet.angle = activeCarrier ? activeCarrier.angle : -Math.PI / 2;
          jet.stateTimerSec -= dt;
          if (jet.stateTimerSec <= 0) {
            jet.state = 'REFUELING';
            setJetAnim(jet, 'parked_open');
            jet.trail = [{ x: padPos.x, y: padPos.y }];
          }
          continue;
        }
      }

      // 4. Docked REFUELING + REARMING (parked_open on assigned pad or carrier deck)
      if (jet.state === 'REFUELING') {
        setJetAnim(jet, 'parked_open');
        if (!hasHomeBase || !padPos) {
          jet.state = 'MISSION';
          setJetAnim(jet, 'fly_cruise');
        } else {
          jet.x = padPos.x;
          jet.y = padPos.y;
          jet.angle = activeCarrier ? activeCarrier.angle : -Math.PI / 2;
          const mult = activeCarrier ? 1.15 : 1.0;
          jet.fuel = Math.min(jet.maxFuel, jet.fuel + spec.refuelRate * mult * dt);
          jet.ammo = Math.min(jet.maxAmmo, jet.ammo + spec.rearmRate * mult * dt);
          if (jet.trail.length > 0) jet.trail = [{ x: padPos.x, y: padPos.y }];
          if (jet.fuel >= jet.maxFuel - 0.001 && jet.ammo >= jet.maxAmmo - 0.001) {
            jet.fuel = jet.maxFuel;
            jet.ammo = jet.maxAmmo;
            jet.isWinchester = false;
            jet.state = 'LAUNCHING';
            jet.stateTimerSec = SPRITE_CONFIG.launchDurationSec;
            setJetAnim(jet, 'parked_open');
            jet.fireCooldownSec = 0.2;
            if (activeCarrier) activeCarrier.pulseTimer = Math.max(activeCarrier.pulseTimer, 0.7);
            else if (homeAirport) homeAirport.pulseTimer = Math.max(homeAirport.pulseTimer, 0.7);
            callbacks.onJetRelaunched?.(jet);
          }
          continue;
        }
      }

      // Airborne fuel consumption scales proportionally with global speed multiplier
      jet.fuel = Math.max(0, jet.fuel - spec.fuelBurnRate * AIRCRAFT_SPEED_MULTIPLIER * dt);
      if (jet.fuel <= 0) {
        this.beginCrash(jet, 'fuel');
        continue;
      }

      const lowFuel = jet.fuel / Math.max(1, jet.maxFuel) <= GAME_CONFIG.airWing.rtbFuelThresholdRatio;
      if (jet.ammo <= 0) {
        jet.isWinchester = true;
      }

      // Trigger RTB on low fuel OR Winchester (out of ammo) whenever a friendly airport or carrier exists
      if (jet.state === 'MISSION' && (lowFuel || jet.isWinchester) && hasHomeBase) {
        jet.state = 'RTB';
        jet.manualTarget = false;
        setJetAnim(jet, 'fly_cruise');
      }

      // 5. Return to base (fly_cruise) toward assigned parking pad or carrier deck
      if (jet.state === 'RTB') {
        setJetAnim(jet, 'fly_cruise');
        if (!hasHomeBase || !padPos) {
          jet.state = 'MISSION';
        } else {
          const dx = padPos.x - jet.x;
          const dy = padPos.y - jet.y;
          const dist = Math.hypot(dx, dy);
          if (dist <= GAME_CONFIG.airWing.rtbDockDistancePx) {
            jet.x = padPos.x;
            jet.y = padPos.y;
            jet.angle = activeCarrier ? activeCarrier.angle : -Math.PI / 2;
            jet.state = 'LANDING';
            jet.stateTimerSec = SPRITE_CONFIG.landingDurationSec;
            setJetAnim(jet, 'parked_open');
            jet.trail = [{ x: padPos.x, y: padPos.y }];
            continue;
          }
          const directAngle = Math.atan2(dy, dx);
          const maxTurn = spec.rtbTurnRateRadPerSec * AIRCRAFT_SPEED_MULTIPLIER * dt;
          const diff = angleDiff(jet.angle, directAngle);
          jet.angle += Math.max(-maxTurn, Math.min(maxTurn, diff));
          const rtbSpeed = spec.cruiseSpeedPxPerSec * AIRCRAFT_SPEED_MULTIPLIER;
          jet.x += Math.cos(jet.angle) * rtbSpeed * dt;
          jet.y += Math.sin(jet.angle) * rtbSpeed * dt;
          jet.trail.push({ x: jet.x, y: jet.y });
          if (jet.trail.length > COMBAT_CONFIG.airCombat.trailMaxPoints) jet.trail.shift();
          continue;
        }
      }

      // 6. Active MISSION (or passive Winchester patrol if no friendly airport remains)
      const canAttack = !jet.isWinchester && jet.ammo >= spec.ammoPerAttack;
      let targetPos =
        canAttack && jet.target
          ? this.resolveTargetPosition(jet.target, chunks, subSectorMap, jet.ownerId)
          : null;

      if (!canAttack) {
        jet.target = null;
        jet.manualTarget = false;
      } else if (!targetPos) {
        jet.manualTarget = false;
        jet.target = this.selectTargetForJet(jet, chunks);
        targetPos = jet.target
          ? this.resolveTargetPosition(jet.target, chunks, subSectorMap, jet.ownerId)
          : null;
      } else if (!jet.manualTarget && spec.preferredTargets[0] === 'air' && jet.target?.kind !== 'air') {
        const airThreat = this.findBestByPriority(jet, 'air', chunks);
        if (airThreat) {
          jet.target = airThreat;
          targetPos = this.resolveTargetPosition(airThreat, chunks, subSectorMap, jet.ownerId);
        }
      }

      let desiredAngle = jet.angle;
      let desiredAnim: AircraftAnimName = 'fly_cruise';

      if (!targetPos) {
        if (homeAirport) {
          const toCX = homeAirport.x - jet.x;
          const toCY = homeAirport.y - jet.y;
          const d = Math.hypot(toCX, toCY);
          const orbitR = COMBAT_CONFIG.airCombat.jetOrbitRadiusPx + 24;
          desiredAngle =
            d > orbitR
              ? Math.atan2(toCY, toCX)
              : Math.atan2(toCY, toCX) + (Math.PI / 2) * jet.orbitDir;
        } else {
          // Passive circling patrol when no airport exists (e.g., Winchester stranded)
          desiredAngle = jet.angle + 0.9 * jet.orbitDir * dt;
        }
      } else {
        const dx = targetPos.x - jet.x;
        const dy = targetPos.y - jet.y;
        const dist = Math.hypot(dx, dy);
        const directAngle = Math.atan2(dy, dx);
        const orbitR = Math.max(46, COMBAT_CONFIG.airCombat.jetOrbitRadiusPx);

        if (dist > spec.attackRangePx * SPRITE_CONFIG.boostDistanceMultiplier) {
          desiredAngle = directAngle;
          desiredAnim = 'fly_boost';
        } else if (dist > spec.attackRangePx * 0.92) {
          desiredAngle = directAngle;
          desiredAnim = jet.target?.kind === 'air' ? 'fly_boost' : 'fly_cruise';
        } else {
          desiredAngle = directAngle + (Math.PI / 2.2) * jet.orbitDir;
          if (dist < orbitR * 0.55) {
            desiredAngle += (Math.PI / 5) * jet.orbitDir;
          }
          desiredAnim = jet.target?.kind === 'air' ? 'fly_boost' : 'fly_cruise';
        }

        if (canAttack && dist <= spec.attackRangePx && jet.fireCooldownSec <= 0 && jet.target) {
          jet.fireCooldownSec = spec.fireRateSec;
          jet.ammo = Math.max(0, jet.ammo - spec.ammoPerAttack);
          jet.attackAnimTimerSec = 0.65;
          desiredAnim = 'fly_boost';

          const projSpeed = COMBAT_CONFIG.airCombat.tracerSpeedPxPerSec;
          const nx = dist > 1 ? dx / dist : Math.cos(jet.angle);
          const ny = dist > 1 ? dy / dist : Math.sin(jet.angle);
          this.projectiles.push({
            id: `proj-${this.idSeq++}`,
            kind: spec.projectileKind,
            ownerId: jet.ownerId,
            colorHex: spec.stealthTrail ? spec.accentHex : jet.colorHex,
            x: jet.x + Math.cos(jet.angle) * 14,
            y: jet.y + Math.sin(jet.angle) * 14,
            vx: nx * projSpeed,
            vy: ny * projSpeed,
            targetX: targetPos.x,
            targetY: targetPos.y,
            target: { ...jet.target },
            rawDamage: spec.damage,
            armorPiercing: spec.armorPiercing,
            structureBonusMultiplier: spec.structureBonusMultiplier,
            lifeSec: 0,
            maxLifeSec: 0.95,
          });
          callbacks.onFireSfx(jet.aircraftId);

          if (jet.ammo <= 0) {
            jet.isWinchester = true;
            if (homeAirport) {
              jet.state = 'RTB';
              jet.manualTarget = false;
              desiredAnim = 'fly_cruise';
            }
          }
        }
      }

      if (jet.attackAnimTimerSec > 0 && jet.state === 'MISSION') {
        desiredAnim = 'fly_boost';
      }
      setJetAnim(jet, desiredAnim);

      const maxTurn = spec.turnRateRadPerSec * AIRCRAFT_SPEED_MULTIPLIER * dt;
      const diff = angleDiff(jet.angle, desiredAngle);
      jet.angle += Math.max(-maxTurn, Math.min(maxTurn, diff));
      const speedPx =
        (jet.animName === 'fly_boost' ? spec.boostSpeedPxPerSec : spec.cruiseSpeedPxPerSec) *
        AIRCRAFT_SPEED_MULTIPLIER;
      jet.x += Math.cos(jet.angle) * speedPx * dt;
      jet.y += Math.sin(jet.angle) * speedPx * dt;
      jet.trail.push({ x: jet.x, y: jet.y });
      if (jet.trail.length > COMBAT_CONFIG.airCombat.trailMaxPoints) jet.trail.shift();
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.lifeSec += dt;
      const livePos = this.resolveTargetPosition(p.target, chunks, subSectorMap, p.ownerId);
      if (livePos) {
        p.targetX = livePos.x;
        p.targetY = livePos.y;
      }

      const dx = p.targetX - p.x;
      const dy = p.targetY - p.y;
      const dist = Math.hypot(dx, dy);
      const step = Math.hypot(p.vx, p.vy) * dt;

      if (dist <= Math.max(14, step) || p.lifeSec >= p.maxLifeSec) {
        if (livePos) {
          this.applyProjectileHit(p, callbacks);
          callbacks.onImpactVfx(p.targetX, p.targetY, p.colorHex, p.kind);
        }
        this.projectiles.splice(i, 1);
      } else {
        const speed = Math.hypot(p.vx, p.vy);
        p.vx = (dx / dist) * speed;
        p.vy = (dy / dist) * speed;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
  }

  private applyProjectileHit(proj: AirProjectile, callbacks: AirCombatCallbacks) {
    const t = proj.target;
    if (t.kind === 'air') {
      const targetJet = this.jets.find(
        (j) => j.id === t.jetId && j.ownerId !== proj.ownerId && j.state !== 'CRASHING',
      );
      if (!targetJet) return;
      const outcome = applyDamageToTarget(
        targetJet.hp,
        targetJet.armor,
        proj.rawDamage,
        proj.armorPiercing,
      );
      targetJet.hp = outcome.nextHp;
      targetJet.damageFlashTimer = 1;
      if (outcome.destroyed) {
        this.beginCrash(targetJet, 'combat');
      }
      return;
    }

    if (t.kind === 'subSector') {
      callbacks.onDamageSubSector(
        t.subSectorId,
        proj.ownerId,
        proj.rawDamage,
        proj.armorPiercing,
        proj.kind === 'precision' ? 'F-35' : proj.kind === 'missile' ? 'F-15' : 'F-22',
      );
      return;
    }

    if (t.kind === 'airport') {
      callbacks.onDamageAirport(
        t.airportId,
        proj.ownerId,
        proj.rawDamage,
        proj.armorPiercing,
        proj.structureBonusMultiplier,
      );
      return;
    }

    if (t.kind === 'building') {
      callbacks.onDamageBuilding(
        t.subSectorId,
        t.buildingId,
        proj.ownerId,
        proj.rawDamage,
        proj.armorPiercing,
        proj.structureBonusMultiplier,
      );
    }
  }
}
