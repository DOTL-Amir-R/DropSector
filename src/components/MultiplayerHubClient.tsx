'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Flame,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Swords,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { authClient } from '@/lib/client/authClient';
import {
  MATCH_DURATION_LABELS,
  MATCH_DURATION_OPTIONS,
  type MatchDurationSec,
} from '@/src/config/economyConfig';
import { GAME_CONFIG, type GameModeId } from '@/src/config/gameConfig';
import { WORLD_PRESET_LIST } from '@/src/config/worldConfig';
import { networkClient } from '@/src/engine/NetworkClient';
import { sessionStore } from '@/src/store/sessionStore';
import { TacticalFrame } from './TacticalFrame';

export function MultiplayerHubClient() {
  const router = useRouter();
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

  const primaryPlayer =
    session.config.roster.find((s) => s.type === 'human') ?? session.config.roster[0];
  const displayCallsign = auth.user?.username || primaryPlayer.name;

  // Create Room state
  const [roomName, setRoomName] = useState('');
  const [gameType, setGameType] = useState<'sector_drop' | 'hell_command'>('sector_drop');
  const [sectorMode, setSectorMode] = useState<GameModeId>(session.config.mode);
  const [durationSec, setDurationSec] = useState<MatchDurationSec>(session.config.matchDurationSec);
  const [mapId, setMapId] = useState<string>(session.config.mapId);
  const [isPrivate, setIsPrivate] = useState(false);
  const [createPassword, setCreatePassword] = useState('');

  // Join by Code / Room Browser state
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [passwordTargetCode, setPasswordTargetCode] = useState<string | null>(null);
  const [joinPasswordInput, setJoinPasswordInput] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    sessionStore.hydrate();
    void authClient.refresh();
    networkClient.connect();
    void networkClient.refreshRooms();
    void networkClient.pingPresence(authClient.getSnapshot().user?.username);

    const timer = setInterval(() => {
      void networkClient.refreshRooms();
      void networkClient.pingPresence(authClient.getSnapshot().user?.username);
    }, 8000);

    return () => {
      clearInterval(timer);
    };
  }, []);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const effectiveName = roomName.trim() || `${displayCallsign}'S SECTOR`;
    const res = await networkClient.createRoom({
      hostName: displayCallsign,
      colorHex: primaryPlayer.colorHex,
      roomName: effectiveName,
      isPrivate,
      password: isPrivate ? createPassword : undefined,
      gameType,
      mode: sectorMode,
      mapId,
      worldSeed: session.config.worldSeed,
      matchDurationSec: durationSec,
    });
    if (!res.ok) {
      setActionError(res.error || 'Could not create room.');
      return;
    }
    const createdCode = networkClient.getSnapshot().activeRoom?.code;
    if (createdCode) {
      router.push(`/multiplayer/room/${createdCode}`);
    }
  };

  const handleJoinRoom = async (targetCode: string, requirePromptIfPrivate = false) => {
    const clean = targetCode.trim().toUpperCase();
    if (!clean) return;
    setActionError(null);

    if (requirePromptIfPrivate && passwordTargetCode !== clean) {
      setPasswordTargetCode(clean);
      setJoinPasswordInput('');
      return;
    }

    const res = await networkClient.joinRoom({
      code: clean,
      guestName: displayCallsign,
      colorHex: primaryPlayer.colorHex,
      password: passwordTargetCode === clean ? joinPasswordInput : undefined,
    });

    if (!res.ok) {
      if (res.requiresPassword && passwordTargetCode !== clean) {
        setPasswordTargetCode(clean);
        setJoinPasswordInput('');
      }
      setActionError(res.error || 'Could not join room.');
      return;
    }

    setPasswordTargetCode(null);
    setJoinPasswordInput('');
    router.push(`/multiplayer/room/${clean}`);
  };

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
        <header
          className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
          style={{ borderColor: 'var(--sd-border)' }}
        >
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="sd-chamfer-sm flex min-h-[42px] items-center gap-1.5 border px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 hover:opacity-85"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-4 w-4" />
              Main Menu
            </Link>
            <h1 className="sd-display text-3xl font-bold leading-none sm:text-4xl">
              MULTIPLAYER HUB
            </h1>
          </div>

          <div
            className="sd-chamfer-sm sd-mono flex h-10 items-center gap-3 border px-3 text-xs tabular-nums whitespace-nowrap shrink-0"
            style={{
              backgroundColor: 'var(--sd-surface)',
              borderColor: 'var(--sd-border)',
              color: 'var(--sd-text-muted)',
            }}
          >
            <span className="flex items-center gap-1.5" style={{ color: 'var(--sd-text)' }}>
              <Users className="h-3.5 w-3.5" style={{ color: 'var(--sd-accent)' }} />
              {net.onlineCount} Online
            </span>
            <span aria-hidden="true">·</span>
            <span className="flex items-center gap-1.5" style={{ color: 'var(--sd-accent)' }}>
              <Globe className="h-3.5 w-3.5" />
              {net.rooms.length} Open Rooms
            </span>
          </div>
        </header>

        {net.activeRoom && (
          <div
            className="sd-chamfer-sm flex flex-wrap items-center justify-between gap-3 border px-4 py-3"
            style={{
              backgroundColor: 'var(--sd-surface-alt)',
              borderColor: 'var(--sd-accent-border)',
            }}
          >
            <div className="sd-mono text-xs">
              Active Room Session: <strong>{net.activeRoom.roomName}</strong> (#{net.activeRoom.code})
            </div>
            <Link
              href={`/multiplayer/room/${net.activeRoom.code}`}
              className="sd-chamfer-sm sd-mono px-3 py-1.5 text-xs font-bold uppercase whitespace-nowrap"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              Rejoin Room
            </Link>
          </div>
        )}

        {(actionError || net.lastError) && (
          <div
            role="alert"
            className="sd-chamfer-sm sd-mono flex items-center justify-between gap-2 border px-4 py-2.5 text-xs font-semibold"
            style={{
              backgroundColor: 'rgba(244, 63, 94, 0.14)',
              borderColor: 'var(--sd-danger)',
              color: 'var(--sd-danger)',
            }}
          >
            <span>{actionError || net.lastError}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => {
                setActionError(null);
                networkClient.clearError();
              }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Left: Create Room & Join by Code */}
          <div className="flex flex-col gap-5 lg:col-span-5">
            <TacticalFrame className="flex flex-col gap-4">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Create Room
              </h2>
              <form onSubmit={(e) => void handleCreateRoom(e)} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Room Name
                  <input
                    type="text"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder={`${displayCallsign}'S SECTOR`}
                    maxLength={36}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                    Game Mode
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setGameType('sector_drop')}
                      className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border text-xs font-bold uppercase whitespace-nowrap"
                      style={{
                        backgroundColor:
                          gameType === 'sector_drop' ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor:
                          gameType === 'sector_drop' ? 'var(--sd-accent)' : 'var(--sd-border)',
                        color:
                          gameType === 'sector_drop' ? 'var(--sd-accent)' : 'var(--sd-text)',
                      }}
                    >
                      <Swords className="h-3.5 w-3.5" />
                      Sector Drop
                    </button>
                    <button
                      type="button"
                      onClick={() => setGameType('hell_command')}
                      className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border text-xs font-bold uppercase whitespace-nowrap"
                      style={{
                        backgroundColor:
                          gameType === 'hell_command'
                            ? 'rgba(244, 63, 94, 0.14)'
                            : 'var(--sd-bg)',
                        borderColor:
                          gameType === 'hell_command' ? '#F43F5E' : 'var(--sd-border)',
                        color:
                          gameType === 'hell_command' ? '#FB7185' : 'var(--sd-text)',
                      }}
                    >
                      <Flame className="h-3.5 w-3.5" />
                      Hell Command
                    </button>
                  </div>
                </div>

                {gameType === 'sector_drop' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                      Ruleset
                      <select
                        value={sectorMode}
                        onChange={(e) => setSectorMode(e.target.value as GameModeId)}
                        className="sd-mono h-9 border px-2 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                          color: 'var(--sd-text)',
                        }}
                      >
                        {Object.values(GAME_CONFIG.modes).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                      Theatre
                      <select
                        value={mapId}
                        onChange={(e) => setMapId(e.target.value)}
                        className="sd-mono h-9 border px-2 text-xs font-semibold"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                          color: 'var(--sd-text)',
                        }}
                      >
                        {WORLD_PRESET_LIST.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                    Match Timer
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {MATCH_DURATION_OPTIONS.map((sec) => {
                      const active = durationSec === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setDurationSec(sec)}
                          className="sd-chamfer-sm sd-mono h-9 border text-xs font-bold tabular-nums"
                          style={{
                            backgroundColor: active ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                            borderColor: active ? 'var(--sd-accent)' : 'var(--sd-border)',
                            color: active ? 'var(--sd-accent)' : 'var(--sd-text)',
                          }}
                        >
                          {MATCH_DURATION_LABELS[sec]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsPrivate(false)}
                      className="sd-chamfer-sm sd-mono flex h-9 items-center justify-center gap-1.5 border text-xs font-bold uppercase"
                      style={{
                        backgroundColor: !isPrivate ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor: !isPrivate ? 'var(--sd-accent)' : 'var(--sd-border)',
                        color: !isPrivate ? 'var(--sd-accent)' : 'var(--sd-text)',
                      }}
                    >
                      <Unlock className="h-3.5 w-3.5" />
                      Public
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsPrivate(true)}
                      className="sd-chamfer-sm sd-mono flex h-9 items-center justify-center gap-1.5 border text-xs font-bold uppercase"
                      style={{
                        backgroundColor: isPrivate ? 'var(--sd-surface-alt)' : 'var(--sd-bg)',
                        borderColor: isPrivate ? 'var(--sd-warning)' : 'var(--sd-border)',
                        color: isPrivate ? 'var(--sd-warning)' : 'var(--sd-text)',
                      }}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Private
                    </button>
                  </div>

                  {isPrivate && (
                    <input
                      type="password"
                      required
                      minLength={2}
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Room password (2+ chars)"
                      className="sd-mono h-10 border px-3 text-sm"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-warning)',
                        color: 'var(--sd-text)',
                      }}
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={net.busy}
                  data-testid="create-room-submit"
                  className="sd-chamfer-sm sd-display mt-1 flex min-h-[46px] items-center justify-center gap-2 text-xl font-bold uppercase disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  <Plus className="h-4 w-4" />
                  {net.busy ? 'Creating...' : 'Create Room'}
                </button>
              </form>
            </TacticalFrame>

            <TacticalFrame className="flex flex-col gap-3">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Join by Code
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleJoinRoom(joinCodeInput, false);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  required
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  placeholder="ROOM CODE"
                  maxLength={8}
                  className="sd-mono h-10 flex-1 border px-3 text-sm font-bold uppercase"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
                <button
                  type="submit"
                  disabled={net.busy}
                  className="sd-chamfer-sm sd-mono h-10 px-4 text-xs font-bold uppercase whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--sd-surface-alt)',
                    borderColor: 'var(--sd-accent-border)',
                    color: 'var(--sd-accent)',
                  }}
                >
                  Join
                </button>
              </form>
            </TacticalFrame>
          </div>

          {/* Right: Live Room Browser */}
          <TacticalFrame className="flex flex-col gap-4 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Live Room Browser
              </h2>
              <button
                type="button"
                onClick={() => void networkClient.refreshRooms()}
                className="sd-chamfer-sm sd-mono flex h-9 items-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap shrink-0 hover:opacity-90"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: 'var(--sd-border)',
                  color: 'var(--sd-text)',
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            {passwordTargetCode && (
              <div
                className="sd-chamfer-sm flex flex-wrap items-center gap-2 border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--sd-bg)',
                  borderColor: 'var(--sd-warning)',
                }}
              >
                <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sd-warning)' }} />
                <span className="sd-mono text-xs font-bold">#{passwordTargetCode} Password:</span>
                <input
                  type="password"
                  value={joinPasswordInput}
                  onChange={(e) => setJoinPasswordInput(e.target.value)}
                  placeholder="Enter password"
                  className="sd-mono h-8 flex-1 border px-2 text-xs"
                  style={{
                    backgroundColor: 'var(--sd-surface)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => void handleJoinRoom(passwordTargetCode, false)}
                  className="sd-chamfer-sm sd-mono h-8 px-3 text-xs font-bold uppercase"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  Enter
                </button>
                <button
                  type="button"
                  aria-label="Cancel password entry"
                  onClick={() => {
                    setPasswordTargetCode(null);
                    setJoinPasswordInput('');
                  }}
                >
                  <X className="h-4 w-4" style={{ color: 'var(--sd-text-muted)' }} />
                </button>
              </div>
            )}

            <div className="flex flex-col gap-2" data-testid="mp-room-browser">
              {net.rooms.length === 0 ? (
                <div
                  className="sd-mono border px-4 py-8 text-center text-xs"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text-muted)',
                  }}
                >
                  No open rooms right now — create one on the left to host.
                </div>
              ) : (
                net.rooms.map((r) => (
                  <div
                    key={r.code}
                    className="sd-chamfer-sm flex flex-wrap items-center justify-between gap-3 border px-4 py-3"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {r.isPrivate && (
                          <Lock className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sd-warning)' }} />
                        )}
                        <span className="sd-mono truncate text-sm font-bold">{r.roomName}</span>
                        <span className="sd-mono text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                          #{r.code}
                        </span>
                      </div>
                      <div className="sd-mono mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--sd-text-muted)' }}>
                        {r.playerCount}/{r.maxPlayers} Commanders ·{' '}
                        {r.gameType === 'hell_command' ? 'HELL COMMAND' : `SECTOR DROP (${GAME_CONFIG.modes[r.mode].label})`}{' '}
                        · {MATCH_DURATION_LABELS[r.matchDurationSec]}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={net.busy || r.playerCount >= r.maxPlayers}
                      onClick={() => void handleJoinRoom(r.code, r.isPrivate)}
                      className="sd-chamfer-sm sd-mono h-9 shrink-0 border px-4 text-xs font-bold uppercase whitespace-nowrap disabled:opacity-40"
                      style={{
                        backgroundColor: 'var(--sd-surface-alt)',
                        borderColor: 'var(--sd-accent-border)',
                        color: 'var(--sd-accent)',
                      }}
                    >
                      {r.playerCount >= r.maxPlayers ? 'Full' : 'Join'}
                    </button>
                  </div>
                ))
              )}
            </div>
          </TacticalFrame>
        </div>
      </div>
    </main>
  );
}
