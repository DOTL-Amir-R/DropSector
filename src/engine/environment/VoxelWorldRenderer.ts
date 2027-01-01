import * as THREE from 'three';
import { ENVIRONMENT_CONFIG } from '@/src/config/environmentConfig';
import { pointInPolygon } from '@/src/engine/geometry';
import { clampIsoPitch } from '@/src/engine/isometric';
import type { Point } from '@/src/engine/types';
import { environmentBaker, type GlbSubMeshProto } from './EnvironmentBaker';
import { sampleGroundTileId, type GroundTileId } from './GroundGenerator';
import {
  placeRegionProps,
  type ClearZoneCircle,
  type PlacedEnvProp,
} from './ObstaclePlacer';

export interface VoxelWorldSceneSpec {
  key: string;
  seed: number;
  width: number;
  height: number;
  landmasses: Array<{
    outline: Point[];
    bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
  }>;
  clearZones: ClearZoneCircle[];
  placements?: PlacedEnvProp[];
  kind: 'sectorDrop' | 'hellCommand';
}

export interface VoxelCameraSync {
  x: number;
  y: number;
  zoom: number;
  yawDeg: number;
  pitchDeg: number;
  viewW: number;
  viewH: number;
}

export interface VoxelTerrainTilePlacement {
  x: number;
  y: number;
  tileId: GroundTileId;
  rotY: number;
}

const ORTHO_ROTATABLE_TILES = new Set<GroundTileId>([
  'forest_terrain_grass',
  'forest_terrain_moss_floor',
  'forest_terrain_rocky_ground',
]);

function hashCellRotation(col: number, row: number, seed: number): number {
  let h = (Math.imul(col, 374761393) + Math.imul(row, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177) | 0;
  return ((h >>> 16) & 3) * (Math.PI * 0.5);
}

/**
 * Generates deterministic, island-clipped grid placements across all 6 Forest Terrain
 * biome types using `GroundGenerator.sampleGroundTileId`.
 */
export function buildVoxelTerrainTilePlacements(
  spec: Pick<VoxelWorldSceneSpec, 'seed' | 'landmasses'>,
  tileSize: number = ENVIRONMENT_CONFIG.groundGeneration.voxelTilePx,
): VoxelTerrainTilePlacement[] {
  const safeTileSize = Math.max(16, tileSize);
  const cornerInset = safeTileSize * 0.42;
  const visitedCells = new Set<string>();
  const placements: VoxelTerrainTilePlacement[] = [];

  for (const lm of spec.landmasses) {
    if (lm.outline.length < 3) continue;
    const minCol = Math.floor(lm.bounds.minX / safeTileSize);
    const maxCol = Math.ceil(lm.bounds.maxX / safeTileSize);
    const minRow = Math.floor(lm.bounds.minY / safeTileSize);
    const maxRow = Math.ceil(lm.bounds.maxY / safeTileSize);

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const cellKey = `${col},${row}`;
        if (visitedCells.has(cellKey)) continue;

        const cx = (col + 0.5) * safeTileSize;
        const cy = (row + 0.5) * safeTileSize;

        if (!pointInPolygon({ x: cx, y: cy }, lm.outline)) continue;
        // Require all 4 inset corners inside the island outline so square voxel tiles
        // never overhang curved coastlines onto shallow water shelves.
        if (
          !pointInPolygon({ x: cx - cornerInset, y: cy - cornerInset }, lm.outline) ||
          !pointInPolygon({ x: cx + cornerInset, y: cy - cornerInset }, lm.outline) ||
          !pointInPolygon({ x: cx + cornerInset, y: cy + cornerInset }, lm.outline) ||
          !pointInPolygon({ x: cx - cornerInset, y: cy + cornerInset }, lm.outline)
        ) {
          continue;
        }

        visitedCells.add(cellKey);
        const tileId = sampleGroundTileId(spec.seed, cx, cy);
        const rotY = ORTHO_ROTATABLE_TILES.has(tileId)
          ? hashCellRotation(col, row, spec.seed)
          : 0;
        placements.push({ x: cx, y: cy, tileId, rotY });
      }
    }
  }

  return placements;
}

function detectSoftwareWebGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildExtrudedLandShape(outline: Point[]): THREE.Shape | null {
  if (outline.length < 3) return null;
  const shape = new THREE.Shape();
  // Map game world (wx, wy) -> Shape (wx, -wy) so rotating X by -90° yields World (wx, y, wy)
  shape.moveTo(outline[0].x, -outline[0].y);
  for (let i = 1; i < outline.length; i++) {
    shape.lineTo(outline[i].x, -outline[i].y);
  }
  shape.closePath();
  return shape;
}

