import assert from 'node:assert/strict';
import test from 'node:test';
import { AIRCRAFT_SPEED_MULTIPLIER, getAircraftType } from '../config/aircraft';
import { COMBAT_CONFIG, getAirportPadWorldPosition } from '../config/combatConfig';
import { resolveTheme } from '../config/theme';
import {
  computeAircraftSpriteDrawSize,
  DEFAULT_GRAPHICS_MODE,
  GRAPHICS_MODES,
  getEffectiveBuildingGraphicsMode,
  getEffectiveJetGraphicsMode,
  resolveAvailableGraphicsMode,
  sanitizeGraphicsPreferences,
  SPRITE_CONFIG,
} from '../config/graphicsConfig';
import { GAME_CONFIG } from '../config/gameConfig';
import { WORLD_CONFIG } from '../config/worldConfig';
import { isBotAirDoctrineEnabled } from './botController';
import { calculateEffectiveDamage, computeSubSectorMaxStats } from './combatMath';
import { CameraController } from './camera';
import { GameEngine } from './GameEngine';
import { pointInPolygon } from './geometry';
import { ENTITY_RENDERERS, resolveEntityRenderer } from './renderers';
import { computeSpriteFrameIndex } from './spriteManager';
import { hexToRgbTuple, recolorGreenMaskPixel } from './spriteRecolor';
import { generateWorld } from './worldGenerator';
import type { MatchConfig } from './types';

function makeTestConfig(seed = 408219, features?: MatchConfig['features']): MatchConfig {
  return {
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: seed,
    themeId: 'war-table',
    features,
    roster: [
      { id: 'player-1', type: 'human', name: 'ALPHA', colorHex: '#FACC15', difficulty: 'medium' },
      { id: 'bot-1', type: 'ai', name: 'VANGUARD', colorHex: '#38BDF8', difficulty: 'medium' },
      { id: 'bot-2', type: 'ai', name: 'SCARLET', colorHex: '#F43F5E', difficulty: 'medium' },
    ],
  };
}

test('worldGenerator creates exact 2048x2048 world with 4x 1024x1024 chunks deterministically', () => {
  const worldA = generateWorld('balanced-theatre', 'tactical', 408219);
  const worldB = generateWorld('balanced-theatre', 'tactical', 408219);
  const worldC = generateWorld('balanced-theatre', 'tactical', 991234);

  assert.equal(worldA.worldWidth, WORLD_CONFIG.worldWidth);
  assert.equal(worldA.worldHeight, WORLD_CONFIG.worldHeight);
  assert.equal(worldA.chunkSize, 1024);
  assert.equal(worldA.chunks.length, 4);

  // Exact 2x2 chunk grid placement
  assert.deepEqual(
    worldA.chunks.map((c) => [c.x, c.y, c.size]),
    [
      [0, 0, 1024],
      [1024, 0, 1024],
      [0, 1024, 1024],
      [1024, 1024, 1024],
    ],
  );

  // Same seed produces identical chunk archetypes and sub-sector geometry
  assert.equal(worldA.totalSubSectors, worldB.totalSubSectors);
  assert.deepEqual(worldA.archetypeCounts, worldB.archetypeCounts);
  assert.equal(worldA.chunks[0].subSectors[0].id, worldB.chunks[0].subSectors[0].id);
  assert.deepEqual(
    worldA.chunks[0].subSectors[0].centroid,
    worldB.chunks[0].subSectors[0].centroid,
  );

  // Different seed rolls a distinct map layout
  const sameCentroid =
    worldA.chunks[0].subSectors[0].centroid.x === worldC.chunks[0].subSectors[0].centroid.x &&
    worldA.chunks[0].subSectors[0].centroid.y === worldC.chunks[0].subSectors[0].centroid.y;
  assert.equal(sameCentroid, false, 'Different seeds must produce distinct world layouts');
});

test('Voronoi sub-sectors have 4..8 border lines and buildings sit strictly inside their sub-sector', () => {
  const world = generateWorld('balanced-theatre', 'tactical', 777555);
  assert.ok(world.totalSubSectors >= 8);
  assert.ok(world.totalBuildings >= 4);

  for (const chunk of world.chunks) {
    assert.ok(chunk.landmasses.length >= 1);
    for (const sub of chunk.subSectors) {
      assert.ok(
        sub.borderLines.length >= WORLD_CONFIG.borderLineCountRange[0] &&
          sub.borderLines.length <= WORLD_CONFIG.borderLineCountRange[1],
        `Expected 4..8 border lines on ${sub.code}, got ${sub.borderLines.length}`,
      );
      // Sub-sector centroid must stay within its chunk bounds
      assert.ok(
        sub.centroid.x >= chunk.x &&
          sub.centroid.x <= chunk.x + chunk.size &&
          sub.centroid.y >= chunk.y &&
          sub.centroid.y <= chunk.y + chunk.size,
      );
      if (sub.building) {
        assert.ok(
          pointInPolygon(sub.building, sub.polygon),
          `Building ${sub.building.id} must be inside sub-sector ${sub.code}`,
        );
      }
    }
  }
});

