import { IncomingMessage, Server as HttpServer, ServerResponse } from 'http';
import { parse } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  HEALTH_API_PATH,
  MULTIPLAYER_API_PATH,
  PRESENCE_API_PATH,
  SECTOR_WS_PATH,
  SERVER_DOWN_ERROR_MESSAGE,
} from '../clientConfig';
import { detectLocalNetworkInterfaces } from '../core/networkInterfaces';
import { getPresenceService, PresenceService } from '../core/PresenceService';
import { getRoomManagerService, RoomManagerService } from '../core/RoomManagerService';
import {
  ALL_PLAYER_SLOTS,
  type BackendInboundRequest,
  type BackendOutboundMessage,
  type IRoomEventObserver,
  type PlayerSlotId,
} from '../types';

interface ConnectedWsSession {
  ws: WebSocket;
  roomCode: string | null;
  slot: PlayerSlotId | null;
  clientId: string | null;
  presenceId: string;
}

const MAX_HTTP_BODY_BYTES = 64 * 1024;

const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
  'Surrogate-Control': 'no-store',
  Pragma: 'no-cache',
  Expires: '0',
};

function isAllowedCorsOrigin(origin: string | undefined, hostHeader?: string): string | null {
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const originHost = parsed.host.toLowerCase();

    if (hostHeader && originHost === hostHeader.toLowerCase()) {
      return parsed.origin;
    }
    if (
      (parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'capacitor:' ||
        parsed.protocol === 'ionic:') &&
      (hostname === 'localhost' || hostname === '127.0.0.1')
    ) {
      return parsed.origin;
    }
    if (
      parsed.protocol === 'https:' &&
      (hostname.endsWith('.workers.dev') ||
        hostname.endsWith('.pages.dev') ||
        hostname.endsWith('.paasta.app'))
    ) {
      return parsed.origin;
    }
    const extra = (process.env.ALLOWED_CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s && s !== '*');
    if (extra.includes(parsed.origin.toLowerCase())) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function buildResponseHeaders(req: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = { ...NO_CACHE_HEADERS };
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const hostHeader =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : undefined) ||
    (typeof req.headers.host === 'string' ? req.headers.host : undefined);

  const allowedOrigin = isAllowedCorsOrigin(origin, hostHeader);
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Credentials'] = 'true';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Requested-With';
    headers.Vary = 'Origin';
  }
  return headers;
}

function readJsonBody(
  req: IncomingMessage,
  onSuccess: (body: Record<string, unknown>) => void,
  onError: (status: number, message: string) => void
): void {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let aborted = false;

  req.on('data', (chunk) => {
    if (aborted) return;
    const buf = Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_HTTP_BODY_BYTES) {
      aborted = true;
      onError(413, 'Payload too large');
      return;
    }
    chunks.push(buf);
  });

  req.on('end', () => {
    if (aborted) return;
    try {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      onSuccess(parsed);
    } catch {
      onError(400, 'Invalid JSON body');
    }
  });
}

/**
 * GoF Adapter Pattern: Node.js & PaaS HTTP + WebSocket Runtime Adapter.
 *
 * Bridges Node.js `http.Server` and `ws.WebSocketServer` to `RoomManagerService`.
 */
export class PaastaNodeAdapter implements IRoomEventObserver {
  private readonly roomManager: RoomManagerService;
  private readonly presence: PresenceService;
  private readonly sessions = new Set<ConnectedWsSession>();
  private readonly wss: WebSocketServer;
  private readonly port: number;
  private wsCounter = 0;
  private unsubscribeObserver: (() => void) | null = null;
  private unsubscribePresence: (() => void) | null = null;

  constructor(roomManager: RoomManagerService = getRoomManagerService(), port: number = 3000) {
    this.roomManager = roomManager;
    this.presence = getPresenceService();
    this.port = port;
    this.wss = new WebSocketServer({ noServer: true });
    this.unsubscribeObserver = this.roomManager.subscribe(this);
    this.unsubscribePresence = this.presence.subscribe((onlineCount) => {
      this.broadcastPresenceCount(onlineCount);
    });
    this.setupWebSocketServer();
  }

