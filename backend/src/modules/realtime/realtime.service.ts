import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { Server } from 'node:http';
import { Observable, Subject, filter, map } from 'rxjs';
import { WebSocket, WebSocketServer } from 'ws';
import { getJwtSecret, verifyJwt } from '../../common/security/crypto.util';

export type RealtimeEventType =
  | 'ratio.updated'
  | 'feed.new'
  | 'status.changed'
  | 'allergy.updated'
  | 'chat.message'
  | 'chat.read'
  | 'invoice.updated';

export interface RealtimeEvent {
  type: RealtimeEventType;
  organizationId: string;
  branchId: string | null;
  payload: Record<string, unknown>;
  timestamp: string;
}

interface ConnectedClient {
  ws: WebSocket;
  orgId: string;
  branchId: string | null;
}

@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly subject = new Subject<RealtimeEvent>();
  private readonly clients = new Set<ConnectedClient>();
  private wss: WebSocketServer | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  attachServer(httpServer: Server) {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server: httpServer, path: '/api/v1/ws' });

    this.wss.on('connection', (ws, req) => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const token = url.searchParams.get('token')?.trim();
        let orgId = url.searchParams.get('org_id')?.trim() || '';
        let branchId: string | null = url.searchParams.get('branch_id')?.trim() || null;

        if (token) {
          const claims = verifyJwt(token, getJwtSecret());
          if (!claims) {
            ws.close(4001, 'Invalid or expired token');
            return;
          }
          orgId = claims.org_id;
          branchId = claims.branch_id ?? null;
        } else if (process.env.NODE_ENV === 'production' || !orgId) {
          ws.close(4001, 'Authentication token required');
          return;
        }

        const client: ConnectedClient = { ws, orgId, branchId };
        this.clients.add(client);

        ws.send(
          JSON.stringify({
            type: 'connected',
            organization_id: orgId,
            branch_id: branchId,
            timestamp: new Date().toISOString(),
          }),
        );

        ws.on('close', () => {
          this.clients.delete(client);
        });
        ws.on('error', () => {
          this.clients.delete(client);
        });
      } catch {
        ws.close(4000, 'Bad connection request');
      }
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        } else {
          this.clients.delete(client);
        }
      }
    }, 25000);

    this.logger.log('WebSocket server attached at /api/v1/ws');
  }

  onModuleDestroy() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    this.clients.clear();
  }

  emit(
    type: RealtimeEventType,
    organizationId: string,
    branchId: string | null,
    payload: Record<string, unknown>,
  ) {
    const timestamp = new Date().toISOString();
    this.subject.next({
      type,
      organizationId,
      branchId,
      payload,
      timestamp,
    });

    const wirePayload = JSON.stringify({
      type,
      branch_id: branchId,
      payload,
      timestamp,
    });

    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        this.clients.delete(client);
        continue;
      }
      if (
        client.orgId === organizationId &&
        (!client.branchId || !branchId || client.branchId === branchId)
      ) {
        client.ws.send(wirePayload);
      }
    }
  }

  streamForTenant(orgId: string, branchId: string | null): Observable<{ type: string; data: string }> {
    return this.subject.asObservable().pipe(
      filter(
        (evt) =>
          evt.organizationId === orgId &&
          (!branchId || !evt.branchId || evt.branchId === branchId),
      ),
      map((evt) => ({
        type: evt.type,
        data: JSON.stringify({
          type: evt.type,
          branch_id: evt.branchId,
          payload: evt.payload,
          timestamp: evt.timestamp,
        }),
      })),
    );
  }
}