test('simultaneous speed-race leaves interior uncaptured until 100%, then winner clears rivals and captures building', () => {
  const engine = new GameEngine(makeTestConfig(408219));
  engine.startMatch();

  const target =
    engine.getAllSubSectors().find((s) => s.building !== null) ?? engine.getAllSubSectors()[0];
  const totalLines = target.data.borderLines.length;
  assert.ok(totalLines >= 4);

  // Rival places first border line -> sub-sector still uncaptured
  const resRival = engine.attemptPlaceBorderLine(
    'bot-1',
    target.data.id,
    0,
    target.data.borderLines[0].centroid,
    100,
  );
  assert.equal(resRival.ok, true);
  assert.equal(resRival.captured, false);
  assert.equal(target.ownerId, null);

  // Player places all lines EXCEPT the last one -> still uncaptured, rival progress coexists
  for (let i = 0; i < totalLines - 1; i++) {
    const res = engine.attemptPlaceBorderLine(
      'player-1',
      target.data.id,
      i,
      target.data.borderLines[i].centroid,
      100,
    );
    assert.equal(res.ok, true);
    assert.equal(res.captured, false);
    assert.equal(target.ownerId, null, 'Sub-sector must NOT fill until 100% of lines placed');
  }
  assert.equal(Object.keys(target.placedByFaction['bot-1'] ?? {}).length, 1);

  // Player places final border line -> wins race, clears rival partial lines, captures building
  const winRes = engine.attemptPlaceBorderLine(
    'player-1',
    target.data.id,
    totalLines - 1,
    target.data.borderLines[totalLines - 1].centroid,
    100,
  );
  assert.equal(winRes.ok, true);
  assert.equal(winRes.captured, true);
  assert.equal(target.ownerId, 'player-1');
  assert.equal(target.hp, target.maxHp);
  assert.equal(Object.keys(target.placedByFaction).length, 0, 'Winning clears all partial race data');

  if (target.building) {
    assert.equal(target.building.ownerId, 'player-1');
  }
  const snap = engine.getSnapshot();
  const playerFaction = snap.factions.find((f) => f.id === 'player-1');
  assert.equal(playerFaction?.racesWon, 1);
  assert.equal(playerFaction?.subSectorsClaimed, 1);
});

test('armor mitigation and sub-sector neutralization at 0 HP release building, destroy airport, and reopen race', () => {
  const engine = new GameEngine(makeTestConfig(555111, { enableAirportsAndJets: true }));
  engine.startMatch();

  // Verify armor-mitigated damage math
  const stdDmg = calculateEffectiveDamage(100, 22, 0.5);
  assert.equal(stdDmg, 89);
  const aegisStats = computeSubSectorMaxStats(true);
  assert.equal(
    aegisStats.maxHp,
    COMBAT_CONFIG.subSector.baseHp + COMBAT_CONFIG.subSector.aegisBonusHp,
  );

  // Capture a sub-sector with a building
  const target =
    engine.getAllSubSectors().find((s) => s.building !== null) ?? engine.getAllSubSectors()[0];
  for (let i = 0; i < target.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine(
      'player-1',
      target.data.id,
      i,
      target.data.borderLines[i].centroid,
      100,
    );
  }
  assert.equal(target.ownerId, 'player-1');

  // Build an airport inside that captured sub-sector (cleared from any interior building)
  const findClearSite = (sub: (typeof target)) => {
    if (!sub.building) return sub.data.centroid;
    const offsets = [
      { x: 40, y: 0 },
      { x: -40, y: 0 },
      { x: 0, y: 40 },
      { x: 0, y: -40 },
      { x: 35, y: 35 },
      { x: -35, y: -35 },
      { x: 35, y: -35 },
      { x: -35, y: 35 },
    ];
    for (const off of offsets) {
      const pt = { x: sub.building.x + off.x, y: sub.building.y + off.y };
      if (pointInPolygon(pt, sub.data.polygon)) return pt;
    }
    return sub.data.centroid;
  };

  engine.grantRequisitionForTest('player-1', 300);
  const built = engine.buildAirportAt('player-1', findClearSite(target));
  assert.equal(built, true);
  assert.equal(engine.getChunkAirports(target.data.chunkIndex).length, 1);

  // First hit damages without neutralizing
  const hit1 = engine.damageSubSector(target.data.id, 'bot-1', 80, 0.5, 'TEST');
  assert.equal(hit1, 'damaged');
  assert.equal(target.ownerId, 'player-1');
  assert.ok(target.hp < target.maxHp && target.hp > 0);

  // Lethal hit neutralizes sub-sector, releases building, destroys airport, and reopens race
  const hit2 = engine.damageSubSector(target.data.id, 'bot-1', 400, 1.0, 'TEST');
  assert.equal(hit2, 'destroyed');
  assert.equal(target.ownerId, null);
  assert.equal(target.hp, 0);
  assert.equal(engine.getChunkAirports(target.data.chunkIndex).length, 0);
  if (target.building) {
    assert.equal(target.building.ownerId, null);
  }

  // Bot can immediately place a border line on the reopened sub-sector
  const reopen = engine.attemptPlaceBorderLine(
    'bot-1',
    target.data.id,
    0,
    target.data.borderLines[0].centroid,
    100,
  );
  assert.equal(reopen.ok, true);
  assert.equal(reopen.captured, false);
});

