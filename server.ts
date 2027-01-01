import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import {
  detectLocalNetworkInterfaces,
  getRoomManagerService,
  PaastaNodeAdapter,
  SECTOR_WS_PATH,
} from './backend';
import { closeDb } from './lib/server/db';

const dev = process.env.NODE_ENV !== 'production';
const hostname = '0.0.0.0';
const port = parseInt(process.env.PORT || '3000', 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const roomManager = getRoomManagerService();
  const backendAdapter = new PaastaNodeAdapter(roomManager, port);

  const server = createServer((req, res) => {
    if (backendAdapter.handleHttpRequest(req, res)) {
      return;
    }

    const parsedUrl = parse(req.url || '/', true);
    handle(req, res, parsedUrl);
  });

  backendAdapter.attachUpgradeListener(server);

  server.listen(port, hostname, () => {
    const interfaces = detectLocalNetworkInterfaces(port);
    console.log(
      `> SECTOR DROP 10Hz Authoritative Backend & WebSocket Server listening on http://${hostname}:${port}`
    );
    console.log(
      `  [Backend Engine] Authority: server-10hz | WebSocket: ${SECTOR_WS_PATH} | Persistence: ${roomManager.getRepository().providerName}`
    );
    for (const iface of interfaces) {
      console.log(
        `  [${iface.label}] -> ${iface.url} (WS: ws://${iface.address}:${port}${SECTOR_WS_PATH})`
      );
    }
  });

  const shutdown = () => {
    backendAdapter.dispose();
    roomManager.dispose();
    closeDb();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
});
