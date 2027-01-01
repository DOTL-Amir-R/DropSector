'use client';

import Link from 'next/link';
import { Crosshair, Flame, Globe, Skull } from 'lucide-react';
import {
  GAME_MODE_LIST,
  type GameModeIconName,
  type GameModeRegistryId,
} from '@/src/config/gameModes';

function renderModeIcon(name: GameModeIconName, className: string) {
  switch (name) {
    case 'globe':
      return <Globe className={className} />;
    case 'flame':
      return <Flame className={className} />;
    case 'crosshair':
      return <Crosshair className={className} />;
    case 'skull':
      return <Skull className={className} />;
  }
}

interface GameModeSwitcherProps {
  activeModeId: GameModeRegistryId;
}

/**
 * Config-driven Modes & Events selector rendered directly from `GAME_MODES`.
 * Adding a new event mode to `src/config/gameModes.ts` exposes it here automatically.
 */
export function GameModeSwitcher({ activeModeId }: GameModeSwitcherProps) {
  return (
    <nav
      aria-label="Game modes and events"
      data-testid="game-modes-menu"
      className="sd-chamfer-sm flex flex-wrap items-center gap-1 border p-1"
      style={{
        backgroundColor: 'var(--sd-bg)',
        borderColor: 'var(--sd-border-strong)',
      }}
    >
      {GAME_MODE_LIST.filter((m) => m.available).map((mode) => {
        const isActive = mode.id === activeModeId;
        return (
          <Link
            key={mode.id}
            href={mode.route}
            title={mode.tagline}
            data-testid={`mode-entry-${mode.id}`}
            aria-current={isActive ? 'page' : undefined}
            className="sd-mono flex min-h-[44px] items-center gap-2 px-3 py-1.5 text-xs font-bold uppercase transition-colors whitespace-nowrap hover:opacity-90 sm:min-h-[36px]"
            style={{
              backgroundColor: isActive ? mode.accentHex : 'transparent',
              color: isActive ? '#0B0F17' : mode.kind === 'event' ? mode.accentHex : 'var(--sd-text)',
            }}
          >
            {renderModeIcon(mode.iconName, 'h-4 w-4 shrink-0')}
            <span>{mode.shortLabel}</span>
            {mode.kind === 'event' && (
              <span
                className="text-[10px] font-semibold opacity-80"
                style={{ color: isActive ? '#0B0F17' : 'var(--sd-text-muted)' }}
              >
                · Event
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