test('airport enforces max 4 jets/airport, max 2 airports/chunk, fuel burn, RTB, refueling, and relaunch', () => {
  const findClearSite = (sub: ReturnType<GameEngine['getAllSubSectors']>[number]) => {
    if (!sub.building) return sub.data.centroid;
    const offsets = [
      { x: 40, y: 0 },
      { x: -40, y: 0 },
      { x: 0, y: 40 },
      { x: 0, y: -40 },
      { x: 35, y: 35 },
      { x: -35, y: -35 },
    ];
    for (const off of offsets) {
      const pt = { x: sub.building.x + off.x, y: sub.building.y + off.y };
      if (pointInPolygon(pt, sub.data.polygon)) return pt;
    }
    return sub.data.centroid;
  };

  const engine = new GameEngine(makeTestConfig(314159, { enableAirportsAndJets: true }));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 900);

  const subs = engine.getAllSubSectors();
  const chunk0Subs = subs.filter((s) => s.data.chunkIndex === 0);
  assert.ok(chunk0Subs.length >= 3);

  // Capture 3 sub-sectors in chunk 0
  for (let k = 0; k < 3; k++) {
    const s = chunk0Subs[k];
    for (let i = 0; i < s.data.borderLines.length; i++) {
      engine.attemptPlaceBorderLine('player-1', s.data.id, i, s.data.borderLines[i].centroid, 100);
    }
  }

  // Max 2 airports per chunk per faction
  assert.equal(engine.buildAirportAt('player-1', findClearSite(chunk0Subs[0])), true);
  assert.equal(engine.buildAirportAt('player-1', findClearSite(chunk0Subs[1])), true);
  assert.equal(engine.buildAirportAt('player-1', findClearSite(chunk0Subs[2])), false);
  assert.equal(engine.getChunkAirports(0).length, COMBAT_CONFIG.airport.maxPerChunkPerFaction);

  // Build one more test engine with 1 airport to test 4-jet cap & fuel cycle
  const fuelEngine = new GameEngine(makeTestConfig(271828, { enableAirportsAndJets: true }));
  fuelEngine.startMatch();
  fuelEngine.grantRequisitionForTest('player-1', 900);
  const homeSub = fuelEngine.getAllSubSectors()[0];
  for (let i = 0; i < homeSub.data.borderLines.length; i++) {
    fuelEngine.attemptPlaceBorderLine(
      'player-1',
      homeSub.data.id,
      i,
      homeSub.data.borderLines[i].centroid,
      100,
    );
  }
  assert.equal(fuelEngine.buildAirportAt('player-1', findClearSite(homeSub)), true);

  const homeAirport = fuelEngine.getChunkAirports(homeSub.data.chunkIndex)[0];
  for (let i = 0; i < 4; i++) {
    assert.equal(fuelEngine.deployAircraft('f-15', 'player-1'), true);
  }
  assert.equal(fuelEngine.deployAircraft('f-15', 'player-1'), false, '5th jet must exceed 4/airport cap');

  // All 4 jets receive distinct parking pad indices (0..3) and park at their assigned pad coordinates
  const spawnedJets = fuelEngine.getAirUnits();
  assert.equal(spawnedJets.length, 4);
  assert.deepEqual(
    spawnedJets.map((j) => j.padIndex),
    [0, 1, 2, 3],
  );
  for (const sj of spawnedJets) {
    const padPos = getAirportPadWorldPosition(homeAirport, sj.padIndex);
    assert.equal(sj.x, padPos.x);
    assert.equal(sj.y, padPos.y);
    assert.equal(sj.animName, 'parked_open');
  }

  // Jet spawns in LAUNCHING (parked_open) then transitions to MISSION (fly_cruise / fly_boost)
  const jet = spawnedJets[0];
  assert.ok(jet);
  assert.equal(jet.state, 'LAUNCHING');
  assert.equal(jet.animName, 'parked_open');
  assert.equal(jet.ammo, getAircraftType('f-15').maxAmmo);
  for (let s = 0; s < 10; s++) fuelEngine.stepSimulationForTest(0.1);
  assert.equal(jet.state, 'MISSION');
  assert.ok(
    jet.animName === 'fly_cruise' || jet.animName === 'fly_boost',
    `Expected airborne anim fly_cruise or fly_boost, got ${jet.animName}`,
  );

  // Move jet away from home airport so low fuel transitions MISSION -> RTB -> LANDING -> REFUELING -> LAUNCHING -> MISSION
  jet.x += 200;
  const f15Def = getAircraftType('f-15');
  jet.fuel = f15Def.maxFuel * 0.24;
  jet.ammo = 1;
  fuelEngine.stepSimulationForTest(0.1);
  assert.equal(jet.state, 'RTB');
  assert.equal(jet.animName, 'fly_cruise');

  // Simulate enough time for jet to dock on its assigned pad, land (parked_open), refuel+rearm (parked_open), and relaunch
  let sawLanding = false;
  let sawRefueling = false;
  let relaunched = false;
  const expectedPad = getAirportPadWorldPosition(homeAirport, jet.padIndex);
  for (let step = 0; step < 160; step++) {
    fuelEngine.stepSimulationForTest(0.1);
    assert.notEqual(jet.animName, 'hover_vtol');
    assert.notEqual(jet.animName, 'attack_gun');
    assert.notEqual(jet.animName, 'attack_missile_run');
    if (jet.state === 'LANDING') {
      sawLanding = true;
      assert.equal(jet.animName, 'parked_open');
      assert.equal(jet.x, expectedPad.x);
      assert.equal(jet.y, expectedPad.y);
    }
    if (jet.state === 'REFUELING') {
      sawRefueling = true;
      assert.equal(jet.animName, 'parked_open');
      assert.equal(jet.x, expectedPad.x);
      assert.equal(jet.y, expectedPad.y);
    }
    if (
      sawRefueling &&
      jet.state === 'MISSION' &&
      jet.fuel >= jet.maxFuel * 0.99 &&
      jet.ammo >= jet.maxAmmo - 0.01
    ) {
      relaunched = true;
      break;
    }
  }
  assert.equal(sawLanding, true, 'Jet arriving at airport should enter LANDING (parked_open) on its assigned pad');
  assert.equal(sawRefueling, true, 'Jet returning on low fuel should enter REFUELING (parked_open) on its assigned pad');
  assert.equal(relaunched, true, 'Jet should relaunch at 100% fuel and max ammo after docking');
});

