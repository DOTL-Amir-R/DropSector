import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import type { GraphicsModeId } from '@/src/config/graphicsConfig';
import type { ChunkData, Point } from '@/src/engine/types';
import { buildGroundBiomeGrid } from './GroundGenerator';
import {
  buildChunkExclusionZones,
  placeRegionProps,
  type ClearZoneCircle,
  type PlacedEnvProp,
} from './ObstaclePlacer';

export type { ClearZoneCircle, PlacedEnvProp as EnvPropPlacement };

export interface BakedLayerResult {
  canvas: HTMLCanvasElement;
  isoOriginX: number;
  isoOriginY: number;
  isoWidth: number;
  isoHeight: number;
  isIsometric: boolean;
}

interface ManifestAsset {
  id: string;
  label: string;
  kind: 'terrain' | 'prop';
  glbFile: string;
  bounds?: { width: number; height: number; depth: number };
}

interface PackManifest {
  pack: string;
  assets: ManifestAsset[];
}

export interface GlbSubMeshProto {
  id: string;
  kind: 'terrain' | 'prop';
  geometry: unknown; // THREE.BufferGeometry
  material: unknown; // THREE.Material | THREE.Material[]
}

function drawProceduralSpriteFallback(id: string, size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.imageSmoothingEnabled = false;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const r = size * 0.4;

  switch (id) {
    case 'water_terrain_deep_ocean':
      ctx.fillStyle = '#0f4c75';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#156091';
      for (let i = 0; i < 8; i++) {
        ctx.fillRect(((i * 53) % size), ((i * 71) % size), 48, 8);
      }
      break;
    case 'water_terrain_shallow_water':
      ctx.fillStyle = '#1b8ea8';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#2cb1cc';
      for (let i = 0; i < 8; i++) {
        ctx.fillRect(((i * 61) % size), ((i * 43) % size), 40, 8);
      }
      break;
    case 'forest_terrain_grass':
      ctx.fillStyle = '#4f9a45';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#5eb051';
      for (let i = 0; i < 12; i++) {
        ctx.fillRect((i * 47) % size, (i * 83) % size, 32, 32);
      }
      break;
    case 'forest_terrain_moss_floor':
      ctx.fillStyle = '#3a7a3e';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#4a914e';
      for (let i = 0; i < 10; i++) {
        ctx.fillRect((i * 67) % size, (i * 59) % size, 36, 28);
      }
      break;
    case 'forest_terrain_dirt_path':
      ctx.fillStyle = '#8b6a48';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#a07c56';
      for (let i = 0; i < 10; i++) {
        ctx.fillRect((i * 53) % size, (i * 41) % size, 30, 24);
      }
      break;
    case 'forest_terrain_rocky_ground':
      ctx.fillStyle = '#6c7782';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#85919e';
      for (let i = 0; i < 10; i++) {
        ctx.fillRect((i * 43) % size, (i * 73) % size, 32, 24);
      }
      break;
    case 'forest_terrain_stream':
      ctx.fillStyle = '#2589bd';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#4fb3e8';
      ctx.fillRect(0, size * 0.28, size, size * 0.16);
      ctx.fillRect(0, size * 0.64, size, size * 0.12);
      break;
    case 'forest_terrain_hill_slope':
      ctx.fillStyle = '#488842';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#62a858';
      ctx.fillRect(size * 0.18, size * 0.18, size * 0.64, size * 0.64);
      break;
    case 'forest_pine_tree':
      ctx.fillStyle = '#1f5a32';
      ctx.fillRect(cx - r * 0.72, cy - r * 0.72, r * 1.44, r * 1.44);
      ctx.fillStyle = '#2e7d45';
      ctx.fillRect(cx - r * 0.5, cy - r * 0.5, r, r);
      ctx.fillStyle = '#42a15b';
      ctx.fillRect(cx - r * 0.25, cy - r * 0.25, r * 0.5, r * 0.5);
      break;
    case 'forest_oak_tree':
      ctx.fillStyle = '#337530';
      ctx.fillRect(cx - r * 0.76, cy - r * 0.68, r * 1.52, r * 1.36);
      ctx.fillStyle = '#4a9a42';
      ctx.fillRect(cx - r * 0.52, cy - r * 0.48, r * 1.04, r * 0.96);
      break;
    case 'forest_mountain_peak':
    case 'forest_rock_cliff':
      ctx.fillStyle = '#5e6b78';
      ctx.fillRect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
      ctx.fillStyle = '#8b98a6';
      ctx.fillRect(cx - r * 0.58, cy - r * 0.58, r * 1.16, r * 1.16);
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(cx - r * 0.28, cy - r * 0.28, r * 0.56, r * 0.56);
      break;
    default:
      ctx.fillStyle = id.startsWith('water_') ? '#2288a8' : '#4a8e43';
      ctx.fillRect(cx - r * 0.55, cy - r * 0.55, r * 1.1, r * 1.1);
      break;
  }

  return c;
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: Point[]) {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
}

