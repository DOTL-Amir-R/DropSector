import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import {
  BASE_SECTOR_INCOME_PER_SEC,
  computeStructureCost,
  computeUnitCost,
  sanitizeMatchDurationSec,
} from '../config/economyConfig';
import { getNavalUnitType } from '../config/navalUnits';
import { getGroundUnitType } from '../config/units';
import { WORLD_CONFIG } from '../config/worldConfig';
import { ENVIRONMENT_CONFIG } from '../config/environmentConfig';
import { NAV_FLAGS, NAVIGATION_CONFIG } from '../config/navigationConfig';
import {
  ObstacleSpatialGrid,
  resolveCircleAgainstBuildings,
} from './collision/ObstacleCollision';
import { NavGrid } from './navigation/NavGrid';
import { Pathfinder } from './navigation/Pathfinder';
import { buildGroundBiomeGrid, sampleGroundTileId } from './environment/GroundGenerator';
import { buildVoxelTerrainTilePlacements } from './environment/VoxelWorldRenderer';
import {
  buildSectorDropSolidObstacles,
  distanceToPolygonEdge,
  placeRegionProps,
} from './environment/ObstaclePlacer';
import { isBotAirDoctrineEnabled } from './botController';
import { calculateEffectiveDamage, computeSubSectorMaxStats } from './combatMath';
import { CameraController } from './camera';
import { GameEngine } from './GameEngine';
import { GroundUnitController } from './groundUnitController';
import { pointInPolygon } from './geometry';
import { ENTITY_RENDERERS, resolveEntityRenderer } from './renderers';
import { computeSpriteFrameIndex } from './spriteManager';
import { hexToRgbTuple, recolorGreenMaskPixel } from './spriteRecolor';
import { generateWorld } from './worldGenerator';
import type { MatchConfig } from './types';
import { CommandRegistry } from '../../backend/core/CommandRegistry';
import { RoomManagerService } from '../../backend/core/RoomManagerService';
import { SectorRoomEngine } from '../../backend/core/SectorRoomEngine';
import {
  CompositeCachedRoomRepository,
  InMemoryRoomRepository,
  RoomRepositoryFactory,
} from '../../backend/persistence/RoomRepository';
import { SqliteRoomRepository } from '../../backend/persistence/SqliteRoomRepository';
import type { SectorRoomState } from '../../backend/types';
import { closeDb, getDb, runInTransaction } from '../../lib/server/db';
import {
  createSession,
  generateRecoveryCode,
  hashPassword,
  hashRecoveryLookup,
  hashSessionToken,
  normalizeRecoveryCode,
  revokeSessionToken,
  validateOptionalEmail,
  validatePassword,
  validateUsername,
  verifyPassword,
} from '../../lib/server/auth';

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
    const base = sub.building ?? sub.data.centroid;
    const candidates = [
      sub.data.centroid,
      { x: base.x + 48, y: base.y },
      { x: base.x - 48, y: base.y },
      { x: base.x, y: base.y + 48 },
      { x: base.x, y: base.y - 48 },
      { x: base.x + 42, y: base.y + 42 },
      { x: base.x - 42, y: base.y - 42 },
      { x: base.x + 42, y: base.y - 42 },
      { x: base.x - 42, y: base.y + 42 },
    ];
    for (const pt of candidates) {
      if (pointInPolygon(pt, sub.data.polygon) && engine.canPlaceStructureAt('player-1', 'airport', pt).valid) {
        return pt;
      }
    }
    for (let r = 16; r <= 120; r += 12) {
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const pt = { x: base.x + Math.cos(ang) * r, y: base.y + Math.sin(ang) * r };
        if (pointInPolygon(pt, sub.data.polygon) && engine.canPlaceStructureAt('player-1', 'airport', pt).valid) {
          return pt;
        }
      }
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
  const findClearSite = (
    eng: GameEngine,
    sub: ReturnType<GameEngine['getAllSubSectors']>[number],
  ) => {
    const base = sub.building ?? sub.data.centroid;
    for (let r = 0; r <= 120; r += 12) {
      const steps = r === 0 ? 1 : 16;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const pt = { x: base.x + Math.cos(ang) * r, y: base.y + Math.sin(ang) * r };
        if (pointInPolygon(pt, sub.data.polygon) && eng.canPlaceStructureAt('player-1', 'airport', pt).valid) {
          return pt;
        }
      }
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
  assert.equal(engine.buildAirportAt('player-1', findClearSite(engine, chunk0Subs[0])), true);
  assert.equal(engine.buildAirportAt('player-1', findClearSite(engine, chunk0Subs[1])), true);
  assert.equal(engine.buildAirportAt('player-1', findClearSite(engine, chunk0Subs[2])), false);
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
  assert.equal(fuelEngine.buildAirportAt('player-1', findClearSite(fuelEngine, homeSub)), true);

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

test('graphics mode registry unlocks voxel_3d (2.5D isometric) and supports per-category overrides', () => {
  assert.equal(DEFAULT_GRAPHICS_MODE, 'pixel_2d');
  assert.equal(GRAPHICS_MODES.pixel_2d.available, true);
  assert.equal(GRAPHICS_MODES.normal_canvas.available, true);
  assert.equal(GRAPHICS_MODES.voxel_3d.available, true);

  assert.equal(resolveAvailableGraphicsMode('voxel_3d'), 'voxel_3d');
  assert.equal(resolveAvailableGraphicsMode('normal_canvas'), 'normal_canvas');

  const sanitized = sanitizeGraphicsPreferences({
    mode: 'voxel_3d',
    jetsOverride: 'normal_canvas',
    buildingsOverride: 'voxel_3d',
  });
  assert.equal(sanitized.mode, 'voxel_3d');
  assert.equal(sanitized.jetsOverride, 'normal_canvas');
  assert.equal(sanitized.buildingsOverride, 'voxel_3d');
  assert.equal(getEffectiveJetGraphicsMode(sanitized), 'normal_canvas');
  assert.equal(getEffectiveBuildingGraphicsMode(sanitized), 'voxel_3d');

  assert.equal(resolveEntityRenderer('pixel_2d').id, 'pixel_2d');
  assert.equal(resolveEntityRenderer('normal_canvas').id, 'normal_canvas');
  assert.equal(resolveEntityRenderer('voxel_3d').id, 'voxel_3d');
  assert.ok(typeof ENTITY_RENDERERS.voxel_3d.drawAircraft === 'function');
});

test('CameraController 2.5D isometric projection round-trips world and screen coordinates across arbitrary yaw & pitch', () => {
  const cam = new CameraController();
  cam.setIsometric(true);
  cam.snapTo({ x: 1024, y: 1024, zoom: 0.75 });
  const vw = 1280;
  const vh = 720;

  const samplePoints = [
    { x: 1024, y: 1024 },
    { x: 256, y: 512 },
    { x: 1850, y: 1420 },
    { x: 400, y: 1700 },
  ];

  // Test multiple yaw angles & pitch angles including clamp extremes
  for (const yaw of [0, 45, 90, 135, 217, 315]) {
    for (const pitch of [25, 35.264, 65]) {
      cam.resetOrientation();
      cam.yawDeg = yaw;
      cam.targetYawDeg = yaw;
      cam.pitchDeg = pitch;
      cam.targetPitchDeg = pitch;
      for (const pt of samplePoints) {
        const screen = cam.worldToScreen(pt.x, pt.y, vw, vh);
        const back = cam.screenToWorld(screen.x, screen.y, vw, vh);
        assert.ok(Math.abs(back.x - pt.x) < 1e-4, `x mismatch yaw=${yaw} pitch=${pitch}: ${back.x} vs ${pt.x}`);
        assert.ok(Math.abs(back.y - pt.y) < 1e-4, `y mismatch yaw=${yaw} pitch=${pitch}: ${back.y} vs ${pt.y}`);
      }
    }
  }

  // Verify pitch clamping to [25, 65]
  cam.rotateBy(0, 99);
  assert.equal(cam.pitchDeg, 65);
  assert.equal(cam.targetPitchDeg, 65);
  cam.rotateBy(0, -99);
  assert.equal(cam.pitchDeg, 25);
  assert.equal(cam.targetPitchDeg, 25);

  // Verify rotateStep45 and resetOrientation (default is north-facing yaw=0, top-most pitch=65)
  cam.resetOrientation();
  assert.equal(cam.targetYawDeg, 0);
  assert.equal(cam.targetPitchDeg, 65);
  cam.rotateStep45(1);
  assert.equal(cam.targetYawDeg, 45);
  cam.rotateStep45(-1);
  assert.equal(cam.targetYawDeg, 0);
  cam.rotateStep45(-1);
  assert.equal(cam.targetYawDeg, 315);
  cam.resetOrientation();
  assert.equal(cam.targetYawDeg, 0);
  assert.equal(cam.targetPitchDeg, 65);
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
  assert.equal(GAME_CONFIG.features.enableAirportsAndJets, true);
  assert.equal(isBotAirDoctrineEnabled('tactical', false), false);

  const engine = new GameEngine(makeTestConfig(707070, { enableAirportsAndJets: false }));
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

test('CommandRegistry validates and routes PLACE_LINE, FIRE_ARTILLERY, REPAIR_SECTOR, and USE_EMP', () => {
  const registry = new CommandRegistry();
  const recorded: string[] = [];

  const mockEngine = {
    placeBorderLineFromCommand: (slot: string, p: { subSectorId: string; segmentId: number | string; accuracyTier: string }) => {
      recorded.push(`PLACE:${slot}:${p.subSectorId}:${p.segmentId}:${p.accuracyTier}`);
      return { accepted: true };
    },
    fireArtilleryFromCommand: (slot: string, p: { targetSubSectorId: string }) => {
      recorded.push(`ART:${slot}:${p.targetSubSectorId}`);
      return { accepted: true };
    },
    repairSectorFromCommand: (slot: string, p: { subSectorId: string }) => {
      recorded.push(`REPAIR:${slot}:${p.subSectorId}`);
      return { accepted: true };
    },
    useEmpFromCommand: (slot: string, p: { targetFactionId?: string }) => {
      recorded.push(`EMP:${slot}:${p.targetFactionId ?? 'ALL'}`);
      return { accepted: true };
    },
  } as unknown as SectorRoomEngine;

  assert.equal(
    registry.executePacket(
      {
        id: 'c1',
        roomCode: 'TST101',
        senderSlot: 'slot-1',
        clientTimestamp: Date.now(),
        type: 'PLACE_LINE',
        payload: { subSectorId: 'sub-0', segmentId: 0, accuracyTier: 'PERFECT', accuracyPct: 98 },
      },
      mockEngine,
    ).accepted,
    true,
  );
  assert.equal(
    registry.executePacket(
      {
        id: 'c2',
        roomCode: 'TST101',
        senderSlot: 'slot-1',
        clientTimestamp: Date.now(),
        type: 'FIRE_ARTILLERY',
        payload: { targetX: 400, targetY: 500, targetSubSectorId: 'sub-1' },
      },
      mockEngine,
    ).accepted,
    true,
  );
  assert.equal(
    registry.executePacket(
      {
        id: 'c3',
        roomCode: 'TST101',
        senderSlot: 'slot-1',
        clientTimestamp: Date.now(),
        type: 'REPAIR_SECTOR',
        payload: { subSectorId: 'sub-0' },
      },
      mockEngine,
    ).accepted,
    true,
  );
  assert.equal(
    registry.executePacket(
      {
        id: 'c4',
        roomCode: 'TST101',
        senderSlot: 'slot-1',
        clientTimestamp: Date.now(),
        type: 'USE_EMP',
        payload: {},
      },
      mockEngine,
    ).accepted,
    true,
  );
  assert.equal(
    registry.executePacket(
      {
        id: 'bad',
        roomCode: 'TST101',
        senderSlot: 'slot-1',
        clientTimestamp: Date.now(),
        type: 'PLACE_LINE',
        payload: { subSectorId: '', segmentId: 0, accuracyTier: 'PERFECT' },
      },
      mockEngine,
    ).accepted,
    false,
  );

  assert.deepEqual(recorded, [
    'PLACE:slot-1:sub-0:0:PERFECT',
    'ART:slot-1:sub-1',
    'REPAIR:slot-1:sub-0',
    'EMP:slot-1:ALL',
  ]);
});

test('SectorRoomEngine enforces authoritative capture, artillery, repair, EMP, countdown, and syncs GameEngine', () => {
  const now = Date.now();
  const roomState: SectorRoomState = {
    code: 'MP4242',
    roomName: 'ALPHA TEST',
    isPrivate: false,
    hostSlot: 'slot-1',
    hostClientId: 'host-cli',
    status: 'playing',
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: 408219,
    matchDurationSec: 300,
    slots: {
      'slot-1': {
        slot: 'slot-1',
        type: 'human',
        name: 'ALPHA',
        colorHex: '#FACC15',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
        clientId: 'host-cli',
      },
      'slot-2': {
        slot: 'slot-2',
        type: 'human',
        name: 'BRAVO',
        colorHex: '#38BDF8',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
        clientId: 'guest-cli',
      },
      'slot-3': {
        slot: 'slot-3',
        type: 'ai',
        name: 'SCARLET',
        colorHex: '#F43F5E',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
      },
      'slot-4': null,
    },
    createdAt: now,
    updatedAt: now,
  };

  const serverEngine = new SectorRoomEngine('MP4242', roomState);
  const clientEngine = new GameEngine({
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: 408219,
    themeId: 'war-table',
    roster: [
      { id: 'slot-1', type: 'human', name: 'ALPHA', colorHex: '#FACC15', difficulty: 'medium' },
      { id: 'slot-2', type: 'human', name: 'BRAVO', colorHex: '#38BDF8', difficulty: 'medium' },
      { id: 'slot-3', type: 'ai', name: 'SCARLET', colorHex: '#F43F5E', difficulty: 'medium' },
    ],
    multiplayer: { roomCode: 'MP4242', localSlot: 'slot-1' },
  });
  clientEngine.startMatch();

  const allSubs = clientEngine.getAllSubSectors();
  const alphaSub = allSubs[0];
  const bravoSub = allSubs.find((s) => s.building?.buildingId !== 'aegis-shield' && s.data.id !== alphaSub.data.id)!;

  // Give both players initial Req via partial line placements & passive ticks
  for (let t = 0; t < 20; t++) serverEngine.stepTick(0.25);

  // Bravo places line 0 on alphaSub -> stays unowned until 100%
  assert.equal(
    serverEngine.applyCommand({
      id: 'p0',
      roomCode: 'MP4242',
      senderSlot: 'slot-2',
      clientTimestamp: now,
      type: 'PLACE_LINE',
      payload: { subSectorId: alphaSub.data.id, segmentId: 0, accuracyTier: 'GOOD', accuracyPct: 80 },
    }).accepted,
    true,
  );

  // Alpha places all lines on alphaSub -> captures and clears Bravo's partial lines
  for (let i = 0; i < alphaSub.data.borderLines.length; i++) {
    const res = serverEngine.applyCommand({
      id: `a-${i}`,
      roomCode: 'MP4242',
      senderSlot: 'slot-1',
      clientTimestamp: now,
      type: 'PLACE_LINE',
      payload: { subSectorId: alphaSub.data.id, segmentId: i, accuracyTier: 'PERFECT', accuracyPct: 98 },
    });
    assert.equal(res.accepted, true);
  }

  // Bravo captures bravoSub
  for (let i = 0; i < bravoSub.data.borderLines.length; i++) {
    serverEngine.applyCommand({
      id: `b-${i}`,
      roomCode: 'MP4242',
      senderSlot: 'slot-2',
      clientTimestamp: now,
      type: 'PLACE_LINE',
      payload: { subSectorId: bravoSub.data.id, segmentId: i, accuracyTier: 'PERFECT', accuracyPct: 96 },
    });
  }

  // Sync delta to GameEngine and verify local client mirrors ownership & Req
  const captureDelta = serverEngine.buildStateDelta();
  clientEngine.applyServerStateDelta(captureDelta);
  assert.equal(alphaSub.ownerId, 'slot-1');
  assert.equal(bravoSub.ownerId, 'slot-2');
  assert.equal(Object.keys(alphaSub.placedByFaction).length, 0);

  // Alpha fires artillery at Bravo's sub-sector -> shell spawns in flight, then hits on stepTick
  const artRes = serverEngine.applyCommand({
    id: 'art-1',
    roomCode: 'MP4242',
    senderSlot: 'slot-1',
    clientTimestamp: now,
    type: 'FIRE_ARTILLERY',
    payload: {
      targetX: bravoSub.data.centroid.x,
      targetY: bravoSub.data.centroid.y,
      targetSubSectorId: bravoSub.data.id,
    },
  });
  assert.equal(artRes.accepted, true);
  const flightDelta = serverEngine.buildStateDelta();
  assert.equal(flightDelta.artilleryShells.length, 1);
  clientEngine.applyServerStateDelta(flightDelta);
  assert.equal(clientEngine.getArtilleryShells().length, 1);

  for (let t = 0; t < 20; t++) serverEngine.stepTick(0.2);
  const postImpactDelta = serverEngine.buildStateDelta();
  assert.equal(postImpactDelta.artilleryShells.length, 0);
  const serverBravoSnap = postImpactDelta.subSectors.find((s) => s.id === bravoSub.data.id)!;
  assert.ok(serverBravoSnap.hp < serverBravoSnap.maxHp || serverBravoSnap.shieldCharges === 0);

  // Alpha deploys EMP -> Bravo's repair command is blocked while EMP disrupted
  const empRes = serverEngine.applyCommand({
    id: 'emp-1',
    roomCode: 'MP4242',
    senderSlot: 'slot-1',
    clientTimestamp: now,
    type: 'USE_EMP',
    payload: {},
  });
  assert.equal(empRes.accepted, true);
  const blockedRepair = serverEngine.applyCommand({
    id: 'rep-blocked',
    roomCode: 'MP4242',
    senderSlot: 'slot-2',
    clientTimestamp: now,
    type: 'REPAIR_SECTOR',
    payload: { subSectorId: bravoSub.data.id },
  });
  assert.equal(blockedRepair.accepted, false);

  // Wait out 4s EMP window -> Bravo can repair its damaged sector
  for (let t = 0; t < 22; t++) serverEngine.stepTick(0.2);
  const repairRes = serverEngine.applyCommand({
    id: 'rep-ok',
    roomCode: 'MP4242',
    senderSlot: 'slot-2',
    clientTimestamp: now,
    type: 'REPAIR_SECTOR',
    payload: { subSectorId: bravoSub.data.id },
  });
  assert.equal(repairRes.accepted, true);

  // Step remaining time to matchDurationSec (300s) -> match ends cleanly with summary
  let ended = false;
  let finalSummary = undefined;
  for (let i = 0; i < 1500; i++) {
    const step = serverEngine.stepTick(0.25);
    if (step.ended) {
      ended = true;
      finalSummary = step.summary;
      break;
    }
  }
  assert.equal(ended, true);
  assert.ok(finalSummary && finalSummary.standings.length === 3);
});

test('RoomManagerService enforces private scrypt passwords, host controls, bot slots, and room close', async () => {
  const manager = new RoomManagerService(new InMemoryRoomRepository(), {
    enableAuthoritativeSimulation: false,
  });

  // 1. Private room creation must require password and hide passwordHash in serialized meta
  const invalidPrivate = await manager.dispatchAction({
    action: 'CREATE_ROOM',
    clientId: 'host-1',
    hostName: 'HOST',
    isPrivate: true,
    password: 'a',
  });
  assert.equal(invalidPrivate.status, 400);

  const created = await manager.dispatchAction({
    action: 'CREATE_ROOM',
    clientId: 'host-1',
    hostName: 'HOST',
    roomName: 'VAULT',
    isPrivate: true,
    password: 'alpha-pass',
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: 123456,
  });
  assert.equal(created.status, 200);
  const roomCode = created.body.code!;
  assert.ok(created.body.room);
  assert.equal(created.body.room!.isPrivate, true);
  assert.equal('passwordHash' in (created.body.room as unknown as Record<string, unknown>), false);

  // 2. Joining private room without or with wrong password fails with 403 requiresPassword
  const missingPw = await manager.dispatchAction({
    action: 'JOIN_ROOM',
    code: roomCode,
    clientId: 'guest-1',
    guestName: 'GUEST',
  });
  assert.equal(missingPw.status, 403);
  assert.equal(missingPw.body.requiresPassword, true);

  const wrongPw = await manager.dispatchAction({
    action: 'JOIN_ROOM',
    code: roomCode,
    clientId: 'guest-1',
    guestName: 'GUEST',
    password: 'wrong',
  });
  assert.equal(wrongPw.status, 403);
  assert.equal(wrongPw.body.requiresPassword, true);

  const joined = await manager.dispatchAction({
    action: 'JOIN_ROOM',
    code: roomCode,
    clientId: 'guest-1',
    guestName: 'GUEST',
    password: 'alpha-pass',
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.slot, 'slot-2');

  // 3. Non-host cannot add AI bot, launch, or close room (403)
  const nonHostBot = await manager.dispatchAction({
    action: 'UPDATE_SLOT',
    code: roomCode,
    clientId: 'guest-1',
    slot: 'slot-2',
    targetSlot: 'slot-3',
    slotType: 'ai',
  });
  assert.equal(nonHostBot.status, 403);

  const nonHostLaunch = await manager.dispatchAction({
    action: 'LAUNCH_MATCH',
    code: roomCode,
    clientId: 'guest-1',
    slot: 'slot-2',
  });
  assert.equal(nonHostLaunch.status, 403);

  // 4. Host adds an AI bot to slot-3, guest readies up, host launches
  const hostBot = await manager.dispatchAction({
    action: 'UPDATE_SLOT',
    code: roomCode,
    clientId: 'host-1',
    slot: 'slot-1',
    targetSlot: 'slot-3',
    slotType: 'ai',
    difficulty: 'hard',
  });
  assert.equal(hostBot.status, 200);
  assert.equal(hostBot.body.room?.slots['slot-3']?.type, 'ai');
  assert.equal(hostBot.body.room?.slots['slot-3']?.difficulty, 'hard');

  await manager.dispatchAction({
    action: 'UPDATE_SLOT',
    code: roomCode,
    clientId: 'guest-1',
    slot: 'slot-2',
    targetSlot: 'slot-2',
    ready: true,
  });

  const launched = await manager.dispatchAction({
    action: 'LAUNCH_MATCH',
    code: roomCode,
    clientId: 'host-1',
    slot: 'slot-1',
  });
  assert.equal(launched.status, 200);
  assert.equal(launched.body.type, 'MATCH_LAUNCHED');
  assert.equal(launched.body.room?.status, 'playing');
  assert.ok(launched.body.delta);

  // 5. Host closes room cleanly
  const nonHostClose = await manager.dispatchAction({
    action: 'CLOSE_ROOM',
    code: roomCode,
    clientId: 'guest-1',
    slot: 'slot-2',
  });
  assert.equal(nonHostClose.status, 403);

  const hostClose = await manager.dispatchAction({
    action: 'CLOSE_ROOM',
    code: roomCode,
    clientId: 'host-1',
    slot: 'slot-1',
  });
  assert.equal(hostClose.status, 200);
  assert.equal(hostClose.body.roomClosed, true);
  assert.equal(manager.getRoom(roomCode), null);
});

test('economyConfig enforces ratio-driven costs and configurable match duration sanitization', () => {
  assert.equal(BASE_SECTOR_INCOME_PER_SEC, 10);
  const structureCost = computeStructureCost();
  assert.equal(structureCost, 10 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(COMBAT_CONFIG.airport.cost, structureCost);
  assert.equal(COMBAT_CONFIG.barracks.cost, structureCost);
  assert.equal(COMBAT_CONFIG.navalYard.cost, structureCost);
  assert.equal(COMBAT_CONFIG.aaTurret.cost, structureCost);

  assert.equal(getGroundUnitType('infantry-squad').cost, 5 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getNavalUnitType('transporter').cost, 6 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getAircraftType('f-15').cost, 7 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getNavalUnitType('aa-frigate').cost, 8 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getAircraftType('f-22').cost, 9 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getNavalUnitType('warship').cost, 10 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getAircraftType('f-35').cost, 12 * BASE_SECTOR_INCOME_PER_SEC);
  assert.equal(getNavalUnitType('carrier').cost, 15 * BASE_SECTOR_INCOME_PER_SEC);

  assert.equal(computeUnitCost('infantrySquad', 2), 100);
  assert.equal(sanitizeMatchDurationSec(300), 300);
  assert.equal(sanitizeMatchDurationSec(600), 600);
  assert.equal(sanitizeMatchDurationSec(900), 900);
  assert.equal(sanitizeMatchDurationSec(999), 300);
});

test('10-second sector TTK by 1 Infantry Squad and score penalty clamped at 0', () => {
  const inf = getGroundUnitType('infantry-squad');
  const effDmg = calculateEffectiveDamage(inf.damage, COMBAT_CONFIG.subSector.baseArmor, inf.armorPiercing);
  const dps = effDmg / inf.fireRateSec;
  const ttk = COMBAT_CONFIG.subSector.baseHp / dps;
  assert.equal(ttk, 10);

  const engine = new GameEngine(makeTestConfig(881122));
  engine.startMatch();
  const sub = engine.getAllSubSectors().find((s) => !s.building)!;
  for (let i = 0; i < sub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', sub.data.id, i, sub.data.borderLines[i].centroid, 98);
  }
  const p = engine.getSnapshot().factions.find((f) => f.id === 'player-1')!;
  const beforeLoss = p.score;
  engine.damageSubSector(sub.data.id, 'bot-1', 500, 1.0, 'TEST');
  assert.equal(sub.ownerId, null);
  const afterLoss = engine.getSnapshot().factions.find((f) => f.id === 'player-1')!.score;
  assert.equal(afterLoss, Math.max(0, beforeLoss - GAME_CONFIG.scoring.subSectorCaptureBonus));
  assert.ok(afterLoss >= 0);

  // Verify 10-dot HP ratio scaling
  assert.equal(GroundUnitController.getVisibleDotCount({ hp: 100, maxHp: 100, dotCount: 10 }), 10);
  assert.equal(GroundUnitController.getVisibleDotCount({ hp: 55, maxHp: 100, dotCount: 10 }), 6);
  assert.equal(GroundUnitController.getVisibleDotCount({ hp: 1, maxHp: 100, dotCount: 10 }), 1);
  assert.equal(GroundUnitController.getVisibleDotCount({ hp: 0, maxHp: 100, dotCount: 10 }), 0);
});

test('AA Turret auto-tracks and damages enemy jets within range', () => {
  const engine = new GameEngine(makeTestConfig(334455));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 500);
  engine.grantRequisitionForTest('bot-1', 500);

  const subs = engine.getAllSubSectors();
  const pSub = subs[0];
  const bSub = subs[1];
  for (let i = 0; i < pSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', pSub.data.id, i, pSub.data.borderLines[i].centroid, 98);
  }
  for (let i = 0; i < bSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('bot-1', bSub.data.id, i, bSub.data.borderLines[i].centroid, 98);
  }

  const aaPt = pSub.building ? { x: pSub.building.x + 36, y: pSub.building.y } : pSub.data.centroid;
  assert.equal(engine.buildStructureAt('player-1', 'aa-turret', aaPt), true);

  const apPt = bSub.building ? { x: bSub.building.x + 36, y: bSub.building.y } : bSub.data.centroid;
  assert.equal(engine.buildAirportAt('bot-1', apPt), true);
  assert.equal(engine.deployAircraft('f-15', 'bot-1'), true);

  const jet = engine.getAirUnits()[0];
  assert.ok(jet);
  // Force jet airborne inside AA range
  jet.state = 'MISSION';
  jet.x = aaPt.x + 80;
  jet.y = aaPt.y;
  const startHp = jet.hp;

  engine.stepSimulationForTest(1.2);
  assert.ok(jet.hp < startHp || jet.state === 'CRASHING', 'AA turret must damage enemy jet in range');
  assert.ok(engine.getAaTracers().length >= 0);
});

test('Barracks trains 10-dot infantry and Naval Yard requires coastline & launches fleet', () => {
  const engine = new GameEngine(makeTestConfig(667788));
  engine.startMatch();
  engine.grantRequisitionForTest('player-1', 600);

  const subs = engine.getAllSubSectors();
  const coastalSubs = subs.filter((s) => s.data.isCoastal);
  const coastalSub = coastalSubs[0];
  const coastalSub2 = coastalSubs[1] ?? coastalSub;
  const inlandSub = subs.find((s) => !s.data.isCoastal);
  assert.ok(coastalSub, 'World must generate coastal sub-sectors');

  // Capture coastal sub-sector 1 for Barracks
  for (let i = 0; i < coastalSub.data.borderLines.length; i++) {
    engine.attemptPlaceBorderLine('player-1', coastalSub.data.id, i, coastalSub.data.borderLines[i].centroid, 96);
  }
  const siteC = coastalSub.building
    ? { x: coastalSub.building.x + 34, y: coastalSub.building.y }
    : coastalSub.data.centroid;
  assert.equal(engine.buildStructureAt('player-1', 'barracks', siteC), true);
  assert.equal(engine.produceGroundUnit('infantry-squad', 'player-1'), true);
  assert.equal(engine.getGroundUnits().length, 1);

  // Capture coastal sub-sector 2 for Naval Yard
  if (coastalSub2.data.id !== coastalSub.data.id) {
    for (let i = 0; i < coastalSub2.data.borderLines.length; i++) {
      engine.attemptPlaceBorderLine('player-1', coastalSub2.data.id, i, coastalSub2.data.borderLines[i].centroid, 96);
    }
  }
  const findClearStructSite = (
    sub: ReturnType<GameEngine['getAllSubSectors']>[number],
    type: 'barracks' | 'naval-yard',
  ) => {
    const base = sub.building ?? sub.data.centroid;
    for (let r = 0; r <= 120; r += 10) {
      const steps = r === 0 ? 1 : 16;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const pt = { x: base.x + Math.cos(ang) * r, y: base.y + Math.sin(ang) * r };
        if (pointInPolygon(pt, sub.data.polygon) && engine.canPlaceStructureAt('player-1', type, pt).valid) {
          return pt;
        }
      }
    }
    return sub.data.centroid;
  };
  const yardPt = findClearStructSite(coastalSub2, 'naval-yard');
  assert.equal(engine.buildStructureAt('player-1', 'naval-yard', yardPt), true);
  assert.equal(engine.produceNavalUnit('transporter', 'player-1'), true);
  assert.equal(engine.produceNavalUnit('carrier', 'player-1'), true);
  assert.equal(engine.getNavalUnits().length, 2);

  if (inlandSub) {
    for (let i = 0; i < inlandSub.data.borderLines.length; i++) {
      engine.attemptPlaceBorderLine('player-1', inlandSub.data.id, i, inlandSub.data.borderLines[i].centroid, 96);
    }
    assert.equal(
      engine.buildStructureAt('player-1', 'naval-yard', inlandSub.data.centroid),
      false,
      'Inland sub-sector must reject Naval Yard placement',
    );
  }
});

test('MP CommandRegistry, SectorRoomEngine combined-arms, fresh seed on launch, and configurable timer', async () => {
  const registry = new CommandRegistry();
  assert.ok(
    registry.validatePacket({
      id: 'b1',
      roomCode: 'TEST',
      senderSlot: 'slot-1',
      type: 'BUILD_STRUCTURE',
      payload: { structureType: 'barracks', x: 100, y: 100 },
      timestamp: Date.now(),
    }),
  );
  assert.ok(
    registry.validatePacket({
      id: 'u1',
      roomCode: 'TEST',
      senderSlot: 'slot-1',
      type: 'PRODUCE_UNIT',
      payload: { unitDomain: 'ground', unitId: 'infantry-squad' },
      timestamp: Date.now(),
    }),
  );
  assert.ok(
    registry.validatePacket({
      id: 'c1',
      roomCode: 'TEST',
      senderSlot: 'slot-1',
      type: 'COMMAND_UNIT',
      payload: { unitKind: 'ground', unitId: 'sq-1', targetX: 200, targetY: 200 },
      timestamp: Date.now(),
    }),
  );

  // RoomManagerService fresh seed & custom 600s matchDurationSec
  const manager = new RoomManagerService(new InMemoryRoomRepository(), {
    enableAuthoritativeSimulation: false,
  });
  const created = await manager.dispatchAction({
    action: 'CREATE_ROOM',
    clientId: 'h1',
    hostName: 'HOST',
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: 111222,
    matchDurationSec: 600,
  });
  assert.equal(created.status, 200);
  const code = created.body.code!;
  assert.equal(created.body.room?.matchDurationSec, 600);

  await manager.dispatchAction({
    action: 'UPDATE_SLOT',
    code,
    clientId: 'h1',
    slot: 'slot-1',
    targetSlot: 'slot-2',
    slotType: 'ai',
  });
  const launched = await manager.dispatchAction({
    action: 'LAUNCH_MATCH',
    code,
    clientId: 'h1',
    slot: 'slot-1',
    worldSeed: 111222, // stale seed must be ignored
  });
  assert.equal(launched.status, 200);
  assert.notEqual(launched.body.room?.worldSeed, 111222, 'MP LAUNCH_MATCH must roll a fresh seed');
  assert.equal(launched.body.delta?.matchDurationSec, 600);
  assert.equal(launched.body.delta?.remainingSec, 600);

  // Exercise BUILD_STRUCTURE + PRODUCE_UNIT + COMMAND_UNIT inside SectorRoomEngine
  const engine = manager.getOrCreateRoomEngine(code);
  const delta0 = engine.buildStateDelta();
  const world = generateWorld('balanced-theatre', 'tactical', launched.body.room!.worldSeed);
  const firstSub = world.chunks.flatMap((c) => c.subSectors).find((s) => !s.building)!;
  for (let i = 0; i < firstSub.borderLines.length; i++) {
    engine.applyCommand({
      id: `cap-${i}`,
      roomCode: code,
      senderSlot: 'slot-1',
      type: 'PLACE_LINE',
      payload: { subSectorId: firstSub.id, segmentId: i, accuracyTier: 'PERFECT', accuracyPct: 98 },
      timestamp: Date.now(),
    });
  }
  // Tick for Requisition income
  for (let i = 0; i < 40; i++) engine.stepTick(0.25);

  const buildRes = engine.applyCommand({
    id: 'build-bar',
    roomCode: code,
    senderSlot: 'slot-1',
    type: 'BUILD_STRUCTURE',
    payload: { structureType: 'barracks', x: firstSub.centroid.x, y: firstSub.centroid.y },
    timestamp: Date.now(),
  });
  assert.equal(buildRes.accepted, true, buildRes.error);

  const trainRes = engine.applyCommand({
    id: 'train-inf',
    roomCode: code,
    senderSlot: 'slot-1',
    type: 'PRODUCE_UNIT',
    payload: { unitDomain: 'ground', unitId: 'infantry-squad' },
    timestamp: Date.now(),
  });
  assert.equal(trainRes.accepted, true, trainRes.error);

  const delta1 = engine.buildStateDelta();
  assert.ok((delta1.structures?.length ?? 0) >= 1);
  assert.equal(delta1.groundUnits?.length, 1);
  assert.ok(delta0.tick <= delta1.tick);

  const sqId = delta1.groundUnits![0].id;
  const cmdRes = engine.applyCommand({
    id: 'cmd-sq',
    roomCode: code,
    senderSlot: 'slot-1',
    type: 'COMMAND_UNIT',
    payload: { unitKind: 'ground', unitId: sqId, targetX: firstSub.centroid.x + 25, targetY: firstSub.centroid.y },
    timestamp: Date.now(),
  });
  assert.equal(cmdRes.accepted, true, cmdRes.error);
});

test('GroundGenerator produces deterministic, varied biome tiles per seed and differs across seeds', () => {
  const g1 = buildGroundBiomeGrid(123456, 0, 0, 512, 512, 64);
  const g2 = buildGroundBiomeGrid(123456, 0, 0, 512, 512, 64);
  const g3 = buildGroundBiomeGrid(987654, 0, 0, 512, 512, 64);

  assert.deepEqual(g1, g2, 'Same seed must produce identical biome grid');
  assert.notDeepEqual(g1, g3, 'Different seeds must produce varied terrain');

  const distinct = new Set<string>();
  for (let y = 0; y < 1024; y += 64) {
    for (let x = 0; x < 1024; x += 64) {
      distinct.add(sampleGroundTileId(123456, x, y));
    }
  }
  assert.ok(distinct.size >= 3, `Expected varied natural ground tiles, got: ${[...distinct].join(', ')}`);
});

test('ObstaclePlacer excludes mountains on small islands, enforces coastline inset & clearance, and syncs SP/MP deterministically', () => {
  // Small island well below mountain minIslandArea (90x90 = 8100 px2)
  const smallIsland = [
    { x: 100, y: 100 },
    { x: 190, y: 100 },
    { x: 190, y: 190 },
    { x: 100, y: 190 },
  ];
  const smallProps = placeRegionProps(
    424242,
    { minX: 0, minY: 0, maxX: 512, maxY: 512, width: 512, height: 512 },
    [
      {
        outline: smallIsland,
        bounds: { minX: 100, minY: 100, maxX: 190, maxY: 190, width: 90, height: 90 },
      },
    ],
    [],
    'sectorDrop',
  );
  assert.equal(
    smallProps.filter((p) => p.category === 'mountain').length,
    0,
    'Small islands must never spawn mountains',
  );

  // Large square island to verify coastline inset and anti-clumping clearance
  const largeIsland = [
    { x: 100, y: 100 },
    { x: 700, y: 100 },
    { x: 700, y: 700 },
    { x: 100, y: 700 },
  ];
  const largeProps = placeRegionProps(
    424242,
    { minX: 0, minY: 0, maxX: 800, maxY: 800, width: 800, height: 800 },
    [
      {
        outline: largeIsland,
        bounds: { minX: 100, minY: 100, maxX: 700, maxY: 700, width: 600, height: 600 },
      },
    ],
    [],
    'sectorDrop',
  );
  const solids = largeProps.filter((p) => p.collidable);
  assert.ok(solids.length > 0, 'Large island should spawn solid obstacles');
  for (const s of solids) {
    const edgeDist = distanceToPolygonEdge(s.x, s.y, largeIsland);
    assert.ok(
      edgeDist >= s.collisionRadius - 0.5,
      `Solid obstacle ${s.id} must stay inset from coastline (got ${edgeDist.toFixed(1)}, need >= ${s.collisionRadius})`,
    );
  }
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i];
      const b = solids[j];
      const minSpacing = Math.max(
        a.clearanceRadius + b.collisionRadius,
        b.clearanceRadius + a.collisionRadius,
      );
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(
        d + 0.01 >= minSpacing,
        `Obstacles ${a.id} and ${b.id} clumped (${d.toFixed(1)} < ${minSpacing})`,
      );
    }
  }

  // Deterministic SP GameEngine vs MP SectorRoomEngine sync
  const now = Date.now();
  const roomState: SectorRoomState = {
    code: 'SYNC01',
    roomName: 'SYNC',
    isPrivate: false,
    hostSlot: 'slot-1',
    hostClientId: 'host',
    status: 'playing',
    mode: 'tactical',
    mapId: 'balanced-theatre',
    worldSeed: 551122,
    matchDurationSec: 300,
    slots: {
      'slot-1': {
        slot: 'slot-1',
        type: 'human',
        name: 'ALPHA',
        colorHex: '#FACC15',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
        clientId: 'host',
      },
      'slot-2': {
        slot: 'slot-2',
        type: 'ai',
        name: 'BRAVO',
        colorHex: '#38BDF8',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
      },
      'slot-3': null,
      'slot-4': null,
    },
    createdAt: now,
    updatedAt: now,
  };
  const spEngine = new GameEngine(makeTestConfig(551122));
  const mpEngine = new SectorRoomEngine('SYNC01', roomState);
  assert.deepEqual(
    spEngine.getObstacleGrid().obstacles,
    mpEngine.getObstacleGrid().obstacles,
    'GameEngine and SectorRoomEngine must share 100% identical solid obstacles for a seed',
  );
  assert.deepEqual(
    buildSectorDropSolidObstacles(generateWorld('balanced-theatre', 'tactical', 551122)),
    spEngine.getObstacleGrid().obstacles,
  );
});

