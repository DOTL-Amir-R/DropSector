import { createServer } from 'http';
import {
  HEALTH_API_PATH,
  MULTIPLAYER_API_PATH,
  PRESENCE_API_PATH,
  SECTOR_WS_PATH,
} from './clientConfig';
import { detectLocalNetworkInterfaces } from './core/networkInterfaces';
import { getRoomManagerService } from './core/RoomManagerService';
import { PaastaNodeAdapter } from './adapters/paastaNodeAdapter';

const hostname = process.env.HOST || '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

const roomManager = getRoomManagerService();
const paastaAdapter = new PaastaNodeAdapter(roomManager, port);

const server = createServer((req, res) => {
  if (paastaAdapter.handleHttpRequest(req, res)) {
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'application/json',
  });
  res.end(
    JSON.stringify({
      ok: true,
      service: 'sector-drop-authoritative-backend',
      authorityMode: 'server-10hz',
      tickRateHz: roomManager.getConfig().tickRateHz,
      persistenceProvider: roomManager.getRepository().providerName,
      endpoints: {
        http: MULTIPLAYER_API_PATH,
        presence: PRESENCE_API_PATH,
        ws: SECTOR_WS_PATH,
        health: HEALTH_API_PATH,
      },
      serverTime: Date.now(),
    })
  );
});

paastaAdapter.attachUpgradeListener(server);

server.listen(port, hostname, () => {
  const interfaces = detectLocalNetworkInterfaces(port);
  console.log(
    `> SECTOR DROP 10Hz Authoritative Backend Server listening on http://${hostname}:${port}`
  );
  console.log(
    `  Persistence Provider: ${roomManager.getRepository().providerName.toUpperCase()} | Tick Rate: ${roomManager.getConfig().tickRateHz}Hz`
  );
  for (const iface of interfaces) {
    console.log(
      `  [${iface.label}] -> ${iface.url} (WS: ws://${iface.address}:${port}${SECTOR_WS_PATH})`
    );
  }
});

const shutdown = () => {
  paastaAdapter.dispose();
  roomManager.dispose();
  server.close(() => {
    process.exit(0);
  });
};
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
