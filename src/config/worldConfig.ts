export type ChunkArchetype = 'continent' | 'archipelago' | 'mixed';

export interface ChunkArchetypeWeights {
  continentWeight: number;
  archipelagoWeight: number;
  mixedClusterWeight: number;
}

export interface WorldPresetConfig {
  id: string;
  name: string;
  description: string;
  weights: ChunkArchetypeWeights;
  landmassScaleRange: [number, number];
  islandCountRange: [number, number];
  subSectorCountRange: [number, number];
  borderLineCountRange: [number, number];
}

export interface WorldConfig {
  /** Exact size of one chunk in world units (includes surrounding open water) */
  chunkSize: number;
  /** Number of chunks horizontally */
  gridCols: number;
  /** Number of chunks vertically */
  gridRows: number;
  /** Total playable level width (gridCols * chunkSize = 2048) */
  worldWidth: number;
  /** Total playable level height (gridRows * chunkSize = 2048) */
  worldHeight: number;
  /** Safe ocean padding inside each 1024x1024 chunk edge so landmasses never clip chunk seams */
  chunkPaddingPx: number;
  /** Weighted archetype roll probabilities used for each chunk */
  defaultWeights: ChunkArchetypeWeights;
  /** Weighted roll range for how much of a chunk holds land vs open water */
  landmassScaleRange: [number, number];
  /** Weighted roll range for distinct islands in Archipelago / Mixed chunks */
  islandCountRange: [number, number];
  /** Weighted roll range for irregular Voronoi polygon sub-sectors per large landmass */
  subSectorCountRange: [number, number];
  /** Weighted roll range for draggable border lines per sub-sector polygon */
  borderLineCountRange: [number, number];
  /** Camera limits and pan feel for navigating the 2048x2048 level */
  camera: {
    minZoomFloor: number;
    maxZoom: number;
    wheelZoomStep: number;
    buttonZoomStep: number;
    panSpeedPxPerSec: number;
    overviewPadding: number;
    subSectorFocusPadding: number;
    chunkFocusPadding: number;
    smoothingRate: number;
  };
  /** Number of Lloyd relaxation passes applied to Voronoi seeds for chunky organic regions */
  voronoiRelaxationPasses: number;
  /** Organic coastline harmonic detail */
  coastline: {
    samplesPerLandmass: number;
    harmonicCount: number;
    ampMin: number;
    ampMax: number;
  };
  /** Smooth organic wave perturbation for internal shared sub-sector borders */
  wavyBorders: {
    segmentTargetPx: number;
    minSubdivisions: number;
    maxSubdivisions: number;
    ampMinRatio: number;
    ampMaxRatio: number;
    maxAmpPx: number;
    freqMin: number;
    freqMax: number;
  };
  /** Preset weight profiles selectable in the Lobby */
  presets: WorldPresetConfig[];
}

export const WORLD_CONFIG: WorldConfig = {
  chunkSize: 1024,
  gridCols: 2,
  gridRows: 2,
  worldWidth: 2048,
  worldHeight: 2048,
  chunkPaddingPx: 68,
  defaultWeights: {
    continentWeight: 35,
    archipelagoWeight: 35,
    mixedClusterWeight: 30,
  },
  landmassScaleRange: [0.68, 0.94],
  islandCountRange: [2, 6],
  subSectorCountRange: [3, 7],
  borderLineCountRange: [4, 8],
  camera: {
    minZoomFloor: 0.12,
    maxZoom: 2.6,
    wheelZoomStep: 0.14,
    buttonZoomStep: 0.28,
    panSpeedPxPerSec: 860,
    overviewPadding: 0.92,
    subSectorFocusPadding: 0.68,
    chunkFocusPadding: 0.9,
    smoothingRate: 9.0,
  },
  voronoiRelaxationPasses: 2,
  coastline: {
    samplesPerLandmass: 56,
    harmonicCount: 5,
    ampMin: 0.08,
    ampMax: 0.22,
  },
  wavyBorders: {
    segmentTargetPx: 14,
    minSubdivisions: 6,
    maxSubdivisions: 16,
    ampMinRatio: 0.08,
    ampMaxRatio: 0.19,
    maxAmpPx: 28,
    freqMin: 1.5,
    freqMax: 3.5,
  },
  presets: [
    {
      id: 'balanced-theatre',
      name: 'Balanced Theatre',
      description: 'Weighted mix of continents, archipelagos, and mixed island clusters.',
      weights: { continentWeight: 35, archipelagoWeight: 35, mixedClusterWeight: 30 },
      landmassScaleRange: [0.7, 0.94],
      islandCountRange: [2, 6],
      subSectorCountRange: [3, 7],
      borderLineCountRange: [4, 8],
    },
    {
      id: 'continental-front',
      name: 'Continental Front',
      description: 'Favors huge Voronoi-divided continents with dense inland borders.',
      weights: { continentWeight: 65, archipelagoWeight: 10, mixedClusterWeight: 25 },
      landmassScaleRange: [0.78, 0.96],
      islandCountRange: [2, 4],
      subSectorCountRange: [4, 7],
      borderLineCountRange: [4, 8],
    },
    {
      id: 'shattered-chains',
      name: 'Shattered Chains',
      description: 'Island-hopping warfare across wide archipelago channels.',
      weights: { continentWeight: 10, archipelagoWeight: 65, mixedClusterWeight: 25 },
      landmassScaleRange: [0.64, 0.88],
      islandCountRange: [3, 6],
      subSectorCountRange: [3, 5],
      borderLineCountRange: [4, 7],
    },
    {
      id: 'frontier-cluster',
      name: 'Frontier Cluster',
      description: 'Heavy mix of mid-sized land bastions flanked by outer islets.',
      weights: { continentWeight: 20, archipelagoWeight: 25, mixedClusterWeight: 55 },
      landmassScaleRange: [0.68, 0.92],
      islandCountRange: [3, 6],
      subSectorCountRange: [3, 6],
      borderLineCountRange: [4, 8],
    },
  ],
};

export const WORLD_PRESET_LIST: WorldPresetConfig[] = WORLD_CONFIG.presets;

export function resolveWorldPreset(mapId: string): WorldPresetConfig {
  return WORLD_CONFIG.presets.find((p) => p.id === mapId) ?? WORLD_CONFIG.presets[0];
}

export const CHUNK_LABELS: Record<ChunkArchetype, string> = {
  continent: 'CONTINENT',
  archipelago: 'ARCHIPELAGO',
  mixed: 'MIXED CLUSTER',
};

export const CHUNK_CODES = ['CH-1', 'CH-2', 'CH-3', 'CH-4'] as const;
