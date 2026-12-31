'use client';

import { useMemo } from 'react';
import { getBuildingType } from '@/src/config/buildings';
import type { GameModeId } from '@/src/config/gameConfig';
import { resolveTheme } from '@/src/config/theme';
import { CHUNK_LABELS } from '@/src/config/worldConfig';
import { generateWorld } from '@/src/engine/worldGenerator';
import type { Point, RosterSlot } from '@/src/engine/types';

interface ArchipelagoPreviewProps {
  mapId: string;
  worldSeed: number;
  themeId: string;
  mode: GameModeId;
  roster: RosterSlot[];
  className?: string;
}

function ptsToPath(pts: Point[], close = true): string {
  if (pts.length === 0) return '';
  const body = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${Math.round(p.x)} ${Math.round(p.y)}`)
    .join(' ');
  return close ? `${body} Z` : body;
}

export function ArchipelagoPreview({
  mapId,
  worldSeed,
  themeId,
  mode,
  roster,
  className,
}: ArchipelagoPreviewProps) {
  const theme = resolveTheme(themeId);
  const world = useMemo(
    () => generateWorld(mapId, mode, worldSeed),
    [mapId, mode, worldSeed],
  );

  const viewBox = `-40 -40 ${world.worldWidth + 80} ${world.worldHeight + 80}`;

  return (
    <div
      data-testid="archipelago-preview"
      className={className}
      style={{
        backgroundColor: theme.canvas.background,
        backgroundImage: `linear-gradient(to right, ${theme.canvas.gridMinor} 1px, transparent 1px), linear-gradient(to bottom, ${theme.canvas.gridMinor} 1px, transparent 1px)`,
        backgroundSize: '32px 32px',
      }}
    >
      <svg
        viewBox={viewBox}
        className="h-full w-full"
        role="img"
        aria-label={`${world.presetName} 2048x2048 chunked world preview, seed ${world.seed}`}
      >
        {/* Outer 2048x2048 frame */}
        <rect
          x={0}
          y={0}
          width={world.worldWidth}
          height={world.worldHeight}
          fill="none"
          stroke={theme.canvas.chunkBorder}
          strokeWidth={6}
        />

        {world.chunks.map((chunk, cIdx) => {
          const sampleFactionColor = roster[cIdx % roster.length]?.colorHex ?? theme.canvas.coastline;
          return (
            <g key={chunk.code}>
              {/* 1024x1024 chunk boundary frame */}
              <rect
                x={chunk.x}
                y={chunk.y}
                width={chunk.size}
                height={chunk.size}
                fill="none"
                stroke={theme.canvas.chunkBorder}
                strokeWidth={4}
                strokeDasharray="24 18"
              />

              {/* Landmasses & static contours */}
              {chunk.landmasses.map((lm) => (
                <g key={lm.id}>
                  <path
                    d={ptsToPath(lm.outline, true)}
                    fill={theme.canvas.landFill}
                    stroke={theme.canvas.coastline}
                    strokeWidth={6}
                    strokeLinejoin="round"
                  />
                  {lm.contour.length > 2 && (
                    <path
                      d={ptsToPath(lm.contour, true)}
                      fill="none"
                      stroke={theme.canvas.landInnerContour}
                      strokeWidth={2.5}
                    />
                  )}
                </g>
              ))}

              {/* Irregular Voronoi sub-sector regions */}
              {chunk.subSectors.map((sub, sIdx) => {
                // Show 1 subtle muted sample claimed sub-sector per chunk so faction colors preview cleanly
                const isSampleClaimed = sIdx === 0;
                return (
                  <g key={sub.id}>
                    <path
                      d={ptsToPath(sub.polygon, true)}
                      fill={isSampleClaimed ? sampleFactionColor : 'none'}
                      fillOpacity={isSampleClaimed ? theme.canvas.subSectorFillAlpha : 0}
                      stroke={isSampleClaimed ? sampleFactionColor : theme.canvas.subSectorBorder}
                      strokeOpacity={isSampleClaimed ? 0.72 : 1}
                      strokeWidth={isSampleClaimed ? 5 : 3}
                      strokeLinejoin="round"
                    />
                    {mode === 'tactical' && sub.building && (() => {
                      const def = getBuildingType(sub.building.buildingId);
                      return (
                        <g transform={`translate(${Math.round(sub.building.x)}, ${Math.round(sub.building.y)})`}>
                          <circle
                            r={26}
                            fill={theme.canvas.popupBackdrop}
                            stroke={def.accentHex}
                            strokeWidth={4}
                          />
                          <text
                            y={2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fill={def.accentHex}
                            fontSize={16}
                            fontWeight={700}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {def.shortCode}
                          </text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}

              {/* Chunk corner archetype label */}
              <rect
                x={chunk.x + 14}
                y={chunk.y + 12}
                width={260}
                height={36}
                fill={theme.canvas.popupBackdrop}
                stroke={theme.canvas.chunkBorder}
                strokeWidth={2}
              />
              <text
                x={chunk.x + 26}
                y={chunk.y + 30.5}
                dominantBaseline="middle"
                fill={theme.canvas.coastline}
                fontSize={19}
                fontWeight={700}
                fontFamily="JetBrains Mono, monospace"
                letterSpacing="0.8"
              >
                {`${chunk.code} · ${CHUNK_LABELS[chunk.archetype]}`}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
