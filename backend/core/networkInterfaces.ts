import os from 'os';
import type { DetectedNetworkInterface } from '../types';

/**
 * Discovers non-internal IPv4 network interfaces on the host machine
 * for LAN discovery links and server startup telemetry.
 */
export function detectLocalNetworkInterfaces(port: number): DetectedNetworkInterface[] {
  const results: DetectedNetworkInterface[] = [];
  try {
    const nets = os.networkInterfaces();
    for (const [name, entries] of Object.entries(nets)) {
      if (!entries) continue;
      for (const iface of entries) {
        if (iface.family !== 'IPv4' || iface.internal) continue;
        results.push({
          label: name,
          address: iface.address,
          url: `http://${iface.address}:${port}`,
        });
      }
    }
  } catch {
    // Ignore restricted environments where network interfaces cannot be enumerated
  }
  return results;
}
