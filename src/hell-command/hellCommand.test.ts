import { describe, expect, it } from 'bun:test';
import { HELL_COMMAND_CONFIG } from './config/hellCommandConfig';
import { COMMANDER_STRATAGEMS, STRATAGEM_LIST } from './config/stratagemsConfig';
import { SQUAD_LOADOUT, WEAPON_CLASSES } from './config/weaponsConfig';
import { HellCommandEngine } from './engine/HellCommandEngine';
import { generateHellCommandMap } from './engine/HellCommandMapGen';
import { GAME_MODES } from '@/src/config/gameModes';
import { pointInPolygon } from '@/src/engine/geometry';

describe('HELL COMMAND modular architecture & configs', () => {
  it('registers route and enforces slower pacing + zero passive income', () => {
    expect(GAME_MODES['hell-command'].route).toBe('/hell-command');
    expect(HELL_COMMAND_CONFIG.budget.startingCredits).toBe(500);
    expect(HELL_COMMAND_CONFIG.budget.passiveIncomePerSec).toBe(0);
    expect(HELL_COMMAND_CONFIG.mission.objectiveCaptureSec).toBeGreaterThanOrEqual(25);
    expect(HELL_COMMAND_CONFIG.mission.objectiveCaptureSec).toBeLessThanOrEqual(35);
    expect(SQUAD_LOADOUT).toEqual(['smg', 'sniper', 'shotgun', 'melee']);
    expect(WEAPON_CLASSES.melee.usesAmmo).toBe(false);
    expect(WEAPON_CLASSES.shotgun.pellets).toBeGreaterThan(3);
    expect(WEAPON_CLASSES.sniper.rangePx).toBeGreaterThan(WEAPON_CLASSES.smg.rangePx);
    expect(STRATAGEM_LIST.length).toBe(5);
  });
});

describe('Sectioned map generator', () => {
  it('divides landmass into sections and distributes patrols + distant artillery nests', () => {
    for (const seed of [104729, 314159, 654321]) {
      const map = generateHellCommandMap(seed);
      expect(map.sections.length).toBe(
        HELL_COMMAND_CONFIG.world.sectionCols * HELL_COMMAND_CONFIG.world.sectionRows,
      );
      expect(map.objectives.length).toBeGreaterThanOrEqual(3);
      expect(map.objectives.length).toBeLessThanOrEqual(5);
      expect(map.patrolRoutes.length).toBeGreaterThanOrEqual(3);
      expect(map.artillerySpawns.length).toBeGreaterThanOrEqual(
        HELL_COMMAND_CONFIG.enemies.artilleryCountMin,
      );

      // Patrols live in distinct sections
      const patrolSections = new Set(map.patrolRoutes.map((p) => p.sectionId));
      expect(patrolSections.size).toBe(map.patrolRoutes.length);

      // Artillery nests sit on land well away from the drop zone
      for (const nest of map.artillerySpawns) {
        expect(pointInPolygon({ x: nest.x, y: nest.y }, map.landmass)).toBe(true);
        expect(Math.hypot(nest.x - map.dropZone.x, nest.y - map.dropZone.y)).toBeGreaterThan(220);
      }
    }
  });
});