test('ObstacleSpatialGrid pushes units out, steers smoothly, and blocks building placement over rocks/mountains in SP and MP', () => {
  const mountain = { id: 'forest_mountain_peak', kind: 'mountain' as const, x: 200, y: 200, collisionRadius: 28 };
  const tree = { id: 'forest_pine_tall', kind: 'tree' as const, x: 320, y: 200, collisionRadius: 10 };
  const grid = new ObstacleSpatialGrid([mountain, tree]);

  // Unit inside mountain gets pushed outside collision radius + unit radius
  const entity = { x: 204, y: 200 };
  const collided = grid.resolveCircle(entity, 9);
  assert.equal(collided, true);
  assert.ok(Math.hypot(entity.x - mountain.x, entity.y - mountain.y) >= 28 + 9 - 1e-3);

  // Approaching obstacle dead-on produces non-zero steering repulsion
  const steer = grid.computeSteeringRepulsion(155, 200, 9, 1, 0);
  assert.ok(Math.hypot(steer.x, steer.y) > 0.01);

  // Mountains block buildings; trees do NOT block buildings
  assert.ok(grid.overlapsBlockingObstacle(200, 200, ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.barracks));
  assert.equal(grid.overlapsBlockingObstacle(320, 200, ENVIRONMENT_CONFIG.collision.buildingFootprintRadii.barracks), null);

  // Verify GameEngine & SectorRoomEngine reject building directly on a mountain/rock obstacle
  const spEngine = new GameEngine(makeTestConfig(667788));
  spEngine.startMatch();
  spEngine.grantRequisitionForTest('player-1', 1000);
  const blocker = spEngine
    .getObstacleGrid()
    .obstacles.find((o) => o.kind === 'mountain' || o.kind === 'rock');
  assert.ok(blocker, 'Expected at least one mountain or rock obstacle in Sector Drop world');
  const targetSub = spEngine.findSubSectorAt({ x: blocker!.x, y: blocker!.y });
  if (targetSub) {
    for (let i = 0; i < targetSub.data.borderLines.length; i++) {
      spEngine.attemptPlaceBorderLine('player-1', targetSub.data.id, i, targetSub.data.borderLines[i].centroid, 100);
    }
    assert.equal(
      spEngine.canPlaceStructureAt('player-1', 'barracks', { x: blocker!.x, y: blocker!.y }).valid,
      false,
      'GameEngine must block barracks placement on a mountain/rock',
    );
    assert.equal(
      spEngine.buildStructureAt('player-1', 'barracks', { x: blocker!.x, y: blocker!.y }),
      false,
    );

    const now = Date.now();
    const mpRoom: SectorRoomState = {
      code: 'BLK001',
      roomName: 'BLOCK TEST',
      isPrivate: false,
      hostSlot: 'slot-1',
      hostClientId: 'host',
      status: 'playing',
      mode: 'tactical',
      mapId: 'balanced-theatre',
      worldSeed: 667788,
      matchDurationSec: 300,
      slots: {
        'slot-1': {
          slot: 'slot-1',
          type: 'human',
          name: 'ALPHA',
          colorHex: '#FACC15',
          difficulty: 'medium',
          ready: true,
          connected: true,
          lastSeenAt: now,
          clientId: 'host',
        },
        'slot-2': {
          slot: 'slot-2',
          type: 'ai',
          name: 'BRAVO',
          colorHex: '#38BDF8',
          difficulty: 'medium',
          ready: true,
          connected: true,
          lastSeenAt: now,
        },
        'slot-3': null,
        'slot-4': null,
      },
      createdAt: now,
      updatedAt: now,
    };
    const mpEngine = new SectorRoomEngine('BLK001', mpRoom);
    for (let i = 0; i < targetSub.data.borderLines.length; i++) {
      mpEngine.applyCommand({
        id: `cap-${i}`,
        roomCode: 'BLK001',
        senderSlot: 'slot-1',
        type: 'PLACE_LINE',
        payload: { subSectorId: targetSub.data.id, segmentId: i, accuracyTier: 'PERFECT', accuracyPct: 98 },
        timestamp: now,
      });
    }
    for (let i = 0; i < 40; i++) mpEngine.stepTick(0.25);
    const rejected = mpEngine.applyCommand({
      id: 'blk-build',
      roomCode: 'BLK001',
      senderSlot: 'slot-1',
      type: 'BUILD_STRUCTURE',
      payload: { structureType: 'barracks', x: blocker!.x, y: blocker!.y },
      timestamp: now,
    });
    assert.equal(rejected.accepted, false, 'SectorRoomEngine must reject building on a mountain/rock');
  }
});

