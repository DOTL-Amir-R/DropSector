'use client';

import {
  Check,
  Crosshair,
  Navigation,
  Package,
  PlaneTakeoff,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import {
  HELL_COMMAND_CONFIG,
  type CommanderRequestType,
} from '@/src/config/hellCommandConfig';
import type { CommanderRequest, HellCommandSnapshot } from '@/src/engine/hellCommand/types';

function renderRequestIcon(type: CommanderRequestType, className: string, color?: string) {
  const style = color ? { color } : undefined;
  switch (type) {
    case 'orbital-strike':
      return <Crosshair className={className} style={style} />;
    case 'resupply-drop':
      return <Package className={className} style={style} />;
    case 'reinforce-pod':
      return <UserPlus className={className} style={style} />;
    case 'move-auth':
      return <Navigation className={className} style={style} />;
    case 'extraction-shuttle':
      return <PlaneTakeoff className={className} style={style} />;
  }
}

interface RequestSidebarProps {
  snapshot: HellCommandSnapshot;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}

/**
 * Right-side Orbital Ship Commander Approval Queue.
 * Zero simulation state — purely driven by HellCommandEngine snapshot.
 */
export function RequestSidebar({ snapshot, onApprove, onReject }: RequestSidebarProps) {
  const energyPct = Math.max(0, Math.min(100, (snapshot.energy / snapshot.maxEnergy) * 100));
  const supportTypes: CommanderRequestType[] = ['orbital-strike', 'resupply-drop', 'reinforce-pod'];

  return (
    <aside
      data-testid="request-sidebar"
      aria-label="Commander approval queue"
      className="flex w-full shrink-0 flex-col border-t lg:w-[320px] lg:border-t-0 lg:border-l xl:w-[340px]"
      style={{
        backgroundColor: 'var(--sd-surface)',
        borderColor: 'var(--sd-border)',
      }}
    >
      {/* Ship Energy Header */}
      <div
        className="flex flex-col gap-2 border-b p-4"
        style={{ borderColor: 'var(--sd-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 shrink-0" style={{ color: '#FACC15' }} />
            <h2 className="sd-display text-2xl font-bold leading-none">Ship Energy</h2>
          </div>
          <span
            data-testid="hc-energy"
            className="sd-mono text-sm font-bold tabular-nums"
            style={{ color: '#FACC15' }}
          >
            {snapshot.energy}/{snapshot.maxEnergy}
          </span>
        </div>

        <div
          className="h-2.5 w-full overflow-hidden"
          style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}
        >
          <div
            className="h-full transition-all duration-150"
            style={{
              width: `${energyPct}%`,
              backgroundColor: '#FACC15',
            }}
          />
        </div>

        {/* Compact Support Cooldown Row */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {supportTypes.map((type) => {
            const cfg = HELL_COMMAND_CONFIG.supports[type];
            const cd = snapshot.cooldowns[type] ?? 0;
            return (
              <div
                key={type}
                className="sd-mono flex flex-1 items-center justify-between gap-1 text-[10.5px] tabular-nums"
                style={{ color: cd > 0 ? 'var(--sd-warning)' : 'var(--sd-text-muted)' }}
                title={`${cfg.label} (${cfg.energyCost} Energy)`}
              >
                <span className="flex items-center gap-1 truncate">
                  {renderRequestIcon(type, 'h-3 w-3 shrink-0', cfg.accentHex)}
                  <span className="truncate">{cfg.shortLabel}</span>
                </span>
                <span>{cd > 0 ? `${Math.ceil(cd)}s` : 'RDY'}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Squad Telemetry Strip */}
      <div
        className="grid grid-cols-4 gap-1.5 border-b px-4 py-2.5"
        style={{ borderColor: 'var(--sd-border)' }}
        aria-label="Squad status"
      >
        {snapshot.troopers.map((tr) => {
          const hpPct = Math.max(0, Math.min(100, (tr.hp / tr.maxHp) * 100));
          const ammoPct = Math.max(0, Math.min(100, (tr.ammo / tr.maxAmmo) * 100));
          return (
            <div key={tr.id} className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span
                  className="sd-mono text-[11px] font-bold"
                  style={{ color: tr.alive ? '#4ADE80' : '#F43F5E' }}
                >
                  {tr.callsign}
                </span>
                <span className="sd-mono text-[9.5px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                  {tr.alive ? `${Math.round(hpPct)}%` : 'KIA'}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden" style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}>
                <div
                  className="h-full"
                  style={{
                    width: `${tr.alive ? hpPct : 0}%`,
                    backgroundColor: hpPct > 50 ? '#22C55E' : hpPct > 25 ? '#FACC15' : '#F43F5E',
                  }}
                />
              </div>
              <div className="h-0.5 w-full overflow-hidden" style={{ backgroundColor: 'rgba(148,163,184,0.12)' }}>
                <div
                  className="h-full"
                  style={{
                    width: `${tr.alive ? ammoPct : 0}%`,
                    backgroundColor: '#38BDF8',
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Incoming Approval Queue */}
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-4 max-h-[34dvh] lg:max-h-none">
        <div className="flex items-center justify-between">
          <h3 className="sd-mono text-[11px] font-bold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
            Approval Queue
          </h3>
          <span className="sd-mono text-[11px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
            {snapshot.requests.length} pending
          </span>
        </div>

        {snapshot.requests.length === 0 ? (
          <div
            className="sd-chamfer-sm flex flex-1 flex-col items-center justify-center border border-dashed px-4 py-8 text-center"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            <p className="sd-mono text-xs font-semibold" style={{ color: 'var(--sd-text-muted)' }}>
              Awaiting squad transmissions
            </p>
            <p className="mt-1 text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
              Approve or deny incoming orbital requests here.
            </p>
          </div>
        ) : (
          snapshot.requests.map((req: CommanderRequest) => {
            const sup = HELL_COMMAND_CONFIG.supports[req.type];
            const cd = snapshot.cooldowns[req.type] ?? 0;
            const canApprove = snapshot.energy >= req.energyCost && cd <= 0;
            const decayPct =
              req.type === 'extraction-shuttle'
                ? 100
                : Math.max(0, Math.min(100, (req.remainingSec / req.maxDurationSec) * 100));

            return (
              <div
                key={req.id}
                data-testid={`request-card-${req.type}`}
                className="sd-chamfer-sm flex flex-col gap-2 border p-3"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: req.urgent ? sup.accentHex : 'var(--sd-border-strong)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {renderRequestIcon(req.type, 'h-4 w-4 shrink-0', sup.accentHex)}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold">
                        <span className="sd-mono" style={{ color: '#4ADE80' }}>
                          {req.requesterCallsign}
                        </span>
                        <span aria-hidden="true" style={{ color: 'var(--sd-text-muted)' }}>
                          ·
                        </span>
                        <span className="truncate">{req.title}</span>
                      </div>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                        {req.detail}
                      </p>
                    </div>
                  </div>
                  <span
                    className="sd-mono shrink-0 text-[11px] font-bold tabular-nums"
                    style={{ color: req.energyCost > 0 ? '#FACC15' : 'var(--sd-text-muted)' }}
                  >
                    {req.energyCost > 0 ? `${req.energyCost}E` : 'FREE'}
                  </span>
                </div>

                {req.friendlyFireRisk && (
                  <p className="sd-mono text-[10px] font-bold" style={{ color: '#F97316' }}>
                    Danger close — friendly fire risk
                  </p>
                )}

                {req.type !== 'extraction-shuttle' && (
                  <div className="h-1 w-full overflow-hidden" style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}>
                    <div
                      className="h-full transition-all duration-100"
                      style={{
                        width: `${decayPct}%`,
                        backgroundColor: sup.accentHex,
                      }}
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    data-testid={`approve-${req.type}`}
                    disabled={!canApprove}
                    onClick={() => onApprove(req.id)}
                    className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center justify-center gap-1.5 border px-2 text-xs font-bold uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap lg:min-h-[38px]"
                    style={{
                      backgroundColor: canApprove ? '#22C55E' : 'var(--sd-surface)',
                      borderColor: canApprove ? '#22C55E' : 'var(--sd-border)',
                      color: canApprove ? '#052E16' : 'var(--sd-text-muted)',
                    }}
                  >
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>{cd > 0 ? `${Math.ceil(cd)}s` : 'Approve'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`reject-${req.type}`}
                    onClick={() => onReject(req.id)}
                    className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center justify-center gap-1.5 border px-2 text-xs font-bold uppercase transition-colors hover:opacity-90 whitespace-nowrap lg:min-h-[38px]"
                    style={{
                      backgroundColor: 'transparent',
                      borderColor: '#F43F5E',
                      color: '#FB7185',
                    }}
                  >
                    <X className="h-3.5 w-3.5 shrink-0" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Quiet Counter Row */}
      <div
        className="sd-mono flex items-center justify-between border-t px-4 py-2 text-[10.5px] tabular-nums"
        style={{
          borderColor: 'var(--sd-border)',
          color: 'var(--sd-text-muted)',
        }}
      >
        <span>Kills: {snapshot.enemiesEliminated}</span>
        <span>
          OK {snapshot.requestsApproved} · NO {snapshot.requestsRejected}
        </span>
      </div>
    </aside>
  );
}
