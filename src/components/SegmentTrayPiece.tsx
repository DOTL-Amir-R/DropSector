'use client';

import { Check, Lock } from 'lucide-react';
import type { BorderLineSegment, TrayLineSlotSnapshot } from '@/src/engine/types';

interface SegmentTrayPieceProps {
  line: BorderLineSegment;
  slot: TrayLineSlotSnapshot;
  playerColorHex: string;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>, lineIndex: number) => void;
  onClickSelect: (lineIndex: number, clientX: number, clientY: number) => void;
}

export function SegmentTrayPiece({
  line,
  slot,
  playerColorHex,
  onPointerDown,
  onClickSelect,
}: SegmentTrayPieceProps) {
  const isPlaced = slot.placedByActiveHuman;
  const isSubCaptured = slot.subSectorOwnerColorHex !== null;
  const isLocked = !isPlaced && !isSubCaptured && slot.lockoutRemainingSec > 0;
  const disabled = isPlaced || isSubCaptured || isLocked;

  // Fit irregular BorderLineSegment points cleanly inside a 108x66 SVG viewBox
  const pad = 11;
  const vbW = 108;
  const vbH = 66;
  const { minX, maxX, minY, maxY, width, height } = line.bounds;
  const safeW = Math.max(12, width);
  const safeH = Math.max(12, height);
  const scale = Math.min((vbW - pad * 2) / safeW, (vbH - pad * 2) / safeH);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const mappedPts = line.points.map((p) => ({
    x: Math.round((vbW / 2 + (p.x - cx) * scale) * 10) / 10,
    y: Math.round((vbH / 2 + (p.y - cy) * scale) * 10) / 10,
  }));
  const pathD = mappedPts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const startPt = mappedPts[0];
  const endPt = mappedPts[mappedPts.length - 1];

  const strokeColor = isSubCaptured
    ? slot.subSectorOwnerColorHex ?? playerColorHex
    : isPlaced || slot.isSelected
      ? playerColorHex
      : 'var(--sd-text)';

  const borderColor = isSubCaptured
    ? slot.subSectorOwnerColorHex ?? 'var(--sd-border)'
    : isPlaced
      ? playerColorHex
      : isLocked
        ? 'var(--sd-danger)'
        : slot.isSelected
          ? playerColorHex
          : 'var(--sd-border)';

  const statusText = isSubCaptured
    ? 'captured'
    : isPlaced
      ? 'placed by you'
      : isLocked
        ? `locked for ${slot.lockoutRemainingSec.toFixed(1)} seconds`
        : 'ready to place';

  return (
    <button
      type="button"
      data-testid={`tray-slot-${slot.lineIndex}`}
      data-line-index={slot.lineIndex}
      data-placed={isPlaced ? 'true' : 'false'}
      disabled={disabled}
      aria-label={`Border ${line.code}, ${statusText}`}
      onPointerDown={(e) => {
        if (disabled) return;
        if (e.pointerType === 'touch') {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore if pointer already released
          }
        }
        onPointerDown(e, slot.lineIndex);
      }}
      onClick={(e) => {
        if (disabled) return;
        onClickSelect(slot.lineIndex, e.clientX, e.clientY);
      }}
      className="sd-chamfer-sm group relative flex min-h-[54px] touch-none select-none flex-col justify-between border p-1.5 text-left transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.98] disabled:cursor-not-allowed lg:min-h-[62px]"
      style={{
        backgroundColor: slot.isSelected
          ? 'var(--sd-accent-soft)'
          : isPlaced
            ? 'var(--sd-bg)'
            : 'var(--sd-surface-alt)',
        borderColor,
        opacity: isSubCaptured ? 0.52 : isPlaced ? 0.72 : isLocked ? 0.76 : 1,
        outlineColor: playerColorHex,
      }}
    >
      {/* Top row: border code + selected badge + rival race pips + placed check */}
      <div className="flex w-full items-center justify-between gap-0.5">
        <span
          className="sd-mono text-[10px] font-semibold lg:text-[10.5px]"
          style={{ color: slot.isSelected ? playerColorHex : 'var(--sd-text-muted)' }}
        >
          {line.code}
        </span>
        <div className="flex items-center gap-0.5 lg:gap-1">
          {slot.isSelected && !isPlaced && !isSubCaptured && (
            <span
              className="sd-mono text-[9px] font-bold tracking-tight"
              style={{ color: playerColorHex }}
            >
              SEL
            </span>
          )}
          {slot.rivalColorHexes.slice(0, 3).map((hex, i) => (
            <span
              key={`${hex}-${i}`}
              className="inline-block h-2 w-2 border"
              style={{ backgroundColor: hex, borderColor: 'rgba(255,255,255,0.28)' }}
              title="Rival placed this edge"
            />
          ))}
          {isPlaced && (
            <span
              className="sd-mono flex items-center gap-0.5 text-[9px] font-bold tracking-tight"
              style={{ color: playerColorHex }}
            >
              <span className="hidden lg:inline">LOCKED</span>
              <Check className="h-3 w-3 shrink-0 stroke-[3]" style={{ color: playerColorHex }} />
            </span>
          )}
        </div>
      </div>

      {/* Irregular border line SVG silhouette */}
      <div className="relative flex h-[36px] w-full items-center justify-center lg:h-[48px]">
        <svg viewBox={`0 0 ${vbW} ${vbH}`} className="h-full w-full overflow-visible" aria-hidden="true">
          <path
            d={pathD}
            fill="none"
            stroke={strokeColor}
            strokeWidth={slot.isSelected ? 4.4 : 3.6}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {startPt && <circle cx={startPt.x} cy={startPt.y} r={2.8} fill={strokeColor} />}
          {endPt && <circle cx={endPt.x} cy={endPt.y} r={2.8} fill={strokeColor} />}
        </svg>

        {isLocked && (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-0.5"
            style={{ backgroundColor: 'var(--sd-overlay)' }}
          >
            <Lock className="h-3.5 w-3.5" style={{ color: 'var(--sd-danger)' }} />
            <span className="sd-mono text-[10px] font-bold" style={{ color: 'var(--sd-danger)' }}>
              {slot.lockoutRemainingSec.toFixed(1)}s
            </span>
          </div>
        )}
      </div>
    </button>
  );
}