describe('HellCommandEngine upgraded mechanics', () => {
  function advance(engine: HellCommandEngine, seconds: number, step = 0.05) {
    const ticks = Math.ceil(seconds / step);
    for (let i = 0; i < ticks; i++) engine.step(step);
  }

  it('spawns 4 distinct weapon specialists and enforces ZERO passive income', () => {
    const engine = new HellCommandEngine(112233);
    expect(engine.troopers.map((t) => t.weaponId)).toEqual(['smg', 'sniper', 'shotgun', 'melee']);
    expect(engine.getCredits()).toBe(500);
    expect(engine.enemies.some((e) => e.kind === 'artillery')).toBe(true);

    engine.enemies = [];
    advance(engine, 25);
    expect(engine.getCredits()).toBe(500); // Strictly zero passive credits!
  });

  it('ranged sniper kites away when an enemy closes inside kiteRangePx', () => {
    const engine = new HellCommandEngine(223344);
    engine.enemies = [];
    advance(engine, 2.2);

    const sniper = engine.troopers.find((t) => t.weaponId === 'sniper')!;
    const cx = engine.map.center.x;
    const cy = engine.map.center.y;
    sniper.x = cx;
    sniper.y = cy;

    engine.enemies = [
      {
        id: 'brute-close',
        kind: 'brute',
        sectionId: 'sec-test',
        groupId: 'g-test',
        x: cx + 42,
        y: cy,
        angle: Math.PI,
        hp: 400,
        maxHp: 400,
        radiusPx: 10,
        state: 'attacking',
        fireCooldownSec: 5,
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [{ x: cx, y: cy }],
        waypointIndex: 0,
        isBreachWave: true,
      },
    ];
    // Move other troopers out of range so sniper kiting is isolated
    for (const t of engine.troopers) {
      if (t.id !== sniper.id) {
        t.x = cx - 400;
        t.y = cy;
      }
    }

    const startDist = Math.hypot(sniper.x - engine.enemies[0].x, sniper.y - engine.enemies[0].y);
    engine.step(0.05);
    expect(sniper.state).toBe('kiting');
    advance(engine, 0.5);
    const endDist = Math.hypot(sniper.x - engine.enemies[0].x, sniper.y - engine.enemies[0].y);
    expect(endDist).toBeGreaterThan(startDist);
  });

  it('melee unit deals cleave arc damage without consuming ammo', () => {
    const engine = new HellCommandEngine(334455);
    engine.enemies = [];
    advance(engine, 2.2);
    const melee = engine.troopers.find((t) => t.weaponId === 'melee')!;
    const cx = engine.map.center.x;
    const cy = engine.map.center.y;
    melee.x = cx;
    melee.y = cy;
    melee.fireCooldownSec = 0;

    engine.enemies = [
      {
        id: 'raider-1',
        kind: 'raider',
        sectionId: 'sec',
        groupId: 'g',
        x: cx + 26,
        y: cy,
        angle: 0,
        hp: 90,
        maxHp: 90,
        radiusPx: 7.5,
        state: 'attacking',
        fireCooldownSec: 5,
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [{ x: cx, y: cy }],
        waypointIndex: 0,
        isBreachWave: true,
      },
    ];

    for (const t of engine.troopers) {
      if (t.id !== melee.id) {
        t.x = cx - 400;
        t.y = cy;
      }
    }

    engine.step(0.05);
    expect(engine.cleaves.length).toBeGreaterThan(0);
    expect(melee.ammo).toBe(0);
    expect(engine.enemies[0].hp).toBe(90 - WEAPON_CLASSES.melee.damage);
  });

  it('enemy artillery fires ballistic warning shells, squad dodges, and Shield Dome blocks impact', () => {
    const engine = new HellCommandEngine(445566);
    advance(engine, 2.2);

    const cx = engine.map.center.x;
    const cy = engine.map.center.y;
    const t0 = engine.troopers[0];
    t0.x = cx;
    t0.y = cy;
    t0.hp = t0.maxHp;

    // Place a mortar nest ready to fire
    engine.enemies = [
      {
        id: 'art-test',
        kind: 'artillery',
        sectionId: 'sec-far',
        groupId: 'art',
        x: cx + 260,
        y: cy,
        angle: Math.PI,
        hp: 130,
        maxHp: 130,
        radiusPx: 12.5,
        state: 'patrol',
        fireCooldownSec: 0,
        damageFlashTimer: 0,
        stunTimerSec: 0,
        patrolWaypoints: [{ x: cx + 260, y: cy }],
        waypointIndex: 0,
        isBreachWave: false,
      },
    ];

    engine.step(0.05);
    expect(engine.artilleryShells.length).toBe(1);
    const sh = engine.artilleryShells[0];

    // Deploy Shield Dome over target coordinates & confirm shell is blocked
    expect(engine.deployStratagemAt('shield-dome', sh.targetX, sh.targetY)).toBe(true);
    advance(engine, 1.2); // Let shield dome land
    // Reset t0 inside target just to prove shield blocks damage
    t0.x = sh.targetX;
    t0.y = sh.targetY;
    t0.hp = t0.maxHp;
    advance(engine, 2.0);
    expect(sh.detonated).toBe(true);
    expect(sh.blockedByShield).toBe(true);
    expect(t0.hp).toBe(t0.maxHp);
  });

  it('supports interactive Drop-Zone Targeting for requests and stratagems', () => {
    const engine = new HellCommandEngine(556677);
    engine.enemies = [];
    advance(engine, 2.2);

    const t0 = engine.troopers[0];
    const req = engine.enqueueRequest('orbital-strike', t0, t0.x + 80, t0.y, 'Strike?');
    expect(req).not.toBeNull();

    // Approving enters targeting mode WITHOUT spending credits yet
    expect(engine.approveRequest(req!.id)).toBe(true);
    expect(engine.targeting?.source).toBe('request');
    expect(engine.getCredits()).toBe(500);

    // Cancelling preserves credits & leaves request in queue
    engine.cancelTargeting();
    expect(engine.targeting).toBeNull();
    expect(engine.requests.length).toBe(1);
    expect(engine.getCredits()).toBe(500);

    // Arm stratagem & deploy at chosen coordinates
    expect(engine.beginStratagemTargeting('emp-pulse')).toBe(true);
    expect(engine.targeting?.stratagemId).toBe('emp-pulse');
    expect(engine.confirmTargetAt(engine.map.center.x, engine.map.center.y)).toBe(true);
    expect(engine.getCredits()).toBe(500 - COMMANDER_STRATAGEMS['emp-pulse'].creditCost);
    expect(engine.strikes.some((s) => s.isEmp)).toBe(true);
  });

  it('low-HP trooper leaves objective to collect a dropped Supply Pod', () => {
    const engine = new HellCommandEngine(667788);
    engine.enemies = [];
    advance(engine, 2.2);

    const t0 = engine.troopers[0];
    const cx = engine.map.center.x;
    const cy = engine.map.center.y;
    t0.x = cx;
    t0.y = cy;
    t0.hp = 45; // Low HP (< 72%)

    const podX = cx - 90;
    const podY = cy;
    expect(engine.deployStratagemAt('supply-drop', podX, podY)).toBe(true);
    advance(engine, 1.6); // Drop pod lands
    expect(engine.supplyPods.length).toBe(1);

    const startDist = Math.hypot(t0.x - podX, t0.y - podY);
    advance(engine, 0.35);
    expect(t0.state).toBe('resupplying');
    expect(Math.hypot(t0.x - podX, t0.y - podY)).toBeLessThan(startDist);

    advance(engine, 3.6);
    expect(t0.hp).toBeGreaterThan(45);
  });

  it('restartMatch restores full 500 CR budget and rolls a new seed', () => {
    const engine = new HellCommandEngine(778899);
    engine.enemies = [];
    advance(engine, 2.2);
    const oldSeed = engine.map.seed;
    expect(engine.deployStratagemAt('precision-strike', engine.map.center.x, engine.map.center.y)).toBe(true);
    expect(engine.getCredits()).toBeLessThan(500);

    engine.restartMatch();
    expect(engine.map.seed).not.toBe(oldSeed);
    expect(engine.getCredits()).toBe(500);
    expect(engine.targeting).toBeNull();
  });

  it('ThreatDirector escalates threatLevel over time & objectives, spawns infinite waves, and enforces 60fps cap', () => {
    const engine = new HellCommandEngine(889900);
    advance(engine, 2.2);
    const startThreat = engine.director.threatLevel;
    expect(startThreat).toBeGreaterThanOrEqual(1.0);

    // Advance past a wave interval so ThreatDirector spawns fresh outer-section enemies
    const startCount = engine.enemies.length;
    advance(engine, 14);
    expect(engine.director.threatLevel).toBeGreaterThan(startThreat);
    expect(engine.director.wavesSpawned).toBeGreaterThanOrEqual(1);
    expect(engine.enemies.length + engine.getSnapshot().enemiesEliminated).toBeGreaterThan(startCount);

    // Completing an objective jumps threatLevel upward immediately
    const beforeObjThreat = engine.director.threatLevel;
    engine.director.onObjectiveCompleted();
    expect(engine.director.threatLevel).toBeGreaterThan(beforeObjThreat + 0.5);

    // 60fps safety cap check
    expect(HELL_COMMAND_CONFIG.enemies.maxActiveEnemies).toBeGreaterThanOrEqual(100);
    expect(HELL_COMMAND_CONFIG.enemies.maxActiveEnemies).toBeLessThanOrEqual(140);
  });

  it('activates EXTRACTION OVERDRIVE with massive spawn multiplier, multi-breaches, and mortar salvos', () => {
    const engine = new HellCommandEngine(990011);
    advance(engine, 2.2);

    // Mark all objectives complete and move squad onto Yellow Extraction Zone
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
    const extReq = engine.requests.find((r) => r.type === 'extraction-shuttle');
    expect(extReq).toBeDefined();
    expect(engine.approveRequest(extReq!.id)).toBe(true);

    expect(engine.director.overdriveActive).toBe(true);
    expect(engine.getSnapshot().extractionOverdrive).toBe(true);
    expect(engine.director.getShellsPerArtillerySalvo()).toBeGreaterThanOrEqual(2);
    expect(engine.director.getArtilleryFireRateMultiplier()).toBeGreaterThan(2);

    const breachesBefore = engine.flares.length;
    advance(engine, 3.0);
    expect(engine.flares.length).toBeGreaterThanOrEqual(breachesBefore + 1);
  });
});

