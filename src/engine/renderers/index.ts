import {
  resolveAvailableGraphicsMode,
  type GraphicsModeId,
} from '@/src/config/graphicsConfig';
import { normalVectorRenderer } from './NormalVectorRenderer';
import { pixelSpriteRenderer } from './PixelSpriteRenderer';
import { voxelEntityRenderer } from './VoxelEntityRenderer';
import type { IEntityRenderer } from './types';

export const ENTITY_RENDERERS: Record<GraphicsModeId, IEntityRenderer> = {
  normal_canvas: normalVectorRenderer,
  pixel_2d: pixelSpriteRenderer,
  voxel_3d: voxelEntityRenderer,
};

export function resolveEntityRenderer(modeId: GraphicsModeId): IEntityRenderer {
  const safeId = resolveAvailableGraphicsMode(modeId);
  return ENTITY_RENDERERS[safeId] ?? ENTITY_RENDERERS.pixel_2d;
}

export type {
  DrawAircraftContext,
  DrawAirportContext,
  DrawBuildingContext,
  IEntityRenderer,
} from './types';
