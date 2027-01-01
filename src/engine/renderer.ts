import { getAircraftType } from '@/src/config/aircraft';
import { getBuildingType } from '@/src/config/buildings';
import { COMBAT_CONFIG } from '@/src/config/combatConfig';
import { rgba } from '@/src/config/factions';
import { environmentBaker } from './environment/EnvironmentBaker';
import { buildChunkExclusionZones } from './environment/ObstaclePlacer';
import {
  computeAircraftSpriteDrawSize,
  DEFAULT_GRAPHICS_PREFERENCES,
  getEffectiveBuildingGraphicsMode,
  getEffectiveJetGraphicsMode,
  SPRITE_CONFIG,
  type GraphicsPreferences,
} from '@/src/config/graphicsConfig';
import type { IThemeConfig } from '@/src/config/theme';
import { CHUNK_LABELS } from '@/src/config/worldConfig';
import type { CameraController } from './camera';
import { boundsIntersect } from './geometry';
import { applyIsoGroundTransform } from './isometric';
import { ProjectileSystem, type ArtilleryShell } from './projectileSystem';
import { resolveEntityRenderer, type IEntityRenderer } from './renderers';
import { getNavalUnitType } from '@/src/config/navalUnits';
import { getGroundUnitType } from '@/src/config/units';
import { getStructureMeta, type BuildableStructureId } from '@/src/config/buildings';
import { GroundUnitController } from './groundUnitController';
import type {
  AaTracer,
  AirportInstance,
  AirProjectile,
  AirUnit,
  BorderLineSegment,
  BotEntity,
  BuildingInstance,
  ChunkRuntimeState,
  DragState,
  FactionState,
  FloatingPopup,
  GroundUnit,
  NavalUnit,
  Particle,
  Point,
  SelectedUnitRef,
  StructureInstance,
  SubSectorRuntimeState,
  WorldData,
} from './types';

export interface RenderWorldParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  theme: IThemeConfig;
  world: WorldData;
  chunks: ChunkRuntimeState[];
  subSectorMap: Map<string, SubSectorRuntimeState>;
  camera: CameraController;
  timeSec: number;
  factions: FactionState[];
  bots: BotEntity[];
  jets: AirUnit[];
  projectiles: AirProjectile[];
  artilleryShells: ArtilleryShell[];
  popups: FloatingPopup[];
  particles: Particle[];
  focusedLandmassId: string | null;
  selectedSubSectorId: string | null;
  hoveredSubSectorId: string | null;
  drag: DragState | null;
  pointerWorld: Point | null;
  artilleryArmed: boolean;
  repairArmed: boolean;
  airportPlacementArmed: boolean;
  airportPlacementValid: boolean;
  aimingAircraftId: string | null;
  shakeOffset: Point;
  activeHumanId: string;
  activeHumanColorHex: string;
  graphics?: GraphicsPreferences;
  groundUnits?: GroundUnit[];
  navalUnits?: NavalUnit[];
  aaTracers?: AaTracer[];
  selectedUnit?: SelectedUnitRef | null;
  activeBuildStructure?: BuildableStructureId | null;
  buildStructureValid?: boolean;
}

function tracePath(ctx: CanvasRenderingContext2D, pts: Point[], close = false) {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  if (close) ctx.closePath();
}

function drawMicroBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  fillHex: string,
  borderHex: string,
  backdropHex: string,
) {
  const clamped = Math.max(0, Math.min(1, ratio));
  ctx.fillStyle = backdropHex;
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.fillStyle = fillHex;
  ctx.fillRect(x - w / 2 + 1, y - h / 2 + 1, Math.max(0, (w - 2) * clamped), h - 2);
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 1;
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
}

class TacticalRenderer {
  private hatchCache = new Map<string, CanvasPattern | null>();

  clearCaches() {
    this.hatchCache.clear();
    environmentBaker.invalidateBakedLayers();
  }

  private getHatchPattern(
    ctx: CanvasRenderingContext2D,
    colorHex: string,
    alpha: number,
  ): CanvasPattern | null {
    const key = `${colorHex}_${alpha.toFixed(2)}`;
    if (this.hatchCache.has(key)) {
      return this.hatchCache.get(key) ?? null;
    }
    if (typeof document === 'undefined') return null;
    const tile = document.createElement('canvas');
    tile.width = 12;
    tile.height = 12;
    const tctx = tile.getContext('2d');
    if (!tctx) return null;
    tctx.strokeStyle = rgba(colorHex, alpha);
    tctx.lineWidth = 1.6;
    tctx.beginPath();
    tctx.moveTo(-2, 10);
    tctx.lineTo(10, -2);
    tctx.moveTo(2, 14);
    tctx.lineTo(14, 2);
    tctx.stroke();
    const pat = ctx.createPattern(tile, 'repeat');
    this.hatchCache.set(key, pat);
    return pat;
  }