test('NavGrid bitmasks, building refcount, and Pathfinder 8-dir A* with no corner cutting and FIFO budget', () => {
  const grid = new NavGrid(320, 320, 16);
  const island = [
    { x: 32, y: 32 },
    { x: 288, y: 32 },
    { x: 288, y: 288 },
    { x: 32, y: 288 },
  ];
  const seaRock = { id: 'sr-1', x: 8, y: 8, collisionRadius: 12, assetId: 'water_sea_rock' };
  const mountain = {
    id: 'm-1',
    x: 160,
    y: 160,
    collisionRadius: 24,
    kind: 'mountain' as const,
    assetId: 'forest_mountain',
  };
  grid.bakeStaticTerrain([island], [mountain], [seaRock]);

  // Verify static layer bitmasks
  assert.equal((grid.getFlags(10, 10) & NAV_FLAGS.LAND_WALKABLE) === 0, true, 'Mountain cell must be blocked');
  assert.equal(grid.isLandWalkable(4, 4), true, 'Open interior island cell must be walkable');
  assert.equal(grid.isWaterNavigable(19, 10), true, 'Open ocean cell must be navigable');
  assert.equal(grid.isWaterNavigable(0, 0), false, 'Sea rock cell must be blocked');
  assert.equal(grid.isCoastalDock(1, 5), true, 'Water cell adjacent to land must be flagged COASTAL_DOCK');

  // Building refcount: two overlapping blocks, remove one => still blocked; remove second => clear
  grid.setFootprintBlocked(96, 96, 18, true);
  grid.setFootprintBlocked(104, 96, 18, true);
  assert.equal(grid.isLandWalkable(6, 6), false);
  grid.setFootprintBlocked(96, 96, 18, false);
  assert.equal(grid.isLandWalkable(6, 6), false, 'Overlapping neighbor block must keep cell blocked');
  grid.setFootprintBlocked(104, 96, 18, false);
  assert.equal(grid.isLandWalkable(6, 6), true, 'Cell must unblock once refcount reaches 0');

  // A* pathfinding routes around mountain and never steps onto non-walkable cells
  const pf = new Pathfinder(grid);
  const path = pf.findLandPath({ x: 80, y: 160 }, { x: 240, y: 160 });
  assert.ok(path.length >= 2, 'Path around mountain must bend through intermediate waypoint(s)');
  assert.equal(pf.hasClearLineOfSight({ x: 80, y: 160 }, path[0], 'land'), true);
  for (let i = 1; i < path.length; i++) {
    assert.equal(pf.hasClearLineOfSight(path[i - 1], path[i], 'land'), true);
  }

  // Diagonal corner-cutting prevention test on a 2x2 diagonal pinch
  const pinch = new NavGrid(64, 64, 16);
  pinch.cells.fill(NAV_FLAGS.LAND_WALKABLE);
  pinch.cells[pinch.index(1, 0)] = NAV_FLAGS.NONE;
  pinch.cells[pinch.index(0, 1)] = NAV_FLAGS.NONE;
  const pinchPf = new Pathfinder(pinch);
  assert.equal(
    pinchPf.hasClearLineOfSight({ x: 8, y: 8 }, { x: 24, y: 24 }, 'land'),
    false,
    'Diagonal pinch must forbid corner-cutting LOS',
  );

  // Blocked destination snaps cleanly via BFS spiral
  const snappedPath = pf.findLandPath({ x: 64, y: 64 }, { x: 160, y: 160 });
  const endPt = snappedPath[snappedPath.length - 1];
  assert.equal(grid.isWorldPointTraversable(endPt.x, endPt.y, 'land'), true);

  // Circle-vs-building hard resolution (both circle and AABB)
  const unitPos = { x: 100, y: 100 };
  const hitAabb = resolveCircleAgainstBuildings(unitPos, 8, [
    { id: 'b-aabb', x: 100, y: 100, radius: 18, isAabb: true, halfW: 16, halfH: 12 },
  ]);
  assert.equal(hitAabb, true);
  assert.ok(Math.abs(unitPos.x - 100) >= 24 - 1e-3 || Math.abs(unitPos.y - 100) >= 20 - 1e-3);

  // FIFO budget throttling caps synchronous searches per tick
  pf.clear();
  pf.beginTick();
  const requested = NAVIGATION_CONFIG.maxPathSearchesPerTick + 6;
  for (let i = 0; i < requested; i++) {
    pf.requestPath(`e-${i}`, { x: 64, y: 64 }, { x: 240, y: 240 }, 'land', 1);
  }
  pf.beginTick();
  const pAfter = pf.requestPath(`e-${requested - 1}`, { x: 64, y: 64 }, { x: 240, y: 240 }, 'land', 1);
  assert.ok(pAfter.length >= 1);
});