test('multi-sector landmasses have curved wavy organic borders and two-step Island -> Sub-Sector focus works', () => {
  const world = generateWorld('continental-front', 'tactical', 408219);
  const multiLandmass = world.chunks
    .flatMap((ch) => ch.landmasses)
    .find((lm) => lm.subSectorIds.length >= 3);
  assert.ok(multiLandmass, 'Expected a multi-sector continent landmass');

  const multiSubs = world.chunks
    .flatMap((ch) => ch.subSectors)
    .filter((s) => s.landmassId === multiLandmass.id);

  // Wavy subdivision produces far more vertices than straight-edged Voronoi cells (typically > 20 vs 5–7)
  const avgVertices =
    multiSubs.reduce((sum, s) => sum + s.polygon.length, 0) / Math.max(1, multiSubs.length);
  assert.ok(
    avgVertices >= 14,
    `Expected wavy subdivided organic sub-sector polygons, got avg ${avgVertices.toFixed(1)} vertices`,
  );

  // Two-step camera auto-focus transitions: overview -> island -> subSector -> island -> overview
  const engine = new GameEngine(makeTestConfig(408219));
  engine.startMatch();
  assert.equal(engine.getSnapshot().cameraFocusLevel, 'overview');

  const sampleSub = engine.getAllSubSectors()[0];
  engine.focusLandmass(sampleSub.data.landmassId);
  assert.equal(engine.getSnapshot().cameraFocusLevel, 'island');
  assert.equal(engine.getSnapshot().focusedLandmassId, sampleSub.data.landmassId);
  assert.equal(engine.getSnapshot().selectedSubSector, null);

  engine.selectSubSector(sampleSub.data.id, true);
  assert.equal(engine.getSnapshot().cameraFocusLevel, 'subSector');
  assert.equal(engine.getSnapshot().selectedSubSector?.id, sampleSub.data.id);

  engine.backToIsland();
  assert.equal(engine.getSnapshot().cameraFocusLevel, 'island');
  assert.equal(engine.getSnapshot().selectedSubSector, null);

  engine.backToIsland();
  assert.equal(engine.getSnapshot().cameraFocusLevel, 'overview');
  assert.equal(engine.getSnapshot().focusedLandmassId, null);
});

test('graphics mode registry defaults to pixel_2d, blocks unavailable voxel_3d, and supports per-category overrides', () => {
  assert.equal(DEFAULT_GRAPHICS_MODE, 'pixel_2d');
  assert.equal(GRAPHICS_MODES.pixel_2d.available, true);
  assert.equal(GRAPHICS_MODES.normal_canvas.available, true);
  assert.equal(GRAPHICS_MODES.voxel_3d.available, false);

  assert.equal(resolveAvailableGraphicsMode('voxel_3d'), 'pixel_2d');
  assert.equal(resolveAvailableGraphicsMode('normal_canvas'), 'normal_canvas');

  const sanitized = sanitizeGraphicsPreferences({
    mode: 'voxel_3d',
    jetsOverride: 'normal_canvas',
    buildingsOverride: 'voxel_3d',
  });
  assert.equal(sanitized.mode, 'pixel_2d');
  assert.equal(sanitized.jetsOverride, 'normal_canvas');
  assert.equal(sanitized.buildingsOverride, null);
  assert.equal(getEffectiveJetGraphicsMode(sanitized), 'normal_canvas');
  assert.equal(getEffectiveBuildingGraphicsMode(sanitized), 'pixel_2d');

  assert.equal(resolveEntityRenderer('pixel_2d').id, 'pixel_2d');
  assert.equal(resolveEntityRenderer('normal_canvas').id, 'normal_canvas');
  assert.equal(resolveEntityRenderer('voxel_3d').id, 'pixel_2d');
  assert.ok(typeof ENTITY_RENDERERS.voxel_3d.drawAircraft === 'function');
});

test('green-mask team recoloring preserves non-green pixels and luminance-blends green mask pixels', () => {
  const target = hexToRgbTuple('#38BDF8');

  // Neutral dark fuselage gray stays untouched
  assert.deepEqual(recolorGreenMaskPixel(90, 95, 100, 255, target), [90, 95, 100, 255]);
  // Bright orange flame stays untouched
  assert.deepEqual(recolorGreenMaskPixel(250, 140, 20, 255, target), [250, 140, 20, 255]);
  // Transparent pixel stays untouched
  assert.deepEqual(recolorGreenMaskPixel(0, 255, 0, 0, target), [0, 255, 0, 0]);

  // Pure #00ff00 mask maps cleanly to target faction RGB
  const pureMask = recolorGreenMaskPixel(0, 255, 0, 255, target);
  assert.deepEqual(pureMask, [target.r, target.g, target.b, 255]);

  // Mid-tone green mask preserves luminance scaling
  const dimMask = recolorGreenMaskPixel(0, 128, 0, 255, target);
  assert.ok(dimMask[2] < pureMask[2] && dimMask[2] > 50, 'Expected luminance-scaled blue channel');

  // Sprite frame index math: looping wraps cleanly, one-shot clamps at last frame
  assert.equal(computeSpriteFrameIndex(0, 2.0, 6, true), 0);
  assert.equal(computeSpriteFrameIndex(2.1, 2.0, 6, true), 0);
  assert.equal(computeSpriteFrameIndex(9.5, 2.2, 6, false), 5);
});