/**
 * Generates deterministic Forest & Water prop placements via hierarchical Poisson-disc ObstaclePlacer.
 * Shared across `pixel_2d`, `normal_canvas`, `voxel_3d`, and authoritative collision.
 */
export const buildRegionPropPlacements = placeRegionProps;

/**
 * Crisp Pre-Baked Environment Cache & GLB Loader.
 * - Loads all 20 Forest + Water `.glb` models once at app startup (preloaded in Lobby).
 * - Renders `pixel_2d` top-down impostors at **256px** with `antialias: false`, `NearestFilter`,
 *   raw unmodified colors (`NoToneMapping`), and **NO dark tint overlays**.
 * - Bakes `pixel_2d` chunks at **2x resolution** (`2048×2048` per `1024×1024` chunk) with
 *   `imageSmoothingEnabled = false` so zooming in stays razor-sharp!
 * - Uses the baked `water_terrain_deep_ocean` GLB tile for deep water across both 2D modes.
 * - Caches normalized `.glb` BufferGeometry + Material prototypes for `VoxelWorldRenderer` (`THREE.InstancedMesh`).
 */
class EnvironmentBakerService {
  private topDownSprites = new Map<string, HTMLCanvasElement>();
  private glbPrototypes = new Map<string, GlbSubMeshProto[]>();
  private bakedChunkCache = new Map<string, { version: number; result: BakedLayerResult }>();
  private bakedLandmassCache = new Map<string, { version: number; result: BakedLayerResult }>();
  private loadPromise: Promise<void> | null = null;
  private ready = false;
  private glbLoaded = false;
  private version = 1;
  private readyListeners = new Set<() => void>();

  public getVersion(): number {
    return this.version;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public isGlbReady(): boolean {
    return this.glbLoaded;
  }

  public subscribeReady(cb: () => void): () => void {
    this.readyListeners.add(cb);
    if (this.ready) cb();
    return () => {
      this.readyListeners.delete(cb);
    };
  }

  public getGlbPrototypes(id: string): GlbSubMeshProto[] | undefined {
    return this.glbPrototypes.get(id);
  }

  public invalidateBakedLayers() {
    this.bakedChunkCache.clear();
    this.bakedLandmassCache.clear();
  }

  /**
   * Starts preloading all 20 Forest + Water `.glb` assets in the background (idempotent).
   */
  public ensureLoaded(): Promise<void> {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return Promise.resolve();
    }
    if (this.loadPromise) return this.loadPromise;

    const allIds = [
      ...ENVIRONMENT_CONFIG.terrainIds,
      ...ENVIRONMENT_CONFIG.waterTerrainIds,
      ...ENVIRONMENT_CONFIG.props.mountains.map((p) => p.id),
      ...ENVIRONMENT_CONFIG.props.rocks.map((p) => p.id),
      ...ENVIRONMENT_CONFIG.props.trees.map((p) => p.id),
      ...ENVIRONMENT_CONFIG.props.decor.map((p) => p.id),
      ...ENVIRONMENT_CONFIG.props.coastalWater.map((p) => p.id),
      ...ENVIRONMENT_CONFIG.props.openSea.map((p) => p.id),
    ];
    for (const id of allIds) {
      this.topDownSprites.set(id, drawProceduralSpriteFallback(id, ENVIRONMENT_CONFIG.impostorSizePx));
    }

    this.loadPromise = this.loadAndBakeAllPacks().finally(() => {
      this.ready = true;
      for (const cb of this.readyListeners) cb();
    });
    return this.loadPromise;
  }

