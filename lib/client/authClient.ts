'use client';

import { isNativeApkRuntime, resolveApiUrl } from '@/backend/clientConfig';
import type { MatchHistoryRecord, RecordMatchRequestBody } from '@/lib/replay/types';
import { GAME_CONFIG } from '@/src/config/gameConfig';
import { sessionStore } from '@/src/store/sessionStore';

export interface AuthUser {
  id: string;
  username: string;
  createdAt: number;
  email?: string;
}

export interface AuthStats {
  totalMatches: number;
  wins: number;
  losses: number;
}

export interface FriendEntry {
  friendshipId: string;
  userId: string;
  username: string;
  since: number;
}

export interface FriendRequestEntry {
  friendshipId: string;
  userId: string;
  username: string;
  createdAt: number;
}

export interface RoomInviteEntry {
  id: string;
  roomCode: string;
  multiplayerType: 'sector_drop' | 'hell_command';
  mapName: string;
  senderId: string;
  senderUsername: string;
  createdAt: number;
  expiresAt: number;
}

export interface FriendsOverview {
  friends: FriendEntry[];
  incomingRequests: FriendRequestEntry[];
  outgoingRequests: FriendRequestEntry[];
  roomInvites: RoomInviteEntry[];
}

export interface PlayerSearchResult {
  id: string;
  username: string;
  relation: 'none' | 'accepted' | 'pending_outgoing' | 'pending_incoming';
  friendshipId: string | null;
}

export interface AuthSnapshot {
  user: AuthUser | null;
  stats: AuthStats | null;
  pendingFriendRequests: number;
  pendingInvites: number;
  loading: boolean;
  hydrated: boolean;
}

const NATIVE_TOKEN_KEY = 'sector_drop_native_session_token_v1';

const SERVER_SNAPSHOT: AuthSnapshot = {
  user: null,
  stats: null,
  pendingFriendRequests: 0,
  pendingInvites: 0,
  loading: false,
  hydrated: false,
};

function syncCallsignWithUser(user: AuthUser | null): void {
  if (!user || typeof window === 'undefined') return;
  const cfg = sessionStore.getSnapshot().config;
  const primary = cfg.roster.find((r) => r.type === 'human') ?? cfg.roster[0];
  if (!primary) return;
  const normalizedName = user.username.slice(0, 14).toUpperCase();
  if (
    primary.name === GAME_CONFIG.defaults.playerCallsign ||
    primary.name.startsWith('PLAYER-')
  ) {
    if (primary.name !== normalizedName) {
      sessionStore.updateRosterSlot(primary.id, { name: normalizedName });
    }
  }
}

class AuthClient {
  private snapshot: AuthSnapshot = SERVER_SNAPSHOT;
  private listeners = new Set<() => void>();
  private memoryToken: string | null = null;
  private refreshPromise: Promise<AuthSnapshot> | null = null;
  private recordedMatchKeys = new Set<string>();

  private loadNativeTokenIfNeeded(): void {
    if (this.memoryToken || typeof window === 'undefined') return;
    if (!isNativeApkRuntime()) return;
    try {
      const saved = window.localStorage.getItem(NATIVE_TOKEN_KEY);
      if (saved && saved.trim().length >= 16) {
        this.memoryToken = saved.trim();
      }
    } catch {
      // Ignore storage errors
    }
  }