  private broadcastPresenceCount(onlineCount: number): void {
    const payload = JSON.stringify({
      type: 'PRESENCE_UPDATE',
      ok: true,
      onlineCount,
      serverTime: Date.now(),
    });
    for (const session of this.sessions) {
      if (session.ws.readyState !== WebSocket.OPEN) continue;
      try {
        session.ws.send(payload);
      } catch {
        // Ignore broken pipe
      }
    }
  }

  public onRoomEvent(
    roomCode: string,
    event: BackendOutboundMessage,
    excludeSlot?: PlayerSlotId,
    targetSlot?: PlayerSlotId
  ): void {
    const cleanCode = roomCode.toUpperCase().trim();
    const payload = JSON.stringify(event);
    const isDelta = event.type === 'STATE_DELTA';
    const isRoomClosed = event.type === 'ROOM_CLOSED';

    for (const session of this.sessions) {
      if (session.ws.readyState !== WebSocket.OPEN) continue;
      if (session.roomCode !== cleanCode) continue;
      if (targetSlot && session.slot !== targetSlot) continue;
      if (excludeSlot && session.slot === excludeSlot) continue;
      if (isDelta && session.ws.bufferedAmount > 65536) continue;
      try {
        session.ws.send(payload);
      } catch {
        // Ignore broken pipe
      }
      if (isRoomClosed) {
        session.roomCode = null;
        session.slot = null;
      }
    }
  }

