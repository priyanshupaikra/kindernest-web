/**
 * Load & Reconnect verification script for the Xorbay Hub-and-Spoke Gateway.
 *
 * Usage:
 *   JWT_TOKEN="<valid-jwt>" npx ts-node scripts/test-hub-reconnect.ts
 */
import * as net from 'node:net';
import { WebSocket } from 'ws';
import {
  FrameStreamDecoder,
  FrameType,
  decodeSingleFrame,
  encodeFrame,
} from '../src/modules/realtime/protocol';

const WS_URL = process.env.WS_URL ?? 'ws://127.0.0.1:3000/api/v1/ws';
const TCP_HOST = process.env.TCP_HOST ?? '127.0.0.1';
const TCP_PORT = Number(process.env.TCP_PORT ?? 3100);
const TOKEN = process.env.JWT_TOKEN ?? '';

async function testTcpPersistentReconnect() {
  if (!TOKEN) {
    console.log('[SKIP] Set JWT_TOKEN to run live TCP/WS integration checks.');
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const sock = net.createConnection({ host: TCP_HOST, port: TCP_PORT }, () => {
      sock.write(encodeFrame(FrameType.AUTH, { token: TOKEN, device_id: 'load-tcp-1' }));
    });
    const decoder = new FrameStreamDecoder();
    sock.on('data', (chunk) => {
      for (const frame of decoder.push(chunk)) {
        if (frame.type === FrameType.AUTH_OK) {
          console.log('[TCP] AUTH_OK:', frame.payload);
          sock.write(encodeFrame(FrameType.PING, { ts: Date.now() }));
        } else if (frame.type === FrameType.PONG) {
          console.log('[TCP] PONG received, closing to simulate drop...');
          sock.destroy();
          resolve();
        } else if (frame.type === FrameType.AUTH_ERR) {
          reject(new Error(`TCP AUTH_ERR: ${JSON.stringify(frame.payload)}`));
        }
      }
    });
    sock.on('error', reject);
  });

  // Jittered exponential backoff before reconnect
  const backoffMs = 500 + Math.floor(Math.random() * 250);
  await new Promise((r) => setTimeout(r, backoffMs));

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(TOKEN)}&framing=binary&device_id=load-ws-1`);
    ws.binaryType = 'nodebuffer';
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      const frame = decodeSingleFrame(Buffer.from(data as Buffer));
      if (frame.type === FrameType.AUTH_OK) {
        console.log('[WS-BIN] AUTH_OK:', frame.payload);
        ws.send(encodeFrame(FrameType.PING, { ts: Date.now() }), { binary: true });
      } else if (frame.type === FrameType.PONG) {
        console.log('[WS-BIN] PONG received. Reconnect cycle passed.');
        ws.close();
        resolve();
      }
    });
    ws.on('error', reject);
  });
}

testTcpPersistentReconnect().catch((err) => {
  console.error(err);
  process.exit(1);
});