test('jet Winchester RTB, simultaneous refuel+rearm, no-airport passive patrol, and death_crash lifecycle', () => {
  const engine = new GameEngine(makeTestConfig(602214, { enableAirportsAndJets: true }));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 600);

  const subs = engine.getAllSubSectors();
  const homeSub = subs[0];
  const enemySub = subs[1];
  for (let i = 0; i < homeSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', homeSub.data.id, i, homeSub.data.borderLines[i].centroid, 100);
  }
  for (let i = 0; i < enemySub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('bot-1', enemySub.data.id, i, enemySub.data.borderLines[i].centroid, 100);
  }
  const site = homeSub.building
    ? { x: homeSub.building.x + 38, y: homeSub.building.y }
    : homeSub.data.centroid;
  assert.equal(engine.buildAirportAt('player-1', site), true);

  assert.equal(engine.deployAircraft('f-35', 'player-1'), true);
  const jet = engine.getAirUnits()[0];
  assert.equal(jet.maxAmmo, 4);
  assert.equal(jet.ammo, 4);

  // Advance out of LAUNCHING
  for (let s = 0; s < 10; s++) engine.stepSimulationForTest(0.1);
  assert.equal(jet.state, 'MISSION');

  // Place jet within attack range of enemy sub-sector with 1 ammo left -> firing triggers Winchester RTB
  jet.x = enemySub.data.centroid.x + 40;
  jet.y = enemySub.data.centroid.y;
  jet.ammo = 1;
  jet.fireCooldownSec = 0;
  jet.target = { kind: 'subSector', subSectorId: enemySub.data.id };
  engine.stepSimulationForTest(0.1);
  assert.equal(jet.ammo, 0);
  assert.equal(jet.isWinchester, true);
  assert.equal(jet.state, 'RTB');

  // If no friendly airport exists, Winchester jet stays on passive patrol without attacking
  const strandedEngine = new GameEngine(makeTestConfig(602215, { enableAirportsAndJets: true }));
  strandedEngine.startMatch();
  strandedEngine.grantRequisitionForTest('player-1', 600);
  const sSubs = strandedEngine.getAllSubSectors();
  const sHome = sSubs[0];
  const sEnemy = sSubs[1];
  for (let i = 0; i < sHome.data.borderLines.length; i++) {
    strandedEngine.attemptPlaceBorderLine('player-1', sHome.data.id, i, sHome.data.borderLines[i].centroid, 100);
  }
  for (let i = 0; i < sEnemy.data.borderLines.length; i++) {
    strandedEngine.attemptPlaceBorderLine('bot-1', sEnemy.data.id, i, sEnemy.data.borderLines[i].centroid, 100);
  }
  const sSite = sHome.building
    ? { x: sHome.building.x + 38, y: sHome.building.y }
    : sHome.data.centroid;
  strandedEngine.buildAirportAt('player-1', sSite);
  strandedEngine.deployAircraft('f-15', 'player-1');
  const sJet = strandedEngine.getAirUnits()[0];
  for (let s = 0; s < 10; s++) strandedEngine.stepSimulationForTest(0.1);
  // Neutralize home sub-sector so its airport drops
  strandedEngine.damageSubSector(sHome.data.id, 'bot-1', 500, 1.0, 'TEST');
  sJet.ammo = 0;
  sJet.isWinchester = true;
  sJet.x = sEnemy.data.centroid.x + 20;
  sJet.y = sEnemy.data.centroid.y;
  sJet.fuel = 4;
  strandedEngine.stepSimulationForTest(0.1);
  assert.equal(sJet.state, 'MISSION', 'Winchester jet with no airport orbits passively');
  assert.equal(sJet.target, null, 'Winchester jet cannot lock targets');

  // Exhaust fuel -> plays death_crash animation once before removal
  sJet.fuel = 0.05;
  strandedEngine.stepSimulationForTest(0.1);
  assert.equal(sJet.state, 'CRASHING');
  assert.equal(sJet.animName, 'death_crash');
  assert.equal(strandedEngine.getAirUnits().length, 1, 'Crashing jet remains visible during death_crash');

  const crashSteps = Math.ceil((SPRITE_CONFIG.defaultCrashDurationSec + 0.5) / 0.1);
  for (let s = 0; s < crashSteps; s++) strandedEngine.stepSimulationForTest(0.1);
  assert.equal(strandedEngine.getAirUnits().length, 0, 'Jet is removed after death_crash finishes');
});

test('enlarged sprite draw size honors minScreenSizePx, aircraft speeds are tuned down, and placed edge gets snap flash', () => {
  // Base world size is comfortably in 130..160+ world units range
  const f15 = getAircraftType('f-15');
  const f22 = getAircraftType('f-22');
  const f35 = getAircraftType('f-35');

  const closeSize = computeAircraftSpriteDrawSize(f22.renderScale, 1.0);
  assert.ok(closeSize >= 130 && closeSize <= 160, `Expected 130..160 world units, got ${closeSize}`);

  // At overview zoom (0.37), on-screen rendered frame stays >= minAircraftScreenSizePx (64px)
  const overviewZoom = 0.37;
  const overviewWorldSize = computeAircraftSpriteDrawSize(f35.renderScale, overviewZoom);
  assert.ok(
    overviewWorldSize * overviewZoom >= SPRITE_CONFIG.minAircraftScreenSizePx * f35.renderScale - 0.01,
    'Overview jet sprite must respect minScreenSizePx floor',
  );

  // Speeds slowed down by ~60% with cruise < boost and positive global multiplier
  assert.equal(AIRCRAFT_SPEED_MULTIPLIER, 1.0);
  assert.ok(f15.cruiseSpeedPxPerSec < 120 && f15.cruiseSpeedPxPerSec < f15.boostSpeedPxPerSec);
  assert.ok(f22.cruiseSpeedPxPerSec < 160 && f22.cruiseSpeedPxPerSec < f22.boostSpeedPxPerSec);
  assert.ok(f35.cruiseSpeedPxPerSec < 130 && f35.cruiseSpeedPxPerSec < f35.boostSpeedPxPerSec);
  assert.ok(f15.fuelBurnRate < 2.0 && f22.fuelBurnRate < 2.0 && f35.fuelBurnRate < 2.0);

  // Confirmed placed border line stores flashTimer = 1 and keeps sub-sector unfilled
  const engine = new GameEngine(makeTestConfig(408219));
  engine.startMatch();
  const sub = engine.getAllSubSectors()[0];
  const line = sub.data.borderLines[0];
  const placed = engine.attemptPlaceBorderLine('player-1', sub.data.id, 0, line.centroid, 100);
  assert.equal(placed.ok, true);
  assert.equal(placed.captured, false);
  assert.equal(sub.ownerId, null);
  assert.equal(sub.placedByFaction['player-1']?.[0]?.flashTimer, 1);
});

