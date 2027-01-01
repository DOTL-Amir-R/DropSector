'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Check,
  History,
  LogIn,
  LogOut,
  Mail,
  Search,
  Settings,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  authClient,
  type FriendsOverview,
  type PlayerSearchResult,
} from '@/lib/client/authClient';
import type { MatchHistoryRecord } from '@/lib/replay/types';
import { networkClient } from '@/src/engine/NetworkClient';
import { sessionStore } from '@/src/store/sessionStore';
import { TacticalFrame } from './TacticalFrame';

type ProfileTab = 'overview' | 'friends' | 'invites' | 'settings';

export function ProfileClient() {
  const router = useRouter();
  const auth = useSyncExternalStore(
    authClient.subscribe,
    authClient.getSnapshot,
    authClient.getServerSnapshot,
  );

  const [tab, setTab] = useState<ProfileTab>('overview');
  const [matches, setMatches] = useState<MatchHistoryRecord[]>([]);
  const [friendsData, setFriendsData] = useState<FriendsOverview>({
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    roomInvites: [],
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlayerSearchResult[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Settings form
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [settingsFeedback, setSettingsFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadData = useCallback(async () => {
    const [mRes, fRes] = await Promise.all([
      authClient.fetchMatches(30),
      authClient.fetchFriends(),
    ]);
    if (mRes.ok) setMatches(mRes.matches);
    if (fRes.ok) setFriendsData(fRes.data);
  }, []);

  useEffect(() => {
    void authClient.refresh().then((snap) => {
      if (snap.user) {
        setNewUsername(snap.user.username);
        setNewEmail(snap.user.email ?? '');
        void loadData();
      }
    });
  }, [loadData]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    const res = await authClient.searchPlayers(searchQuery);
    if (!res.ok) {
      setStatusMessage(res.error || 'Search failed.');
      return;
    }
    setSearchResults(res.users);
  };

  const handleSendRequest = async (userId: string) => {
    setBusyId(userId);
    setStatusMessage(null);
    const res = await authClient.sendFriendRequest({ targetUserId: userId });
    setBusyId(null);
    if (!res.ok) {
      setStatusMessage(res.error || 'Could not send friend request.');
      return;
    }
    await Promise.all([loadData(), authClient.searchPlayers(searchQuery).then((r) => r.ok && setSearchResults(r.users))]);
  };

  const handleRespondFriend = async (
    friendshipId: string,
    action: 'accept' | 'decline' | 'cancel' | 'remove',
  ) => {
    setBusyId(friendshipId);
    await authClient.respondFriendRequest(friendshipId, action);
    setBusyId(null);
    await loadData();
  };

  const handleAcceptInvite = async (inviteId: string, roomCode: string) => {
    setBusyId(inviteId);
    await authClient.respondRoomInvite(inviteId, 'accepted');
    const color = sessionStore.getPrimaryPlayerColor();
    const guestName = auth.user?.username || 'COMMANDER';
    await networkClient.joinRoom({ code: roomCode, guestName, colorHex: color });
    setBusyId(null);
    router.push(`/multiplayer/room/${roomCode}`);
  };

  const handleDismissInvite = async (inviteId: string) => {
    setBusyId(inviteId);
    await authClient.respondRoomInvite(inviteId, 'dismissed');
    setBusyId(null);
    await loadData();
  };

  const handleUpdateSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsFeedback(null);
    setBusyId('settings');
    const res = await authClient.updateProfile({
      recoveryCode,
      username: newUsername,
      email: newEmail,
      newPassword: newPassword || undefined,
      repeatPassword: newPassword ? repeatPassword : undefined,
    });
    setBusyId(null);
    if (!res.ok) {
      setSettingsFeedback({ ok: false, msg: res.error || 'Update failed.' });
      return;
    }
    setRecoveryCode('');
    setNewPassword('');
    setRepeatPassword('');
    setSettingsFeedback({ ok: true, msg: 'Account profile updated.' });
  };

  if (auth.hydrated && !auth.user) {
    return (
      <main className="sd-bg-grid flex min-h-screen w-full items-center justify-center px-4 py-8">
        <TacticalFrame className="flex w-full max-w-md flex-col gap-4 text-center">
          <h1 className="sd-display text-4xl font-bold">COMMANDER PROFILE</h1>
          <p className="text-sm" style={{ color: 'var(--sd-text-muted)' }}>
            Sign in or register to view match history, manage friends, and receive room invites.
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <Link
              href="/auth"
              className="sd-chamfer-sm sd-display flex min-h-[44px] items-center gap-2 px-5 py-2 text-xl font-bold"
              style={{
                backgroundColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              <LogIn className="h-4 w-4" />
              Login / Register
            </Link>
            <Link
              href="/"
              className="sd-chamfer-sm flex min-h-[44px] items-center gap-2 border px-4 py-2 text-sm font-semibold"
              style={{
                backgroundColor: 'var(--sd-surface-alt)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text)',
              }}
            >
              <ArrowLeft className="h-4 w-4" />
              Continue as Guest
            </Link>
          </div>
        </TacticalFrame>
      </main>
    );
  }

  const totalMatches = auth.stats?.totalMatches ?? 0;
  const wins = auth.stats?.wins ?? 0;
  const losses = auth.stats?.losses ?? 0;
  const winRate = totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0;

  return (
    <main className="sd-bg-grid min-h-screen w-full px-4 py-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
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
              {auth.user?.username ?? 'PROFILE'}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/multiplayer"
              className="sd-chamfer-sm sd-mono flex h-10 items-center border px-3.5 text-xs font-bold uppercase whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-accent)',
                borderColor: 'var(--sd-accent)',
                color: 'var(--sd-accent-text)',
              }}
            >
              Multiplayer Hub
            </Link>
            <button
              type="button"
              onClick={() => void authClient.logout().then(() => router.push('/'))}
              className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap shrink-0"
              style={{
                backgroundColor: 'var(--sd-surface)',
                borderColor: 'var(--sd-border)',
                color: 'var(--sd-text-muted)',
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </header>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap"
            style={{
              backgroundColor: tab === 'overview' ? 'var(--sd-surface-alt)' : 'var(--sd-surface)',
              borderColor: tab === 'overview' ? 'var(--sd-accent)' : 'var(--sd-border)',
              color: tab === 'overview' ? 'var(--sd-accent)' : 'var(--sd-text)',
            }}
          >
            <History className="h-3.5 w-3.5" />
            Match History
          </button>

          <button
            type="button"
            onClick={() => setTab('friends')}
            className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap"
            style={{
              backgroundColor: tab === 'friends' ? 'var(--sd-surface-alt)' : 'var(--sd-surface)',
              borderColor: tab === 'friends' ? 'var(--sd-accent)' : 'var(--sd-border)',
              color: tab === 'friends' ? 'var(--sd-accent)' : 'var(--sd-text)',
            }}
          >
            <Users className="h-3.5 w-3.5" />
            Friends ({friendsData.friends.length})
          </button>

          <button
            type="button"
            onClick={() => setTab('invites')}
            className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap"
            style={{
              backgroundColor: tab === 'invites' ? 'var(--sd-surface-alt)' : 'var(--sd-surface)',
              borderColor: tab === 'invites' ? 'var(--sd-accent)' : 'var(--sd-border)',
              color: tab === 'invites' ? 'var(--sd-accent)' : 'var(--sd-text)',
            }}
          >
            <Mail className="h-3.5 w-3.5" />
            Invites ({friendsData.roomInvites.length})
          </button>

          <button
            type="button"
            onClick={() => setTab('settings')}
            className="sd-chamfer-sm sd-mono flex h-10 items-center justify-center gap-1.5 border px-3 text-xs font-bold uppercase whitespace-nowrap"
            style={{
              backgroundColor: tab === 'settings' ? 'var(--sd-surface-alt)' : 'var(--sd-surface)',
              borderColor: tab === 'settings' ? 'var(--sd-accent)' : 'var(--sd-border)',
              color: tab === 'settings' ? 'var(--sd-accent)' : 'var(--sd-text)',
            }}
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </button>
        </div>

        {/* Tab 1: Overview & Match History */}
        {tab === 'overview' && (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <TacticalFrame className="flex flex-col gap-1 p-4">
                <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                  Total Matches
                </span>
                <span className="sd-mono text-3xl font-bold leading-none tabular-nums">
                  {totalMatches}
                </span>
              </TacticalFrame>
              <TacticalFrame className="flex flex-col gap-1 p-4">
                <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                  Wins
                </span>
                <span
                  className="sd-mono text-3xl font-bold leading-none tabular-nums"
                  style={{ color: 'var(--sd-success)' }}
                >
                  {wins}
                </span>
              </TacticalFrame>
              <TacticalFrame className="flex flex-col gap-1 p-4">
                <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                  Losses
                </span>
                <span
                  className="sd-mono text-3xl font-bold leading-none tabular-nums"
                  style={{ color: 'var(--sd-danger)' }}
                >
                  {losses}
                </span>
              </TacticalFrame>
              <TacticalFrame className="flex flex-col gap-1 p-4">
                <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                  Win Rate
                </span>
                <span
                  className="sd-mono text-3xl font-bold leading-none tabular-nums"
                  style={{ color: 'var(--sd-accent)' }}
                >
                  {winRate}%
                </span>
              </TacticalFrame>
            </div>

            <TacticalFrame className="flex flex-col gap-3">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Recent Operations
              </h2>
              {matches.length === 0 ? (
                <p className="sd-mono py-6 text-center text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                  No recorded matches yet. Finish a match in Sector Drop or Hell Command.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  {matches.map((m) => (
                    <div
                      key={m.id}
                      className="sd-chamfer-sm flex flex-wrap items-center justify-between gap-3 border px-3.5 py-2.5"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-border)',
                      }}
                    >
                      <div className="flex items-center gap-3">
                        <Trophy
                          className="h-4 w-4 shrink-0"
                          style={{
                            color:
                              m.result === 'victory'
                                ? 'var(--sd-success)'
                                : m.result === 'draw'
                                  ? 'var(--sd-warning)'
                                  : 'var(--sd-danger)',
                          }}
                        />
                        <div>
                          <div className="sd-mono text-xs font-bold uppercase">
                            {m.mapName} · {m.result}
                          </div>
                          <div className="sd-mono text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                            {m.mode} · {m.isMultiplayer ? 'Multiplayer' : 'Solo'} ·{' '}
                            {Math.round(m.durationSec)}s
                          </div>
                        </div>
                      </div>
                      <span
                        className="sd-mono text-[11px] tabular-nums"
                        style={{ color: 'var(--sd-text-muted)' }}
                      >
                        {new Date(m.endedAt).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </TacticalFrame>
          </div>
        )}

        {/* Tab 2: Friends & Search */}
        {tab === 'friends' && (
          <div className="grid gap-5 lg:grid-cols-12">
            <TacticalFrame className="flex flex-col gap-4 lg:col-span-5">
              <h2 className="sd-display text-2xl font-bold leading-none">
                Find Commanders
              </h2>
              <form onSubmit={(e) => void handleSearch(e)} className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search username..."
                  minLength={2}
                  className="sd-mono h-10 flex-1 border px-3 text-sm"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
                <button
                  type="submit"
                  className="sd-chamfer-sm sd-mono flex h-10 items-center gap-1.5 px-3.5 text-xs font-bold uppercase whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--sd-accent)',
                    color: 'var(--sd-accent-text)',
                  }}
                >
                  <Search className="h-3.5 w-3.5" />
                  Search
                </button>
              </form>

              {statusMessage && (
                <p className="sd-mono text-xs" style={{ color: 'var(--sd-warning)' }}>
                  {statusMessage}
                </p>
              )}

              <div className="flex flex-col gap-2">
                {searchResults.map((u) => (
                  <div
                    key={u.id}
                    className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                    }}
                  >
                    <span className="sd-mono text-xs font-bold">{u.username}</span>
                    {u.relation === 'none' ? (
                      <button
                        type="button"
                        disabled={busyId === u.id}
                        onClick={() => void handleSendRequest(u.id)}
                        className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2.5 text-[11px] font-bold uppercase whitespace-nowrap shrink-0"
                        style={{
                          backgroundColor: 'var(--sd-surface-alt)',
                          borderColor: 'var(--sd-accent-border)',
                          color: 'var(--sd-accent)',
                        }}
                      >
                        <UserPlus className="h-3 w-3" />
                        Add Friend
                      </button>
                    ) : (
                      <span className="sd-mono text-[10px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                        {u.relation.replace('_', ' ')}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </TacticalFrame>

            <div className="flex flex-col gap-5 lg:col-span-7">
              {friendsData.incomingRequests.length > 0 && (
                <TacticalFrame className="flex flex-col gap-3">
                  <h2 className="sd-display text-2xl font-bold leading-none">
                    Incoming Requests
                  </h2>
                  {friendsData.incomingRequests.map((req) => (
                    <div
                      key={req.friendshipId}
                      className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                      style={{
                        backgroundColor: 'var(--sd-bg)',
                        borderColor: 'var(--sd-accent-border)',
                      }}
                    >
                      <span className="sd-mono text-xs font-bold">{req.username}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === req.friendshipId}
                          onClick={() => void handleRespondFriend(req.friendshipId, 'accept')}
                          className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 px-2.5 text-[11px] font-bold uppercase"
                          style={{
                            backgroundColor: 'var(--sd-success)',
                            color: '#0B0F17',
                          }}
                        >
                          <Check className="h-3 w-3" />
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.friendshipId}
                          onClick={() => void handleRespondFriend(req.friendshipId, 'decline')}
                          className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2.5 text-[11px] font-bold uppercase"
                          style={{
                            borderColor: 'var(--sd-border)',
                            color: 'var(--sd-text-muted)',
                          }}
                        >
                          <X className="h-3 w-3" />
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </TacticalFrame>
              )}

              <TacticalFrame className="flex flex-col gap-3">
                <h2 className="sd-display text-2xl font-bold leading-none">
                  Accepted Friends ({friendsData.friends.length})
                </h2>
                {friendsData.friends.length === 0 ? (
                  <p className="sd-mono py-4 text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                    No friends added yet.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {friendsData.friends.map((f) => (
                      <div
                        key={f.friendshipId}
                        className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                        }}
                      >
                        <span className="sd-mono text-xs font-bold">{f.username}</span>
                        <button
                          type="button"
                          disabled={busyId === f.friendshipId}
                          onClick={() => void handleRespondFriend(f.friendshipId, 'remove')}
                          className="sd-chamfer-sm sd-mono flex h-8 items-center gap-1 border px-2.5 text-[11px] uppercase"
                          style={{
                            borderColor: 'var(--sd-border)',
                            color: 'var(--sd-danger)',
                          }}
                        >
                          <UserMinus className="h-3 w-3" />
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {friendsData.outgoingRequests.length > 0 && (
                  <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: 'var(--sd-border)' }}>
                    <span className="sd-mono text-[11px] uppercase" style={{ color: 'var(--sd-text-muted)' }}>
                      Outgoing Requests
                    </span>
                    {friendsData.outgoingRequests.map((req) => (
                      <div
                        key={req.friendshipId}
                        className="sd-chamfer-sm flex items-center justify-between gap-2 border px-3 py-2"
                        style={{
                          backgroundColor: 'var(--sd-bg)',
                          borderColor: 'var(--sd-border)',
                        }}
                      >
                        <span className="sd-mono text-xs">{req.username}</span>
                        <button
                          type="button"
                          disabled={busyId === req.friendshipId}
                          onClick={() => void handleRespondFriend(req.friendshipId, 'cancel')}
                          className="sd-mono text-[11px] uppercase"
                          style={{ color: 'var(--sd-text-muted)' }}
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </TacticalFrame>
            </div>
          </div>
        )}

        {/* Tab 3: Room Invites */}
        {tab === 'invites' && (
          <TacticalFrame className="flex flex-col gap-3">
            <h2 className="sd-display text-2xl font-bold leading-none">
              Active Room Invites
            </h2>
            {friendsData.roomInvites.length === 0 ? (
              <p className="sd-mono py-6 text-center text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                No active room invites right now.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {friendsData.roomInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="sd-chamfer-sm flex flex-wrap items-center justify-between gap-3 border px-4 py-3"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-accent-border)',
                    }}
                  >
                    <div>
                      <div className="sd-mono text-xs font-bold">
                        {inv.senderUsername} invited you to #{inv.roomCode}
                      </div>
                      <div className="sd-mono text-[11px]" style={{ color: 'var(--sd-text-muted)' }}>
                        {inv.multiplayerType === 'hell_command' ? 'HELL COMMAND' : 'SECTOR DROP'}
                        {inv.mapName ? ` · ${inv.mapName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === inv.id}
                        onClick={() => void handleAcceptInvite(inv.id, inv.roomCode)}
                        className="sd-chamfer-sm sd-mono h-9 px-3.5 text-xs font-bold uppercase whitespace-nowrap shrink-0"
                        style={{
                          backgroundColor: 'var(--sd-accent)',
                          color: 'var(--sd-accent-text)',
                        }}
                      >
                        Accept &amp; Join
                      </button>
                      <button
                        type="button"
                        disabled={busyId === inv.id}
                        onClick={() => void handleDismissInvite(inv.id)}
                        className="sd-chamfer-sm sd-mono h-9 border px-3 text-xs uppercase whitespace-nowrap shrink-0"
                        style={{
                          borderColor: 'var(--sd-border)',
                          color: 'var(--sd-text-muted)',
                        }}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </TacticalFrame>
        )}

        {/* Tab 4: Account Settings */}
        {tab === 'settings' && (
          <TacticalFrame className="flex max-w-xl flex-col gap-4">
            <h2 className="sd-display text-2xl font-bold leading-none">
              Account Security &amp; Settings
            </h2>
            <p className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
              Enter your saved Recovery Code to update your username, email, or password.
            </p>
            {settingsFeedback && (
              <div
                className="sd-chamfer-sm sd-mono border px-3 py-2 text-xs font-semibold"
                style={{
                  borderColor: settingsFeedback.ok ? 'var(--sd-success)' : 'var(--sd-danger)',
                  color: settingsFeedback.ok ? 'var(--sd-success)' : 'var(--sd-danger)',
                }}
              >
                {settingsFeedback.msg}
              </div>
            )}
            <form onSubmit={(e) => void handleUpdateSettings(e)} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                Recovery Code (required)
                <input
                  type="text"
                  required
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  className="sd-mono h-10 border px-3 text-sm uppercase"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                Username
                <input
                  type="text"
                  required
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="sd-mono h-10 border px-3 text-sm"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                Email (optional)
                <input
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="sd-mono h-10 border px-3 text-sm"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                New Password (leave blank to keep current)
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="sd-mono h-10 border px-3 text-sm"
                  style={{
                    backgroundColor: 'var(--sd-bg)',
                    borderColor: 'var(--sd-border)',
                    color: 'var(--sd-text)',
                  }}
                />
              </label>
              {newPassword && (
                <label className="flex flex-col gap-1.5 text-xs font-medium" style={{ color: 'var(--sd-text-muted)' }}>
                  Confirm New Password
                  <input
                    type="password"
                    value={repeatPassword}
                    onChange={(e) => setRepeatPassword(e.target.value)}
                    className="sd-mono h-10 border px-3 text-sm"
                    style={{
                      backgroundColor: 'var(--sd-bg)',
                      borderColor: 'var(--sd-border)',
                      color: 'var(--sd-text)',
                    }}
                  />
                </label>
              )}
              <button
                type="submit"
                disabled={busyId === 'settings'}
                className="sd-chamfer-sm sd-display mt-1 min-h-[46px] text-xl font-bold uppercase disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--sd-accent)',
                  color: 'var(--sd-accent-text)',
                }}
              >
                {busyId === 'settings' ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </TacticalFrame>
        )}
      </div>
    </main>
  );
}