describe('Limited 10/10 Free Reinforcements Pool', () => {
  it('supports instant back-to-back free reinforce approvals and triggers defeat when pool hits 0', () => {
    const engine = new HellCommandEngine(135790);
    engine.enemies = [];
    for (let i = 0; i < 45; i++) engine.step(0.05);

    const snap0 = engine.getSnapshot();
    expect(snap0.maxReinforcements).toBe(10);
    expect(snap0.reinforcementsRemaining).toBe(10);

    const creditsBefore = engine.getCredits();
    // Eliminate 2 troopers and approve both reinforce pods back-to-back with 0 cost & 0 cooldown
    const t0 = engine.troopers[0];
    const t1 = engine.troopers[1];
    t0.alive = false;
    t0.hp = 0;
    t1.alive = false;
    t1.hp = 0;

    const r0 = engine.enqueueRequest('reinforce-pod', t0, engine.map.center.x, engine.map.center.y, 'Drop 1');
    const r1 = engine.enqueueRequest('reinforce-pod', t1, engine.map.center.x + 20, engine.map.center.y, 'Drop 2');
    expect(r0?.creditCost).toBe(0);
    expect(r1?.creditCost).toBe(0);

    expect(engine.approveRequestAt(r0!.id, engine.map.center.x, engine.map.center.y)).toBe(true);
    expect(engine.approveRequestAt(r1!.id, engine.map.center.x + 20, engine.map.center.y)).toBe(true);

    expect(engine.getSnapshot().reinforcementsRemaining).toBe(8);
    expect(engine.getCredits()).toBe(creditsBefore);

    // Exhaust pool and wipe squad -> immediate defeat
    engine.pods = [];
    for (const tr of engine.troopers) {
      tr.alive = false;
      tr.hp = 0;
    }
    while (engine.getSnapshot().reinforcementsRemaining > 0) {
      const rr = engine.enqueueRequest('reinforce-pod', t0, engine.map.center.x, engine.map.center.y, 'Drain');
      expect(engine.approveRequestAt(rr!.id, engine.map.center.x, engine.map.center.y)).toBe(true);
      engine.pods = [];
      t0.alive = false;
      t0.hp = 0;
    }
    engine.step(0.05);
    expect(engine.getPhase()).toBe('defeat');
  });
});