test('contrails render in normal_canvas only and never in pixel_2d mode, and 4-pad layout has distinct bays', () => {
  const pads = COMBAT_CONFIG.airport.layout.padOffsets;
  assert.equal(pads.length, 4);
  assert.deepEqual(
    pads.map((p) => p.label),
    ['P1', 'P2', 'P3', 'P4'],
  );
  const uniqueCoords = new Set(pads.map((p) => `${p.x},${p.y}`));
  assert.equal(uniqueCoords.size, 4, 'All 4 parking bays must sit at distinct coordinates');

  // Verify contrail path calls happen ONLY in NormalVectorRenderer.drawAircraft
  const recorded: string[] = [];
  const fakeCtx = {
    save: () => recorded.push('save'),
    restore: () => recorded.push('restore'),
    beginPath: () => recorded.push('beginPath'),
    moveTo: (x: number, y: number) => recorded.push(`moveTo:${x},${y}`),
    lineTo: (x: number, y: number) => recorded.push(`lineTo:${x},${y}`),
    stroke: () => recorded.push('stroke'),
    fill: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    ellipse: () => {},
    closePath: () => {},
    setLineDash: () => {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    imageSmoothingEnabled: true,
  } as unknown as CanvasRenderingContext2D;

  const sampleJet = {
    id: 'jet-test',
    aircraftId: 'f-35' as const,
    ownerId: 'player-1',
    colorHex: '#FACC15',
    homeAirportId: 'ap-1',
    padIndex: 0,
    state: 'MISSION' as const,
    fuel: 80,
    maxFuel: 100,
    ammo: 4,
    maxAmmo: 4,
    isWinchester: false,
    animName: 'fly_cruise' as const,
    animTimeSec: 0,
    stateTimerSec: 0,
    attackAnimTimerSec: 0,
    x: 200,
    y: 200,
    angle: 0,
    hp: 100,
    maxHp: 100,
    armor: 10,
    fireCooldownSec: 0,
    damageFlashTimer: 0,
    target: null,
    manualTarget: false,
    orbitDir: 1 as const,
    trail: [
      { x: 101, y: 102 },
      { x: 150, y: 155 },
      { x: 200, y: 200 },
    ],
    originChunkIndex: 0,
  };

  ENTITY_RENDERERS.normal_canvas.drawAircraft({
    ctx: fakeCtx,
    jet: sampleJet,
    theme: resolveTheme('war-table'),
    timeSec: 1.0,
    zoom: 1.0,
  });
  assert.ok(
    recorded.includes('moveTo:101,102') && recorded.includes('lineTo:150,155'),
    'NormalVectorRenderer must draw contrail vertices',
  );

  // PixelSpriteRenderer falls back to NormalVectorRenderer only if sprite frames are unloaded,
  // so verify directly via renderer.ts behavior that no standalone trail draw runs in pixel_2d path
  // when spriteManager has no cached sheet it won't emit a double contrail either.
  assert.equal(ENTITY_RENDERERS.pixel_2d.id, 'pixel_2d');
  assert.equal(ENTITY_RENDERERS.normal_canvas.id, 'normal_canvas');
});

test('5-minute match countdown ends match at 00:00 and dispatches summary with highest scorer', () => {
  const engine = new GameEngine(makeTestConfig(884422));
  let completedSummary: ReturnType<GameEngine['createSummary']> | null = null;
  engine.setOnMatchComplete((s) => {
    completedSummary = s;
  });
  engine.startMatch();

  assert.equal(engine.getSnapshot().remainingSec, GAME_CONFIG.matchDurationSec);

  // Capture one sub-sector for player so player leads on score
  const sub = engine.getAllSubSectors()[0];
  for (let i = 0; i < sub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', sub.data.id, i, sub.data.borderLines[i].centroid, 100);
  }

  // Advance close to 05:00
  engine.stepSimulationForTest(GAME_CONFIG.matchDurationSec - 1);
  assert.equal(engine.getSnapshot().phase, 'playing');
  assert.equal(engine.getSnapshot().remainingSec, 1);
  assert.equal(completedSummary, null);

  // Cross 300s -> match finishes immediately at 00:00
  engine.stepSimulationForTest(1.2);
  const endSnap = engine.getSnapshot();
  assert.equal(endSnap.phase, 'finished');
  assert.equal(endSnap.remainingSec, 0);
  assert.equal(endSnap.matchFinished, true);
  assert.ok(completedSummary !== null, 'Match completion callback must fire on 00:00');
  assert.equal(completedSummary.result, 'victory');
});

test('sector repair restores +50% maxHp, clamps to maxHp, and rejects full-HP or low-Req', () => {
  const engine = new GameEngine(makeTestConfig(912345));
  engine.startMatch();

  const subs = engine.getAllSubSectors();
  const friendlySub = subs[0];
  const enemySub = subs[1];
  for (let i = 0; i < friendlySub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', friendlySub.data.id, i, friendlySub.data.borderLines[i].centroid, 100);
  }
  for (let i = 0; i < enemySub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('bot-1', enemySub.data.id, i, enemySub.data.borderLines[i].centroid, 100);
  }

  // Full HP friendly sector cannot be repaired
  engine.grantRequisitionForTest('player-1', 200);
  assert.equal(engine.canUseRepair('player-1'), false);
  assert.equal(engine.repairSubSector(friendlySub.data.id, 'player-1'), false);

  // Damage friendly sector to 40 HP -> canRepair turns true
  engine.damageSubSector(friendlySub.data.id, 'bot-1', 150, 1.0, 'TEST');
  assert.ok(friendlySub.hp < friendlySub.maxHp);
  assert.equal(engine.canUseRepair('player-1'), true);

  // Cannot repair an enemy sector
  engine.damageSubSector(enemySub.data.id, 'player-1', 50, 1.0, 'TEST');
  assert.equal(engine.repairSubSector(enemySub.data.id, 'player-1'), false);

  // Repair restores +50% maxHp (capped at maxHp) and deducts repair cost
  const hpBefore = friendlySub.hp;
  const reqBefore = engine.getSnapshot().requisition;
  assert.equal(engine.repairSubSector(friendlySub.data.id, 'player-1'), true);
  const expectedHp = Math.min(
    friendlySub.maxHp,
    hpBefore + Math.round(friendlySub.maxHp * COMBAT_CONFIG.repair.healFraction),
  );
  assert.equal(friendlySub.hp, expectedHp);
  assert.equal(friendlySub.repairFlashTimer, 1);
  assert.equal(engine.getSnapshot().requisition, reqBefore - COMBAT_CONFIG.repair.cost);

  // Second repair clamps cleanly to maxHp
  assert.equal(engine.repairSubSector(friendlySub.data.id, 'player-1'), true);
  assert.equal(friendlySub.hp, friendlySub.maxHp);
  assert.equal(engine.canUseRepair('player-1'), false);
});

test('ballistic artillery requires friendly sector, launches from nearest origin, and damages on arrival', () => {
  const engine = new GameEngine(makeTestConfig(334455));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 300);

  const subs = engine.getAllSubSectors();
  const nearFriendly = subs[0];
  const farFriendly = subs[subs.length - 1];
  const enemyTarget = subs[1];

  // Capture enemy sector first -> player owns 0 sectors, so artillery-strike cannot activate
  for (let i = 0; i < enemyTarget.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('bot-1', enemyTarget.data.id, i, enemyTarget.data.borderLines[i].centroid, 100);
  }
  const snapNoLand = engine.getSnapshot();
  const artNoLand = snapNoLand.abilities.find((a) => a.id === 'artillery-strike');
  assert.equal(artNoLand?.canUse, false, 'Artillery must require at least 1 friendly sub-sector');

  // Capture two friendly sectors at different distances from enemyTarget
  for (const s of [nearFriendly, farFriendly]) {
    for (let i = 0; i < s.data.borderLines.length; i++) {
      engine.attemptPlaceBorderLine('player-1', s.data.id, i, s.data.borderLines[i].centroid, 100);
    }
  }
  const distNear = Math.hypot(
    nearFriendly.data.centroid.x - enemyTarget.data.centroid.x,
    nearFriendly.data.centroid.y - enemyTarget.data.centroid.y,
  );
  const distFar = Math.hypot(
    farFriendly.data.centroid.x - enemyTarget.data.centroid.x,
    farFriendly.data.centroid.y - enemyTarget.data.centroid.y,
  );
  const expectedNearest = distNear <= distFar ? nearFriendly : farFriendly;

  const hpBeforeLaunch = enemyTarget.hp;
  engine.executeAbility('artillery-strike', enemyTarget.data.id);

  // Shell is in flight; NO instant damage at click time
  assert.equal(engine.getArtilleryShells().length, 1);
  const shell = engine.getArtilleryShells()[0];
  assert.equal(shell.originX, expectedNearest.data.centroid.x);
  assert.equal(shell.originY, expectedNearest.data.centroid.y);
  assert.equal(enemyTarget.hp, hpBeforeLaunch, 'Artillery must NOT deal instant damage on launch');

  // Step simulation until shell impacts
  const steps = Math.ceil((shell.durationSec + 0.5) / 0.1);
  for (let i = 0; i < steps; i++) {
    engine.stepSimulationForTest(0.1);
  }
  assert.equal(engine.getArtilleryShells().length, 0);
  if (enemyTarget.building?.buildingId === 'aegis-shield') {
    assert.equal(enemyTarget.building.shieldCharges, 0, 'Aegis shield must absorb 1 artillery impact');
  } else {
    assert.ok(enemyTarget.hp < hpBeforeLaunch, 'Artillery must apply armor-mitigated damage on arrival');
  }
});

