import { describe, expect, it } from 'bun:test';
import { GAME_MODES, GAME_MODE_LIST, getGameMode } from '@/src/config/gameModes';
import { HELL_COMMAND_CONFIG } from '@/src/config/hellCommandConfig';
import { pointInPolygon } from '@/src/engine/geometry';
import { HellCommandEngine } from './HellCommandEngine';
import { generateHellCommandMap } from './HellCommandMapGen';

describe('Game Modes Registry', () => {
  it('registers sector-drop and hell-command routes cleanly', () => {
    expect(GAME_MODES['sector-drop'].route).toBe('/');
    expect(GAME_MODES['hell-command'].route).toBe('/hell-command');
    expect(getGameMode('hell-command').kind).toBe('event');
    expect(GAME_MODE_LIST.length).toBeGreaterThanOrEqual(2);
  });
});

describe('HellCommandMapGen', () => {
  it('generates 1 organic landmass, edge drop zone, 3-5 spaced blue objectives, and locked yellow extraction', () => {
    for (const seed of [104729, 442913, 881237, 519201]) {
      const map = generateHellCommandMap(seed);
      expect(map.landmass.length).toBeGreaterThanOrEqual(16);
      expect(map.objectives.length).toBeGreaterThanOrEqual(HELL_COMMAND_CONFIG.mission.minObjectives);
      expect(map.objectives.length).toBeLessThanOrEqual(HELL_COMMAND_CONFIG.mission.maxObjectives);
      expect(map.extractionZone.unlocked).toBe(false);
      expect(map.patrolRoutes.length).toBe(HELL_COMMAND_CONFIG.enemies.initialPatrolGroups);

      expect(pointInPolygon(map.dropZone, map.landmass)).toBe(true);
      expect(pointInPolygon(map.extractionZone, map.landmass)).toBe(true);
      for (const obj of map.objectives) {
        expect(pointInPolygon({ x: obj.x, y: obj.y }, map.landmass)).toBe(true);
        expect(obj.progress).toBe(0);
        expect(obj.completed).toBe(false);
      }
    }
  });

  it('produces distinct layouts for different seeds', () => {
    const a = generateHellCommandMap(111111);
    const b = generateHellCommandMap(999999);
    const sameDrop = a.dropZone.x === b.dropZone.x && a.dropZone.y === b.dropZone.y;
    const sameExt =
      a.extractionZone.x === b.extractionZone.x && a.extractionZone.y === b.extractionZone.y;
    expect(sameDrop && sameExt).toBe(false);
  });
});

