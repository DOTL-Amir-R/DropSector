import { normalVectorRenderer } from './NormalVectorRenderer';
import type {
  DrawAircraftContext,
  DrawAirportContext,
  DrawBuildingContext,
  IEntityRenderer,
} from './types';

/**
 * Placeholder stub for the upcoming 3D Voxel graphics mode.
 * Registered with `available: false` in GRAPHICS_MODES so future voxel pipelines
 * plug in here without touching GameEngine or TacticalRenderer.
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