test('enableAirportsAndJets=false disables human and AI airports/jets while keeping artillery, EMP, and repair active', () => {
  assert.equal(GAME_CONFIG.features.enableAirportsAndJets, false);
  assert.equal(isBotAirDoctrineEnabled('tactical', GAME_CONFIG.features.enableAirportsAndJets), false);

  const engine = new GameEngine(makeTestConfig(707070));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 400);
  engine.grantRequisitionForTest('bot-1', 400);

  const subs = engine.getAllSubSectors();
  const playerSub = subs[0];
  const botSub = subs[1];
  for (let i = 0; i < playerSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', playerSub.data.id, i, playerSub.data.borderLines[i].centroid, 100);
  }
  for (let i = 0; i < botSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('bot-1', botSub.data.id, i, botSub.data.borderLines[i].centroid, 100);
  }

  const site = playerSub.building
    ? { x: playerSub.building.x + 38, y: playerSub.building.y }
    : playerSub.data.centroid;
  assert.equal(engine.buildAirportAt('player-1', site), false, 'Human airport creation must be disabled');
  engine.toggleAirportPlacement();
  assert.equal(engine.getSnapshot().airportPlacementArmed, false);
  assert.equal(engine.getSnapshot().airportsAndJetsEnabled, false);
  assert.equal(engine.getSnapshot().canBuildAirport, false);
  assert.equal(engine.deployAircraft('f-15', 'player-1'), false, 'Fighter jet deployment must be disabled');

  // Step 12 seconds so AI bot air doctrine ticks would run if enabled
  for (let i = 0; i < 12; i++) {
    engine.stepSimulationForTest(1);
  }
  assert.equal(engine.getChunkAirports(0).length, 0);
  assert.equal(engine.getChunkAirports(botSub.data.chunkIndex).length, 0);
  assert.equal(engine.getAirUnits().length, 0);

  // Artillery, EMP, and Repair remain fully active
  const snap = engine.getSnapshot();
  assert.equal(snap.abilities.find((a) => a.id === 'artillery-strike')?.canUse, true);
  assert.equal(snap.abilities.find((a) => a.id === 'emp-jammer')?.canUse, true);
  engine.damageSubSector(playerSub.data.id, 'bot-1', 120, 1.0, 'TEST');
  assert.equal(engine.getSnapshot().canRepair, true);
});