describe('HellCommandEngine', () => {
  function advance(engine: HellCommandEngine, seconds: number, step = 0.05) {
    const ticks = Math.ceil(seconds / step);
    for (let i = 0; i < ticks; i++) {
      engine.step(step);
    }
  }

  it('spawns 4 V1-V4 troopers in drop pods and transitions to playing after touchdown', () => {
    const engine = new HellCommandEngine(123456);
    expect(engine.getPhase()).toBe('dropping');
    expect(engine.troopers.map((t) => t.callsign)).toEqual(['V1', 'V2', 'V3', 'V4']);
    expect(engine.troopers.every((t) => t.alive && t.state === 'dropping')).toBe(true);

    advance(engine, 2.2);
    expect(engine.getPhase()).toBe('playing');
    expect(engine.troopers.every((t) => t.state !== 'dropping')).toBe(true);
  });

  it('triggers breach flare, alert banner, reinforcement wave, and orbital-strike request', () => {
    const engine = new HellCommandEngine(222222);
    engine.enemies = []; // Prevent ambient patrol breach from consuming cooldown during setup
    advance(engine, 4.5); // Let initial drop + breachCooldownSec expire
    const enemiesBefore = engine.enemies.length;
    const ok = engine.triggerBreachAt(engine.map.center.x, engine.map.center.y);
    expect(ok).toBe(true);
    expect(engine.flares.length).toBeGreaterThanOrEqual(1);
    expect(engine.getBreachAlertText()).toBe('BREACH DETECTED!');
    expect(engine.enemies.length).toBeGreaterThan(enemiesBefore);
    expect(engine.requests.some((r) => r.type === 'orbital-strike')).toBe(true);
  });

  it('approving orbital-strike deducts energy, detonates after delay, kills enemies, and applies friendly fire', () => {
    const engine = new HellCommandEngine(333333);
    advance(engine, 2.0);
    const t0 = engine.troopers[0];
    // Move all other troopers far away, keep t0 right at strike center
    const sx = engine.map.center.x;
    const sy = engine.map.center.y;
    t0.x = sx;
    t0.y = sy;
    t0.hp = t0.maxHp;

    engine.enemies = [
      {
        id: 'en-test',
        groupId: 'g-test',
        x: sx + 8,
        y: sy + 6,
        angle: 0,
        hp: 40,
        maxHp: 40,
        state: 'alert',
        fireCooldownSec: 5,
        damageFlashTimer: 0,
        patrolWaypoints: [{ x: sx, y: sy }],
        waypointIndex: 0,
        isBreachWave: true,
      },
    ];

    const startEnergy = engine.getEnergy();
    const req = engine.enqueueRequest('orbital-strike', t0, sx, sy, 'Test danger close');
    expect(req).not.toBeNull();
    expect(req!.friendlyFireRisk).toBe(true);

    const approved = engine.approveRequest(req!.id);
    expect(approved).toBe(true);
    expect(engine.getEnergy()).toBeLessThan(startEnergy);
    expect(engine.getSnapshot().cooldowns['orbital-strike']).toBeGreaterThan(0);

    // Freeze movement away from blast briefly by stepping right up to detonation while resetting t0 inside blast
    advance(engine, HELL_COMMAND_CONFIG.orbitalStrike.impactDelaySec - 0.1);
    t0.x = sx;
    t0.y = sy;
    advance(engine, 0.25);

    expect(engine.enemies.find((e) => e.id === 'en-test')).toBeUndefined();
    expect(t0.hp).toBeLessThan(t0.maxHp);
    expect(engine.getSnapshot().requestsApproved).toBe(1);
  });

  it('rejecting a request preserves energy and handles move-auth delay & extraction re-request', () => {
    const engine = new HellCommandEngine(444444);
    engine.enemies = []; // Prevent auto-queued move-auth from colliding with deterministic test
    advance(engine, 2.0);
    const obj = engine.map.objectives[0];
    const lead = engine.troopers[0];
    const startEnergy = engine.getEnergy();

    const moveReq = engine.enqueueRequest('move-auth', lead, obj.x, obj.y, 'Push?', {
      targetObjectiveId: obj.id,
    });
    expect(moveReq).not.toBeNull();
    expect(engine.rejectRequest(moveReq!.id)).toBe(true);
    expect(engine.getEnergy()).toBeGreaterThanOrEqual(startEnergy);
    expect(obj.holdDelaySec).toBe(HELL_COMMAND_CONFIG.squad.cautionDelaySec);
    expect(engine.getSnapshot().requestsRejected).toBe(1);

    // Complete all objectives and test rejecting extraction shuttle allows re-requesting
    for (const o of engine.map.objectives) {
      o.completed = true;
      o.progress = 1;
    }
    engine.map.extractionZone.unlocked = true;
    engine.map.extractionZone.shuttleRequested = true;
    const extReq = engine.enqueueRequest(
      'extraction-shuttle',
      lead,
      engine.map.extractionZone.x,
      engine.map.extractionZone.y,
      'Extract?',
    );
    expect(extReq).not.toBeNull();
    expect(engine.rejectRequest(extReq!.id)).toBe(true);
    expect(engine.map.extractionZone.shuttleRequested).toBe(false);
    expect(engine.getSnapshot().requestsRejected).toBe(2);
  });

  it('unlocks yellow extraction after all objectives and ends in victory after shuttle countdown', () => {
    const engine = new HellCommandEngine(555555);
    advance(engine, 2.0);
    engine.enemies = []; // Clear enemies for deterministic extraction check
    for (const o of engine.map.objectives) {
      o.completed = true;
      o.progress = 1;
    }
    const ext = engine.map.extractionZone;
    for (const t of engine.troopers) {
      t.x = ext.x;
      t.y = ext.y;
    }

    advance(engine, 0.2);
    expect(engine.map.extractionZone.unlocked).toBe(true);
    const extReq = engine.requests.find((r) => r.type === 'extraction-shuttle');
    expect(extReq).toBeDefined();

    expect(engine.approveRequest(extReq!.id)).toBe(true);
    expect(engine.getPhase()).toBe('extracting');

    advance(engine, HELL_COMMAND_CONFIG.mission.extractionCountdownSec + 0.5);
    expect(engine.getPhase()).toBe('victory');
    expect(engine.getSnapshot().summary?.result).toBe('victory');
    expect(engine.getSnapshot().summary?.survivors).toBe(4);
  });

  it('ends in defeat when all 4 troopers fall with no reinforcements remaining', () => {
    const engine = new HellCommandEngine(666666);
    advance(engine, 2.0);
    // Exhaust reinforcements by simulating 3 dead + draining reinforcements via direct state
    (engine as unknown as { reinforcementsRemaining: number }).reinforcementsRemaining = 0;
    for (const t of engine.troopers) {
      t.alive = false;
      t.hp = 0;
      t.state = 'dead';
    }
    advance(engine, 0.1);
    expect(engine.getPhase()).toBe('defeat');
    expect(engine.getSnapshot().summary?.result).toBe('defeat');
  });

  it('restartMatch generates a fresh seed and resets all state', () => {
    const engine = new HellCommandEngine(777777);
    advance(engine, 3.0);
    const oldSeed = engine.map.seed;
    engine.restartMatch();
    expect(engine.map.seed).not.toBe(oldSeed);
    expect(engine.getPhase()).toBe('dropping');
    expect(engine.getElapsedSec()).toBe(0);
    expect(engine.getSnapshot().aliveCount).toBe(4);
    expect(engine.getSnapshot().requestsApproved).toBe(0);
    expect(engine.getSnapshot().requestsRejected).toBe(0);
  });
});