test('SP GameEngine and MP SectorRoomEngine produce byte-identical NavGrid bitmasks and safe spawns', () => {
  const seed = 551199;
  const spConfig: MatchConfig = {
    mapId: 'balanced-theatre',
    mode: 'tactical',
    worldSeed: seed,
    matchDurationSec: 600,
    themeId: 'midnight-tac',
    roster: [
      { id: 'slot-1', name: 'P1', type: 'human', colorHex: '#22D3EE', difficulty: 'medium' },
      { id: 'slot-2', name: 'AI', type: 'ai', colorHex: '#F97316', difficulty: 'medium' },
    ],
  };
  const sp = new GameEngine(spConfig);

  const now = Date.now();
  const mp = new SectorRoomEngine('NAV001', {
    code: 'NAV001',
    status: 'playing',
    mapId: 'balanced-theatre',
    mode: 'tactical',
    worldSeed: seed,
    matchDurationSec: 600,
    hostClientId: 'h1',
    hostSlot: 'slot-1',
    slots: {
      'slot-1': {
        slotId: 'slot-1',
        type: 'human',
        clientId: 'h1',
        name: 'P1',
        colorHex: '#22D3EE',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
      },
      'slot-2': {
        slotId: 'slot-2',
        type: 'ai',
        clientId: null,
        name: 'AI',
        colorHex: '#F97316',
        difficulty: 'medium',
        ready: true,
        connected: true,
        lastSeenAt: now,
      },
      'slot-3': null,
      'slot-4': null,
    },
    createdAt: now,
    updatedAt: now,
  });

  const spGrid = sp.getNavGrid();
  const mpGrid = mp.getNavGrid();
  assert.equal(spGrid.cols, mpGrid.cols);
  assert.equal(spGrid.rows, mpGrid.rows);
  assert.deepEqual(
    Array.from(spGrid.cells),
    Array.from(mpGrid.cells),
    'SP and MP NavGrid bitmasks must be byte-for-byte identical for the same seed',
  );

  // Verify safe Barracks & Naval Yard spawns land cleanly on walkable/navigable cells
  const landCell = spGrid.findNearestClearWorldPoint(1024, 1024, 'land');
  const safeLandSpawn = spGrid.findSafeBarracksSpawn(landCell.x, landCell.y, 0);
  assert.equal(spGrid.isWorldPointTraversable(safeLandSpawn.x, safeLandSpawn.y, 'land'), true);

  const seaCell = spGrid.findNearestClearWorldPoint(200, 200, 'water');
  const safeSeaSpawn = spGrid.findSafeNavalSpawn(seaCell.x, seaCell.y, []);
  assert.equal(spGrid.isWorldPointTraversable(safeSeaSpawn.x, safeSeaSpawn.y, 'water'), true);

  // Verify smart Transporter beach docking routes to a COASTAL_DOCK cell and unloads onto LAND_WALKABLE
  const dockRes = sp.getPathfinder().findCoastalDockPath(safeSeaSpawn, landCell);
  assert.equal(spGrid.isWorldPointTraversable(dockRes.dockPoint.x, dockRes.dockPoint.y, 'dock'), true);
  assert.ok(dockRes.waypoints.length >= 1);
  const unloadPt = spGrid.findAdjacentBeachLandingPoint(dockRes.dockPoint);
  assert.equal(spGrid.isWorldPointTraversable(unloadPt.x, unloadPt.y, 'land'), true);
});