/**
 * Fallback procedural voxel geometry used only if a specific `.glb` fails to load.
 */
function buildFallbackBoxGeo(id: string): { geo: THREE.BufferGeometry; mat: THREE.Material } {
  if (id.includes('mountain') || id.includes('cliff')) {
    return {
      geo: new THREE.ConeGeometry(0.45, 0.85, 5),
      mat: new THREE.MeshStandardMaterial({ color: '#7b8794', roughness: 0.9, flatShading: true }),
    };
  }
  if (id.includes('tree')) {
    return {
      geo: new THREE.ConeGeometry(0.36, 0.95, 6),
      mat: new THREE.MeshStandardMaterial({
        color: id.includes('pine') ? '#266b3a' : '#3d8f3c',
        roughness: 0.85,
        flatShading: true,
      }),
    };
  }
  return {
    geo: new THREE.BoxGeometry(0.55, 0.35, 0.55),
    mat: new THREE.MeshStandardMaterial({
      color: id.startsWith('water_') ? '#2a9ab8' : '#6c7782',
      roughness: 0.85,
      flatShading: true,
    }),
  };
}

/**
 * Converts glossy PBR water/stream materials into a matte MeshLambertMaterial so direct sun
 * never washes out the ocean or forest streams with mirror glare at default camera angles.
 */
function toMatteWaterMaterial(
  src: THREE.Material | THREE.Material[],
  geo: THREE.BufferGeometry,
): THREE.Material | THREE.Material[] {
  const hasVertexColors = Boolean(geo.attributes?.color);
  const convertOne = (m: THREE.Material): THREE.Material => {
    const std = m as THREE.MeshStandardMaterial;
    const mat = new THREE.MeshLambertMaterial({
      color: std.color ? std.color.clone() : new THREE.Color('#ffffff'),
      map: std.map ?? null,
      vertexColors: hasVertexColors || Boolean(std.vertexColors),
      transparent: Boolean(std.transparent),
      opacity: typeof std.opacity === 'number' ? std.opacity : 1,
      side: std.side,
    });
    if (std.emissive) {
      mat.emissive.copy(std.emissive);
      mat.emissiveIntensity = typeof std.emissiveIntensity === 'number' ? std.emissiveIntensity : 0.2;
    }
    return mat;
  };
  return Array.isArray(src) ? src.map(convertOne) : convertOne(src);
}

function isGlossyWaterMaterial(src: THREE.Material | THREE.Material[]): boolean {
  const list = Array.isArray(src) ? src : [src];
  return list.some((m) => {
    const std = m as Partial<THREE.MeshStandardMaterial>;
    return Boolean(std.transparent) || (typeof std.roughness === 'number' && std.roughness < 0.4);
  });
}

function computePrototypesUnionBox(protos: GlbSubMeshProto[]): THREE.Box3 {
  const unionBox = new THREE.Box3();
  const geoBox = new THREE.Box3();
  for (const proto of protos) {
    const geo = proto.geometry as THREE.BufferGeometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (geo.boundingBox) {
      geoBox.copy(geo.boundingBox);
      unionBox.union(geoBox);
    }
  }
  return unionBox;
}

/**
 * Real-Time Synchronized Three.js WebGL `InstancedMesh` Renderer for `voxel_3d` (2.5D Isometric).
 * - Renders directly onto an underlying WebGL `<canvas>` matched PIXEL-FOR-PIXEL with the 2D HUD canvas.
 * - Uses `THREE.InstancedMesh` (1 draw call per GLB sub-mesh type across all 6 Forest Terrain tiles
 *   and all Forest/Water props) for razor-sharp infinite zoom at 60fps.
 * - Top surface of every terrain tile sits flush at **Y = 0**, matching 2D tactical overlays & mouse
 *   picking at ANY yaw/pitch while the extruded cliff slab sits cleanly underneath (`Y <= -0.35`).
 */