  renderWorld(params: RenderWorldParams) {
    const {
      ctx,
      width,
      height,
      theme,
      world,
      chunks,
      subSectorMap,
      camera,
      timeSec,
      factions,
      bots,
      jets,
      projectiles,
      artilleryShells,
      popups,
      particles,
      focusedLandmassId,
      selectedSubSectorId,
      hoveredSubSectorId,
      drag,
      pointerWorld,
      artilleryArmed,
      repairArmed,
      airportPlacementArmed,
      airportPlacementValid,
      aimingAircraftId,
      shakeOffset,
      activeHumanId,
      activeHumanColorHex,
      graphics,
      groundUnits = [],
      navalUnits = [],
      aaTracers = [],
      selectedUnit = null,
      activeBuildStructure = null,
      buildStructureValid = false,
    } = params;

    const gfxPrefs = graphics ?? DEFAULT_GRAPHICS_PREFERENCES;
    const activeMode = gfxPrefs.mode;
    const isIso = activeMode === 'voxel_3d';
    const jetsRenderer = resolveEntityRenderer(getEffectiveJetGraphicsMode(gfxPrefs));
    const buildingsRenderer = resolveEntityRenderer(getEffectiveBuildingGraphicsMode(gfxPrefs));
    const factionMap = new Map(factions.map((f) => [f.id, f]));
    const visibleBounds = camera.getVisibleWorldBounds(width, height, isIso ? 320 : 110);

    // 1. Ocean backdrop (TRANSPARENT in voxel_3d so Three.js InstancedMesh canvas shows underneath!)
    ctx.save();
    if (isIso) {
      ctx.clearRect(0, 0, width, height);
    } else {
      ctx.fillStyle = activeMode === 'normal_canvas' ? '#0c1f31' : '#0f4c75';
      ctx.fillRect(0, 0, width, height);
    }

    // Use deterministic baseline exclusion zones so baked obstacles match GameEngine & SectorRoomEngine 1:1

    // Camera transform (screen <-> world ground plane at exact live yaw/pitch!)
    ctx.translate(width / 2 + shakeOffset.x, height / 2 + shakeOffset.y);
    ctx.scale(camera.zoom, camera.zoom);
    if (isIso) applyIsoGroundTransform(ctx, camera.yawDeg, camera.pitchDeg);
    ctx.translate(-camera.x, -camera.y);

    // 1b. World-locked deep ocean GLB terrain backdrop extending outside chunk borders
    if (!isIso) {
      environmentBaker.drawDeepOceanBackdrop(
        ctx,
        visibleBounds.minX,
        visibleBounds.minY,
        visibleBounds.width,
        visibleBounds.height,
      );
    }

    // 2. World-locked tactical drafting grid (NO rotating radar sweep)
    this.drawWorldGrid(ctx, world, theme, visibleBounds, camera.zoom);

    // 3. Outer world border frame (2048x2048)
    ctx.strokeStyle = theme.canvas.chunkBorder;
    ctx.lineWidth = Math.max(2, 2.5 / camera.zoom);
    ctx.strokeRect(0, 0, world.worldWidth, world.worldHeight);

    // 4. Chunk boundaries, labels, landmasses & Voronoi sub-sectors (frustum culled)
    const hoveredBuilding: { building: BuildingInstance; sub: SubSectorRuntimeState }[] = [];
    const airportsToDraw: AirportInstance[] = [];
    const structuresToDraw: StructureInstance[] = [];
    const buildingsToDraw: { building: BuildingInstance; sub: SubSectorRuntimeState }[] = [];

    for (const chunk of chunks) {
      if (!boundsIntersect(chunk.data.bounds, visibleBounds)) continue;

      this.drawChunkFrame(ctx, chunk, theme, camera.zoom);

      // 4a. Top-down single-draw-call pre-baked ocean+forest layer (pixel_2d & normal_canvas)
      if (!isIso) {
        const baked = environmentBaker.getOrBakeSectorChunkCanvas(
          world.seed,
          chunk.data,
          buildChunkExclusionZones(chunk.data),
          activeMode,
        );
        if (baked) {
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            baked.canvas,
            chunk.data.bounds.minX,
            chunk.data.bounds.minY,
            chunk.data.bounds.width,
            chunk.data.bounds.height,
          );
          ctx.restore();
        } else {
          for (const lm of chunk.data.landmasses) {
            if (!boundsIntersect(lm.bounds, visibleBounds)) continue;
            tracePath(ctx, lm.outline, true);
            ctx.fillStyle = theme.canvas.landFill;
            ctx.fill();
          }
        }
      }

      for (const lm of chunk.data.landmasses) {
        if (!boundsIntersect(lm.bounds, visibleBounds)) continue;
        if (lm.contour.length > 2) {
          tracePath(ctx, lm.contour, true);
          ctx.strokeStyle = theme.canvas.landInnerContour;
          ctx.lineWidth = Math.max(1.2, 1.5 / Math.max(0.45, camera.zoom));
          ctx.stroke();
        }
      }

      // 4b. Sub-sector polygons (muted translucent fill ONLY when 100% captured)
      for (const sub of chunk.subSectors) {
        if (!boundsIntersect(sub.data.bounds, visibleBounds)) continue;

        const isSelected = sub.data.id === selectedSubSectorId;
        const isHovered = sub.data.id === hoveredSubSectorId;
        const isLandmassFocused = sub.data.landmassId === focusedLandmassId;
        const owner = sub.ownerId ? factionMap.get(sub.ownerId) : null;

        tracePath(ctx, sub.data.polygon, true);

        if (owner) {
          // Muted translucent faction fill ONLY when 100% captured
          const hpRatio = sub.maxHp > 0 ? sub.hp / sub.maxHp : 1;
          const dimFactor =
            COMBAT_CONFIG.subSector.hatchDimFloor +
            (1 - COMBAT_CONFIG.subSector.hatchDimFloor) * Math.max(0, Math.min(1, hpRatio));
          ctx.fillStyle = rgba(owner.colorHex, theme.canvas.subSectorFillAlpha * dimFactor);
          ctx.fill();

          const hatch = this.getHatchPattern(
            ctx,
            owner.colorHex,
            theme.canvas.subSectorHatchAlpha * dimFactor,
          );
          if (hatch) {
            ctx.fillStyle = hatch;
            ctx.fill();
          }
        } else if (isLandmassFocused && isHovered && !drag) {
          // Subtle neutral highlight while browsing a focused island
          ctx.fillStyle = rgba(theme.canvas.coastline, 0.055);
          ctx.fill();
        }

        // Flash overlay on fresh capture or damage
        if (sub.captureFlashTimer > 0 && owner) {
          ctx.fillStyle = rgba(owner.colorHex, 0.34 * sub.captureFlashTimer);
          ctx.fill();
        }
        if (sub.damageFlashTimer > 0) {
          ctx.fillStyle = rgba(theme.ui.danger, 0.32 * sub.damageFlashTimer);
          ctx.fill();
        }
        if (sub.repairFlashTimer > 0) {
          ctx.fillStyle = rgba(theme.ui.success, 0.34 * sub.repairFlashTimer);
          ctx.fill();
        }
        if (sub.scorchTimer > 0) {
          ctx.fillStyle = rgba('#000000', 0.25 * sub.scorchTimer);
          ctx.fill();
        }

        // Reveal crisp wavy sub-sector dividing borders cleanly when focused on its island (or already captured)
        // NO faction-colored border previews on uncaptured sub-sectors!
        if (isLandmassFocused || owner || isSelected) {
          ctx.strokeStyle = isSelected
            ? theme.canvas.coastline
            : isHovered && isLandmassFocused
              ? theme.canvas.subSectorHoverStroke
              : owner
                ? rgba(owner.colorHex, 0.45)
                : theme.canvas.subSectorBorder;
          ctx.lineWidth = isSelected
            ? Math.max(2.1, 2.4 / Math.max(0.55, camera.zoom))
            : isHovered && isLandmassFocused
              ? Math.max(1.5, 1.8 / Math.max(0.55, camera.zoom))
              : Math.max(1.0, 1.25 / Math.max(0.55, camera.zoom));
          ctx.lineJoin = 'round';
          ctx.stroke();
        }

        // Collect structures for strict top-layer drawing
        if (sub.building) {
          buildingsToDraw.push({ building: sub.building, sub });
          if (pointerWorld) {
            const dist = Math.hypot(pointerWorld.x - sub.building.x, pointerWorld.y - sub.building.y);
            if (dist <= 28 / Math.max(0.5, Math.min(1.2, camera.zoom))) {
              hoveredBuilding.push({ building: sub.building, sub });
            }
          }
        }
      }

      // 4c. Outer coastline stroke for crisp island silhouettes
      for (const lm of chunk.data.landmasses) {
        if (!boundsIntersect(lm.bounds, visibleBounds)) continue;
        tracePath(ctx, lm.outline, true);
        ctx.strokeStyle = theme.canvas.coastline;
        ctx.lineWidth = Math.max(1.8, theme.canvas.coastlineWidth / Math.max(0.6, camera.zoom));
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      // Collect airports & combined-arms structures for strict top-layer drawing
      for (const ap of chunk.airports) {
        airportsToDraw.push(ap);
      }
      for (const st of chunk.structures) {
        structuresToDraw.push(st);
      }
    }

    // 5. Speed-race glowing border previews & selected sub-sector border guide slots
    for (const chunk of chunks) {
      if (!boundsIntersect(chunk.data.bounds, visibleBounds)) continue;
      for (const sub of chunk.subSectors) {
        if (!boundsIntersect(sub.data.bounds, visibleBounds)) continue;
        const isSelected = sub.data.id === selectedSubSectorId;
        const isHovered = sub.data.id === hoveredSubSectorId;

        if (!sub.ownerId) {
          const playerPlaced = sub.placedByFaction[activeHumanId];
          const hasPlacedByHuman = playerPlaced && Object.keys(playerPlaced).length > 0;
          if (hasPlacedByHuman) {
            this.drawConfirmedPlacedLines(
              ctx,
              sub,
              playerPlaced,
              activeHumanColorHex,
              camera.zoom,
            );
          }
          if (sub.data.landmassId === focusedLandmassId) {
            this.drawSubSectorRacePipsOnly(
              ctx,
              sub,
              factionMap,
              theme,
              isSelected,
              isHovered,
              camera.zoom,
            );
          }
        } else {
          this.drawCapturedSubSectorOverlay(
            ctx,
            sub,
            theme,
            isSelected,
            isHovered,
            camera.zoom,
          );
        }
      }
    }

    // 6. Strict Z-Layering: Strategic Buildings & Airports drawn ON TOP via registered IEntityRenderer
    for (const entry of buildingsToDraw) {
      buildingsRenderer.drawBuilding({
        ctx,
        building: entry.building,
        sub: entry.sub,
        factionMap,
        theme,
        timeSec,
        zoom: camera.zoom,
      });
    }
    for (const ap of airportsToDraw) {
      const owner = factionMap.get(ap.ownerId);
      buildingsRenderer.drawAirport({
        ctx,
        airport: ap,
        ownerColorHex: owner?.colorHex ?? theme.canvas.coastline,
        theme,
        timeSec,
        zoom: camera.zoom,
      });
    }

    // 6b. Combined-arms player structures (Barracks, Naval Yard, AA Turret)
    for (const st of structuresToDraw) {
      const owner = factionMap.get(st.ownerId);
      const hovered =
        pointerWorld !== null && Math.hypot(pointerWorld.x - st.x, pointerWorld.y - st.y) <= 28;
      this.drawStructure(
        ctx,
        st,
        owner?.colorHex ?? theme.canvas.coastline,
        theme,
        timeSec,
        camera.zoom,
        hovered,
      );
    }

    // 7. Bot tactical cursors & trails
    for (const bot of bots) {
      const fac = factionMap.get(bot.factionId);
      if (!fac) continue;
      this.drawBotCursor(ctx, bot, fac.colorHex, fac.callsign, theme, timeSec, camera.zoom);
    }

    // 7b. Naval fleet (water layer beneath jets, above ocean)
    for (const ship of navalUnits) {
      const isSelected = selectedUnit?.kind === 'naval' && selectedUnit.id === ship.id;
      this.drawNavalUnit(ctx, ship, theme, timeSec, camera.zoom, isSelected);
    }

    // 7c. 10-dot Infantry Squads (land layer)
    for (const sq of groundUnits) {
      if (sq.state === 'EMBARKED') continue;
      const isSelected = selectedUnit?.kind === 'ground' && selectedUnit.id === sq.id;
      this.drawInfantrySquad(ctx, sq, theme, timeSec, camera.zoom, isSelected);
    }

    // 8. Air units, ballistic artillery shells, AA tracers & air projectiles
    for (const tr of aaTracers) {
      const alpha = Math.max(0, 1 - tr.ageSec / Math.max(0.01, tr.durationSec));
      ctx.save();
      ctx.strokeStyle = rgba(tr.colorHex, alpha * 0.9);
      ctx.lineWidth = Math.max(1.8, 2.4 / Math.max(0.55, Math.min(1.2, camera.zoom)));
      ctx.beginPath();
      ctx.moveTo(tr.x1, tr.y1);
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();
      ctx.strokeStyle = rgba('#FFFFFF', alpha * 0.85);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    for (const proj of projectiles) {
      this.drawProjectile(ctx, proj);
    }
    for (const shell of artilleryShells) {
      this.drawArtilleryShell(ctx, shell, theme, timeSec, camera.zoom);
    }
    for (const jet of jets) {
      this.drawAirUnit(ctx, jet, jetsRenderer, theme, timeSec, camera.zoom);
    }

    // 9. Particles
    for (const p of particles) {
      if (!p.active) continue;
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.fillStyle = rgba(p.color, alpha);
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }

    // 10. Selected / Dragged BorderLineSegment attached directly to player cursor
    // NO target edge highlight, ghost outline, or snap alignment line on the sub-sector!
    if (drag) {
      const sub = subSectorMap.get(drag.subSectorId);
      const line = sub?.data.borderLines[drag.lineIndex];
      const previewAnchor = drag.isDragging ? drag.pointerWorld : pointerWorld;
      if (sub && line && previewAnchor) {
        this.drawDraggedBorderLine(
          ctx,
          line,
          previewAnchor,
          activeHumanColorHex,
          theme,
          camera.zoom,
          drag.isDragging && drag.isTouch ? drag.touchFingerWorld ?? null : null,
        );
      }
    }

    // 11. Armed targeting reticles (Artillery / Repair / Airport Placement / Jet Manual Order)
    if (pointerWorld) {
      if (artilleryArmed) {
        this.drawTargetingReticle(ctx, pointerWorld, theme.ui.danger, timeSec, camera.zoom, 'ARTILLERY');
      } else if (repairArmed) {
        this.drawTargetingReticle(ctx, pointerWorld, theme.ui.success, timeSec, camera.zoom, 'REPAIR');
      } else if (airportPlacementArmed || activeBuildStructure === 'airport') {
        this.drawAirportGhost(
          ctx,
          pointerWorld,
          (airportPlacementArmed ? airportPlacementValid : buildStructureValid)
            ? activeHumanColorHex
            : theme.ui.danger,
          airportPlacementArmed ? airportPlacementValid : buildStructureValid,
          camera.zoom,
        );
      } else if (activeBuildStructure) {
        this.drawStructureGhost(
          ctx,
          pointerWorld,
          activeBuildStructure,
          buildStructureValid ? activeHumanColorHex : theme.ui.danger,
          buildStructureValid,
          camera.zoom,
        );
      } else if (aimingAircraftId) {
        const def = getAircraftType(aimingAircraftId as Parameters<typeof getAircraftType>[0]);
        this.drawTargetingReticle(ctx, pointerWorld, def.accentHex, timeSec, camera.zoom, def.shortCode);
      }
    }

    // 12. Floating tactical popups
    for (const pop of popups) {
      const t = Math.min(1, pop.ageSec / pop.durationSec);
      const alpha = t < 0.72 ? 1 : 1 - (t - 0.72) / 0.28;
      const riseY = pop.y - t * 34;
      const fontSize = Math.round((13 / Math.max(0.65, Math.min(1.25, camera.zoom))) * pop.scale);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${fontSize}px "Barlow Condensed", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelW = ctx.measureText(pop.text).width + 14;
      ctx.fillStyle = theme.canvas.popupBackdrop;
      ctx.fillRect(pop.x - labelW / 2, riseY - fontSize * 0.72, labelW, fontSize * 1.44);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, riseY);
      if (pop.subText) {
        const subSize = Math.max(9, Math.round(fontSize * 0.68));
        ctx.font = `600 ${subSize}px "JetBrains Mono", monospace`;
        ctx.fillStyle = theme.canvas.popupText;
        ctx.fillText(pop.subText, pop.x, riseY + fontSize * 1.05);
      }
      ctx.restore();
    }

    // 13. Hovered building tooltip (clean dark backing pad)
    if (hoveredBuilding.length > 0 && !drag) {
      const { building, sub } = hoveredBuilding[0];
      this.drawBuildingTooltip(ctx, building, sub, theme, camera.zoom);
    }

    ctx.restore();

    // Subtle edge vignette in screen space (DISABLED in pixel_2d & voxel_3d for raw unmodified colors!)
    if (!theme.isLight && activeMode === 'normal_canvas') {
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.36,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, theme.canvas.vignetteColor);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
  }

