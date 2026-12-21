import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as tls from 'node:tls';
import { getJwtSecret, verifyJwt } from '../../common/security/crypto.util';
import {
  FrameFlags,
  FrameStreamDecoder,
  FrameType,
  encodeFrame,
} from './protocol';
import { LocalSocketClient, RealtimeService } from './realtime.service';

/**
 * Persistent TCP socket gateway (length-prefixed binary frames over TCP or TLS 1.3).
 * Shares the exact same auth, SessionRegistry, HubPubSub, and OfflineQueue layer as
 * the WebSocket gateway.
 *
 * Noise Protocol note: If deployed without TLS termination, a Noise_XX_25519_ChaChaPoly_SHA256
 * handshake sits immediately after `connection` and before accepting `FrameType.AUTH (0x01)`.
 */
@Injectable()
export class TcpGatewayService implements OnModuleDestroy {
  private readonly logger = new Logger(TcpGatewayService.name);
  private server: net.Server | tls.Server | null = null;
  private listeningPort: number | null = null;

  constructor(private readonly realtime: RealtimeService) {}

  get port(): number | null {
    return this.listeningPort;
  }

  async start(port = Number(process.env.TCP_GATEWAY_PORT ?? 3100)): Promise<void> {
    if (this.server || port <= 0) return;

    const certPath = process.env.TCP_TLS_CERT?.trim();
    const keyPath = process.env.TCP_TLS_KEY?.trim();

    const onSocket = (socket: net.Socket) => this.handleConnection(socket);

    if (certPath && keyPath && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      this.server = tls.createServer(
        {
          cert: fs.readFileSync(certPath),
          key: fs.readFileSync(keyPath),
          minVersion: 'TLSv1.3',
        },
        onSocket,
      );
    } else {
      this.server = net.createServer(onSocket);
    }

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, '0.0.0.0', () => {
        const addr = this.server!.address();
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve();
      });
    });

    this.logger.log(
      `Persistent TCP gateway listening on port ${this.listeningPort} (${certPath ? 'TLS 1.3' : 'plain TCP'})`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
    this.listeningPort = null;
  }

  private handleConnection(socket: net.Socket) {
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 15_000);

    const socketId = randomUUID();
    const decoder = new FrameStreamDecoder();
    let client: LocalSocketClient | null = null;

    const authTimeout = setTimeout(() => {
      if (!client) {
        socket.write(
          encodeFrame(FrameType.AUTH_ERR, {
            code: 'AUTH_TIMEOUT',
            message: 'Client did not authenticate within 10s',
          }),
        );
        socket.destroy();
      }
    }, 10_000);

    const sendFrame = (type: FrameType, payload: Record<string, unknown>) => {
      if (socket.destroyed) return;
      socket.write(encodeFrame(type, payload, FrameFlags.JSON));
    };

    const sendLegacyJson = (obj: Record<string, unknown>) => {
      if (socket.destroyed) return;
      socket.write(encodeFrame(FrameType.EVENT, obj, FrameFlags.JSON));
    };

    socket.on('data', (chunk: Buffer) => {
      try {
        const frames = decoder.push(chunk);
        for (const frame of frames) {
          if (!client) {
            if (frame.type !== FrameType.AUTH) {
              sendFrame(FrameType.AUTH_ERR, {
                code: 'AUTH_REQUIRED',
                message: 'First frame must be AUTH (0x01)',
              });
              socket.destroy();
              return;
            }
            const token = String(frame.payload.token ?? '').trim();
            const deviceId =
              String(frame.payload.device_id ?? '').trim() || `tcp-${socketId.slice(0, 8)}`;
            const claims = token ? verifyJwt(token, getJwtSecret()) : null;
            if (!claims) {
              sendFrame(FrameType.AUTH_ERR, {
                code: 'INVALID_TOKEN',
                message: 'Invalid or expired JWT token',
              });
              socket.destroy();
              return;
            }
            clearTimeout(authTimeout);
            client = {
              socketId,
              transport: 'tcp',
              binaryMode: true,
              userId: claims.sub,
              orgId: claims.org_id,
              branchId: claims.branch_id ?? null,
              role: claims.role,
              deviceId,
              lastPongAt: Date.now(),
              sendFrame,
              sendLegacyJson,
              close: () => socket.destroy(),
            };
            void this.realtime.registerClient(client, false);
          } else {
            void this.realtime.handleClientFrame(client, frame);
          }
        }
      } catch (err) {
        sendFrame(FrameType.ERROR, {
          code: 'FRAME_ERROR',
          message: err instanceof Error ? err.message : 'Malformed binary frame',
        });
        socket.destroy();
      }
    });

    const cleanup = () => {
      clearTimeout(authTimeout);
      if (client) {
        void this.realtime.unregisterClient(client);
        client = null;
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }
}
