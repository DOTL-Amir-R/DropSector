import { RoomManagerService } from '../core/RoomManagerService';
import { InMemoryRoomRepository } from '../persistence/RoomRepository';
import {
  ALL_PLAYER_SLOTS,
  type BackendInboundRequest,
  type BackendOutboundMessage,
  type IRoomEventObserver,
  type PlayerSlotId,
} from '../types';

interface CloudflareSocketMeta {
  ws: WebSocket;
  roomCode: string | null;
  slot: PlayerSlotId | null;
  clientId: string | null;
}

function buildCfCorsHeaders(request: Request, env: Record<string, string | undefined>): Record<string, string> {
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store, no-cache, max-age=0',
  };
  const origin = request.headers.get('origin');
  if (!origin) return headers;

  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const reqHost = (
      request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
      request.headers.get('host')?.trim() ||
      ''
    ).toLowerCase();

    const extra = (env.ALLOWED_CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s && s !== '*');

    const allowed =
      (reqHost && parsed.host.toLowerCase() === reqHost) ||
      ((parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'capacitor:' ||
        parsed.protocol === 'ionic:') &&
        (hostname === 'localhost' || hostname === '127.0.0.1')) ||
      (parsed.protocol === 'https:' &&
        (hostname.endsWith('.workers.dev') ||
          hostname.endsWith('.pages.dev') ||
          hostname.endsWith('.paasta.app'))) ||
      extra.includes(parsed.origin.toLowerCase());

    if (allowed) {
      headers['Access-Control-Allow-Origin'] = parsed.origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Requested-With';
      headers.Vary = 'Origin';
    }
  } catch {
    // Ignore malformed origin
  }
  return headers;
}

/**
 * GoF Adapter Pattern: Cloudflare Durable Object Adapter (`SectorRoomDurableObject`).
 *
 * Wraps `RoomManagerService` inside a strongly-consistent Cloudflare Durable Object
 * with WebSocket broadcast and 100ms (10Hz) Durable Object alarms.
 */
export class SectorRoomDurableObject implements IRoomEventObserver {
  private readonly state: any;
  private readonly env: Record<string, string | undefined>;
  private readonly roomManager: RoomManagerService;
  private readonly sockets = new Set<CloudflareSocketMeta>();

  constructor(state: any, env: Record<string, string | undefined> = {}) {
    this.state = state;
    this.env = env;
    this.roomManager = new RoomManagerService(new InMemoryRoomRepository(), {
      tickRateHz: 10,
      serverRegion: env.CF_REGION || 'cloudflare-durable-object',
      enableAuthoritativeSimulation: false,
    });
    this.roomManager.subscribe(this);
  }

  public onRoomEvent(
    roomCode: string,
    event: BackendOutboundMessage,
    excludeSlot?: PlayerSlotId,
    targetSlot?: PlayerSlotId
  ): void {
    const cleanCode = roomCode.toUpperCase().trim();
    const payload = JSON.stringify(event);
    for (const client of this.sockets) {
      if (client.roomCode !== cleanCode) continue;
      if (targetSlot && client.slot !== targetSlot) continue;
      if (excludeSlot && client.slot === excludeSlot) continue;
      try {
        client.ws.send(payload);
      } catch {
        this.sockets.delete(client);
      }
    }
  }

  /**
   * Cloudflare Durable Object `alarm()` handler for 10Hz (100ms) simulation ticks.
   */
  public async alarm(): Promise<void> {
    this.roomManager.stepAllPlayingRooms(0.1);
    const activePlayingRooms = this.roomManager
      .listActiveRooms(false)
      .filter((r) => r.status === 'playing');
    if (activePlayingRooms.length > 0 && this.state?.storage?.setAlarm) {
      await this.state.storage.setAlarm(Date.now() + 100);
    }
  }