export class VoxelWorldRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 10000);
  private worldGroup = new THREE.Group();
  private builtKey: string | null = null;
  private builtVersion = -1;
  private isSoftwareGl = false;
  private disposed = false;

  constructor() {
    this.scene.background = new THREE.Color('#0c3b5e');
    this.scene.add(this.worldGroup);

    const hemi = new THREE.HemisphereLight('#ffffff', '#94b39f', 1.35);
    const sun = new THREE.DirectionalLight('#fff8eb', 1.55);
    sun.position.set(1200, 1900, 900);
    const rim = new THREE.DirectionalLight('#8dd5ff', 0.55);
    rim.position.set(-1000, 900, -1000);
    this.scene.add(hemi, sun, rim);
  }

  public attachCanvas(canvas: HTMLCanvasElement) {
    if (this.canvas === canvas && this.renderer) return;
    this.detachCanvas();
    this.canvas = canvas;
    this.isSoftwareGl = detectSoftwareWebGl();

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: !this.isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      this.renderer = renderer;
    } catch {
      this.renderer = null;
    }
  }

  public detachCanvas() {
    this.clearWorldGroup();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.canvas = null;
    this.builtKey = null;
  }

  public dispose() {
    this.disposed = true;
    this.detachCanvas();
  }

  private clearWorldGroup() {
    while (this.worldGroup.children.length > 0) {
      const child = this.worldGroup.children[0];
      this.worldGroup.remove(child);
      child.traverse((obj) => {
        const m = obj as { geometry?: { dispose(): void }; material?: unknown };
        const data = obj.userData as { shared?: boolean; sharedGeo?: boolean; sharedMat?: boolean };
        // Do NOT dispose shared geometries/materials from environmentBaker cache
        if (m.geometry && !data.shared && !data.sharedGeo) {
          m.geometry.dispose();
        }
        if (m.material && !data.shared && !data.sharedMat) {
          if (Array.isArray(m.material)) {
            for (const mat of m.material) (mat as { dispose?: () => void }).dispose?.();
          } else {
            (m.material as { dispose?: () => void }).dispose?.();
          }
        }
      });
    }
  }

  public ensureScene(spec: VoxelWorldSceneSpec) {
    const bakerVer = environmentBaker.getVersion();
    if (this.builtKey === spec.key && this.builtVersion === bakerVer) return;
    this.builtKey = spec.key;
    this.builtVersion = bakerVer;
    this.clearWorldGroup();

    const waterLevelY = -10;
    const shelfLevelY = -5;

    // 1. Instanced deep ocean `.glb` terrain tiles spanning well past map edges
    const waterTileSize = 180;
    const oceanPad = waterTileSize * 7;
    const waterProtos = environmentBaker.getGlbPrototypes('water_terrain_deep_ocean');
    let deepWaterBottomY = waterLevelY - 12;

    if (waterProtos && waterProtos.length > 0) {
      const waterBox = computePrototypesUnionBox(waterProtos);
      const safeMaxY = waterBox.max.y > 0.01 ? waterBox.max.y : 0.165;
      const scaleY = Math.max(40, waterTileSize * 0.36);
      const basePosY = waterLevelY - safeMaxY * scaleY;
      deepWaterBottomY = basePosY - 4;

      const startX = -oceanPad;
      const startZ = -oceanPad;
      const cols = Math.ceil((spec.width + oceanPad * 2) / waterTileSize);
      const rows = Math.ceil((spec.height + oceanPad * 2) / waterTileSize);
      const count = cols * rows;
      const dummy = new THREE.Object3D();
      for (const proto of waterProtos) {
        const geo = proto.geometry as THREE.BufferGeometry;
        const matteMat = toMatteWaterMaterial(
          proto.material as THREE.Material | THREE.Material[],
          geo,
        );
        const inst = new THREE.InstancedMesh(geo, matteMat, count);
        inst.userData = { sharedGeo: true, sharedMat: false };
        inst.frustumCulled = false;
        let idx = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            dummy.position.set(
              startX + (c + 0.5) * waterTileSize,
              basePosY,
              startZ + (r + 0.5) * waterTileSize,
            );
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(waterTileSize * 1.008, scaleY, waterTileSize * 1.008);
            dummy.updateMatrix();
            inst.setMatrixAt(idx++, dummy.matrix);
          }
        }
        inst.instanceMatrix.needsUpdate = true;
        this.worldGroup.add(inst);
      }
    }

    // 2. Abyssal safety plane placed strictly underneath the GLB tiles (never obscures them)
    const oceanGeo = new THREE.PlaneGeometry(spec.width + oceanPad * 2 + 800, spec.height + oceanPad * 2 + 800);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: '#0e456e',
      roughness: 0.72,
      metalness: 0.05,
    });
    const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
    oceanMesh.rotation.x = -Math.PI / 2;
    oceanMesh.position.set(spec.width * 0.5, deepWaterBottomY, spec.height * 0.5);
    this.worldGroup.add(oceanMesh);

    // 3. Extruded 3D voxel island cliff plateaus & coastal rim (top kept at Y = -0.35 <= -0.15
    //    so zero Z-fighting against the 6 instanced Forest Terrain GLB tiles flush at Y = 0!)
    const topMat = new THREE.MeshStandardMaterial({
      color: '#4e9643',
      roughness: 0.92,
      metalness: 0,
      flatShading: true,
    });
    const cliffMat = new THREE.MeshStandardMaterial({
      color: '#6e5b48',
      roughness: 0.94,
      metalness: 0,
      flatShading: true,
    });
    const shelfMat = new THREE.MeshStandardMaterial({
      color: '#2095b3',
      roughness: 0.68,
      metalness: 0.02,
      transparent: true,
      opacity: 0.88,
    });

    for (const lm of spec.landmasses) {
      const shape = buildExtrudedLandShape(lm.outline);
      if (!shape) continue;

      // Extruded island slab: top sits at Y = -0.35 (-11.95 + 11.6), cliff skirt plunges to Y = -12.55
      const slabGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 11,
        bevelEnabled: true,
        bevelThickness: 0.6,
        bevelSize: 0.6,
        bevelSegments: 1,
      });
      const slabMesh = new THREE.Mesh(slabGeo, [topMat, cliffMat]);
      slabMesh.rotation.x = -Math.PI / 2;
      slabMesh.position.y = -11.95;
      slabMesh.userData = { shared: false };
      this.worldGroup.add(slabMesh);

      // Shallow turquoise coastal shelf slightly wider around island center
      const cx = (lm.bounds.minX + lm.bounds.maxX) * 0.5;
      const cy = (lm.bounds.minY + lm.bounds.maxY) * 0.5;
      const expanded = lm.outline.map((p) => {
        const dx = p.x - cx;
        const dy = p.y - cy;
        const len = Math.hypot(dx, dy) || 1;
        return { x: p.x + (dx / len) * 28, y: p.y + (dy / len) * 28 };
      });
      const shelfShape = buildExtrudedLandShape(expanded);
      if (shelfShape) {
        const shelfGeo = new THREE.ExtrudeGeometry(shelfShape, { depth: 4, bevelEnabled: false });
        const shelfMesh = new THREE.Mesh(shelfGeo, shelfMat);
        shelfMesh.rotation.x = -Math.PI / 2;
        shelfMesh.position.y = shelfLevelY - 4;
        this.worldGroup.add(shelfMesh);
      }
    }

    // 4. All 6 Forest Terrain `.glb` tiles batched with 1 `THREE.InstancedMesh` per tile sub-mesh,
    //    Box3-normalized to share identical grid X/Z footprint and flush top surface at Y = 0
    const terrainTileSize = ENVIRONMENT_CONFIG.groundGeneration.voxelTilePx;
    const terrainPlacements = buildVoxelTerrainTilePlacements(spec, terrainTileSize);
    const terrainById = new Map<GroundTileId, VoxelTerrainTilePlacement[]>();
    for (const tile of terrainPlacements) {
      let arr = terrainById.get(tile.tileId);
      if (!arr) {
        arr = [];
        terrainById.set(tile.tileId, arr);
      }
      arr.push(tile);
    }

    const tileThickness = 7.5;
    const overlapSpan = terrainTileSize * 1.006;
    const matTranslateWorld = new THREE.Matrix4();
    const matRotateY = new THREE.Matrix4();
    const matScale = new THREE.Matrix4();
    const matCenterShift = new THREE.Matrix4();
    const finalTileMatrix = new THREE.Matrix4();
    const tileSizeVec = new THREE.Vector3();
    const tileCenterVec = new THREE.Vector3();

    for (const [tileId, list] of terrainById) {
      const protos = environmentBaker.getGlbPrototypes(tileId);
      if (!protos || protos.length === 0) continue;

      const unionBox = computePrototypesUnionBox(protos);
      unionBox.getSize(tileSizeVec);
      unionBox.getCenter(tileCenterVec);

      const sx = overlapSpan / Math.max(0.05, tileSizeVec.x);
      const sy = tileThickness / Math.max(0.02, tileSizeVec.y);
      const sz = overlapSpan / Math.max(0.05, tileSizeVec.z);
      const topAnchorY = -unionBox.max.y * sy;

      matCenterShift.makeTranslation(-tileCenterVec.x, 0, -tileCenterVec.z);
      matScale.makeScale(sx, sy, sz);
      // Pre-multiply S * T_center so center X/Z shifts accurately before scaling
      const localNormMatrix = new THREE.Matrix4().multiplyMatrices(matScale, matCenterShift);

      const instanceMatrices: THREE.Matrix4[] = new Array(list.length);
      for (let i = 0; i < list.length; i++) {
        const tile = list[i];
        matTranslateWorld.makeTranslation(tile.x, topAnchorY, tile.y);
        matRotateY.makeRotationY(tile.rotY);
        finalTileMatrix
          .multiplyMatrices(matTranslateWorld, matRotateY)
          .multiply(localNormMatrix);
        instanceMatrices[i] = finalTileMatrix.clone();
      }

      for (const proto of protos) {
        const geo = proto.geometry as THREE.BufferGeometry;
        const srcMat = proto.material as THREE.Material | THREE.Material[];
        const useMatteWater = isGlossyWaterMaterial(srcMat);
        const mat = useMatteWater ? toMatteWaterMaterial(srcMat, geo) : srcMat;

        const inst = new THREE.InstancedMesh(geo, mat, list.length);
        inst.userData = { sharedGeo: true, sharedMat: !useMatteWater };
        inst.frustumCulled = false;
        for (let i = 0; i < list.length; i++) {
          inst.setMatrixAt(i, instanceMatrices[i]);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.worldGroup.add(inst);
      }
    }

    // 5. All Forest & Water Props batched with `THREE.InstancedMesh` (1 draw call per sub-mesh!)
    //    Land props sit cleanly at yBase = 0 atop the flush terrain tiles.
    const placements =
      spec.placements ??
      placeRegionProps(
        spec.seed,
        { minX: 0, minY: 0, maxX: spec.width, maxY: spec.height, width: spec.width, height: spec.height },
        spec.landmasses,
        spec.clearZones,
        spec.kind,
      );

    const byId = new Map<string, PlacedEnvProp[]>();
    for (const p of placements) {
      let arr = byId.get(p.id);
      if (!arr) {
        arr = [];
        byId.set(p.id, arr);
      }
      arr.push(p);
    }

    const dummy = new THREE.Object3D();
    for (const [id, list] of byId) {
      const protos = environmentBaker.getGlbPrototypes(id);
      if (protos && protos.length > 0) {
        for (const proto of protos) {
          const inst = new THREE.InstancedMesh(
            proto.geometry as THREE.BufferGeometry,
            proto.material as THREE.Material | THREE.Material[],
            list.length,
          );
          inst.userData = { shared: true };
          inst.frustumCulled = false;
          for (let i = 0; i < list.length; i++) {
            const p = list[i];
            const yBase = p.isWater ? waterLevelY + 0.5 : 0;
            const s = p.drawSize * (id.includes('mountain') || id.includes('cliff') ? 1.15 : 1.0);
            dummy.position.set(p.x, yBase, p.y);
            dummy.rotation.set(0, p.rot, 0);
            dummy.scale.set(s, s, s);
            dummy.updateMatrix();
            inst.setMatrixAt(i, dummy.matrix);
          }
          inst.instanceMatrix.needsUpdate = true;
          this.worldGroup.add(inst);
        }
      } else {
        const fb = buildFallbackBoxGeo(id);
        const inst = new THREE.InstancedMesh(fb.geo, fb.mat, list.length);
        inst.frustumCulled = false;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          const yBase = p.isWater ? waterLevelY + 2 : 0;
          dummy.position.set(p.x, yBase, p.y);
          dummy.rotation.set(0, p.rot, 0);
          dummy.scale.set(p.drawSize, p.drawSize, p.drawSize);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.worldGroup.add(inst);
      }
    }
  }

  public render(cam: VoxelCameraSync) {
    if (this.disposed || !this.renderer || !this.canvas) return;
    const { viewW, viewH, x, y, zoom, yawDeg, pitchDeg } = cam;
    if (viewW <= 0 || viewH <= 0 || zoom <= 0) return;

    const dpr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(viewW, viewH, false);

    // Exact orthographic frustum matching CameraController + applyIsoGroundTransform!
    const halfW = viewW / (2 * zoom);
    const halfH = viewH / (2 * zoom);
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.near = -5000;
    this.camera.far = 10000;
    this.camera.updateProjectionMatrix();

    const yawRad = (yawDeg * Math.PI) / 180;
    const pitchRad = (clampIsoPitch(pitchDeg) * Math.PI) / 180;
    const dist = 2400;
    const cosP = Math.cos(pitchRad);
    const sinP = Math.sin(pitchRad);
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);

    this.camera.position.set(
      x + sinY * cosP * dist,
      sinP * dist,
      y + cosY * cosP * dist,
    );
    this.camera.lookAt(x, 0, y);

    this.renderer.render(this.scene, this.camera);
  }
}