  /**
   * Handles HTTP `/api/presence`, `/api/multiplayer`, and `/api/backend/health` requests.
   * Returns `true` if handled, or `false` to pass through to Next.js.
   */
  public handleHttpRequest(req: IncomingMessage, res: ServerResponse): boolean {
    const parsedUrl = parse(req.url || '/', true);
    const pathname = parsedUrl.pathname || '/';

    if (pathname === HEALTH_API_PATH || pathname === `${HEALTH_API_PATH}/`) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, buildResponseHeaders(req));
        res.end();
        return true;
      }
      const repo = this.roomManager.getRepository();
      const backingProvider =
        'getBackingProviderName' in repo && typeof repo.getBackingProviderName === 'function'
          ? repo.getBackingProviderName()
          : repo.providerName;
      const persistenceHealthy =
        typeof repo.isHealthy === 'function' ? repo.isHealthy() : true;

      this.sendJson(req, res, persistenceHealthy ? 200 : 503, {
        ok: persistenceHealthy,
        service: 'sector-drop-authoritative-backend',
        adapter: 'node-ws',
        tickRateHz: this.roomManager.getConfig().tickRateHz,
        persistenceProvider: repo.providerName,
        backingProvider,
        sqliteEnabled: backingProvider === 'sqlite',
        persistenceHealthy,
        activeRoomsCount: this.roomManager.listActiveRooms(false).length,
        connectedSocketsCount: this.sessions.size,
        onlineCount: this.presence.getOnlineCount(),
        serverTime: Date.now(),
      });
      return true;
    }

    if (pathname === PRESENCE_API_PATH || pathname === `${PRESENCE_API_PATH}/`) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, buildResponseHeaders(req));
        res.end();
        return true;
      }

      if (req.method === 'GET') {
        const clientId = String(parsedUrl.query.clientId || '').trim();
        const onlineCount = clientId
          ? this.presence.heartbeat(clientId, 'http').onlineCount
          : this.presence.getOnlineCount();
        this.sendJson(req, res, 200, {
          ok: true,
          onlineCount,
          openRoomsCount: this.roomManager.listActiveRooms(true).length,
          serverTime: Date.now(),
        });
        return true;
      }

      if (req.method === 'POST') {
        readJsonBody(
          req,
          (parsedBody) => {
            const action = String(parsedBody.action || 'heartbeat').trim().toLowerCase();
            const clientId =
              typeof parsedBody.clientId === 'string' ? parsedBody.clientId : undefined;
            const username =
              typeof parsedBody.username === 'string' ? parsedBody.username : undefined;
            const result =
              action === 'leave' || action === 'disconnect'
                ? this.presence.disconnect(clientId)
                : this.presence.heartbeat(clientId, 'http', username);
            this.sendJson(req, res, 200, {
              ok: true,
              onlineCount: result.onlineCount,
              openRoomsCount: this.roomManager.listActiveRooms(true).length,
              serverTime: Date.now(),
            });
          },
          (status, message) => {
            this.sendJson(req, res, status, { ok: false, error: message });
          }
        );
        return true;
      }
      return false;
    }

    if (pathname !== MULTIPLAYER_API_PATH && pathname !== `${MULTIPLAYER_API_PATH}/`) {
      return false;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildResponseHeaders(req));
      res.end();
      return true;
    }

    if (req.method === 'GET') {
      const code = String(parsedUrl.query.code || '').trim().toUpperCase();
      const rawSlot = parsedUrl.query.slot as PlayerSlotId | undefined;
      const slot = rawSlot && ALL_PLAYER_SLOTS.includes(rawSlot) ? rawSlot : undefined;

      void this.roomManager
        .handleQueryState({ code, slot })
        .then(({ status, body }) => {
          this.sendJson(req, res, status, {
            ...body,
            interfaces: !code ? detectLocalNetworkInterfaces(this.port) : undefined,
          });
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Backend GET Error';
          this.sendJson(req, res, 500, {
            ok: false,
            error: message,
          });
        });
      return true;
    }

    if (req.method === 'POST') {
      readJsonBody(
        req,
        (raw) => {
          const parsedBody = raw as BackendInboundRequest;
          void this.roomManager
            .dispatchAction(parsedBody)
            .then(({ status, body }) => {
              const isCreate = (parsedBody.action || parsedBody.type) === 'CREATE_ROOM';
              this.sendJson(req, res, status, {
                ...body,
                interfaces: isCreate ? detectLocalNetworkInterfaces(this.port) : body.interfaces,
              });
            })
            .catch((err: unknown) => {
              console.error('[PaastaNodeAdapter] POST error:', err);
              this.sendJson(req, res, 500, {
                ok: false,
                error: SERVER_DOWN_ERROR_MESSAGE,
              });
            });
        },
        (status, message) => {
          this.sendJson(req, res, status, { ok: false, error: message });
        }
      );
      return true;
    }

    return false;
  }

  /**
   * Attaches WebSocket upgrade listener (`/ws/sector`) to a Node.js `http.Server`.
   */
  public attachUpgradeListener(server: HttpServer): void {
    server.on('upgrade', (request, socket, head) => {
      const { pathname } = parse(request.url || '/', true);
      if (pathname === SECTOR_WS_PATH || pathname === `${SECTOR_WS_PATH}/`) {
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit('connection', ws, request);
        });
      }
    });
  }

  private setupWebSocketServer(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      this.wsCounter += 1;
      const initialPresenceId = `ws_${Date.now().toString(36)}_${this.wsCounter}`;
      const session: ConnectedWsSession = {
        ws,
        roomCode: null,
        slot: null,
        clientId: null,
        presenceId: initialPresenceId,
      };
      this.sessions.add(session);
      const { onlineCount } = this.presence.heartbeat(initialPresenceId, 'ws');

      ws.send(
        JSON.stringify({
          type: 'HELLO',
          ok: true,
          interfaces: detectLocalNetworkInterfaces(this.port),
          rooms: this.roomManager.listActiveRooms(true),
          onlineCount,
          tickRateHz: this.roomManager.getConfig().tickRateHz,
          authorityMode: 'server-10hz',
          persistenceProvider: this.roomManager.getRepository().providerName,
          serverTime: Date.now(),
        })
      );

      ws.on('message', (raw) => {
        try {
          const msg: BackendInboundRequest = JSON.parse(raw.toString());
          const action = String(msg.type || msg.action || '').toUpperCase().trim();

          if (typeof msg.clientId === 'string' && msg.clientId.trim().length >= 4) {
            const cleanClientId = msg.clientId.trim();
            if (session.presenceId !== cleanClientId) {
              if (session.presenceId.startsWith('ws_')) {
                this.presence.disconnect(session.presenceId);
              }
              session.presenceId = cleanClientId;
            }
            session.clientId = cleanClientId;
            this.presence.heartbeat(cleanClientId, 'ws');
          } else {
            this.presence.heartbeat(session.presenceId, 'ws');
          }

          if (action === 'BIND_SESSION') {
            session.roomCode = (msg.code || '').toUpperCase().trim() || session.roomCode;
            if (msg.slot && ALL_PLAYER_SLOTS.includes(msg.slot)) {
              session.slot = msg.slot;
            }
          } else if (action === 'CREATE_ROOM') {
            session.slot = 'slot-1';
            if (msg.code) {
              session.roomCode = msg.code.toUpperCase().trim();
            }
          } else if (action === 'JOIN_ROOM' || action === 'SWITCH_SLOT' || action === 'LAUNCH_MATCH' || action === 'UPDATE_SLOT') {
            if (msg.code) {
              session.roomCode = msg.code.toUpperCase().trim();
            }
          } else if (action === 'SEND_COMMAND' && msg.command) {
            if (msg.command.roomCode) {
              session.roomCode = msg.command.roomCode.toUpperCase().trim();
            }
            if (msg.command.senderSlot) {
              session.slot = msg.command.senderSlot;
            }
          }

          void this.roomManager
            .dispatchAction({
              ...msg,
              code: msg.code || session.roomCode || undefined,
              slot: msg.slot || session.slot || undefined,
              clientId: msg.clientId || session.clientId || undefined,
            })
            .then(({ body }) => {
              if ((action === 'CLOSE_ROOM' || action === 'PLAYER_LEFT_MATCH') && body.ok !== false) {
                session.roomCode = null;
                session.slot = null;
              } else if (body.room?.code) {
                session.roomCode = body.room.code;
              }
              if (body.slot) {
                session.slot = body.slot;
              }

              if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    ...body,
                    interfaces:
                      action === 'CREATE_ROOM' || action === 'HELLO'
                        ? detectLocalNetworkInterfaces(this.port)
                        : undefined,
                  })
                );
              }
            })
            .catch(() => {});
        } catch {
          // Ignore malformed WS frame
        }
      });

      ws.on('close', () => {
        this.sessions.delete(session);
        if (session.presenceId.startsWith('ws_')) {
          this.presence.disconnect(session.presenceId);
        }

        const disconnectedCode = session.roomCode;
        const disconnectedSlot = session.slot;
        const disconnectedClientId = session.clientId;
        const disconnectedAt = Date.now();
        if (disconnectedCode) {
          const room = this.roomManager.getRoom(disconnectedCode);
          if (room && room.status === 'lobby') {
            const hostSlot = room.hostSlot || 'slot-1';
            const wasHost =
              (room.hostClientId && disconnectedClientId === room.hostClientId) ||
              (!room.hostClientId && disconnectedSlot === hostSlot);
            if (wasHost) {
              setTimeout(() => {
                const currentRoom = this.roomManager.getRoom(disconnectedCode);
                if (!currentRoom || currentRoom.status !== 'lobby') return;
                const currentHostSlot = currentRoom.hostSlot || 'slot-1';
                const hostStillHasWs = Array.from(this.sessions).some(
                  (s) =>
                    s.ws.readyState === WebSocket.OPEN &&
                    s.roomCode === disconnectedCode &&
                    ((currentRoom.hostClientId && s.clientId === currentRoom.hostClientId) ||
                      s.slot === currentHostSlot)
                );
                if (hostStillHasWs) return;
                const hostLastSeen = currentRoom.slots[currentHostSlot]?.lastSeenAt || 0;
                if (hostLastSeen > disconnectedAt + 500) return;
                void this.roomManager.forceCloseRoom(
                  disconnectedCode,
                  'The host disconnected and closed the room.'
                );
              }, 4500);
            }
          }
        }
      });
    });
  }

  private sendJson(req: IncomingMessage, res: ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, {
      ...buildResponseHeaders(req),
      'Content-Type': 'application/json',
    });
    res.end(JSON.stringify(data));
  }

  public dispose(): void {
    if (this.unsubscribeObserver) {
      this.unsubscribeObserver();
      this.unsubscribeObserver = null;
    }
    if (this.unsubscribePresence) {
      this.unsubscribePresence();
      this.unsubscribePresence = null;
    }
    this.wss.close();
  }
}