  public async fetch(request: Request): Promise<Response> {
    const corsHeaders = buildCfCorsHeaders(request, this.env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader && upgradeHeader.toLowerCase() === 'websocket') {
      return this.handleWebSocketUpgrade(request);
    }

    const url = new URL(request.url);
    if (request.method === 'GET') {
      const code = (url.searchParams.get('code') || '').trim().toUpperCase();
      const rawSlot = url.searchParams.get('slot') as PlayerSlotId | null;
      const slot = rawSlot && ALL_PLAYER_SLOTS.includes(rawSlot) ? rawSlot : undefined;
      const { status, body } = await this.roomManager.handleQueryState({ code, slot });
      return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (request.method === 'POST') {
      const reqBody: BackendInboundRequest = await request.json().catch(() => ({}));
      const { status, body } = await this.roomManager.dispatchAction(reqBody);
      if (body.type === 'MATCH_LAUNCHED' && this.state?.storage?.setAlarm) {
        await this.state.storage.setAlarm(Date.now() + 100);
      }
      return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  private handleWebSocketUpgrade(request: Request): Response {
    const WebSocketPairCtor = (globalThis as any).WebSocketPair;
    if (!WebSocketPairCtor) {
      return new Response('WebSocketPair not available in this runtime', { status: 501 });
    }
    const pair = new WebSocketPairCtor();
    const clientSocket: WebSocket = pair[0];
    const serverSocket: WebSocket & { accept?: () => void } = pair[1];

    if (typeof serverSocket.accept === 'function') {
      serverSocket.accept();
    }

    const url = new URL(request.url);
    const rawSlot = url.searchParams.get('slot') as PlayerSlotId | null;
    const meta: CloudflareSocketMeta = {
      ws: serverSocket,
      roomCode: (url.searchParams.get('code') || '').trim().toUpperCase() || null,
      slot: rawSlot && ALL_PLAYER_SLOTS.includes(rawSlot) ? rawSlot : null,
      clientId: null,
    };
    this.sockets.add(meta);

    serverSocket.send(
      JSON.stringify({
        type: 'HELLO',
        ok: true,
        rooms: this.roomManager.listActiveRooms(true),
        tickRateHz: 10,
        authorityMode: 'server-10hz',
        persistenceProvider: 'cloudflare-do',
        serverTime: Date.now(),
      })
    );

    serverSocket.addEventListener('message', (evt: MessageEvent) => {
      try {
        const msg: BackendInboundRequest = JSON.parse(String(evt.data));
        const action = String(msg.type || msg.action || '').toUpperCase().trim();
        if (typeof msg.clientId === 'string' && msg.clientId.trim().length >= 4) {
          meta.clientId = msg.clientId.trim();
        }
        if (action === 'BIND_SESSION') {
          meta.roomCode = (msg.code || '').toUpperCase().trim() || meta.roomCode;
          if (msg.slot && ALL_PLAYER_SLOTS.includes(msg.slot)) {
            meta.slot = msg.slot;
          }
        } else if (action === 'CREATE_ROOM') {
          meta.slot = 'slot-1';
          if (msg.code) meta.roomCode = msg.code.toUpperCase().trim();
        } else if (
          action === 'JOIN_ROOM' ||
          action === 'SWITCH_SLOT' ||
          action === 'LAUNCH_MATCH' ||
          action === 'UPDATE_SLOT'
        ) {
          if (msg.code) meta.roomCode = msg.code.toUpperCase().trim();
        } else if (action === 'SEND_COMMAND' && msg.command) {
          if (msg.command.roomCode) meta.roomCode = msg.command.roomCode.toUpperCase().trim();
          if (msg.command.senderSlot) meta.slot = msg.command.senderSlot;
        }

        void this.roomManager
          .dispatchAction({
            ...msg,
            code: msg.code || meta.roomCode || undefined,
            slot: msg.slot || meta.slot || undefined,
            clientId: msg.clientId || meta.clientId || undefined,
          })
          .then(async ({ body }) => {
            if ((action === 'CLOSE_ROOM' || action === 'PLAYER_LEFT_MATCH') && body.ok !== false) {
              meta.roomCode = null;
              meta.slot = null;
            } else if (body.room?.code) {
              meta.roomCode = body.room.code;
            }
            if (body.slot) {
              meta.slot = body.slot;
            }
            if (body.type === 'MATCH_LAUNCHED' && this.state?.storage?.setAlarm) {
              await this.state.storage.setAlarm(Date.now() + 100);
            }
            serverSocket.send(JSON.stringify(body));
          });
      } catch {
        // Ignore malformed frame
      }
    });

    serverSocket.addEventListener('close', () => {
      this.sockets.delete(meta);
    });

    return new Response(null, {
      status: 101,
      webSocket: clientSocket,
    } as any);
  }
}

let singletonFallbackDo: SectorRoomDurableObject | null = null;

/**
 * Cloudflare Worker Default Entry Point (`SECTOR_ROOM_DO`).
 */
export const cloudflareWorkerHandler = {
  async fetch(request: Request, env: Record<string, any>): Promise<Response> {
    if (env?.SECTOR_ROOM_DO) {
      const id = env.SECTOR_ROOM_DO.idFromName('GLOBAL_SECTOR_ROOM_HUB');
      const stub = env.SECTOR_ROOM_DO.get(id);
      return stub.fetch(request);
    }
    if (!singletonFallbackDo) {
      singletonFallbackDo = new SectorRoomDurableObject(null, env);
    }
    return singletonFallbackDo.fetch(request);
  },
};