  private drawWorldGrid(
    ctx: CanvasRenderingContext2D,
    world: WorldData,
    theme: IThemeConfig,
    visible: { minX: number; minY: number; maxX: number; maxY: number },
    zoom: number,
  ) {
    const minorStep = 128;
    const majorStep = 512;
    const startX = Math.max(0, Math.floor(visible.minX / minorStep) * minorStep);
    const endX = Math.min(world.worldWidth, Math.ceil(visible.maxX / minorStep) * minorStep);
    const startY = Math.max(0, Math.floor(visible.minY / minorStep) * minorStep);
    const endY = Math.min(world.worldHeight, Math.ceil(visible.maxY / minorStep) * minorStep);

    // Minor lines (skip when heavily zoomed out to keep view crisp)
    if (zoom >= 0.4) {
      ctx.strokeStyle = theme.canvas.gridMinor;
      ctx.lineWidth = Math.max(0.8, 1 / zoom);
      ctx.beginPath();
      for (let x = startX; x <= endX; x += minorStep) {
        if (x % majorStep === 0) continue;
        ctx.moveTo(x, startY);
        ctx.lineTo(x, endY);
      }
      for (let y = startY; y <= endY; y += minorStep) {
        if (y % majorStep === 0) continue;
        ctx.moveTo(startX, y);
        ctx.lineTo(endX, y);
      }
      ctx.stroke();
    }

    // Major lines
    const majStartX = Math.max(0, Math.floor(visible.minX / majorStep) * majorStep);
    const majStartY = Math.max(0, Math.floor(visible.minY / majorStep) * majorStep);
    ctx.strokeStyle = theme.canvas.gridMajor;
    ctx.lineWidth = Math.max(1, 1.2 / zoom);
    ctx.beginPath();
    for (let x = majStartX; x <= endX; x += majorStep) {
      ctx.moveTo(x, Math.max(0, startY));
      ctx.lineTo(x, Math.min(world.worldHeight, endY));
    }
    for (let y = majStartY; y <= endY; y += majorStep) {
      ctx.moveTo(Math.max(0, startX), y);
      ctx.lineTo(Math.min(world.worldWidth, endX), y);
    }
    ctx.stroke();
  }