  private setSessionToken(token: string | null): void {
    this.memoryToken = token && token.trim().length >= 16 ? token.trim() : null;
    if (typeof window === 'undefined') return;
    if (!isNativeApkRuntime()) return;
    try {
      if (this.memoryToken) {
        window.localStorage.setItem(NATIVE_TOKEN_KEY, this.memoryToken);
      } else {
        window.localStorage.removeItem(NATIVE_TOKEN_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private buildHeaders(extra?: Record<string, string>): HeadersInit {
    this.loadNativeTokenIfNeeded();
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      ...extra,
    };
    if (this.memoryToken) {
      headers['Authorization'] = `Bearer ${this.memoryToken}`;
    }
    return headers;
  }

  private updateSnapshot(patch: Partial<AuthSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): AuthSnapshot => this.snapshot;
  public getServerSnapshot = (): AuthSnapshot => SERVER_SNAPSHOT;

  public async refresh(force = false): Promise<AuthSnapshot> {
    if (typeof window === 'undefined') return this.snapshot;
    if (!force && this.refreshPromise) return this.refreshPromise;

    this.updateSnapshot({ loading: true });

    const run = async (): Promise<AuthSnapshot> => {
      try {
        const res = await fetch(resolveApiUrl('/api/auth/me'), {
          method: 'GET',
          credentials: 'include',
          headers: this.buildHeaders(),
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as {
          user?: AuthUser | null;
          stats?: AuthStats | null;
          pendingFriendRequests?: number;
          pendingInvites?: number;
        } | null;

        if (!res.ok || !data) {
          this.updateSnapshot({ loading: false, hydrated: true });
          return this.snapshot;
        }

        const nextUser = data.user ?? null;
        if (!nextUser) {
          this.setSessionToken(null);
        } else {
          syncCallsignWithUser(nextUser);
        }

        this.updateSnapshot({
          user: nextUser,
          stats: data.stats ?? null,
          pendingFriendRequests: Number(data.pendingFriendRequests ?? 0),
          pendingInvites: Number(data.pendingInvites ?? 0),
          loading: false,
          hydrated: true,
        });
        return this.snapshot;
      } catch {
        this.updateSnapshot({ loading: false, hydrated: true });
        return this.snapshot;
      } finally {
        this.refreshPromise = null;
      }
    };

    this.refreshPromise = run();
    return this.refreshPromise;
  }

  public async login(params: {
    username: string;
    password: string;
  }): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/login'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        user?: AuthUser;
        token?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.user) {
        return { ok: false, error: data?.error || 'Could not log in.' };
      }

      if (data.token) {
        this.setSessionToken(data.token);
      }
      syncCallsignWithUser(data.user);
      this.updateSnapshot({ user: data.user, hydrated: true });
      void this.refresh(true);
      return { ok: true, user: data.user };
    } catch {
      return { ok: false, error: 'Network error while logging in.' };
    }
  }

  public async register(params: {
    username: string;
    password: string;
    repeatPassword?: string;
    email?: string;
  }): Promise<{
    ok: boolean;
    user?: AuthUser;
    recoveryCode?: string;
    error?: string;
  }> {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/register'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        user?: AuthUser;
        token?: string;
        recoveryCode?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.user) {
        return { ok: false, error: data?.error || 'Registration failed.' };
      }

      if (data.token) {
        this.setSessionToken(data.token);
      }
      syncCallsignWithUser(data.user);
      this.updateSnapshot({ user: data.user, hydrated: true });
      void this.refresh(true);
      return {
        ok: true,
        user: data.user,
        recoveryCode: data.recoveryCode,
      };
    } catch {
      return { ok: false, error: 'Network error while creating account.' };
    }
  }