describe('Pre-Baked Forest + Water Environment Packs Config', () => {
  it('points to /assets/enviroment/ manifests and registers all 20 models (15 forest + 5 water) with crisp 256px/2x settings', async () => {
    const { ENVIRONMENT_CONFIG } = await import('@/src/config/environmentConfig');
    expect(ENVIRONMENT_CONFIG.packs.forest.manifestUrl).toBe('/assets/enviroment/forest/forest_environment_manifest.json');
    expect(ENVIRONMENT_CONFIG.packs.water.manifestUrl).toBe('/assets/enviroment/water/water_environment_manifest.json');
    expect(ENVIRONMENT_CONFIG.impostorSizePx).toBe(256);
    expect(ENVIRONMENT_CONFIG.chunkBakeResolutionPx).toBe(2048);
    expect(ENVIRONMENT_CONFIG.bakeScale).toBe(2);
    expect(ENVIRONMENT_CONFIG.terrainIds.length).toBe(6);
    expect(ENVIRONMENT_CONFIG.waterTerrainIds.length).toBe(2);
    expect(
      ENVIRONMENT_CONFIG.props.mountains.length +
        ENVIRONMENT_CONFIG.props.rocks.length +
        ENVIRONMENT_CONFIG.props.trees.length +
        ENVIRONMENT_CONFIG.props.decor.length,
    ).toBe(9);
    expect(
      ENVIRONMENT_CONFIG.props.coastalWater.length + ENVIRONMENT_CONFIG.props.openSea.length,
    ).toBe(3);
  });

  it('builds deterministic solid obstacles in HellCommandEngine and prevents units from clipping through them', () => {
    const engineA = new HellCommandEngine(554433);
    const engineB = new HellCommandEngine(554433);
    expect(engineA.obstacleGrid.obstacles.length).toBeGreaterThan(0);
    expect(engineA.obstacleGrid.obstacles).toEqual(engineB.obstacleGrid.obstacles);

    // Place a trooper inside the first solid obstacle and advance; collision must push it clear
    const obs = engineA.obstacleGrid.obstacles[0];
    for (let i = 0; i < 44; i++) engineA.step(0.05);
    const trooper = engineA.troopers[0];
    trooper.x = obs.x + 1;
    trooper.y = obs.y;
    for (let i = 0; i < 2; i++) engineA.step(0.05);
    const distAfter = Math.hypot(trooper.x - obs.x, trooper.y - obs.y);
    expect(distAfter).toBeGreaterThanOrEqual(obs.collisionRadius + 7);

    // Verify spawned patrol/artillery enemies are not sitting inside any solid obstacle center
    for (const enemy of engineA.enemies) {
      for (const solid of engineA.obstacleGrid.obstacles) {
        const d = Math.hypot(enemy.x - solid.x, enemy.y - solid.y);
        expect(d).toBeGreaterThanOrEqual(solid.collisionRadius * 0.9);
      }
    }
  });

  it('clamps HellCommandEngine isometric pitch to [25, 65] and supports rotateStep45/resetOrientation', () => {
    const engine = new HellCommandEngine(246810);
    expect(engine.yawDeg).toBe(0);
    expect(engine.pitchDeg).toBe(65);
    engine.rotateBy(0, 99);
    expect(engine.pitchDeg).toBe(65);
    engine.rotateBy(0, -99);
    expect(engine.pitchDeg).toBe(25);
    engine.resetOrientation();
    engine.rotateStep45(1);
    expect(engine.yawDeg).toBe(0);
    // rotateStep45 moved targetYawDeg from 0 to 45; rotateBy(90, 10) snaps to 45 + 90 = 135
    engine.rotateBy(90, 10);
    expect(engine.yawDeg).toBe(135);
    expect(engine.pitchDeg).toBeGreaterThanOrEqual(25);
    expect(engine.pitchDeg).toBeLessThanOrEqual(65);
    engine.resetOrientation();
  });

  it('builds deterministic NavGrid & Pathfinder and steers kiting troopers away from rear mountains', () => {
    const engineA = new HellCommandEngine(314159);
    const engineB = new HellCommandEngine(314159);
    expect(Array.from(engineA.navGrid.cells)).toEqual(Array.from(engineB.navGrid.cells));

    // Place a blocking obstacle cell directly behind the trooper (to the left) while ideal retreat is (-1, 0)
    const cx = engineA.map.center.x;
    const cy = engineA.map.center.y;
    const clearPt = engineA.navGrid.findNearestClearWorldPoint(cx, cy, 'land');
    const rearX = clearPt.x - 32;
    const rearY = clearPt.y;
    engineA.navGrid.setFootprintBlocked(rearX, rearY, 22, true);

    const safeDir = engineA.pickSafeKiteDirection(clearPt.x, clearPt.y, -1, 0, 8);
    const probeX = clearPt.x + safeDir.x * 32;
    const probeY = clearPt.y + safeDir.y * 32;
    // Must not blindly back straight west into the blocked mountain footprint
    expect(Math.hypot(probeX - rearX, probeY - rearY)).toBeGreaterThan(22);
    expect(engineA.navGrid.isWorldPointTraversable(probeX, probeY, 'land')).toBe(true);

    // Path around the newly blocked footprint stays strictly walkable
    const route = engineA.pathfinder.findLandPath(
      { x: clearPt.x + 16, y: clearPt.y },
      { x: rearX - 48, y: rearY },
    );
    expect(route.length).toBeGreaterThanOrEqual(1);
    const endPt = route[route.length - 1];
    expect(engineA.navGrid.isWorldPointTraversable(endPt.x, endPt.y, 'land')).toBe(true);
  });
});