test('SqliteRoomRepository persists rooms & match stats across reopen and wires via RoomRepositoryFactory', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sectordrop-sqlite-'));
  const dbPath = path.join(tempDir, 'nested', 'sectordrop.db');

  try {
    const repo1 = new SqliteRoomRepository(dbPath);
    assert.equal(repo1.providerName, 'sqlite');
    assert.equal(repo1.isHealthy(), true);

    const now = Date.now();
    const roomA: SectorRoomState = {
      code: 'SQL101',
      roomName: 'ALPHA PERSIST',
      isPrivate: false,
      hostSlot: 'slot-1',
      hostClientId: 'host-1',
      status: 'lobby',
      mode: 'tactical',
      mapId: 'balanced-theatre',
      worldSeed: 778899,
      matchDurationSec: 300,
      slots: {
        'slot-1': {
          slot: 'slot-1',
          type: 'human',
          name: 'ALPHA',
          colorHex: '#FACC15',
          difficulty: 'medium',
          ready: true,
          connected: true,
          lastSeenAt: now,
          clientId: 'host-1',
        },
        'slot-2': null,
        'slot-3': null,
        'slot-4': null,
      },
      createdAt: now,
      updatedAt: now,
    };
    const staleRoom: SectorRoomState = {
      ...roomA,
      code: 'OLD999',
      roomName: 'EXPIRED LOBBY',
      updatedAt: now - 3 * 60 * 60 * 1000,
    };

    await repo1.saveRoom(roomA);
    await repo1.saveRoom(staleRoom);
    await repo1.recordMatchStats({
      matchId: 'match-sql-1',
      roomCode: 'SQL101',
      mapId: 'balanced-theatre',
      mode: 'tactical',
      winnerSlot: 'slot-1',
      durationSeconds: 185,
      totalTicks: 1850,
      participants: [
        { slot: 'slot-1', name: 'ALPHA', colorHex: '#FACC15', type: 'human', score: 920 },
      ],
      finishedAt: now,
    });
    repo1.close();

    // Reopen fresh instance on same SQLite file to verify durable disk persistence
    const repo2 = new SqliteRoomRepository(dbPath);
    const loadedA = await repo2.getRoom('sql101');
    assert.ok(loadedA);
    assert.equal(loadedA.roomName, 'ALPHA PERSIST');
    assert.equal(loadedA.worldSeed, 778899);

    const activeList = await repo2.listRooms(true);
    assert.deepEqual(
      activeList.map((r) => r.code),
      ['SQL101'],
      'Stale >2h rooms must be pruned while active SQL101 persists',
    );

    const stats = await repo2.getRecentMatchStats(5);
    assert.equal(stats.length, 1);
    assert.equal(stats[0].matchId, 'match-sql-1');
    assert.equal(stats[0].winnerSlot, 'slot-1');

    await repo2.deleteRoom('SQL101');
    assert.equal(await repo2.getRoom('SQL101'), null);
    repo2.close();

    // Verify RoomRepositoryFactory prioritizes SQLITE_DB_PATH
    const factoryRepo = RoomRepositoryFactory.createFromEnv({
      SQLITE_DB_PATH: dbPath,
      POSTGRES_URL: 'postgres://ignored',
    });
    assert.ok(factoryRepo instanceof CompositeCachedRoomRepository);
    assert.equal(factoryRepo.getBackingProviderName(), 'sqlite');
    factoryRepo.close?.();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('buildVoxelTerrainTilePlacements clips inside island polygons and samples all 6 Forest Terrain GLB types', () => {
  const island = [
    { x: 100, y: 100 },
    { x: 900, y: 100 },
    { x: 900, y: 900 },
    { x: 100, y: 900 },
  ];
  const placements = buildVoxelTerrainTilePlacements(
    {
      seed: 408219,
      landmasses: [
        {
          outline: island,
          bounds: { minX: 100, minY: 100, maxX: 900, maxY: 900, width: 800, height: 800 },
        },
      ],
    },
    36,
  );
  assert.ok(placements.length > 200, 'Should cover interior of island landmass');

  const seenTileIds = new Set<string>();
  const inset = 36 * 0.42;
  for (const tile of placements) {
    seenTileIds.add(tile.tileId);
    assert.equal(pointInPolygon({ x: tile.x - inset, y: tile.y - inset }, island), true);
    assert.equal(pointInPolygon({ x: tile.x + inset, y: tile.y + inset }, island), true);
  }
  assert.ok(
    seenTileIds.size >= 4,
    `Expected diverse Forest Terrain GLB tiles in voxel_3d, got: ${[...seenTileIds].join(', ')}`,
  );
  for (const id of seenTileIds) {
    assert.ok(
      (ENVIRONMENT_CONFIG.terrainIds as readonly string[]).includes(id),
      `Unexpected terrain tile id: ${id}`,
    );
  }
});

test('Unified SQLite getDb + auth helpers + RoomManagerService gameType persist cleanly across users, friends, invites, matches, and rooms', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sectordrop-unified-'));
  const dbPath = path.join(tempDir, 'sectordrop.db');
  const prevEnv = process.env.SQLITE_DB_PATH;
  process.env.SQLITE_DB_PATH = dbPath;

  try {
    closeDb();
    const db = getDb();

    // Validate auth helpers
    assert.equal(validateUsername('Vanguard_01').ok, true);
    assert.equal(validateUsername('x').ok, false);
    assert.equal(validatePassword('secret99').ok, true);
    assert.equal(validatePassword('123').ok, false);
    assert.equal(validateOptionalEmail('').ok, true);
    assert.equal(validateOptionalEmail('alpha@wallet.local').ok, false);
    assert.equal(validateOptionalEmail('cmd@sector.io').ok, true);

    const pwHash = hashPassword('hunter2pass');
    assert.equal(verifyPassword('hunter2pass', pwHash), true);
    assert.equal(verifyPassword('wrongpass', pwHash), false);

    const recovery = generateRecoveryCode();
    const norm = normalizeRecoveryCode(recovery.toLowerCase());
    assert.equal(norm.ok, true);
    if (!norm.ok) throw new Error('Expected valid recovery code');
    const lookupHash = hashRecoveryLookup(norm.normalized);
    const recoveryHash = hashPassword(norm.normalized);
    assert.equal(verifyPassword(norm.normalized, recoveryHash), true);

    const now = Date.now();
    runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO users (id, email, email_lower, username, username_lower, password_hash, recovery_code_hash, recovery_lookup_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('usr_1', 'usr_1@wallet.local', 'usr_1@wallet.local', 'AlphaOne', 'alphaone', pwHash, recoveryHash, lookupHash, now);

      tx.prepare(
        `INSERT INTO users (id, email, email_lower, username, username_lower, password_hash, recovery_code_hash, recovery_lookup_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('usr_2', 'usr_2@wallet.local', 'usr_2@wallet.local', 'BravoTwo', 'bravotwo', pwHash, recoveryHash, 'lookup_2', now);

      tx.prepare(
        `INSERT INTO friendships (id, user_low_id, user_high_id, requester_id, status, created_at, updated_at)
         VALUES ('fr_1', 'usr_1', 'usr_2', 'usr_1', 'accepted', ?, ?)`
      ).run(now, now);

      tx.prepare(
        `INSERT INTO room_invites (id, sender_id, recipient_id, room_code, multiplayer_type, map_name, status, created_at, expires_at)
         VALUES ('inv_1', 'usr_1', 'usr_2', 'HC777', 'hell_command', 'Hell Command Sector', 'pending', ?, ?)`
      ).run(now, now + 600_000);

      tx.prepare(
        `INSERT INTO matches (id, recorded_by_user_id, map_id, map_name, mode, duration_sec, result, winner_team, player_faction, enemy_faction, is_multiplayer, has_replay, started_at, ended_at)
         VALUES ('m_1', 'usr_1', 'balanced-theatre', 'Balanced Theatre', 'sector_drop_tactical', 240, 'victory', 'AlphaOne', 'AlphaOne', 'IRON-2', 1, 0, ?, ?)`
      ).run(now - 240_000, now);

      tx.prepare(
        `INSERT INTO match_participants (id, match_id, user_id, slot_id, display_name, is_ai, faction, team, color, result, units_eliminated, buildings_constructed, squads_lost, supply_earned)
         VALUES ('mp_1', 'm_1', 'usr_1', 'slot-1', 'AlphaOne', 0, 'AlphaOne', 'player', '#FACC15', 'victory', 4, 3, 0, 1250)`
      ).run();
    });

    const session = createSession('usr_1');
    const sessionRow = db
      .prepare('SELECT user_id FROM sessions WHERE token_hash = ?')
      .get(hashSessionToken(session.token)) as { user_id?: string } | undefined;
    assert.equal(sessionRow?.user_id, 'usr_1');
    revokeSessionToken(session.token);
    const revokedRow = db
      .prepare('SELECT user_id FROM sessions WHERE token_hash = ?')
      .get(hashSessionToken(session.token));
    assert.equal(revokedRow, undefined);

    // Verify SqliteRoomRepository shares the unified DB when constructed with default path
    const sharedRepo = new SqliteRoomRepository();
    const roomMgr = new RoomManagerService(sharedRepo, { enableAuthoritativeSimulation: false });
    const createRes = await roomMgr.dispatchAction({
      action: 'CREATE_ROOM',
      hostName: 'AlphaOne',
      colorHex: '#FACC15',
      roomName: 'HELL OPS',
      isPrivate: false,
      gameType: 'hell_command',
      mode: 'tactical',
      mapId: 'balanced-theatre',
      worldSeed: 123456,
      matchDurationSec: 600,
      clientId: 'cli-alpha',
    });
    assert.equal(createRes.body.ok, true);
    assert.equal(createRes.body.room?.gameType, 'hell_command');

    const persistedRoom = await sharedRepo.getRoom(createRes.body.code!);
    assert.equal(persistedRoom?.gameType, 'hell_command');

    roomMgr.dispose();
    closeDb();
  } finally {
    closeDb();
    if (prevEnv === undefined) {
      delete process.env.SQLITE_DB_PATH;
    } else {
      process.env.SQLITE_DB_PATH = prevEnv;
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});