  private drawChunkFrame(
    ctx: CanvasRenderingContext2D,
    chunk: ChunkRuntimeState,
    theme: IThemeConfig,
    zoom: number,
  ) {
    const { x, y, size, code, archetype } = chunk.data;
    ctx.save();
    ctx.strokeStyle = theme.canvas.chunkBorder;
    ctx.lineWidth = Math.max(1.2, 1.6 / zoom);
    ctx.setLineDash([12 / Math.max(0.4, zoom), 10 / Math.max(0.4, zoom)]);
    ctx.strokeRect(x, y, size, size);
    ctx.setLineDash([]);

    const labelSize = Math.round(13 / Math.max(0.42, Math.min(1.15, zoom)));
    ctx.font = `700 ${labelSize}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = theme.canvas.coordText;
    ctx.fillText(`${code} · ${CHUNK_LABELS[archetype]}`, x + 16, y + 14);
    ctx.restore();
  }

  /**
   * Renders ONLY confirmed placed border lines owned by the player on uncaptured sub-sectors,
   * with a crisp layered outer glow and 250ms white-to-faction-color snap flash.
   * Unplaced border lines remain completely unhinted, and the interior stays unfilled until 100%.
   */
  private drawConfirmedPlacedLines(
    ctx: CanvasRenderingContext2D,
    sub: SubSectorRuntimeState,
    placements: Record<number, { lineIndex: number; flashTimer: number }>,
    colorHex: string,
    zoom: number,
  ) {
    const coreWidth = Math.max(3.0, 3.8 / Math.max(0.55, zoom));
    const glowWidth = coreWidth * 2.8;
    const midGlowWidth = coreWidth * 1.65;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const entry of Object.values(placements)) {
      const line = sub.data.borderLines[entry.lineIndex];
      if (!line || line.points.length < 2) continue;

      const flash = Math.max(0, Math.min(1, entry.flashTimer));

      // Outer bright glow layer (no expensive shadowBlur)
      tracePath(ctx, line.points, false);
      ctx.strokeStyle = rgba(colorHex, 0.28 + 0.38 * flash);
      ctx.lineWidth = glowWidth * (1 + flash * 0.28);
      ctx.stroke();

      // Secondary crisp glow halo
      ctx.strokeStyle = rgba(colorHex, 0.52 + 0.3 * flash);
      ctx.lineWidth = midGlowWidth;
      ctx.stroke();

      // Core locked segment: pulses bright white -> player faction color over 250ms
      ctx.strokeStyle = flash > 0.04 ? rgba('#FFFFFF', Math.min(1, flash * 1.15)) : colorHex;
      ctx.lineWidth = coreWidth * (1 + flash * 0.14);
      ctx.stroke();

      if (flash > 0.04 && flash < 0.92) {
        ctx.strokeStyle = rgba(colorHex, 1 - flash * 0.7);
        ctx.lineWidth = coreWidth;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  /**
   * Draws neutral sub-sector code & tiny progress pips (unplaced borders remain unhinted).
   * Players judge unplaced border fit purely by eye and muscle memory.
   */
  private drawSubSectorRacePipsOnly(
    ctx: CanvasRenderingContext2D,
    sub: SubSectorRuntimeState,
    factionMap: Map<string, FactionState>,
    theme: IThemeConfig,
    isSelected: boolean,
    isHovered: boolean,
    zoom: number,
  ) {
    const total = sub.data.borderLines.length;
    const activeRacers: { faction: FactionState; placedCount: number }[] = [];
    for (const [facId, placements] of Object.entries(sub.placedByFaction)) {
      const fac = factionMap.get(facId);
      if (!fac) continue;
      const count = Object.keys(placements).length;
      if (count > 0) activeRacers.push({ faction: fac, placedCount: count });
    }

    const cx = sub.data.centroid.x;
    const cy = sub.data.centroid.y + (sub.building ? 24 : 0);

    if (activeRacers.length > 0) {
      const sorted = [...activeRacers].sort((a, b) => b.placedCount - a.placedCount).slice(0, 2);
      const pipW = 5.5;
      const pipGap = 2.5;
      const rowW = total * pipW + (total - 1) * pipGap;
      const baseY = cy + 9;

      sorted.forEach((racer, ri) => {
        const ry = baseY + ri * 7.5;
        ctx.fillStyle = theme.canvas.popupBackdrop;
        ctx.fillRect(cx - rowW / 2 - 2, ry - 2.5, rowW + 4, 6);
        for (let i = 0; i < total; i++) {
          ctx.fillStyle = i < racer.placedCount ? racer.faction.colorHex : rgba(racer.faction.colorHex, 0.2);
          ctx.fillRect(cx - rowW / 2 + i * (pipW + pipGap), ry - 1.5, pipW, 4);
        }
      });
    }

    if (isSelected || isHovered || zoom >= 0.72) {
      const size = Math.round(10 / Math.max(0.65, Math.min(1.15, zoom)));
      ctx.font = `700 ${size}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isSelected ? theme.canvas.coastline : theme.canvas.coordText;
      ctx.fillText(sub.data.code, cx, cy - 2);
    }
  }

  private drawCapturedSubSectorOverlay(
    ctx: CanvasRenderingContext2D,
    sub: SubSectorRuntimeState,
    theme: IThemeConfig,
    isSelected: boolean,
    isHovered: boolean,
    zoom: number,
  ) {
    const cx = sub.data.centroid.x;
    const cy = sub.data.centroid.y + (sub.building ? 24 : 0);
    const isDamaged = sub.hp < sub.maxHp - 0.5;

    if (isDamaged || isHovered || isSelected) {
      const ratio = sub.maxHp > 0 ? sub.hp / sub.maxHp : 0;
      const barColor =
        ratio > 0.55 ? theme.ui.success : ratio > 0.28 ? theme.ui.warning : theme.ui.danger;
      drawMicroBar(
        ctx,
        cx,
        cy + 4,
        Math.max(36, 44 / Math.max(0.65, zoom)),
        6,
        ratio,
        barColor,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }

    if (isSelected || isHovered || zoom >= 0.9) {
      ctx.font = `700 ${Math.round(9.5 / Math.max(0.7, Math.min(1.15, zoom)))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = theme.canvas.popupText;
      ctx.fillText(sub.data.code, cx, cy - 6);
    }
  }

  private drawAirUnit(
    ctx: CanvasRenderingContext2D,
    jet: AirUnit,
    entityRenderer: IEntityRenderer,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
  ) {
    const def = getAircraftType(jet.aircraftId);

    // Delegate aircraft silhouette / animated sprite sheet rendering (and mode-specific contrails) to active IEntityRenderer
    entityRenderer.drawAircraft({ ctx, jet, theme, timeSec, zoom });

    if (jet.state === 'CRASHING') return;

    const scale = Math.max(0.85, 1.05 / Math.max(0.75, Math.min(1.25, zoom)));
    const hudOffsetY =
      entityRenderer.id === 'pixel_2d'
        ? computeAircraftSpriteDrawSize(def.renderScale, zoom) * SPRITE_CONFIG.aircraftHudOffsetFactor
        : 13 * scale;

    // Micro fuel bar (always visible when below 85% or docked/RTB)
    const fuelRatio = jet.maxFuel > 0 ? jet.fuel / jet.maxFuel : 1;
    const showFuelBar = jet.state !== 'MISSION' || fuelRatio < 0.85;
    const barW = Math.max(24, Math.min(34, 24 / Math.max(0.45, Math.min(1, zoom))));
    const barH = Math.max(3.5, 3.5 / Math.max(0.55, Math.min(1, zoom)));
    if (showFuelBar) {
      drawMicroBar(
        ctx,
        jet.x,
        jet.y - hudOffsetY,
        barW,
        barH,
        fuelRatio,
        jet.state === 'REFUELING'
          ? theme.ui.success
          : fuelRatio < 0.3
            ? theme.ui.danger
            : theme.ui.warning,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }

    // Compact onboard ammo pips directly beneath the fuel bar
    const maxPips = Math.max(1, jet.maxAmmo);
    const fullPips = Math.floor(jet.ammo + 0.001);
    const pipScale = Math.max(1, 1 / Math.max(0.55, Math.min(1, zoom)));
    const pipW = 2.8 * pipScale;
    const pipGap = 1.2 * pipScale;
    const totalW = maxPips * pipW + (maxPips - 1) * pipGap;
    const pipY = showFuelBar ? jet.y - hudOffsetY + barH + 1.8 * pipScale : jet.y - hudOffsetY;
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.fillRect(jet.x - totalW / 2 - 1.5, pipY - 1.5, totalW + 3, 2.8 * pipScale + 2.2);
    for (let i = 0; i < maxPips; i++) {
      ctx.fillStyle =
        i < fullPips
          ? jet.isWinchester
            ? theme.ui.danger
            : def.accentHex
          : rgba(theme.canvas.coordText, 0.25);
      ctx.fillRect(jet.x - totalW / 2 + i * (pipW + pipGap), pipY - 0.5, pipW, 2.4 * pipScale);
    }

    // State badge for RTB / Winchester / Refuel-Rearm
    if (jet.state === 'RTB' || jet.state === 'REFUELING' || jet.state === 'LANDING') {
      const badgeFontSize = Math.round(9 * Math.max(scale, 1 / Math.max(0.55, Math.min(1, zoom))));
      ctx.font = `700 ${badgeFontSize}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle =
        jet.state === 'REFUELING' || jet.state === 'LANDING'
          ? theme.ui.success
          : jet.isWinchester
            ? theme.ui.danger
            : theme.ui.warning;
      const label =
        jet.state === 'REFUELING'
          ? 'ARM'
          : jet.state === 'LANDING'
            ? 'PARK'
            : jet.isWinchester
              ? 'WIN'
              : 'RTB';
      ctx.fillText(label, jet.x, jet.y + hudOffsetY + badgeFontSize * 0.45);
    }
  }

  private drawProjectile(ctx: CanvasRenderingContext2D, proj: AirProjectile) {
    ctx.save();
    if (proj.kind === 'tracer') {
      ctx.strokeStyle = proj.colorHex;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(proj.x - proj.vx * 0.018, proj.y - proj.vy * 0.018);
      ctx.lineTo(proj.x, proj.y);
      ctx.stroke();
    } else {
      ctx.fillStyle = proj.kind === 'precision' ? '#A855F7' : proj.colorHex;
      ctx.beginPath();
      ctx.arc(proj.x, proj.y, proj.kind === 'precision' ? 3.5 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBotCursor(
    ctx: CanvasRenderingContext2D,
    bot: BotEntity,
    colorHex: string,
    callsign: string,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
  ) {
    if (bot.trail.length > 1) {
      ctx.strokeStyle = rgba(colorHex, 0.25);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bot.trail[0].x, bot.trail[0].y);
      for (let i = 1; i < bot.trail.length; i++) ctx.lineTo(bot.trail[i].x, bot.trail[i].y);
      ctx.stroke();
    }

    const r = Math.max(8, 9 / Math.max(0.65, Math.min(1.2, zoom)));
    ctx.save();
    ctx.translate(bot.cursor.x, bot.cursor.y);

    if (bot.state === 'jammed') {
      ctx.strokeStyle = theme.canvas.jammedColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    } else if (bot.state === 'locking' && bot.lockTotalSec > 0) {
      const progress = 1 - Math.max(0, bot.timerSec / bot.lockTotalSec);
      ctx.strokeStyle = colorHex;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();
    }

    // Crisp crosshair cursor
    ctx.strokeStyle = bot.state === 'jammed' ? theme.canvas.jammedColor : colorHex;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-r, 0);
    ctx.lineTo(r, 0);
    ctx.moveTo(0, -r);
    ctx.lineTo(0, r);
    ctx.stroke();

    // Compact tag
    ctx.font = `700 ${Math.round(9 / Math.max(0.7, Math.min(1.2, zoom)))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tag = `${callsign.slice(0, 3)}${bot.state === 'jammed' ? '!' : ''}`;
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.fillRect(r + 3, -6, 30, 12);
    ctx.fillStyle = bot.state === 'jammed' ? theme.canvas.jammedColor : colorHex;
    ctx.fillText(tag, r + 5, 0.5 + (bot.state === 'locking' ? Math.sin(timeSec * 12) * 0.4 : 0));

    ctx.restore();
  }

  private drawDraggedBorderLine(
    ctx: CanvasRenderingContext2D,
    line: BorderLineSegment,
    pointerWorld: Point,
    colorHex: string,
    theme: IThemeConfig,
    zoom: number,
    touchFingerWorld?: Point | null,
  ) {
    // Exact world-scale & true-orientation preview centered directly on cursor (NO map hints!)
    ctx.save();
    if (touchFingerWorld) {
      ctx.strokeStyle = rgba(colorHex, 0.55);
      ctx.lineWidth = Math.max(1.4, 1.8 / Math.max(0.65, zoom));
      ctx.setLineDash([4 / Math.max(0.65, zoom), 4 / Math.max(0.65, zoom)]);
      ctx.beginPath();
      ctx.moveTo(touchFingerWorld.x, touchFingerWorld.y);
      ctx.lineTo(pointerWorld.x, pointerWorld.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.beginPath();
    for (let i = 0; i < line.localPoints.length; i++) {
      const px = pointerWorld.x + line.localPoints[i].x;
      const py = pointerWorld.y + line.localPoints[i].y;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = theme.canvas.popupBackdrop;
    ctx.lineWidth = Math.max(6.5, 7.5 / Math.max(0.65, zoom));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = colorHex;
    ctx.lineWidth = Math.max(3.6, 4.2 / Math.max(0.65, zoom));
    ctx.stroke();

    // Subtle center dot at cursor origin to aid muscle-memory alignment without hinting target
    ctx.fillStyle = theme.canvas.popupText;
    ctx.beginPath();
    ctx.arc(pointerWorld.x, pointerWorld.y, Math.max(2.2, 2.6 / Math.max(0.65, zoom)), 0, Math.PI * 2);
    ctx.fill();

    if (touchFingerWorld) {
      ctx.strokeStyle = rgba(colorHex, 0.85);
      ctx.lineWidth = Math.max(1.5, 1.8 / Math.max(0.65, zoom));
      ctx.beginPath();
      ctx.arc(pointerWorld.x, pointerWorld.y, Math.max(7, 9 / Math.max(0.65, zoom)), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawArtilleryShell(
    ctx: CanvasRenderingContext2D,
    shell: ArtilleryShell,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
  ) {
    const pos = ProjectileSystem.evaluatePosition(shell);
    const inv = 1 / Math.max(0.5, Math.min(1.2, zoom));

    ctx.save();
    // 1. Faint ballistic ground path
    ctx.strokeStyle = rgba(shell.colorHex, 0.22);
    ctx.lineWidth = Math.max(1.2, 1.3 * inv);
    ctx.setLineDash([6 * inv, 6 * inv]);
    ctx.beginPath();
    ctx.moveTo(shell.originX, shell.originY);
    ctx.lineTo(shell.targetX, shell.targetY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. Subtle pulsing impact reticle at target ground point
    const pulse = 1 + Math.sin(timeSec * 14) * 0.16;
    const reticleR = 14 * inv * pulse;
    ctx.strokeStyle = rgba(theme.ui.danger, 0.78);
    ctx.lineWidth = Math.max(1.5, 1.8 * inv);
    ctx.beginPath();
    ctx.arc(shell.targetX, shell.targetY, reticleR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(shell.targetX - reticleR - 4 * inv, shell.targetY);
    ctx.lineTo(shell.targetX - reticleR + 4 * inv, shell.targetY);
    ctx.moveTo(shell.targetX + reticleR - 4 * inv, shell.targetY);
    ctx.lineTo(shell.targetX + reticleR + 4 * inv, shell.targetY);
    ctx.moveTo(shell.targetX, shell.targetY - reticleR - 4 * inv);
    ctx.lineTo(shell.targetX, shell.targetY - reticleR + 4 * inv);
    ctx.moveTo(shell.targetX, shell.targetY + reticleR - 4 * inv);
    ctx.lineTo(shell.targetX, shell.targetY + reticleR + 4 * inv);
    ctx.stroke();

    // 3. Ground shadow dot beneath parabolic arc
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(pos.groundX, pos.groundY, 5.5 * inv, 3 * inv, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4. Glowing parabolic smoke/ember trail
    if (shell.trail.length > 1) {
      for (let i = 1; i < shell.trail.length; i++) {
        const t = i / shell.trail.length;
        ctx.strokeStyle = i > shell.trail.length - 4 ? rgba('#FACC15', 0.85 * t) : rgba('#F97316', 0.55 * t);
        ctx.lineWidth = (1.5 + 3.5 * t) * inv;
        ctx.beginPath();
        ctx.moveTo(shell.trail[i - 1].x, shell.trail[i - 1].y);
        ctx.lineTo(shell.trail[i].x, shell.trail[i].y);
        ctx.stroke();
      }
    }

    // 5. Rotating ballistic shell body + bright tail flare
    ctx.translate(pos.x, pos.y);
    ctx.rotate(pos.angle);
    ctx.fillStyle = '#F97316';
    ctx.beginPath();
    ctx.arc(-6 * inv, 0, 3.6 * inv, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.moveTo(9 * inv, 0);
    ctx.lineTo(-4 * inv, -3.2 * inv);
    ctx.lineTo(-4 * inv, 3.2 * inv);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawTargetingReticle(
    ctx: CanvasRenderingContext2D,
    pt: Point,
    colorHex: string,
    timeSec: number,
    zoom: number,
    label?: string,
  ) {
    const r = Math.max(22, 26 / Math.max(0.65, Math.min(1.2, zoom))) + Math.sin(timeSec * 8) * 3;
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-r - 8, 0);
    ctx.lineTo(-r + 8, 0);
    ctx.moveTo(r - 8, 0);
    ctx.lineTo(r + 8, 0);
    ctx.moveTo(0, -r - 8);
    ctx.lineTo(0, -r + 8);
    ctx.moveTo(0, r - 8);
    ctx.lineTo(0, r + 8);
    ctx.stroke();

    if (label) {
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = colorHex;
      ctx.fillText(label, 0, -r - 12);
    }
    ctx.restore();
  }

  private drawAirportGhost(
    ctx: CanvasRenderingContext2D,
    pt: Point,
    colorHex: string,
    valid: boolean,
    zoom: number,
  ) {
    const { baseHalfWidth: bw, baseHalfHeight: bh, padHalfWidth: pw, padHalfHeight: ph, padOffsets } =
      COMBAT_CONFIG.airport.layout;
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.strokeStyle = colorHex;
    ctx.fillStyle = rgba(colorHex, valid ? 0.16 : 0.12);
    ctx.lineWidth = Math.max(1.8, 2 / Math.max(0.65, zoom));
    ctx.setLineDash([4, 3]);
    ctx.fillRect(-bw, -bh, bw * 2, bh * 2);
    ctx.strokeRect(-bw, -bh, bw * 2, bh * 2);
    for (const pad of padOffsets) {
      ctx.strokeRect(pad.x - pw, pad.y - ph, pw * 2, ph * 2);
    }
    ctx.setLineDash([]);
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = colorHex;
    ctx.fillText(valid ? 'BUILD 4-PAD AIRBASE' : 'INVALID SITE', 0, -bh - 8);
    ctx.restore();
  }

  private drawBuildingTooltip(
    ctx: CanvasRenderingContext2D,
    building: BuildingInstance,
    sub: SubSectorRuntimeState,
    theme: IThemeConfig,
    zoom: number,
  ) {
    const def = getBuildingType(building.buildingId);
    const inv = 1 / Math.max(0.75, Math.min(1.25, zoom));
    const tx = building.x;
    const ty = building.y - 30 * inv;
    const line1 = `${def.name} (${sub.data.code})`;
    const line2 = def.description;
    ctx.save();
    ctx.font = `700 ${Math.round(11 * inv)}px "Barlow Condensed", sans-serif`;
    const w1 = ctx.measureText(line1).width;
    ctx.font = `500 ${Math.round(9.5 * inv)}px "JetBrains Mono", monospace`;
    const w2 = ctx.measureText(line2).width;
    const boxW = Math.max(w1, w2) + 18;
    const boxH = 34 * inv;

    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.strokeStyle = def.accentHex;
    ctx.lineWidth = 1.5;
    ctx.fillRect(tx - boxW / 2, ty - boxH, boxW, boxH);
    ctx.strokeRect(tx - boxW / 2, ty - boxH, boxW, boxH);

    ctx.textAlign = 'center';
    ctx.fillStyle = def.accentHex;
    ctx.font = `700 ${Math.round(11 * inv)}px "Barlow Condensed", sans-serif`;
    ctx.fillText(line1, tx, ty - boxH + 12 * inv);

    ctx.fillStyle = theme.canvas.popupText;
    ctx.font = `500 ${Math.round(9.5 * inv)}px "JetBrains Mono", monospace`;
    ctx.fillText(line2, tx, ty - boxH + 25 * inv);
    ctx.restore();
  }

  private drawStructure(
    ctx: CanvasRenderingContext2D,
    st: StructureInstance,
    ownerColorHex: string,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
    hovered: boolean,
  ) {
    const inv = 1 / Math.max(0.55, Math.min(1.25, zoom));
    ctx.save();
    ctx.translate(st.x, st.y);

    // Subtle AA engagement range ring when hovered
    if (st.type === 'aa-turret' && hovered) {
      ctx.strokeStyle = rgba(ownerColorHex, 0.35);
      ctx.fillStyle = rgba(ownerColorHex, 0.05);
      ctx.lineWidth = Math.max(1.2, 1.4 * inv);
      ctx.setLineDash([6 * inv, 6 * inv]);
      ctx.beginPath();
      ctx.arc(0, 0, COMBAT_CONFIG.aaTurret.rangePx, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (st.pulseTimer > 0) {
      ctx.strokeStyle = rgba(ownerColorHex, st.pulseTimer * 0.6);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 14 + (1 - st.pulseTimer) * 18, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pad backing
    ctx.fillStyle = theme.canvas.popupBackdrop;
    ctx.strokeStyle = st.damageFlashTimer > 0.1 ? theme.ui.danger : ownerColorHex;
    ctx.lineWidth = 2;

    if (st.type === 'barracks') {
      ctx.fillRect(-13, -10, 26, 20);
      ctx.strokeRect(-13, -10, 26, 20);
      // Roof bars + chevron
      ctx.fillStyle = rgba(ownerColorHex, 0.35);
      ctx.fillRect(-10, -7, 20, 6);
      ctx.fillRect(-10, 1, 20, 6);
      ctx.fillStyle = ownerColorHex;
      ctx.beginPath();
      ctx.arc(-5, 0, 2, 0, Math.PI * 2);
      ctx.arc(0, 0, 2, 0, Math.PI * 2);
      ctx.arc(5, 0, 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (st.type === 'naval-yard') {
      ctx.fillRect(-15, -11, 30, 22);
      ctx.strokeRect(-15, -11, 30, 22);
      // Pier slip lines
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-9, -6);
      ctx.lineTo(9, -6);
      ctx.moveTo(-9, 6);
      ctx.lineTo(9, 6);
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // AA Turret octagon + rotating twin barrels
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.rotate(st.turretAngle || timeSec * 0.6);
      ctx.strokeStyle = ownerColorHex;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, -3);
      ctx.lineTo(14, -3);
      ctx.moveTo(0, 3);
      ctx.lineTo(14, 3);
      ctx.stroke();
      ctx.fillStyle = '#F43F5E';
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Micro tag & HP bar if damaged
    const tag = st.type === 'barracks' ? 'BAR' : st.type === 'naval-yard' ? 'NAV' : 'AA';
    ctx.font = `700 ${Math.round(8.5 * Math.min(1.15, inv))}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.canvas.popupText;
    ctx.fillText(tag, st.x, st.y + 20);
    if (st.hp < st.maxHp - 0.5) {
      drawMicroBar(
        ctx,
        st.x,
        st.y - 18,
        24,
        4,
        st.hp / Math.max(1, st.maxHp),
        st.hp / st.maxHp > 0.5 ? theme.ui.success : theme.ui.danger,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }
  }

  private drawStructureGhost(
    ctx: CanvasRenderingContext2D,
    pt: Point,
    type: BuildableStructureId,
    colorHex: string,
    valid: boolean,
    zoom: number,
  ) {
    const meta = getStructureMeta(type);
    ctx.save();
    ctx.translate(pt.x, pt.y);
    if (type === 'aa-turret') {
      ctx.strokeStyle = rgba(colorHex, 0.35);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, COMBAT_CONFIG.aaTurret.rangePx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = colorHex;
    ctx.fillStyle = rgba(colorHex, valid ? 0.16 : 0.1);
    ctx.lineWidth = Math.max(1.6, 2 / Math.max(0.65, zoom));
    ctx.setLineDash([4, 3]);
    ctx.fillRect(-16, -12, 32, 24);
    ctx.strokeRect(-16, -12, 32, 24);
    ctx.setLineDash([]);
    ctx.font = '700 9px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = colorHex;
    const hint = valid
      ? `BUILD ${meta.name.toUpperCase()}`
      : meta.requiresCoastline
        ? 'NEEDS COASTLINE'
        : 'INVALID SITE';
    ctx.fillText(hint, 0, -20);
    ctx.restore();
  }

  private drawInfantrySquad(
    ctx: CanvasRenderingContext2D,
    sq: GroundUnit,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
    isSelected: boolean,
  ) {
    const spec = getGroundUnitType(sq.unitId);
    const visibleDots = GroundUnitController.getVisibleDotCount(sq);
    const radius = spec.formationRadiusPx;
    const active = sq.state === 'MOVING' || sq.state === 'ATTACKING' || sq.state === 'BOARDING';

    ctx.save();
    ctx.translate(sq.x, sq.y);

    if (isSelected) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1.5, 1.8 / Math.max(0.65, Math.min(1.2, zoom)));
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, radius + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Subtle dark disc shadow behind the 10-dot formation for crisp map readability
    ctx.fillStyle = rgba('#000000', 0.28);
    ctx.beginPath();
    ctx.arc(0, 0, radius + 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Deterministic organic 10-dot tight formation (dots drop off as HP falls)
    const dotSize = Math.max(2.3, 2.7 / Math.max(0.75, Math.min(1.2, zoom)));
    const seedPhase = sq.id.charCodeAt(sq.id.length - 1) * 0.7;
    for (let i = 0; i < visibleDots; i++) {
      const ringAngle = i === 0 ? 0 : ((i - 1) / 9) * Math.PI * 2 + seedPhase;
      const ringDist = i === 0 ? 0 : i % 2 === 0 ? radius * 0.55 : radius * 0.92;
      const jitterX = active ? Math.sin(timeSec * 8 + i * 2.1 + seedPhase) * 1.4 : 0;
      const jitterY = active ? Math.cos(timeSec * 7 + i * 1.7 + seedPhase) * 1.4 : 0;
      const dx = Math.cos(ringAngle) * ringDist + jitterX;
      const dy = Math.sin(ringAngle) * ringDist + jitterY;

      ctx.fillStyle = sq.damageFlashTimer > 0.2 ? '#FFFFFF' : sq.colorHex;
      ctx.beginPath();
      ctx.arc(dx, dy, dotSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = theme.canvas.popupBackdrop;
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    if (isSelected || sq.hp < sq.maxHp - 0.5) {
      drawMicroBar(
        ctx,
        0,
        -radius - 7,
        24,
        4,
        sq.hp / Math.max(1, sq.maxHp),
        sq.hp / sq.maxHp > 0.45 ? theme.ui.success : theme.ui.danger,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }

    ctx.restore();
  }

  private drawNavalUnit(
    ctx: CanvasRenderingContext2D,
    ship: NavalUnit,
    theme: IThemeConfig,
    timeSec: number,
    zoom: number,
    isSelected: boolean,
  ) {
    const spec = getNavalUnitType(ship.unitId);
    const len = spec.hullLengthPx;
    const wid = spec.hullWidthPx;
    const hl = len / 2;
    const hw = wid / 2;

    ctx.save();
    ctx.translate(ship.x, ship.y);

    // Subtle waypoints path line when selected
    if (isSelected && ship.waypoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = rgba(ship.colorHex, 0.55);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (const wp of ship.waypoints) {
        ctx.lineTo(wp.x - ship.x, wp.y - ship.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    if (isSelected) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(1.6, 1.8 / Math.max(0.65, Math.min(1.2, zoom)));
      ctx.beginPath();
      ctx.arc(0, 0, hl + 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (ship.pulseTimer > 0) {
      ctx.strokeStyle = rgba(ship.colorHex, ship.pulseTimer * 0.55);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, hl + 4 + (1 - ship.pulseTimer) * 14, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.rotate(ship.angle);

    // Faint sea wake while moving
    if (ship.waypoints.length > 0) {
      const wake = 10 + Math.sin(timeSec * 8) * 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-hl, -hw * 0.6);
      ctx.lineTo(-hl - wake, -hw * 1.15);
      ctx.moveTo(-hl, hw * 0.6);
      ctx.lineTo(-hl - wake, hw * 1.15);
      ctx.stroke();
    }

    // Hull shadow + body
    ctx.fillStyle = ship.damageFlashTimer > 0.15 ? '#FFFFFF' : '#1E293B';
    ctx.strokeStyle = ship.colorHex;
    ctx.lineWidth = 2;

    if (ship.unitId === 'carrier') {
      ctx.beginPath();
      ctx.roundRect(-hl, -hw, len, wid, 3);
      ctx.fill();
      ctx.stroke();
      // Flight deck centerline & angled landing markings
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(-hl + 4, 2);
      ctx.lineTo(hl - 4, -2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Island superstructure
      ctx.fillStyle = ship.colorHex;
      ctx.fillRect(-4, -hw + 1, 10, 5);
    } else if (ship.unitId === 'transporter') {
      ctx.beginPath();
      ctx.moveTo(hl, -hw * 0.65);
      ctx.lineTo(hl, hw * 0.65);
      ctx.lineTo(-hl, hw);
      ctx.lineTo(-hl, -hw);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Embarked squad pip indicators
      for (let k = 0; k < 2; k++) {
        ctx.fillStyle = k < ship.embarkedSquadIds.length ? '#22C55E' : 'rgba(255,255,255,0.2)';
        ctx.fillRect(-7 + k * 8, -4, 6, 8);
      }
    } else if (ship.unitId === 'aa-frigate') {
      ctx.beginPath();
      ctx.moveTo(hl, 0);
      ctx.lineTo(hl * 0.3, hw);
      ctx.lineTo(-hl, hw * 0.85);
      ctx.lineTo(-hl, -hw * 0.85);
      ctx.lineTo(hl * 0.3, -hw);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Rotating AA radar bar
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.rotate(timeSec * 2.8);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-5, 0);
      ctx.lineTo(5, 0);
      ctx.stroke();
      ctx.restore();
    } else {
      // Warship / Destroyer
      ctx.beginPath();
      ctx.moveTo(hl, 0);
      ctx.lineTo(hl * 0.35, hw);
      ctx.lineTo(-hl, hw * 0.85);
      ctx.lineTo(-hl, -hw * 0.85);
      ctx.lineTo(hl * 0.35, -hw);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Twin main gun turrets
      ctx.fillStyle = '#F97316';
      ctx.fillRect(4, -3, 6, 6);
      ctx.fillRect(-10, -3, 6, 6);
    }

    ctx.restore();

    // Compact ship code & HP bar
    const inv = 1 / Math.max(0.65, Math.min(1.2, zoom));
    ctx.font = `700 ${Math.round(8.5 * inv)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = ship.colorHex;
    ctx.fillText(spec.shortCode, ship.x, ship.y + hw + 13);
    if (isSelected || ship.hp < ship.maxHp - 0.5) {
      drawMicroBar(
        ctx,
        ship.x,
        ship.y - hw - 10,
        28,
        4,
        ship.hp / Math.max(1, ship.maxHp),
        ship.hp / ship.maxHp > 0.45 ? theme.ui.success : theme.ui.danger,
        theme.ui.borderStrong,
        theme.canvas.popupBackdrop,
      );
    }
  }
}

export const tacticalRenderer = new TacticalRenderer();
