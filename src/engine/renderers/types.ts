import type { GraphicsModeId } from '@/src/config/graphicsConfig';
import type { IThemeConfig } from '@/src/config/theme';
import type {
  AirportInstance,
  AirUnit,
  BuildingInstance,
  FactionState,
  SubSectorRuntimeState,
} from '../types';

export interface DrawAircraftContext {
  ctx: CanvasRenderingContext2D;
  jet: AirUnit;
  theme: IThemeConfig;
  timeSec: number;
  zoom: number;
}

export interface DrawBuildingContext {
  ctx: CanvasRenderingContext2D;
  building: BuildingInstance;
  sub: SubSectorRuntimeState;
  factionMap: Map<string, FactionState>;
  theme: IThemeConfig;
  timeSec: number;
  zoom: number;
}

export interface DrawAirportContext {
  ctx: CanvasRenderingContext2D;
  airport: AirportInstance;
  ownerColorHex: string;
  theme: IThemeConfig;
  timeSec: number;
  zoom: number;
}

export interface IEntityRenderer {
  readonly id: GraphicsModeId;
  drawAircraft(params: DrawAircraftContext): void;
  drawBuilding(params: DrawBuildingContext): void;
  drawAirport(params: DrawAirportContext): void;
}