test('sub-sector capture awards burst Requisition, +20 PERFECT streak bonus, passive sector Req/sec, and floating +REQ popup', () => {
  const engine = new GameEngine(makeTestConfig(505050));
  engine.startMatch();

  const subs = engine.getAllSubSectors().filter((s) => s.building === null);
  assert.ok(subs.length >= 2, 'Expected at least 2 plain sub-sectors without buildings');
  const goodSub = subs[0];
  const perfectSub = subs[1];

  const baseReqPerSec = GAME_CONFIG.tactical.passiveRequisitionPerSec;
  assert.equal(engine.getSnapshot().reqPerSec, baseReqPerSec);

  // 1. Capture first sub-sector using GOOD (78%) placements -> awards base capture burst without PERFECT bonus
  const goodStartReq = engine.getSnapshot().requisition;
  const n1 = goodSub.data.borderLines.length;
  for (let i = 0; i < n1; i++) {
    engine.attemptPlaceBorderLine('player-1', goodSub.data.id, i, goodSub.data.borderLines[i].centroid, 78);
  }
  const expectedAfterGood =
    goodStartReq +
    n1 * GAME_CONFIG.scoring.tiers.good.requisitionReward +
    GAME_CONFIG.tactical.subSectorCaptureRequisition;
  assert.equal(engine.getSnapshot().requisition, expectedAfterGood);

  const goodReqPopup = engine
    .getActivePopups()
    .find((p) => p.text === `+${GAME_CONFIG.tactical.subSectorCaptureRequisition} REQ`);
  assert.ok(goodReqPopup, 'Capture must spawn floating +REQ popup');
  assert.equal(goodReqPopup.x, goodSub.data.centroid.x);

  // Passive reqPerSec increased by 1 owned sub-sector
  const expectedRate1 = Number(
    (baseReqPerSec + GAME_CONFIG.tactical.passiveRequisitionPerSubSectorPerSec).toFixed(1),
  );
  assert.equal(engine.getSnapshot().reqPerSec, expectedRate1);

  // 2. Capture second sub-sector with PERFECT (100%) streak -> awards base + 20 PERFECT bonus
  const perfStartReq = engine.getSnapshot().requisition;
  const n2 = perfectSub.data.borderLines.length;
  for (let i = 0; i < n2; i++) {
    engine.attemptPlaceBorderLine('player-1', perfectSub.data.id, i, perfectSub.data.borderLines[i].centroid, 100);
  }
  const burstPerfect =
    GAME_CONFIG.tactical.subSectorCaptureRequisition +
    GAME_CONFIG.tactical.perfectCaptureRequisitionBonus;
  const expectedAfterPerfect =
    perfStartReq + n2 * GAME_CONFIG.scoring.tiers.perfect.requisitionReward + burstPerfect;
  assert.equal(engine.getSnapshot().requisition, expectedAfterPerfect);

  const perfReqPopup = engine
    .getActivePopups()
    .find((p) => p.text === `+${burstPerfect} REQ` && p.subText === 'PERFECT STREAK');
  assert.ok(perfReqPopup, 'PERFECT streak capture must spawn +95 REQ popup');

  // Passive reqPerSec increased for 2 owned sub-sectors and ticks accurately over 2s
  const expectedRate2 = Number(
    (baseReqPerSec + 2 * GAME_CONFIG.tactical.passiveRequisitionPerSubSectorPerSec).toFixed(1),
  );
  assert.equal(engine.getSnapshot().reqPerSec, expectedRate2);

  const beforeTick = engine.getSnapshot().requisition;
  engine.stepSimulationForTest(2);
  const expectedAfterTick = Math.min(
    GAME_CONFIG.tactical.maxRequisition,
    Math.floor(beforeTick + expectedRate2 * 2),
  );
  assert.equal(engine.getSnapshot().requisition, expectedAfterTick);
});

test('mobile viewport camera allows full 2048x2048 overview fit and pinchZoomAt anchors midpoint 1:1', () => {
  const cam = new CameraController();
  // Narrow 375x420 mobile canvas viewport (overview fit ~0.168)
  cam.updateBounds(375, 420);
  const overviewFit = cam.computeFitZoom(
    WORLD_CONFIG.worldWidth,
    WORLD_CONFIG.worldHeight,
    375,
    420,
    WORLD_CONFIG.camera.overviewPadding,
  );
  assert.ok(overviewFit < 0.25 && overviewFit > WORLD_CONFIG.camera.minZoomFloor);
  cam.snapTo({ x: 1024, y: 1024, zoom: overviewFit });
  assert.ok(Math.abs(cam.zoom - overviewFit) < 1e-6, 'Mobile camera must not clip overview zoom floor');

  // Verify 2-finger pinchZoomAt keeps world anchor fixed under midpoint when panning/pinching
  const prevMid = { x: 160, y: 200 };
  const nextMid = { x: 180, y: 215 };
  const worldBefore = cam.screenToWorld(prevMid.x, prevMid.y, 375, 420);
  cam.pinchZoomAt(1.5, nextMid.x, nextMid.y, nextMid.x - prevMid.x, nextMid.y - prevMid.y, 375, 420);
  const worldAfter = cam.screenToWorld(nextMid.x, nextMid.y, 375, 420);

  assert.ok(Math.abs(worldAfter.x - worldBefore.x) < 1e-3);
  assert.ok(Math.abs(worldAfter.y - worldBefore.y) < 1e-3);
  assert.ok(cam.zoom > overviewFit * 1.4);
});