  public async recover(params: {
    recoveryCode: string;
    username?: string;
    newPassword?: string;
    repeatPassword?: string;
  }): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/recover'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        user?: AuthUser;
        token?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.user) {
        return { ok: false, error: data?.error || 'Account recovery failed.' };
      }

      if (data.token) {
        this.setSessionToken(data.token);
      }
      syncCallsignWithUser(data.user);
      this.updateSnapshot({ user: data.user, hydrated: true });
      void this.refresh(true);
      return { ok: true, user: data.user };
    } catch {
      return { ok: false, error: 'Network error while recovering account.' };
    }
  }

  public async updateProfile(params: {
    recoveryCode: string;
    username?: string;
    email?: string;
    newPassword?: string;
    repeatPassword?: string;
  }): Promise<{ ok: boolean; user?: AuthUser; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/auth/profile'), {
        method: 'PATCH',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        user?: AuthUser;
        error?: string;
      } | null;

      if (!res.ok || !data?.user) {
        return { ok: false, error: data?.error || 'Profile update failed.' };
      }

      syncCallsignWithUser(data.user);
      this.updateSnapshot({ user: data.user, hydrated: true });
      void this.refresh(true);
      return { ok: true, user: data.user };
    } catch {
      return { ok: false, error: 'Network error while updating profile.' };
    }
  }

  public async logout(): Promise<void> {
    try {
      await fetch(resolveApiUrl('/api/auth/logout'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
      });
    } catch {
      // Clear client state even if server call fails
    } finally {
      this.setSessionToken(null);
      this.updateSnapshot({
        user: null,
        stats: null,
        pendingFriendRequests: 0,
        pendingInvites: 0,
        hydrated: true,
      });
    }
  }

  public async fetchMatches(limit = 30): Promise<{
    ok: boolean;
    matches: MatchHistoryRecord[];
    error?: string;
  }> {
    try {
      const res = await fetch(resolveApiUrl(`/api/matches?limit=${limit}`), {
        method: 'GET',
        credentials: 'include',
        headers: this.buildHeaders(),
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as {
        matches?: MatchHistoryRecord[];
        error?: string;
      } | null;
      if (!res.ok || !data) {
        return { ok: false, matches: [], error: data?.error || 'Could not load matches.' };
      }
      return { ok: true, matches: Array.isArray(data.matches) ? data.matches : [] };
    } catch {
      return { ok: false, matches: [], error: 'Network error loading match history.' };
    }
  }

  public async recordMatch(
    dedupeKey: string,
    payload: RecordMatchRequestBody
  ): Promise<{ ok: boolean; matchId?: string; skipped?: boolean; error?: string }> {
    if (this.recordedMatchKeys.has(dedupeKey)) {
      return { ok: true, skipped: true };
    }

    // Ensure session state is hydrated before checking guest status
    if (!this.snapshot.hydrated) {
      await this.refresh();
    }
    if (!this.snapshot.user) {
      return { ok: false, skipped: true };
    }

    this.recordedMatchKeys.add(dedupeKey);
    try {
      const res = await fetch(resolveApiUrl('/api/matches'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        matchId?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        this.recordedMatchKeys.delete(dedupeKey);
        return { ok: false, error: data?.error || 'Could not record match.' };
      }

      void this.refresh(true);
      return { ok: true, matchId: data?.matchId };
    } catch {
      this.recordedMatchKeys.delete(dedupeKey);
      return { ok: false, error: 'Network error recording match.' };
    }
  }

  public async fetchFriends(): Promise<{
    ok: boolean;
    data: FriendsOverview;
    error?: string;
  }> {
    const empty: FriendsOverview = {
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      roomInvites: [],
    };
    try {
      const res = await fetch(resolveApiUrl('/api/friends'), {
        method: 'GET',
        credentials: 'include',
        headers: this.buildHeaders(),
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as Partial<FriendsOverview> & {
        error?: string;
      } | null;

      if (!res.ok || !data) {
        return { ok: false, data: empty, error: data?.error || 'Could not load friends.' };
      }

      const overview: FriendsOverview = {
        friends: Array.isArray(data.friends) ? data.friends : [],
        incomingRequests: Array.isArray(data.incomingRequests) ? data.incomingRequests : [],
        outgoingRequests: Array.isArray(data.outgoingRequests) ? data.outgoingRequests : [],
        roomInvites: Array.isArray(data.roomInvites) ? data.roomInvites : [],
      };
      this.updateSnapshot({
        pendingFriendRequests: overview.incomingRequests.length,
        pendingInvites: overview.roomInvites.length,
      });
      return { ok: true, data: overview };
    } catch {
      return { ok: false, data: empty, error: 'Network error loading friends.' };
    }
  }

  public async searchPlayers(query: string): Promise<{
    ok: boolean;
    users: PlayerSearchResult[];
    error?: string;
  }> {
    const trimmed = query.trim();
    if (trimmed.length < 2) return { ok: true, users: [] };
    try {
      const res = await fetch(
        resolveApiUrl(`/api/friends/search?q=${encodeURIComponent(trimmed)}`),
        {
          method: 'GET',
          credentials: 'include',
          headers: this.buildHeaders(),
          cache: 'no-store',
        }
      );
      const data = (await res.json().catch(() => null)) as {
        users?: PlayerSearchResult[];
        error?: string;
      } | null;
      if (!res.ok || !data) {
        return { ok: false, users: [], error: data?.error || 'Search failed.' };
      }
      return { ok: true, users: Array.isArray(data.users) ? data.users : [] };
    } catch {
      return { ok: false, users: [], error: 'Network error searching players.' };
    }
  }

  public async sendFriendRequest(params: {
    targetUserId?: string;
    username?: string;
  }): Promise<{ ok: boolean; status?: string; username?: string; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/friends/request'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        status?: string;
        username?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Could not send request.' };
      }
      void this.refresh(true);
      return { ok: true, status: data?.status, username: data?.username };
    } catch {
      return { ok: false, error: 'Network error sending request.' };
    }
  }

  public async respondFriendRequest(
    friendshipId: string,
    action: 'accept' | 'decline' | 'cancel' | 'remove'
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/friends/respond'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ friendshipId, action }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Action failed.' };
      }
      void this.refresh(true);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating request.' };
    }
  }

  public async sendRoomInvite(params: {
    friendUserId: string;
    roomCode: string;
    multiplayerType?: 'sector_drop' | 'hell_command';
    mapName?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/friends/invites'), {
        method: 'POST',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Could not send invite.' };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error sending invite.' };
    }
  }

  public async respondRoomInvite(
    inviteId: string,
    status: 'accepted' | 'dismissed'
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(resolveApiUrl('/api/friends/invites'), {
        method: 'PATCH',
        credentials: 'include',
        headers: this.buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ inviteId, status }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        return { ok: false, error: data?.error || 'Could not update invite.' };
      }
      void this.refresh(true);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Network error updating invite.' };
    }
  }
}

export const authClient = new AuthClient();
