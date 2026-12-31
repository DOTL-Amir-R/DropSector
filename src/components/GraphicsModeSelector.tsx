'use client';

import { Layers } from 'lucide-react';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import {
  GRAPHICS_MODE_LIST,
  type GraphicsModeId,
  type GraphicsPreferences,
} from '@/src/config/graphicsConfig';
import { TacticalFrame } from './TacticalFrame';

interface GraphicsModeSelectorProps {
  value: GraphicsPreferences;
  onChange: (next: GraphicsPreferences) => void;
  compact?: boolean;
}

export function GraphicsModeSelector({
  value,
  onChange,
  compact = false,
}: GraphicsModeSelectorProps) {
  const handleGlobalMode = (mode: GraphicsModeId) => {
    onChange({
      ...value,
      mode,
    });
  };

  const handleCategoryOverride = (
    key: 'jetsOverride' | 'buildingsOverride',
    raw: string,
  ) => {
    const nextVal = raw === 'auto' ? null : (raw as GraphicsModeId);
    onChange({
      ...value,
      [key]: nextVal,
    });
  };

  return (
    <TacticalFrame
      className={compact ? 'flex flex-col gap-2.5 p-3.5' : 'flex flex-col gap-3 p-4'}
      data-testid="graphics-mode-selector"
    >
      <div className="flex items-center gap-2">
        <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--sd-accent)' }} />
        <h2 className={compact ? 'sd-display text-xl font-bold leading-none' : 'sd-display text-2xl font-bold leading-none'}>
          Graphics
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {GRAPHICS_MODE_LIST.map((mode) => {
          const active = value.mode === mode.id && mode.available;
          const disabled = !mode.available;
          return (
            <button
              key={mode.id}
              type="button"
              data-testid={`gfx-mode-${mode.id}`}
              title={mode.description}
              disabled={disabled}
              aria-pressed={active}
              onClick={() => handleGlobalMode(mode.id)}
              className="sd-chamfer-sm flex min-h-[42px] items-center justify-between gap-1.5 border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap sm:min-h-0"
              style={{
                backgroundColor: active
                  ? 'var(--sd-accent)'
                  : disabled
                    ? 'var(--sd-bg)'
                    : 'var(--sd-surface-alt)',
                borderColor: active
                  ? 'var(--sd-accent)'
                  : disabled
                    ? 'var(--sd-border)'
                    : 'var(--sd-border-strong)',
                color: active ? 'var(--sd-accent-text)' : 'var(--sd-text)',
              }}
            >
              <span className="sd-display text-base font-bold leading-none">
                {mode.label}
              </span>
              {mode.badge && (
                <span
                  className="sd-mono shrink-0 border px-1 py-0.5 text-[9px] font-bold leading-none"
                  style={{
                    borderColor: active
                      ? 'var(--sd-accent-text)'
                      : disabled
                        ? 'var(--sd-border-strong)'
                        : 'var(--sd-accent-border)',
                    color: active
                      ? 'var(--sd-accent-text)'
                      : disabled
                        ? 'var(--sd-text-muted)'
                        : 'var(--sd-accent)',
                  }}
                >
                  {mode.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Optional per-category overrides */}
      <div
        className={
          GAME_CONFIG.features.enableAirportsAndJets
            ? 'grid grid-cols-2 gap-2 border-t pt-2.5'
            : 'grid grid-cols-1 gap-2 border-t pt-2.5'
        }
        style={{ borderColor: 'var(--sd-border)' }}
      >
        {GAME_CONFIG.features.enableAirportsAndJets && (
          <label className="flex flex-col gap-1">
            <span className="sd-mono text-[10px] font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Fighter Jets Override
            </span>
            <select
              data-testid="gfx-override-jets"
              aria-label="Fighter jets graphics mode override"
              value={value.jetsOverride ?? 'auto'}
              onChange={(e) => handleCategoryOverride('jetsOverride', e.target.value)}
              className="sd-mono min-h-[40px] border px-2 text-[11px] font-semibold focus-visible:outline-2 sm:h-7 sm:min-h-0"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
                outlineColor: 'var(--sd-accent)',
              }}
            >
              <option value="auto">Follow Global</option>
              {GRAPHICS_MODE_LIST.map((m) => (
                <option key={m.id} value={m.id} disabled={!m.available}>
                  {m.label}{!m.available ? ' (Coming Soon)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="flex flex-col gap-1">
          <span className="sd-mono text-[10px] font-semibold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
            Buildings Override
          </span>
          <select
            data-testid="gfx-override-buildings"
            aria-label="Buildings graphics mode override"
            value={value.buildingsOverride ?? 'auto'}
            onChange={(e) => handleCategoryOverride('buildingsOverride', e.target.value)}
            className="sd-mono min-h-[40px] border px-2 text-[11px] font-semibold focus-visible:outline-2 sm:h-7 sm:min-h-0"
            style={{
              backgroundColor: 'var(--sd-bg)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text)',
              outlineColor: 'var(--sd-accent)',
            }}
          >
            <option value="auto">Follow Global</option>
            {GRAPHICS_MODE_LIST.map((m) => (
              <option key={m.id} value={m.id} disabled={!m.available}>
                {m.label}{!m.available ? ' (Coming Soon)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
    </TacticalFrame>
  );
}
