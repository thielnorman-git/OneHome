import dgram from 'node:dgram';
import { normalizeMac } from './ouiLookup.js';

export function buildMagicPacket(mac: string): Buffer {
  const normalized = normalizeMac(mac);
  if (!normalized) {
    throw new Error(`Invalid MAC address: ${mac}`);
  }
  const macBytes = Buffer.from(normalized.split(':').map((hex) => Number.parseInt(hex, 16)));
  const packet = Buffer.alloc(6 + 16 * 6);
  packet.fill(0xff, 0, 6);
  for (let i = 0; i < 16; i++) {
    macBytes.copy(packet, 6 + i * 6);
  }
  return packet;
}

export async function sendWakeOnLan(mac: string, ipHint?: string): Promise<void> {
  const packet = buildMagicPacket(mac);
  const targets = ['255.255.255.255'];
  if (ipHint && /^\d{1,3}(\.\d{1,3}){3}$/.test(ipHint)) {
    const parts = ipHint.split('.');
    targets.push(`${parts[0]}.${parts[1]}.${parts[2]}.255`);
  }

  await new Promise<void>((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.on('error', (err) => {
      try {
        socket.close();
      } catch {
        // ignore
      }
      reject(err);
    });
    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        // ignore
      }
      let pending = targets.length;
      for (const host of targets) {
        socket.send(packet, 9, host, () => {
          pending--;
          if (pending <= 0) {
            try {
              socket.close();
            } catch {
              // ignore
            }
            resolve();
          }
        });
      }
    });
  });
}