  /**
   * Resolves once Forest + Water `.glb` packs have finished loading & baking.
   */
  public whenReady(): Promise<void> {
    return this.ensureLoaded();
  }

  private async loadAndBakeAllPacks() {
    try {
      const packs = [ENVIRONMENT_CONFIG.packs.forest, ENVIRONMENT_CONFIG.packs.water];
      const loadedManifests: Array<{ baseUrl: string; assets: ManifestAsset[] }> = [];

      await Promise.all(
        packs.map(async (pack) => {
          try {
            const res = await fetch(pack.manifestUrl);
            if (!res.ok) return;
            const manifest = (await res.json()) as PackManifest;
            if (Array.isArray(manifest.assets) && manifest.assets.length > 0) {
              loadedManifests.push({ baseUrl: pack.baseUrl, assets: manifest.assets });
            }
          } catch {
            // Keep procedural fallback sprites for this pack
          }
        }),
      );
      if (loadedManifests.length === 0) return;

      const THREE = await import('three');
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();

      // Check WebGL availability cleanly for one-time 256px top-down impostor baking
      let hasWebGl = false;
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
        if (gl) {
          hasWebGl = true;
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
      } catch {
        hasWebGl = false;
      }

      const size = ENVIRONMENT_CONFIG.impostorSizePx;
      const renderer = hasWebGl
        ? new THREE.WebGLRenderer({
            alpha: true,
            antialias: false,
            preserveDrawingBuffer: true,
          })
        : null;

      const scene = new THREE.Scene();
      const camTop = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
      camTop.position.set(0, 20, 0.001);
      camTop.lookAt(0, 0, 0);

      if (renderer) {
        renderer.setSize(size, size, false);
        renderer.setPixelRatio(1);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NoToneMapping; // Unmodified crisp voxel colors!
        renderer.setClearColor(0x000000, 0);

        const hemi = new THREE.HemisphereLight('#ffffff', '#d9e3dc', 1.45);
        const key = new THREE.DirectionalLight('#ffffff', 1.35);
        key.position.set(6, 16, 4);
        const fill = new THREE.DirectionalLight('#eef6ff', 0.45);
        fill.position.set(-6, 10, -5);
        scene.add(hemi, key, fill);
      }

      let bakedCount = 0;

      for (const pack of loadedManifests) {
        for (const asset of pack.assets) {
          try {
            const url = `${pack.baseUrl}${asset.glbFile}`;
            const gltf = await loader.loadAsync(url);
            const root = gltf.scene;

            // Enforce crisp NearestFilter on every texture (zero mipmap blur!)
            root.traverse((obj) => {
              const mesh = obj as { material?: unknown };
              const mats = Array.isArray(mesh.material)
                ? mesh.material
                : mesh.material
                  ? [mesh.material]
                  : [];
              for (const m of mats) {
                const std = m as Record<string, unknown>;
                for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
                  const tex = std[texKey] as {
                    magFilter?: number;
                    minFilter?: number;
                    generateMipmaps?: boolean;
                    needsUpdate?: boolean;
                  } | undefined;
                  if (tex && typeof tex === 'object') {
                    tex.magFilter = THREE.NearestFilter;
                    tex.minFilter = THREE.NearestFilter;
                    tex.generateMipmaps = false;
                    tex.needsUpdate = true;
                  }
                }
              }
            });

            // Compute bounds and store normalized prototypes for Three.js InstancedMesh
            root.updateMatrixWorld(true);
            const rawBox = new THREE.Box3().setFromObject(root);
            const rawSize = new THREE.Vector3();
            const rawCenter = new THREE.Vector3();
            rawBox.getSize(rawSize);
            rawBox.getCenter(rawCenter);

            const maxXZ = Math.max(rawSize.x, rawSize.z, 0.25);
            const invScale = 1 / maxXZ;
            const normShift = new THREE.Matrix4().makeTranslation(
              -rawCenter.x,
              -rawBox.min.y,
              -rawCenter.z,
            );
            const normScale = new THREE.Matrix4().makeScale(invScale, invScale, invScale);
            const normMatrix = new THREE.Matrix4().multiplyMatrices(normScale, normShift);

            const protos: GlbSubMeshProto[] = [];
            root.traverse((obj) => {
              const mesh = obj as {
                isMesh?: boolean;
                geometry?: { clone(): { applyMatrix4(m: unknown): unknown } };
                material?: unknown;
                matrixWorld?: unknown;
              };
              if (!mesh.isMesh || !mesh.geometry || !mesh.material) return;
              const geom = mesh.geometry.clone() as {
                applyMatrix4(m: InstanceType<typeof THREE.Matrix4>): void;
                computeVertexNormals(): void;
              };
              const combined = new THREE.Matrix4().multiplyMatrices(
                normMatrix,
                mesh.matrixWorld as InstanceType<typeof THREE.Matrix4>,
              );
              geom.applyMatrix4(combined);
              protos.push({
                id: asset.id,
                kind: asset.kind,
                geometry: geom,
                material: mesh.material,
              });
            });
            if (protos.length > 0) {
              this.glbPrototypes.set(asset.id, protos);
            }

            // Bake razor-sharp 256px straight-down orthographic impostor for `pixel_2d`
            if (renderer) {
              const bakeClone = root.clone(true);
              bakeClone.position.set(-rawCenter.x, -rawCenter.y, -rawCenter.z);
              scene.add(bakeClone);

              const halfSpan = Math.max(rawSize.x, rawSize.z, 0.5) * (asset.kind === 'terrain' ? 0.5 : 0.58);
              camTop.left = -halfSpan;
              camTop.right = halfSpan;
              camTop.top = halfSpan;
              camTop.bottom = -halfSpan;
              camTop.updateProjectionMatrix();

              renderer.clear();
              renderer.render(scene, camTop);

              const topSprite = document.createElement('canvas');
              topSprite.width = size;
              topSprite.height = size;
              const topCtx = topSprite.getContext('2d');
              if (topCtx) {
                topCtx.imageSmoothingEnabled = false;
                topCtx.drawImage(renderer.domElement, 0, 0, size, size);
                this.topDownSprites.set(asset.id, topSprite);
                bakedCount += 1;
              }
              scene.remove(bakeClone);
            } else if (protos.length > 0) {
              bakedCount += 1;
            }
          } catch {
            // Keep procedural fallback sprite for this asset
          }
        }
      }

      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }

      if (bakedCount > 0) {
        this.glbLoaded = true;
        this.version += 1;
        this.invalidateBakedLayers();
      }
    } catch {
      // Keep fallback sprites if loading fails
    }
  }

  private getSprite(id: string): HTMLCanvasElement | null {
    const existing = this.topDownSprites.get(id);
    if (existing) return existing;
    if (typeof document === 'undefined') return null;
    const fb = drawProceduralSpriteFallback(id, ENVIRONMENT_CONFIG.impostorSizePx);
    this.topDownSprites.set(id, fb);
    return fb;
  }

  /**
   * Renders the crisp blocky/pixelated lightweight tactical style for `normal_canvas`
   * (zero blurry circles!).
   */
  private drawNormalCanvasLayer(
    ctx: CanvasRenderingContext2D,
    seed: number,
    minX: number,
    minY: number,
    width: number,
    height: number,
    landPolys: Point[][],
    landProps: PlacedEnvProp[],
  ) {
    ctx.imageSmoothingEnabled = false;
    const gCfg = ENVIRONMENT_CONFIG.groundGeneration;
    const landTile = gCfg.normalTilePx;

    // 1. Deep ocean tiled from the user's baked `water_terrain_deep_ocean.glb` terrain tile
    this.drawDeepOceanBackdrop(
      ctx,
      minX,
      minY,
      width,
      height,
      ENVIRONMENT_CONFIG.sectorDrop.waterTilePx,
    );

    // 2. Crisp shallow teal coastal rim
    if (landPolys.length > 0) {
      ctx.save();
      ctx.lineJoin = 'miter';
      for (const poly of landPolys) {
        tracePoly(ctx, poly);
        ctx.strokeStyle = '#1b5a78';
        ctx.lineWidth = 34;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Clipped seeded biome tiles + exact obstacle footprint blocks matching solid collision 1:1
    if (landPolys.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const poly of landPolys) {
        ctx.moveTo(poly[0].x, poly[0].y);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
        ctx.closePath();
      }
      ctx.clip();

      const grid = buildGroundBiomeGrid(seed, minX, minY, width, height, landTile);
      for (const cell of grid) {
        const pair = gCfg.normalPalette[cell.tileId];
        ctx.fillStyle = pair[cell.variant];
        ctx.fillRect(cell.x, cell.y, cell.size + 0.5, cell.size + 0.5);
      }

      // Draw crisp blocky mountains, rocks, and tree footprints at EXACT ObstaclePlacer positions
      const sorted = [...landProps].sort((a, b) => a.tier - b.tier || a.y - b.y);
      for (const p of sorted) {
        const r = Math.max(4, p.collisionRadius > 0 ? p.collisionRadius : p.drawSize * 0.3);
        if (p.category === 'mountain') {
          const block = Math.round(r * 2.1);
          const bx = Math.round(p.x - block * 0.5);
          const by = Math.round(p.y - block * 0.5);
          ctx.fillStyle = '#53606d';
          ctx.fillRect(bx, by, block, block);
          ctx.fillStyle = '#85929f';
          ctx.fillRect(bx + 4, by + 4, block - 8, block - 8);
          ctx.fillStyle = '#e5e7eb';
          ctx.fillRect(bx + Math.floor(block * 0.28), by + Math.floor(block * 0.28), Math.floor(block * 0.44), Math.floor(block * 0.44));
        } else if (p.category === 'rock') {
          const block = Math.round(r * 1.9);
          const bx = Math.round(p.x - block * 0.5);
          const by = Math.round(p.y - block * 0.5);
          ctx.fillStyle = '#5c6670';
          ctx.fillRect(bx, by, block, block);
          ctx.fillStyle = '#8e9aa6';
          ctx.fillRect(bx + 2, by + 2, block - 4, block - 4);
        } else if (p.category === 'tree') {
          const canopy = Math.round(r * 2.6);
          const bx = Math.round(p.x - canopy * 0.5);
          const by = Math.round(p.y - canopy * 0.5);
          ctx.fillStyle = p.id === 'forest_pine_tree' ? '#133e24' : '#1b4f26';
          ctx.fillRect(bx, by, canopy, canopy);
          ctx.fillStyle = p.id === 'forest_pine_tree' ? '#1e5b34' : '#2d7536';
          ctx.fillRect(bx + 3, by + 3, canopy - 6, canopy - 6);
        } else if (p.category === 'decor') {
          ctx.fillStyle = p.id === 'forest_mossy_stump' ? '#5e4630' : '#2b6b3a';
          ctx.fillRect(Math.round(p.x - 3), Math.round(p.y - 3), 6, 6);
        }
      }

      ctx.restore();

      // Sharp crisp white island outlines
      ctx.save();
      for (const poly of landPolys) {
        tracePoly(ctx, poly);
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.88)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /**
   * Tiles the baked `water_terrain_deep_ocean.glb` terrain sprite cleanly across any world-space
   * rectangle so deep water never falls back to flat solid colors when the asset is available.
   */
  public drawDeepOceanBackdrop(
    ctx: CanvasRenderingContext2D,
    minX: number,
    minY: number,
    width: number,
    height: number,
    tilePx: number = ENVIRONMENT_CONFIG.sectorDrop.waterTilePx,
  ) {
    this.ensureLoaded();
    const deepSprite = this.getSprite('water_terrain_deep_ocean');
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (deepSprite && tilePx > 0) {
      const startX = Math.floor(minX / tilePx) * tilePx;
      const startY = Math.floor(minY / tilePx) * tilePx;
      const endX = minX + width;
      const endY = minY + height;
      for (let y = startY; y < endY; y += tilePx) {
        for (let x = startX; x < endX; x += tilePx) {
          ctx.drawImage(deepSprite, Math.floor(x), Math.floor(y), tilePx + 1, tilePx + 1);
        }
      }
    } else {
      ctx.fillStyle = '#0f4c75';
      ctx.fillRect(minX, minY, width, height);
    }
    ctx.restore();
  }

  private stampRawOceanBase(
    ctx: CanvasRenderingContext2D,
    minX: number,
    minY: number,
    width: number,
    height: number,
    tilePx: number,
    landPolys: Point[][],
    shallowBandPx: number,
  ) {
    const shallowSprite = this.getSprite('water_terrain_shallow_water');

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    this.drawDeepOceanBackdrop(ctx, minX, minY, width, height, tilePx);

    if (landPolys.length > 0) {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (const poly of landPolys) {
        tracePoly(ctx, poly);
        ctx.strokeStyle = 'rgba(38, 166, 198, 0.65)';
        ctx.lineWidth = shallowBandPx * 2.0;
        ctx.stroke();
      }
      for (const poly of landPolys) {
        tracePoly(ctx, poly);
        ctx.strokeStyle = 'rgba(66, 198, 224, 0.55)';
        ctx.lineWidth = shallowBandPx * 1.05;
        ctx.stroke();
      }
      if (shallowSprite) {
        ctx.globalAlpha = 0.45;
        for (const poly of landPolys) {
          const step = Math.max(2, Math.floor(poly.length / 26));
          for (let i = 0; i < poly.length; i += step) {
            const p = poly[i];
            ctx.drawImage(
              shallowSprite,
              Math.floor(p.x - shallowBandPx * 0.65),
              Math.floor(p.y - shallowBandPx * 0.65),
              Math.ceil(shallowBandPx * 1.3),
              Math.ceil(shallowBandPx * 1.3),
            );
          }
        }
        ctx.globalAlpha = 1;
      }
      for (const poly of landPolys) {
        tracePoly(ctx, poly);
        ctx.strokeStyle = 'rgba(232, 250, 255, 0.72)';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private stampRawForestTerrain(
    ctx: CanvasRenderingContext2D,
    seed: number,
    minX: number,
    minY: number,
    width: number,
    height: number,
    tilePx: number,
  ) {
    const grid = buildGroundBiomeGrid(seed, minX, minY, width, height, tilePx);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const cell of grid) {
      const img = this.getSprite(cell.tileId);
      if (img) ctx.drawImage(img, Math.floor(cell.x), Math.floor(cell.y), cell.size + 1, cell.size + 1);
    }
    // ZERO dark overlay / ZERO tint / ZERO color grading!
    ctx.restore();
  }

  private drawPropsCrisp(ctx: CanvasRenderingContext2D, props: PlacedEnvProp[]) {
    props.sort((a, b) => a.tier - b.tier || a.y - b.y);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const p of props) {
      const sprite = this.getSprite(p.id);
      if (!sprite) continue;
      if (p.shadowAlpha > 0 && !p.isFlat) {
        ctx.fillStyle = `rgba(0, 0, 0, ${p.shadowAlpha * 0.55})`;
        ctx.beginPath();
        ctx.ellipse(p.x + p.drawSize * 0.08, p.y + p.drawSize * 0.1, p.drawSize * 0.36, p.drawSize * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.drawImage(sprite, -p.drawSize * 0.5, -p.drawSize * 0.5, p.drawSize, p.drawSize);
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * Returns a single razor-sharp **2x resolution** (`2048×2048`) pre-baked canvas for a SECTOR DROP chunk
   * in `pixel_2d` (unmodified raw voxel colors) or `normal_canvas` (crisp blocky tactical terrain).
   */
  public getOrBakeSectorChunkCanvas(
    seed: number,
    chunk: ChunkData,
    clearZones: ClearZoneCircle[],
    mode: GraphicsModeId = 'pixel_2d',
  ): BakedLayerResult | null {
    if (typeof document === 'undefined' || mode === 'voxel_3d') return null;
    this.ensureLoaded();

    const key = `sd-${seed}-${chunk.chunkIndex}-${mode}`;
    const cached = this.bakedChunkCache.get(key);
    if (cached && cached.version === this.version) return cached.result;

    const { bounds } = chunk;
    const size = ENVIRONMENT_CONFIG.chunkBakeResolutionPx; // 2048px (2x!)
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;

    const scaleX = size / Math.max(1, bounds.width);
    const scaleY = size / Math.max(1, bounds.height);
    const chunkSeed = (seed ^ ((chunk.chunkIndex + 1) * 7919)) >>> 0;
    const landPolys = chunk.landmasses.map((lm) => lm.outline).filter((o) => o.length >= 3);
    const deterministicZones = clearZones.length > 0 ? clearZones : buildChunkExclusionZones(chunk);
    const placements = placeRegionProps(
      chunkSeed,
      bounds,
      chunk.landmasses,
      deterministicZones,
      'sectorDrop',
    );
    const waterProps = placements.filter((p) => p.isWater);
    const landProps = placements.filter((p) => !p.isWater);

    ctx.save();
    ctx.scale(scaleX, scaleY);
    ctx.translate(-bounds.minX, -bounds.minY);

    if (mode === 'normal_canvas') {
      this.drawNormalCanvasLayer(
        ctx,
        seed,
        bounds.minX,
        bounds.minY,
        bounds.width,
        bounds.height,
        landPolys,
        landProps,
      );
    } else {
      const cfg = ENVIRONMENT_CONFIG.sectorDrop;
      this.stampRawOceanBase(ctx, bounds.minX, bounds.minY, bounds.width, bounds.height, cfg.waterTilePx, landPolys, cfg.shallowBandPx);
      this.drawPropsCrisp(ctx, waterProps);

      if (landPolys.length > 0) {
        ctx.save();
        ctx.beginPath();
        for (const poly of landPolys) {
          ctx.moveTo(poly[0].x, poly[0].y);
          for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
          ctx.closePath();
        }
        ctx.clip();
        this.stampRawForestTerrain(ctx, seed, bounds.minX, bounds.minY, bounds.width, bounds.height, cfg.baseTerrainTilePx);
        this.drawPropsCrisp(ctx, landProps);
        ctx.restore();
      }
    }

    ctx.restore();
    const result: BakedLayerResult = {
      canvas,
      isoOriginX: 0,
      isoOriginY: 0,
      isoWidth: bounds.width,
      isoHeight: bounds.height,
      isIsometric: false,
    };
    this.bakedChunkCache.set(key, { version: this.version, result });
    return result;
  }

  /**
   * Returns a single razor-sharp **2x resolution** (`2800×1800`) pre-baked canvas for HELL COMMAND
   * in `pixel_2d` (unmodified raw voxel colors) or `normal_canvas` (crisp blocky tactical terrain).
   */
  public getOrBakeLandmassCanvas(
    seed: number,
    width: number,
    height: number,
    landmass: Point[],
    clearZones: ClearZoneCircle[],
    mode: GraphicsModeId = 'pixel_2d',
  ): BakedLayerResult | null {
    if (typeof document === 'undefined' || mode === 'voxel_3d') return null;
    this.ensureLoaded();

    const key = `hc-${seed}-${width}x${height}-${mode}`;
    const cached = this.bakedLandmassCache.get(key);
    if (cached && cached.version === this.version) return cached.result;

    const bakeScale = ENVIRONMENT_CONFIG.bakeScale; // 2x
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * bakeScale);
    canvas.height = Math.round(height * bakeScale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;

    const landPolys = landmass.length >= 3 ? [landmass] : [];
    const placements = placeRegionProps(
      seed,
      { minX: 0, minY: 0, maxX: width, maxY: height, width, height },
      [{ outline: landmass, bounds: { minX: 0, minY: 0, maxX: width, maxY: height, width, height } }],
      clearZones,
      'hellCommand',
    );
    const waterProps = placements.filter((p) => p.isWater);
    const landProps = placements.filter((p) => !p.isWater);

    ctx.save();
    ctx.scale(bakeScale, bakeScale);

    if (mode === 'normal_canvas') {
      this.drawNormalCanvasLayer(ctx, seed, 0, 0, width, height, landPolys, landProps);
    } else {
      const cfg = ENVIRONMENT_CONFIG.hellCommand;
      this.stampRawOceanBase(ctx, 0, 0, width, height, cfg.waterTilePx, landPolys, cfg.shallowBandPx);
      this.drawPropsCrisp(ctx, waterProps);

      ctx.save();
      tracePoly(ctx, landmass);
      ctx.clip();
      this.stampRawForestTerrain(ctx, seed, 0, 0, width, height, cfg.baseTerrainTilePx);
      this.drawPropsCrisp(ctx, landProps);
      ctx.restore();
    }

    ctx.restore();
    const result: BakedLayerResult = {
      canvas,
      isoOriginX: 0,
      isoOriginY: 0,
      isoWidth: width,
      isoHeight: height,
      isIsometric: false,
    };
    this.bakedLandmassCache.set(key, { version: this.version, result });
    return result;
  }
}

export const environmentBaker = new EnvironmentBakerService();
