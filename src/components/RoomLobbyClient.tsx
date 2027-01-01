'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Flame,
  Lock,
  LogOut,
  Play,
  Send,
  Swords,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { ALL_PLAYER_SLOTS, type PlayerSlotId } from '@/backend/types';
import { authClient, type FriendEntry } from '@/lib/client/authClient';
import {
  MATCH_DURATION_LABELS,
  MATCH_DURATION_OPTIONS,
  type MatchDurationSec,
} from '@/src/config/economyConfig';
import { FACTION_PALETTE } from '@/src/config/factions';
import { GAME_CONFIG, type DifficultyId, type GameModeId } from '@/src/config/gameConfig';
import { WORLD_PRESET_LIST } from '@/src/config/worldConfig';
import { networkClient } from '@/src/engine/NetworkClient';
import type { RosterSlot } from '@/src/engine/types';
import { sessionStore } from '@/src/store/sessionStore';
import { ArchipelagoPreview } from './ArchipelagoPreviewCanvas';
import { TacticalFrame } from './TacticalFrame';

export function RoomLobbyClient({ roomCode }: { roomCode: string }) {
  const normalizedCode = roomCode.trim().toUpperCase();
  const router = useRouter();
  const joinAttemptedRef = useRef(false);

  const session = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.getSnapshot,
    sessionStore.getServerSnapshot,
  );
  const net = useSyncExternalStore(
    networkClient.subscribe,
    networkClient.getSnapshot,
    networkClient.getServerSnapshot,
  );
  const auth = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    authClient.getServerSnapshot,
  );

  const [copiedCode, setCopiedCode] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [invitedFriendIds, setInvitedFriendIds] = useState<Record<string, boolean>>({});

  const activeRoom = net.activeRoom?.code === normalizedCode ? net.activeRoom : null;

  useEffect(() => {
    sessionStore.hydrate();
    void authClient.refresh().then((snap) => {
      if (snap.user) {
        void authClient.fetchFriends().then((fRes) => {
          if (fRes.ok) setFriends(fRes.data.friends);
        });
      }
    });

    networkClient.connect();

    const unsubEvents = networkClient.subscribeEvents((evt) => {
      if (evt.type === 'MATCH_LAUNCHED' && evt.room.code === normalizedCode) {
        const dest = evt.room.gameType === 'hell_command' ? '/hell-command' : '/play';
        router.push(`${dest}?mp=1&room=${evt.room.code}`);
      }
    });

    if (!joinAttemptedRef.current) {
      joinAttemptedRef.current = true;
      void networkClient.restoreActiveRoomIfNeeded().then(async (restored) => {
        if (restored && restored.room.code === normalizedCode) {
          if (restored.room.status === 'playing') {
            const dest = restored.room.gameType === 'hell_command' ? '/hell-command' : '/play';
            router.push(`${dest}?mp=1&room=${restored.room.code}`);
          }
          return;
        }
        const primary =
          sessionStore.getSnapshot().config.roster.find((r) => r.type === 'human') ??
          sessionStore.getSnapshot().config.roster[0];
        const callsign = authClient.getSnapshot().user?.username || primary.name;
        const joinRes = await networkClient.joinRoom({
          code: normalizedCode,
          guestName: callsign,
          colorHex: primary.colorHex,
        });
        if (!joinRes.ok) {
          if (joinRes.requiresPassword) {
            setNeedsPassword(true);
          } else {
            setJoinError(joinRes.error || 'Could not join room.');
          }
        }
      });
    }

    return () => {
      unsubEvents();
    };
  }, [normalizedCode, router]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const primary =
      session.config.roster.find((r) => r.type === 'human') ?? session.config.roster[0];
    const callsign = auth.user?.username || primary.name;
    const res = await networkClient.joinRoom({
      code: normalizedCode,
      guestName: callsign,
      colorHex: primary.colorHex,
      password: passwordInput,
    });
    if (!res.ok) {
      setJoinError(res.error || 'Incorrect password.');
      return;
    }
    setNeedsPassword(false);
    setPasswordInput('');
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(normalizedCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleInviteFriend = async (friendUserId: string) => {
    if (!activeRoom) return;
    const mapLabel =
      activeRoom.gameType === 'hell_command'
        ? 'Hell Command Sector'
        : WORLD_PRESET_LIST.find((m) => m.id === activeRoom.mapId)?.name || activeRoom.mapId;
    const res = await authClient.sendRoomInvite({
      friendUserId,
      roomCode: activeRoom.code,
      multiplayerType: activeRoom.gameType ?? 'sector_drop',
      mapName: mapLabel,
    });
    if (res.ok) {
      setInvitedFriendIds((prev) => ({ ...prev, [friendUserId]: true }));
    }
  };

  const handleLeaveOrClose = async (asHost: boolean) => {
    if (asHost) {
      await networkClient.closeRoom();
    } else {
      await networkClient.leaveRoom();
    }
    router.push('/multiplayer');
  };

  if (net.roomClosedReason) {
    return (
      <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
        <TacticalFrame className="flex w-full max-w-md flex-col gap-4 text-center">
          <h1 className="sd-display text-3xl font-bold">ROOM CLOSED</h1>
          <p className="text-sm" style={{ color: 'var(--sd-text-muted)' }}>
            {net.roomClosedReason}
          </p>
          <Link
            href="/multiplayer"
            onClick={() => networkClient.clearError()}
            className="sd-chamfer-sm sd-display flex min-h-[44px] items-center justify-center text-xl font-bold"
            style={{
              backgroundColor: 'var(--sd-accent)',
              color: 'var(--sd-accent-text)',
            }}
          >
            Back to Multiplayer Hub
          </Link>
        </TacticalFrame>
      </main>
    );
  }

  if (needsPassword && !activeRoom) {
    return (
      <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
        <TacticalFrame className="flex w-full max-w-md flex-col gap-4">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5" style={{ color: 'var(--sd-warning)' }} />
            <h1 className="sd-display text-3xl font-bold">PRIVATE ROOM #{normalizedCode}</h1>
          </div>
          {joinError && (
            <p className="sd-mono text-xs" style={{ color: 'var(--sd-danger)' }}>
              {joinError}
            </p>
          )}
          <form onSubmit={(e) => void handlePasswordSubmit(e)} className="flex flex-col gap-3">
            <input
              type="password"
              required
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Enter room password"
              className="sd-mono h-10 border px-3 text-sm"
              style={{
                backgroundColor: 'var(--sd-bg)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="sd-chamfer-sm sd-display min-h-[44px] flex-1 text-xl font-bold uppercase"
                style={{
                  backgroundColor: 'var(--sd-accent)',
                  color: 'var(--sd-accent-text)',
                }}
              >
                Enter Room
              </button>
              <Link
                href="/multiplayer"
                className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center border px-4 text-xs font-bold uppercase"
                style={{ borderColor: 'var(--sd-border)', color: 'var(--sd-text)' }}
              >
                Back
              </Link>
            </div>
          </form>
        </TacticalFrame>
      </main>
    );
  }

  if (!activeRoom) {
    return (
      <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
        <TacticalFrame className="flex w-full max-w-md flex-col gap-4 text-center">
          <h1 className="sd-display text-3xl font-bold">
            {joinError ? 'UNABLE TO JOIN ROOM' : `CONNECTING TO #${normalizedCode}`}
          </h1>
          {joinError && (
            <p className="sd-mono text-xs" style={{ color: 'var(--sd-danger)' }}>
              {joinError}
            </p>
          )}
          <Link
            href="/multiplayer"
            className="sd-chamfer-sm sd-mono flex min-h-[44px] items-center justify-center border px-4 text-xs font-bold uppercase"
            style={{ borderColor: 'var(--sd-border)', color: 'var(--sd-text)' }}
          >
            Return to Multiplayer Hub
          </Link>
        </TacticalFrame>
      </main>
    );
  }

  const isHost = net.localSlot === activeRoom.hostSlot;
  const myRoomSlot = net.localSlot ? activeRoom.slots[net.localSlot] : null;
  const activeCount = ALL_PLAYER_SLOTS.filter((s) => activeRoom.slots[s] !== null).length;
  const allGuestsReady = ALL_PLAYER_SLOTS.every((s) => {
    const slot = activeRoom.slots[s];
    return !slot || slot.type !== 'human' || s === activeRoom.hostSlot || slot.ready;
  });
  const canHostLaunch = isHost && !net.busy && activeCount >= 2 && allGuestsReady;
  const gameType = activeRoom.gameType ?? 'sector_drop';
  const difficulties = Object.values(GAME_CONFIG.difficulties);

  const previewRoster: RosterSlot[] = [];
  for (const slotId of ALL_PLAYER_SLOTS) {
    const s = activeRoom.slots[slotId];
    if (!s) continue;
    previewRoster.push({
      id: s.slot,
      type: s.type,
      name: s.name,
      colorHex: s.colorHex,
      difficulty: s.difficulty,
    });
  }

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
        {/* Room Header */}
        <header
          className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleLeaveOrClose(isHost)}
              className="sd-chamfer-sm flex min-h-[42px] items-center gap-1.5 border px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 hover:opacity-85"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-4 w-4" />
              {isHost ? 'Close & Back' : 'Leave Room'}
            </button>

            <div className="flex items-center gap-2">
              {activeRoom.isPrivate && (
                <Lock className="h-4 w-4 shrink-0" style={{ color: 'var(--sd-warning)' }} />
              )}
              <h1 className="sd-display text-2xl font-bold leading-none sm:text-4xl">
                {activeRoom.roomName}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="copy-room-code-btn"
              onClick={() => void handleCopyCode()}
              className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-3 text-xs font-bold whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-accent-border)',
                color: 'var(--sd-accent)',
              }}
            >
              {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              #{activeRoom.code}
            </button>

            <span
              className="sd-mono border px-2.5 py-2 text-xs font-bold uppercase whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: gameType === 'hell_command' ? '#FB7185' : 'var(--sd-text)',
              }}
            >
              {gameType === 'hell_command'
                ? 'HELL COMMAND'
                : `SECTOR DROP · ${GAME_CONFIG.modes[activeRoom.mode].label}`}
            </span>

            <span
              className="sd-mono border px-2.5 py-2 text-xs font-bold tabular-nums whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text-muted)',
              }}
            >
              {MATCH_DURATION_LABELS[activeRoom.matchDurationSec]}
            </span>
          </div>
        </header>

        {net.lastError && (
          <div
            role="alert"
            className="sd-chamfer-sm sd-mono border px-4 py-2 text-xs font-semibold"
            style={{
              borderColor: 'var(--sd-danger)',
              color: 'var(--sd-danger)',
            }}
          >
            {net.lastError}
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Left: Player Slots & Host Controls */}
          <TacticalFrame className="flex flex-col gap-4 lg:col-span-6">
            {isHost && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 border-b pb-3"
                style={{ borderColor: 'var(--sd-border)' }}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void networkClient.updateSlot({ gameType: 'sector_drop' })}
                    className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2.5 text-[11px] font-bold uppercase"
                    style={{
                      backgroundColor:
                        gameType === 'sector_drop' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                      borderColor:
                        gameType === 'sector_drop' ? 'var(--sd-accent)' : 'var(--sd-border)',
                      color:
                        gameType === 'sector_drop' ? 'var(--sd-accent)' : 'var(--sd-text)',
                    }}
                  >
                    <Swords className="h-3 w-3" />
                    Sector Drop
                  </button>
                  <button
                    type="button"
                    onClick={() => void networkClient.updateSlot({ gameType: 'hell_command' })}
                    className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2.5 text-[11px] font-bold uppercase"
                    style={{
                      backgroundColor:
                        gameType === 'hell_command' ? 'rgba(244,63,94,0.14)' : 'var(--sd-bg)',
                      borderColor:
                        gameType === 'hell_command' ? '#F43F5E' : 'var(--sd-border)',
                      color:
                        gameType === 'hell_command' ? '#FB7185' : 'var(--sd-text)',
                    }}
                  >
                    <Flame className="h-3 w-3" />
                    Hell Command
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {MATCH_DURATION_OPTIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => void networkClient.updateSlot({ matchDurationSec: sec })}
                      className="sd-chamfer-sm sd-mono h-8 border px-2 text-[11px] font-bold tabular-nums"
                      style={{
                        backgroundColor:
                          activeRoom.matchDurationSec === sec
                            ? 'var(--sd-surface-alt)'
                            : 'var(--sd-bg)',
                        borderColor:
                          activeRoom.matchDurationSec === sec
                            ? 'var(--sd-accent)'
                            : 'var(--sd-border)',
                        color:
                          activeRoom.matchDurationSec === sec
                            ? 'var(--sd-accent)'
                            : 'var(--sd-text-muted)',
                      }}
                    >
                      {MATCH_DURATION_LABELS[sec]}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <h2 className="sd-display text-2xl font-bold leading-none">
              Combatant Slots ({activeCount}/4)
            </h2>

            <div className="flex flex-col gap-2.5">
              {ALL_PLAYER_SLOTS.map((slotId: PlayerSlotId, idx) => {
                const slot = activeRoom.slots[slotId];
                const isMine = slotId === net.localSlot;
                const isRoomHost = slotId === activeRoom.hostSlot;

                if (!slot) {
                  return (
                    <div
                      key={slotId}
                      className="sd-chamfer-sm flex min-h-[48px] items-center justify-between border border-dashed px-3 py-2"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-border)',
                      }}
                    >
                      <span className="sd-mono text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                        SLOT {idx + 1} · Open
                      </span>
                      {isHost && (
                        <button
                          type="button"
                          onClick={() =>
                            void networkClient.updateSlot({
                              targetSlot: slotId,
                              slotType: 'ai',
                              difficulty: 'medium',
                            })
                          }
                          className="sd-chamfer-sm sd-mono flex items-center gap-1 border px-2.5 py-1 text-[11px] font-bold uppercase"
                          style={{
                            backgroundColor: 'var(--sd-surface-alt)',
                            borderColor: 'var(--sd-accent-border)',
                            color: 'var(--sd-accent)',
                          }}
                        >
                          <Bot className="h-3 w-3" />
                          + AI Bot
                        </button>
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={slotId}
                    className="sd-chamfer-sm flex flex-col gap-2 border p-3"
                    style={{
                      backgroundColor: 'var(--sd-surface-alt)',
                      borderColor: isMine ? slot.colorHex : 'var(--sd-border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-3 w-3 shrink-0"
                          style={{ backgroundColor: slot.colorHex }}
                        />
                        {slot.type === 'human' ? (
                          <User className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Bot className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="sd-mono truncate text-xs font-bold">{slot.name}</span>
                        {isRoomHost && (
                          <span
                            className="sd-mono border px-1.5 py-0.5 text-[9px] font-bold"
                            style={{
                              borderColor: 'var(--sd-accent)',
                              color: 'var(--sd-accent)',
                            }}
                          >
                            HOST
                          </span>
                        )}
                        {slot.type === 'human' && !isRoomHost && (
                          <span
                            className="sd-mono text-[10px] font-bold uppercase"
                            style={{
                              color: slot.ready ? 'var(--sd-success)' : 'var(--sd-warning)',
                            }}
                          >
                            {slot.ready ? 'READY' : 'WAITING'}
                          </span>
                        )}
                      </div>

                      {slot.type === 'ai' && isHost && (
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`Difficulty for ${slot.name}`}
                            value={slot.difficulty}
                            onChange={(e) =>
                              void networkClient.updateSlot({
                                targetSlot: slotId,
                                difficulty: e.target.value as DifficultyId,
                              })
                            }
                            className="sd-mono h-8 border px-1.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text)',
                            }}
                          >
                            {difficulties.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            aria-label={`Remove AI ${slot.name}`}
                            onClick={() =>
                              void networkClient.updateSlot({
                                targetSlot: slotId,
                                slotType: 'open',
                              })
                            }
                            className="flex h-8 w-8 items-center justify-center border"
                            style={{
                              backgroundColor: 'var(--sd-bg)',
                              borderColor: 'var(--sd-border)',
                              color: 'var(--sd-text-muted)',
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {(isMine || (slot.type === 'ai' && isHost)) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {FACTION_PALETTE.map((c) => {
                          const selected =
                            slot.colorHex.toUpperCase() === c.hex.toUpperCase();
                          return (
                            <button
                              key={c.id}
                              type="button"
                              aria-label={`Color ${c.name}`}
                              onClick={() =>
                                void networkClient.updateSlot({
                                  targetSlot: slotId,
                                  colorHex: c.hex,
                                })
                              }
                              className="h-5 w-5"
                              style={{
                                backgroundColor: c.hex,
                                border: selected
                                  ? '2px solid var(--sd-text)'
                                  : '1px solid rgba(255,255,255,0.2)',
                              }}
                              title={c.name}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Staging Action Bar */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              {isHost ? (
                <>
                  <button
                    type="button"
                    data-testid="room-deploy-btn"
                    disabled={!canHostLaunch}
                    onClick={() => void networkClient.launchMatch()}
                    className="sd-chamfer-sm sd-display flex min-h-[48px] flex-1 items-center justify-center gap-2 px-5 text-2xl font-bold uppercase disabled:cursor-not-allowed disabled:opacity-45"
                    style={{
                      backgroundColor: 'var(--sd-accent)',
                      color: 'var(--sd-accent-text)',
                    }}
                  >
                    <Play className="h-4 w-4 fill-current" />
                    DEPLOY
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLeaveOrClose(true)}
                    className="sd-chamfer-sm sd-mono flex min-h-[48px] items-center gap-1.5 border px-4 text-xs font-bold uppercase"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-danger)',
                      color: 'var(--sd-danger)',
                    }}
                  >
                    <X className="h-4 w-4" />
                    Close Room
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void networkClient.updateSlot({
                        ready: !myRoomSlot?.ready,
                      })
                    }
                    className="sd-chamfer-sm sd-display flex min-h-[48px] flex-1 items-center justify-center gap-2 px-5 text-2xl font-bold uppercase"
                    style={{
                      backgroundColor: myRoomSlot?.ready
                        ? 'var(--sd-success)'
                        : 'var(--sd-accent)',
                      color: '#0B0F17',
                    }}
                  >
                    <Check className="h-4 w-4" />
                    {myRoomSlot?.ready ? 'Ready' : 'Mark Ready'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLeaveOrClose(false)}
                    className="sd-chamfer-sm sd-mono flex min-h-[48px] items-center gap-1.5 border px-4 text-xs font-bold uppercase"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border-strong)',
                      color: 'var(--sd-text)',
                    }}
                  >
                    <LogOut className="h-4 w-4" />
                    Leave
                  </button>
                </>
              )}
            </div>
          </TacticalFrame>

          {/* Right: Invite Friends + Theatre Preview */}
          <div className="flex flex-col gap-5 lg:col-span-6">
            <TacticalFrame className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="sd-display text-2xl font-bold leading-none">
                  Invite Friends
                </h2>
                {!auth.user && (
                  <Link
                    href="/auth"
                    className="sd-mono text-xs font-bold uppercase"
                    style={{ color: 'var(--sd-accent)' }}
                  >
                    Sign In to Invite
                  </Link>
                )}
              </div>

              {!auth.user ? (
                <p className="sd-mono text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                  Sign in with your Commander account to send 1-click room invites to friends.
                </p>
              ) : friends.length === 0 ? (
                <p className="sd-mono text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                  Add friends from your{' '}
                  <Link href="/profile" style={{ color: 'var(--sd-accent)' }}>
                    Profile
                  </Link>{' '}
                  to invite them directly to #{activeRoom.code}.
                </p>
              ) : (
                <div className="flex max-h-[190px] flex-col gap-1.5 overflow-y-auto">
                  {friends.map((f) => {
                    const sent = Boolean(invitedFriendIds[f.userId]);
                    return (
                      <div
                        key={f.userId}
                        className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                        }}
                      >
                        <span className="sd-mono text-xs font-bold">{f.username}</span>
                        <button
                          type="button"
                          disabled={sent}
                          onClick={() => void handleInviteFriend(f.userId)}
                          className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-3 text-[11px] font-bold uppercase whitespace-nowrap disabled:opacity-60"
                          style={{
                            backgroundColor: sent ? 'var(--sd-surface-alt)' : 'var(--sd-accent)',
                            borderColor: sent ? 'var(--sd-success)' : 'var(--sd-accent)',
                            color: sent ? 'var(--sd-success)' : 'var(--sd-accent-text)',
                          }}
                        >
                          {sent ? <Check className="h-3 w-3" /> : <Send className="h-3 w-3" />}
                          {sent ? 'Invited' : 'Invite'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </TacticalFrame>

            {gameType === 'sector_drop' ? (
              <div
                className="sd-chamfer flex min-h-[280px] flex-col overflow-hidden border sm:min-h-[340px]"
                style={{ borderColor: 'var(--sd-border)' }}
              >
                <ArchipelagoPreview
                  mapId={activeRoom.mapId}
                  worldSeed={activeRoom.worldSeed}
                  themeId={session.config.themeId}
                  mode={activeRoom.mode}
                  roster={previewRoster}
                  className="flex-1 p-3"
                />
                <div
                  className="sd-mono flex items-center justify-between border-t px-4 py-2 text-[11px] tabular-nums"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text-muted)',
                  }}
                >
                  <span>
                    {WORLD_PRESET_LIST.find((p) => p.id === activeRoom.mapId)?.name ??
                      activeRoom.mapId}
                  </span>
                  <span>Seed #{activeRoom.worldSeed}</span>
                </div>
              </div>
            ) : (
              <TacticalFrame className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Flame className="h-5 w-5" style={{ color: '#F43F5E' }} />
                  <h3 className="sd-display text-2xl font-bold leading-none">
                    HELL COMMAND OPERATION
                  </h3>
                </div>
                <p className="text-sm" style={{ color: 'var(--sd-text-muted)' }}>
                  Approve squad stratagems, target precision orbital drops, neutralize mortar batteries,
                  and hold extraction until exfiltration clears.
                </p>
              </TacticalFrame>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
