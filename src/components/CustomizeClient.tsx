'use client';

import Link from 'next/link';
import { useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Check, Play } from 'lucide-react';
import { deriveFactionTokens, FACTION_PALETTE, normalizeHex } from '@/src/config/factions';
import { THEME_LIST } from '@/src/config/theme';
import { sessionStore } from '@/src/store/sessionStore';
import { ArchipelagoPreview } from './ArchipelagoPreviewCanvas';
import { GraphicsModeSelector } from './GraphicsModeSelector';
import { TacticalFrame } from './TacticalFrame';

export function CustomizeClient() {
  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  const { config } = session;
  const primarySlot =
    config.roster.find((r) => r.type === 'human') ?? config.roster[0];

  const [hexDraft, setHexDraft] = useState<string | null>(null);
  const [callsignDraft, setCallsignDraft] = useState<string | null>(null);

  const displayedHex = hexDraft ?? primarySlot.colorHex;
  const displayedCallsign = callsignDraft ?? primarySlot.name;
  const tokens = deriveFactionTokens(primarySlot.colorHex);

  const handleSelectColor = (hex: string) => {
    setHexDraft(null);
    sessionStore.updateRosterSlot(primarySlot.id, { colorHex: hex });
  };

  const handleHexInput = (val: string) => {
    setHexDraft(val);
    const cleaned = val.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(cleaned) || /^[0-9a-fA-F]{3}$/.test(cleaned)) {
      sessionStore.updateRosterSlot(primarySlot.id, { colorHex: normalizeHex(val) });
    }
  };

  const handleCallsignChange = (val: string) => {
    setCallsignDraft(val);
    if (val.trim().length > 0) {
      sessionStore.updateRosterSlot(primarySlot.id, { name: val });
    }
  };

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
        <header
          className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div className="flex items-center gap-3 sm:gap-4">
            <Link
              href="/"
              className="sd-chamfer-sm flex min-h-[44px] items-center gap-1.5 border px-3 py-1.5 text-sm font-medium transition-colors hover:opacity-85 whitespace-nowrap sm:min-h-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-4 w-4" />
              Main Menu
            </Link>
            <h1 className="sd-display text-2xl font-bold leading-none sm:text-4xl">
              Faction &amp; Theme Console
            </h1>
          </div>
          <Link
            href="/play?autostart=1"
            className="sd-chamfer-sm sd-display flex min-h-[44px] items-center gap-2 px-5 py-2 text-lg font-bold transition-transform hover:opacity-95 whitespace-nowrap active:scale-[0.98] sm:min-h-0"
            style={{
              backgroundColor: 'var(--sd-accent)',
              color: 'var(--sd-accent-text)',
            }}
          >
            <Play className="h-4 w-4 fill-current" />
            Deploy
          </Link>
        </header>

        <div className="grid items-stretch gap-6 lg:grid-cols-12">
          <div className="flex flex-col gap-5 lg:col-span-5">
            <TacticalFrame className="flex flex-col gap-3.5">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Faction Color
              </h2>

              <div className="grid grid-cols-2 gap-2">
                {FACTION_PALETTE.map((preset) => {
                  const selected =
                    primarySlot.colorHex.toUpperCase() === preset.hex.toUpperCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectColor(preset.hex)}
                      aria-pressed={selected}
                      className="sd-chamfer-sm flex min-h-[44px] items-center gap-2.5 border px-2.5 py-2 text-left transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor: selected ? preset.hex : 'var(--sd-border)',
                      }}
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center border"
                        style={{
                          backgroundColor: preset.hex,
                          borderColor: 'rgba(255,255,255,0.2)',
                          color: deriveFactionTokens(preset.hex).contrastText,
                        }}
                      >
                        {selected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </span>
                      <span className="truncate text-xs font-semibold">{preset.name}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Custom Hex
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label="Custom faction color picker"
                      value={tokens.hex}
                      onChange={(e) => handleSelectColor(e.target.value)}
                      className="h-9 w-11 shrink-0 cursor-pointer border bg-transparent p-0.5"
                      style={{ borderColor: 'var(--sd-border)' }}
                    />
                    <input
                      type="text"
                      value={displayedHex}
                      onChange={(e) => handleHexInput(e.target.value)}
                      onBlur={() => setHexDraft(null)}
                      maxLength={7}
                      className="sd-mono h-9 w-full border px-2.5 text-sm font-semibold"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-border)',
                        color: 'var(--sd-text)',
                      }}
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Callsign
                  <input
                    type="text"
                    value={displayedCallsign}
                    onChange={(e) => handleCallsignChange(e.target.value)}
                    onBlur={() => setCallsignDraft(null)}
                    maxLength={14}
                    className="sd-mono h-9 w-full border px-2.5 text-sm font-semibold uppercase"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
              </div>
            </TacticalFrame>

            <TacticalFrame className="flex flex-col gap-3">
              <h2 className="sd-display text-2xl font-bold leading-none">Theme</h2>

              <div className="flex flex-col gap-2">
                {THEME_LIST.map((theme) => {
                  const active = config.themeId === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      title={theme.description}
                      onClick={() => sessionStore.updateConfig({ themeId: theme.id })}
                      aria-pressed={active}
                      className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-3 border px-3.5 py-2.5 text-left transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                      }}
                    >
                      <span className="text-sm font-bold">{theme.name}</span>
                      <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
                        <span
                          className="h-5 w-5 border"
                          style={{ backgroundColor: theme.ui.bg, borderColor: theme.ui.borderStrong }}
                        />
                        <span
                          className="h-5 w-5 border"
                          style={{ backgroundColor: theme.canvas.landFill, borderColor: theme.ui.borderStrong }}
                        />
                        <span
                          className="h-5 w-5 border"
                          style={{ backgroundColor: theme.canvas.coastline, borderColor: theme.ui.borderStrong }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </TacticalFrame>

            <GraphicsModeSelector
              value={config.graphics}
              onChange={(graphics) => sessionStore.updateConfig({ graphics })}
            />
          </div>

          <div className="flex flex-col lg:col-span-7">
            <div
              className="sd-chamfer flex min-h-[260px] flex-1 flex-col overflow-hidden border sm:min-h-[380px] lg:min-h-[540px]"
              style={{ borderColor: 'var(--sd-border)' }}
            >
              <ArchipelagoPreview
                mapId={config.mapId}
                worldSeed={config.worldSeed}
                themeId={config.themeId}
                mode={config.mode}
                roster={config.roster}
                className="flex-1 p-3"
              />
              <div
                className="sd-mono flex items-center justify-between border-t px-4 py-2.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--sd-surface)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text-muted)',
                }}
              >
                <span>Live Preview · {tokens.hex}</span>
                <span>Contrast Text: {tokens.contrastText}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
