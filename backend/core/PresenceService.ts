export interface PresenceEntry {
  clientId: string;
  lastSeenAt: number;
  source: 'http' | 'ws';
  username?: string;
}

type PresenceListener = (onlineCount: number) => void;

const STALE_HTTP_TTL_MS = 35_000;
const STALE_WS_TTL_MS = 120_000;
const MAX_TRACKED_CLIENTS = 20_000;

function sanitizeClientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 96) return null;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeUsername(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 32);
  return trimmed || undefined;
}

/**
 * Real-time server-side presence registry.
 * Tracks active browser sessions (HTTP heartbeats + WebSocket connections)
 * on `globalThis` so Node/PaaSTA and Next.js App Router share a single live count.
 */
export class PresenceService {
  private readonly clients = new Map<string, PresenceEntry>();
  private readonly listeners = new Set<PresenceListener>();
  private lastNotifiedCount = 0;

  public subscribe(listener: PresenceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public heartbeat(
    rawClientId: unknown,
    source: 'http' | 'ws' = 'http',
    rawUsername?: unknown
  ): { onlineCount: number; changed: boolean } {
    const clientId = sanitizeClientId(rawClientId);
    const now = Date.now();
    this.pruneStale(now);

    if (clientId) {
      const existing = this.clients.get(clientId);
      if (!existing && this.clients.size >= MAX_TRACKED_CLIENTS) {
        let oldestKey: string | null = null;
        let oldestTs = Infinity;
        for (const [key, entry] of this.clients.entries()) {
          if (entry.lastSeenAt < oldestTs) {
            oldestTs = entry.lastSeenAt;
            oldestKey = key;
          }
        }
        if (oldestKey) this.clients.delete(oldestKey);
      }

      const nextSource: 'http' | 'ws' =
        source === 'ws' || existing?.source === 'ws' ? 'ws' : 'http';
      this.clients.set(clientId, {
        clientId,
        lastSeenAt: now,
        source: nextSource,
        username: sanitizeUsername(rawUsername) ?? existing?.username,
      });
    }

    return this.flushChangeNotification();
  }

  public disconnect(rawClientId: unknown): { onlineCount: number; changed: boolean } {
    const clientId = sanitizeClientId(rawClientId);
    const now = Date.now();
    if (clientId) {
      this.clients.delete(clientId);
    }
    this.pruneStale(now);
    return this.flushChangeNotification();
  }

  public getOnlineCount(): number {
    this.pruneStale(Date.now());
    const count = this.clients.size;
    if (count !== this.lastNotifiedCount) {
      this.lastNotifiedCount = count;
      this.emit(count);
    }
    return count;
  }

  public pruneStale(now: number = Date.now()): number {
    let removed = 0;
    for (const [id, entry] of this.clients.entries()) {
      const ttl = entry.source === 'ws' ? STALE_WS_TTL_MS : STALE_HTTP_TTL_MS;
      if (now - entry.lastSeenAt > ttl) {
        this.clients.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  private flushChangeNotification(): { onlineCount: number; changed: boolean } {
    const count = this.clients.size;
    const changed = count !== this.lastNotifiedCount;
    if (changed) {
      this.lastNotifiedCount = count;
      this.emit(count);
    }
    return { onlineCount: count, changed };
  }

  private emit(count: number): void {
    for (const listener of this.listeners) {
      try {
        listener(count);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}

declare global {
  var __SECTOR_PRESENCE_SERVICE__: PresenceService | undefined;
}

export function getPresenceService(): PresenceService {
  if (!globalThis.__SECTOR_PRESENCE_SERVICE__) {
    globalThis.__SECTOR_PRESENCE_SERVICE__ = new PresenceService();
  }
  return globalThis.__SECTOR_PRESENCE_SERVICE__;
}
