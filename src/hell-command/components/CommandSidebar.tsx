'use client';

import {
  Bomb,
  Check,
  Coins,
  Crosshair,
  Flame,
  Navigation,
  Package,
  PlaneTakeoff,
  Shield,
  Target,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import {
  REQUEST_CONFIGS,
  STRATAGEM_LIST,
  type CommanderRequestType,
  type StratagemId,
} from '../config/stratagemsConfig';
import type { CommanderRequest, HellCommandSnapshot } from '../types';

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

function renderStratagemIcon(id: StratagemId, className: string, color?: string) {
  const style = color ? { color } : undefined;
  switch (id) {
    case 'precision-strike':
      return <Target className={className} style={style} />;
    case 'orbital-barrage':
      return <Flame className={className} style={style} />;
    case 'supply-drop':
      return <Package className={className} style={style} />;
    case 'shield-dome':
      return <Shield className={className} style={style} />;
    case 'emp-pulse':
      return <Zap className={className} style={style} />;
  }
}

interface CommandSidebarProps {
  snapshot: HellCommandSnapshot;
  onApprove: (requestId: string) => void;
  onReject: (requestId: string) => void;
  onSelectStratagem: (stratagemId: StratagemId) => void;
  onCancelTargeting: () => void;
}

/**
 * Right-side Commander Sidebar:
 * - Strictly Limited Mission Budget (zero passive income)
 * - 4-specialist Squad Status Strip (SMG / SNP / SHT / MLE)
 * - 5 Direct Commander Stratagems (click to enter drop-zone targeting mode)
 * - Incoming Squad Approval Queue (Approve/Target & Reject)
 */
export function CommandSidebar({
  snapshot,
  onApprove,
  onReject,
  onSelectStratagem,
  onCancelTargeting,
}: CommandSidebarProps) {
  const budgetPct = Math.max(
    0,
    Math.min(100, (snapshot.credits / Math.max(1, snapshot.startingCredits)) * 100),
  );
  const lowBudget = snapshot.credits < 100;

  return (
    <aside
      data-testid="command-sidebar"
      aria-label="Commander control panel"
      className="flex w-full shrink-0 flex-col border-t lg:w-[336px] lg:border-t-0 lg:border-l xl:w-[356px]"
      style={{
        backgroundColor: 'var(--sd-surface)',
        borderColor: 'var(--sd-border)',
      }}
    >
      {/* Limited Mission Budget (NO passive regen) */}
      <div
        className="flex flex-col gap-1.5 border-b px-4 py-3"
        style={{ borderColor: 'var(--sd-border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Coins className="h-4 w-4 shrink-0" style={{ color: lowBudget ? '#FB7185' : '#FACC15' }} />
            <h2 className="sd-display text-xl font-bold leading-none">Mission Budget</h2>
          </div>
          <span
            data-testid="hc-credits"
            className="sd-mono text-sm font-bold tabular-nums"
            style={{ color: lowBudget ? '#FB7185' : '#FACC15' }}
          >
            {snapshot.credits} / {snapshot.startingCredits} CR
          </span>
        </div>

        <div className="h-2 w-full overflow-hidden" style={{ backgroundColor: 'rgba(148,163,184,0.16)' }}>
          <div
            className="h-full transition-all duration-150"
            style={{
              width: `${budgetPct}%`,
              backgroundColor: lowBudget ? '#F43F5E' : '#FACC15',
            }}
          />
        </div>
        <div className="sd-mono flex items-center justify-between text-[10px]" style={{ color: 'var(--sd-text-muted)' }}>
          <span>Fixed pool · Zero passive income</span>
          <span
            data-testid="hc-sidebar-reinforce"
            className="flex items-center gap-1 font-bold tabular-nums"
            style={{
              color:
                snapshot.reinforcementsRemaining === 0
                  ? '#FB7185'
                  : snapshot.reinforcementsRemaining <= 2
                    ? '#FCD34D'
                    : '#7DD3FC',
            }}
          >
            <UserPlus className="h-3 w-3 shrink-0" />
            <span>
              {snapshot.reinforcementsRemaining}/{snapshot.maxReinforcements}
            </span>
          </span>
        </div>
      </div>

      {/* Squad Loadout & Telemetry Strip */}
      <div
        className="grid grid-cols-4 gap-1.5 border-b px-3.5 py-2"
        style={{ borderColor: 'var(--sd-border)' }}
        aria-label="Squad weapon telemetry"
      >
        {snapshot.troopers.map((tr) => {
          const hpPct = Math.max(0, Math.min(100, (tr.hp / tr.maxHp) * 100));
          const ammoPct = tr.usesAmmo ? Math.max(0, Math.min(100, (tr.ammo / Math.max(1, tr.maxAmmo)) * 100)) : 100;
          return (
            <div key={tr.id} className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between">
                <span
                  className="sd-mono text-[10.5px] font-bold"
                  style={{ color: tr.alive ? '#4ADE80' : '#F43F5E' }}
                >
                  {tr.callsign}
                </span>
                <span className="sd-mono text-[9px]" style={{ color: 'var(--sd-text-muted)' }}>
                  {tr.alive ? tr.weaponShort : 'KIA'}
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
                    backgroundColor: tr.usesAmmo ? '#38BDF8' : '#A78BFA',
                  }}
                />
              </div>
              <span
                className="sd-mono text-[8.5px] uppercase truncate"
                style={{
                  color:
                    tr.state === 'dodging' || tr.state === 'kiting'
                      ? '#FACC15'
                      : tr.state === 'resupplying'
                        ? '#4ADE80'
                        : 'var(--sd-text-muted)',
                }}
              >
                {!tr.alive ? 'DOWN' : tr.reloading ? 'RELOAD' : tr.state}
              </span>
            </div>
          );
        })}
      </div>

      {/* Direct Commander Stratagems (interactive Drop-Zone placement) */}
      <div className="border-b px-3.5 py-2.5" style={{ borderColor: 'var(--sd-border)' }}>
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Bomb className="h-3.5 w-3.5" style={{ color: 'var(--sd-text-muted)' }} />
            <h3 className="sd-mono text-[10.5px] font-bold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
              Orbital Stratagems
            </h3>
          </div>
          {snapshot.targeting?.source === 'stratagem' && (
            <button
              type="button"
              onClick={onCancelTargeting}
              className="sd-mono text-[10px] font-bold uppercase hover:underline"
              style={{ color: '#FB7185' }}
            >
              Cancel
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {STRATAGEM_LIST.map((st) => {
            const cd = snapshot.stratagemCooldowns[st.id] ?? 0;
            const isArmed = snapshot.targeting?.stratagemId === st.id;
            const affordable = snapshot.credits >= st.creditCost;
            const disabled = !affordable || cd > 0;
            return (
              <button
                key={st.id}
                type="button"
                data-testid={`stratagem-${st.id}`}
                title={st.description}
                disabled={disabled && !isArmed}
                onClick={() => (isArmed ? onCancelTargeting() : onSelectStratagem(st.id))}
                className="sd-chamfer-sm flex min-h-[44px] items-center justify-between gap-1.5 border px-2 py-1.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40"
                style={{
                  backgroundColor: isArmed ? st.accentHex : 'var(--sd-bg)',
                  borderColor: isArmed ? st.accentHex : affordable && cd <= 0 ? 'var(--sd-border-strong)' : 'var(--sd-border)',
                  color: isArmed ? '#070B12' : 'var(--sd-text)',
                }}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {renderStratagemIcon(st.id, 'h-3.5 w-3.5 shrink-0', isArmed ? '#070B12' : st.accentHex)}
                  <span className="sd-mono truncate text-[11px] font-bold">{st.shortLabel}</span>
                </span>
                <span
                  className="sd-mono shrink-0 text-[10px] font-bold tabular-nums"
                  style={{ color: isArmed ? '#070B12' : cd > 0 ? 'var(--sd-warning)' : '#FACC15' }}
                >
                  {cd > 0 ? `${Math.ceil(cd)}s` : `${st.creditCost}`}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Incoming Squad Approval Queue */}
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-3.5 py-2.5 max-h-[34dvh] lg:max-h-none">
        <div className="flex items-center justify-between">
          <h3 className="sd-mono text-[10.5px] font-bold uppercase" style={{ color: 'var(--sd-text-muted)' }}>
            Squad Requests
          </h3>
          <span className="sd-mono text-[10.5px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
            {snapshot.requests.length} pending
          </span>
        </div>

        {snapshot.requests.length === 0 ? (
          <div
            className="sd-chamfer-sm flex flex-1 flex-col items-center justify-center border border-dashed px-3 py-6 text-center"
            style={{ borderColor: 'var(--sd-border)' }}
          >
            <p className="sd-mono text-xs font-semibold" style={{ color: 'var(--sd-text-muted)' }}>
              Awaiting squad transmissions
            </p>
            <p className="mt-1 text-[10.5px]" style={{ color: 'var(--sd-text-muted)' }}>
              Or deploy a Stratagem directly onto the map.
            </p>
          </div>
        ) : (
          snapshot.requests.map((req: CommanderRequest) => {
            const sup = REQUEST_CONFIGS[req.type];
            const cd = snapshot.requestCooldowns[req.type] ?? 0;
            const isTargetingThis = snapshot.targeting?.requestId === req.id;
            const canApprove =
              snapshot.credits >= req.creditCost &&
              cd <= 0 &&
              (req.type !== 'reinforce-pod' || snapshot.reinforcementsRemaining > 0);
            const decayPct =
              req.type === 'extraction-shuttle'
                ? 100
                : Math.max(0, Math.min(100, (req.remainingSec / req.maxDurationSec) * 100));

            return (
              <div
                key={req.id}
                data-testid={`request-card-${req.type}`}
                className="sd-chamfer-sm flex flex-col gap-1.5 border p-2.5"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: isTargetingThis ? '#FACC15' : req.urgent ? sup.accentHex : 'var(--sd-border-strong)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {renderRequestIcon(req.type, 'h-4 w-4 shrink-0', sup.accentHex)}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-xs font-bold">
                        <span className="sd-mono" style={{ color: '#4ADE80' }}>
                          {req.requesterCallsign}
                        </span>
                        <span aria-hidden="true" style={{ color: 'var(--sd-text-muted)' }}>
                          ·
                        </span>
                        <span className="truncate">{req.title}</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--sd-text-muted)' }}>
                        {req.detail}
                      </p>
                    </div>
                  </div>
                  <span
                    className="sd-mono shrink-0 text-[10.5px] font-bold tabular-nums"
                    style={{ color: req.creditCost > 0 ? '#FACC15' : 'var(--sd-text-muted)' }}
                  >
                    {req.creditCost > 0 ? `${req.creditCost} CR` : 'FREE'}
                  </span>
                </div>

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
                    disabled={!canApprove && !isTargetingThis}
                    onClick={() => (isTargetingThis ? onCancelTargeting() : onApprove(req.id))}
                    className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center justify-center gap-1 border px-2 text-[11px] font-bold uppercase whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[36px]"
                    style={{
                      backgroundColor: isTargetingThis
                        ? '#FACC15'
                        : canApprove
                          ? '#22C55E'
                          : 'var(--sd-surface)',
                      borderColor: isTargetingThis ? '#FACC15' : canApprove ? '#22C55E' : 'var(--sd-border)',
                      color: isTargetingThis || canApprove ? '#052E16' : 'var(--sd-text-muted)',
                    }}
                  >
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>{isTargetingThis ? 'Aiming…' : cd > 0 ? `${Math.ceil(cd)}s` : sup.approveLabel}</span>
                  </button>
                  <button
                    type="button"
                    data-testid={`reject-${req.type}`}
                    onClick={() => onReject(req.id)}
                    className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center justify-center gap-1 border px-2 text-[11px] font-bold uppercase whitespace-nowrap hover:opacity-90 lg:min-h-[36px]"
                    style={{
                      backgroundColor: 'transparent',
                      borderColor: '#F43F5E',
                      color: '#FB7185',
                    }}
                  >
                    <X className="h-3.5 w-3.5 shrink-0" />
                    <span>{sup.rejectLabel}</span>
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
        <span>
          Kills {snapshot.enemiesEliminated} · Mortars {snapshot.artilleryCount}
        </span>
        <span>
          OK {snapshot.requestsApproved} · NO {snapshot.requestsRejected}
        </span>
      </div>
    </aside>
  );
}
