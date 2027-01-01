import { normalVectorRenderer } from './NormalVectorRenderer';
import type {
  DrawAircraftContext,
  DrawAirportContext,
  DrawBuildingContext,
  IEntityRenderer,
} from './types';

/**
 * 2.5D Isometric Voxel (`voxel_3d`) Entity Overlay Renderer.
 * Paired with `VoxelWorldRenderer` (Three.js InstancedMesh 3D terrain & props)
 * while drawing crisp vector tactical units, buildings, and airports aligned
 * onto the isometric ground plane.
 */
export class VoxelEntityRenderer implements IEntityRenderer {
  readonly id = 'voxel_3d' as const;

  drawAircraft(params: DrawAircraftContext): void {
    normalVectorRenderer.drawAircraft(params);
  }

  drawBuilding(params: DrawBuildingContext): void {
    normalVectorRenderer.drawBuilding(params);
  }

  drawAirport(params: DrawAirportContext): void {
    normalVectorRenderer.drawAirport(params);
  }
}

export const voxelEntityRenderer = new VoxelEntityRenderer();
