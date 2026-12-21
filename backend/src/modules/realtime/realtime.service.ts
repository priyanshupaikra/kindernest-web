import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Observable, Subject, filter, map } from 'rxjs';
import { WebSocket, WebSocketServer } from 'ws';
import { RedisService } from '../../common/redis/redis.service';
import { getJwtSecret, verifyJwt } from '../../common/security/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { abortSend, beginSend, finishSend, markThreadReadBy } from '../messaging/chat-receipts';
import { CrossNodeEnvelope, HubPubSubService } from './hub-pubsub.service';
import { OfflineQueueService, QueuedDelivery } from './offline-queue.service';
import {
  FrameFlags,
  FrameType,
  WireFrame,
  decodeSingleFrame,
  encodeFrame,
} from './protocol';
import { SessionRegistryService, TransportKind } from './session-registry.service';

export type RealtimeEventType =
  | 'ratio.updated'
  | 'feed.new'
  | 'status.changed'
  | 'allergy.updated'
  | 'chat.message'
  | 'chat.delivered'
  | 'chat.read'
  | 'invoice.updated';

export interface RealtimeEvent {
  type: RealtimeEventType;
  organizationId: string;
  branchId: string | null;
  payload: Record<string, unknown>;
  timestamp: string;
}

export interface LocalSocketClient {
  socketId: string;
  transport: TransportKind;
  binaryMode: boolean;
  userId: string;
  orgId: string;
  branchId: string | null;
  role: string;
  deviceId: string;
  lastPongAt: number;
  sendFrame: (type: FrameType, payload: Record<string, unknown>) => void;
  sendLegacyJson: (obj: Record<string, unknown>) => void;
  close: (code?: number, reason?: string) => void;
}

const HEARTBEAT_INTERVAL_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 45_000;

@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly subject = new Subject<RealtimeEvent>();
  private readonly clientsBySocketId = new Map<string, LocalSocketClient>();
  private wss: WebSocketServer | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private unsubPubSub: (() => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly sessions: SessionRegistryService,
    private readonly pubsub: HubPubSubService,
    private readonly offlineQueue: OfflineQueueService,
  ) {}

  onModuleInit() {
    this.unsubPubSub = this.pubsub.onEnvelope((env) => this.handleCrossNodeEnvelope(env));
    this.heartbeatTimer = setInterval(() => this.runHeartbeatSweep(), HEARTBEAT_INTERVAL_MS);
  }

  attachServer(httpServer: Server) {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server: httpServer, path: '/api/v1/ws' });

    this.wss.on('connection', (ws, req) => {
      const socketId = randomUUID();
      let client: LocalSocketClient | null = null;

      const sendFrame = (type: FrameType, payload: Record<string, unknown>) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (client?.binaryMode) {
          ws.send(encodeFrame(type, payload, FrameFlags.JSON), { binary: true });
        } else {
          ws.send(JSON.stringify({ frame_type: type, ...payload }));
        }
      };

      const sendLegacyJson = (obj: Record<string, unknown>) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (client?.binaryMode) {
          ws.send(encodeFrame(FrameType.EVENT, obj, FrameFlags.JSON), { binary: true });
        } else {
          ws.send(JSON.stringify(obj));
        }
      };

      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const token = url.searchParams.get('token')?.trim();
        const deviceId = url.searchParams.get('device_id')?.trim() || `web-${socketId.slice(0, 8)}`;
        const binaryMode = url.searchParams.get('framing') === 'binary';
        let orgId = url.searchParams.get('org_id')?.trim() || '';
        let branchId: string | null = url.searchParams.get('branch_id')?.trim() || null;
        let userId = url.searchParams.get('user_id')?.trim() || '';
        let role = 'PARENT';

        if (token) {
          const claims = verifyJwt(token, getJwtSecret());
          if (!claims) {
            ws.close(4001, 'Invalid or expired token');
            return;
          }
          orgId = claims.org_id;
          branchId = claims.branch_id ?? null;
          userId = claims.sub;
          role = claims.role;
        } else if (process.env.NODE_ENV === 'production' || !orgId) {
          ws.close(4001, 'Authentication token required');
          return;
        }

        client = {
          socketId,
          transport: 'ws',
          binaryMode,
          userId,
          orgId,
          branchId,
          role,
          deviceId,
          lastPongAt: Date.now(),
          sendFrame,
          sendLegacyJson,
          close: (code = 1000, reason = '') => ws.close(code, reason),
        };

        void this.registerClient(client, true);

        ws.on('pong', () => {
          if (client) {
            client.lastPongAt = Date.now();
            if (client.userId) void this.sessions.touch(client.userId, client.socketId);
          }
        });

        ws.on('message', (data, isBinary) => {
          if (!client) return;
          try {
            if (isBinary) {
              client.binaryMode = true;
              const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
              const frame = decodeSingleFrame(buf);
              void this.handleClientFrame(client, frame);
            } else {
              const raw = JSON.parse(String(data)) as Record<string, unknown>;
              const frameType =
                typeof raw.frame_type === 'number'
                  ? (raw.frame_type as FrameType)
                  : this.mapLegacyType(String(raw.type ?? ''));
              if (frameType !== null) {
                void this.handleClientFrame(client, {
                  type: frameType,
                  flags: FrameFlags.JSON,
                  payload: (raw.payload as Record<string, unknown>) ?? raw,
                });
              }
            }
          } catch (err) {
            client.sendFrame(FrameType.ERROR, {
              code: 'MALFORMED_FRAME',
              message: err instanceof Error ? err.message : 'Invalid frame',
            });
          }
        });

        ws.on('close', () => {
          if (client) void this.unregisterClient(client);
        });
        ws.on('error', () => {
          if (client) void this.unregisterClient(client);
        });
      } catch {
        ws.close(4000, 'Bad connection request');
      }
    });

    this.logger.log(`WebSocket gateway attached at /api/v1/ws (node=${this.sessions.nodeId})`);
  }

  onModuleDestroy() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.unsubPubSub) {
      this.unsubPubSub();
      this.unsubPubSub = null;
    }
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    this.clientsBySocketId.clear();
  }

  async registerClient(client: LocalSocketClient, sendLegacyConnected = false): Promise<void> {
    this.clientsBySocketId.set(client.socketId, client);
    if (client.userId) {
      await this.sessions.register({
        userId: client.userId,
        orgId: client.orgId,
        branchId: client.branchId,
        role: client.role,
        deviceId: client.deviceId,
        socketId: client.socketId,
        transport: client.transport,
      });
    }

    client.sendFrame(FrameType.AUTH_OK, {
      user_id: client.userId,
      org_id: client.orgId,
      branch_id: client.branchId,
      node_id: this.sessions.nodeId,
      socket_id: client.socketId,
      timestamp: new Date().toISOString(),
    });

    if (sendLegacyConnected) {
      client.sendLegacyJson({
        type: 'connected',
        organization_id: client.orgId,
        branch_id: client.branchId,
        node_id: this.sessions.nodeId,
        timestamp: new Date().toISOString(),
      });
    }

    if (client.userId) {
      await this.flushOfflineQueue(client);
    }
  }

  async unregisterClient(client: LocalSocketClient): Promise<void> {
    this.clientsBySocketId.delete(client.socketId);
    if (client.userId) {
      await this.sessions.unregister(client.userId, client.socketId);
    }
  }

  async handleClientFrame(client: LocalSocketClient, frame: WireFrame): Promise<void> {
    client.lastPongAt = Date.now();
    switch (frame.type) {
      case FrameType.PING:
        client.sendFrame(FrameType.PONG, { ts: frame.payload.ts ?? Date.now() });
        if (client.userId) await this.sessions.touch(client.userId, client.socketId);
        break;
      case FrameType.PONG:
        if (client.userId) await this.sessions.touch(client.userId, client.socketId);
        break;
      case FrameType.SEND_MSG:
        await this.handleSendMsg(client, frame.payload);
        break;
      case FrameType.DELIVERY_ACK:
        await this.handleDeliveryAck(client, frame.payload);
        break;
      case FrameType.READ_RECEIPT:
        await this.handleReadReceipt(client, frame.payload);
        break;
      case FrameType.PRESENCE:
        await this.handlePresence(client, frame.payload);
        break;
      default:
        client.sendFrame(FrameType.ERROR, {
          code: 'UNSUPPORTED_FRAME',
          message: `Unsupported frame type: ${frame.type}`,
        });
    }
  }

  private async flushOfflineQueue(client: LocalSocketClient) {
    const queued = await this.offlineQueue.listQueued(client.userId);
    for (const item of queued) {
      client.sendFrame(FrameType.MSG_DELIVER, { ...item });
      client.sendLegacyJson({
        type: 'chat.message',
        branch_id: item.branch_id,
        payload: {
          thread_id: item.thread_id,
          message_id: item.message_id,
          sender_id: item.sender_id,
          created_at: item.created_at,
          body: item.body,
          ciphertext: item.ciphertext,
          encryption_meta: item.encryption_meta,
          media: item.media,
        },
        timestamp: item.created_at,
      });
    }
  }

  private async handleSendMsg(client: LocalSocketClient, payload: Record<string, unknown>) {
    const threadId = String(payload.thread_id ?? '').trim();
    const clientMsgId = String(payload.client_msg_id ?? payload.message_id ?? '').trim();
    const ciphertext = typeof payload.ciphertext === 'string' ? payload.ciphertext : undefined;
    const rawBody = typeof payload.body === 'string' ? payload.body : '';
    const body = rawBody || (ciphertext ? `[E2EE:${ciphertext}]` : '');
    const topic = typeof payload.topic === 'string' && payload.topic ? payload.topic : 'General';
    const isUrgent = Boolean(payload.is_urgent);
    const recipientUserId =
      typeof payload.recipient_user_id === 'string' ? payload.recipient_user_id.trim() : undefined;

    if (!threadId || !body || !client.userId) {
      client.sendFrame(FrameType.ERROR, {
        code: 'INVALID_SEND_MSG',
        message: 'thread_id and body/ciphertext are required',
        client_msg_id: clientMsgId || undefined,
      });
      return;
    }

    // 1. Idempotency check via client_msg_id
    if (clientMsgId) {
      const existingId = await beginSend(this.redis, client.userId, clientMsgId);
      if (existingId) {
        client.sendFrame(FrameType.MSG_ACK, {
          client_msg_id: clientMsgId,
          message_id: existingId,
          thread_id: threadId,
          status: (await this.offlineQueue.getStatus(existingId)) ?? 'SENT',
          created_at: new Date().toISOString(),
        });
        return;
      }
    }

    // 2. Persist in PostgreSQL with tenant & branch RLS
    let saved: {
      id: string;
      threadId: string;
      branchId: string;
      createdAt: Date;
      studentId: string | null;
      familyId: string | null;
    };
    try {
      saved = await this.prisma.withTenantContext(
        {
          orgId: client.orgId,
          branchId: client.branchId,
          branchIds: client.branchId ? [client.branchId] : [],
          userId: client.userId,
          role: client.role,
        },
        async (tx) => {
          const thread = await tx.thread.findFirst({
            where: { id: threadId, organizationId: client.orgId },
            select: { id: true, branchId: true, studentId: true, familyId: true },
          });
          if (!thread) {
            throw new Error('Thread not found');
          }
          const msg = await tx.message.create({
            data: {
              organizationId: client.orgId,
              branchId: thread.branchId,
              threadId: thread.id,
              senderId: client.userId,
              topic,
              body,
              isUrgent,
            },
            select: { id: true, threadId: true, branchId: true, createdAt: true },
          });
          return { ...msg, studentId: thread.studentId, familyId: thread.familyId };
        },
      );
    } catch (err) {
      if (clientMsgId) await abortSend(this.redis, client.userId, clientMsgId);
      client.sendFrame(FrameType.ERROR, {
        code: 'SEND_FAILED',
        message: err instanceof Error ? err.message : 'Failed to persist message',
        client_msg_id: clientMsgId || undefined,
      });
      return;
    }

    if (clientMsgId) {
      await finishSend(this.redis, client.userId, clientMsgId, saved.id);
    }

    const createdAtIso = saved.createdAt.toISOString();
    await this.offlineQueue.setStatus(saved.id, 'SENT');

    // 3. Emit SENT (✓) ACK back to sender
    client.sendFrame(FrameType.MSG_ACK, {
      client_msg_id: clientMsgId || saved.id,
      message_id: saved.id,
      thread_id: saved.threadId,
      status: 'SENT',
      created_at: createdAtIso,
    });

    const deliveryPayload: QueuedDelivery = {
      message_id: saved.id,
      thread_id: saved.threadId,
      sender_id: client.userId,
      organization_id: client.orgId,
      branch_id: saved.branchId,
      body: ciphertext ? undefined : body,
      ciphertext,
      encryption_meta:
        payload.encryption_meta && typeof payload.encryption_meta === 'object'
          ? (payload.encryption_meta as Record<string, unknown>)
          : undefined,
      media:
        payload.media && typeof payload.media === 'object'
          ? (payload.media as Record<string, unknown>)
          : undefined,
      created_at: createdAtIso,
    };

    // 4. Route to recipient(s) (direct online push or offline store-and-forward)
    const recipients = await this.resolveRecipients(
      client.orgId,
      saved.branchId,
      client.userId,
      saved.studentId,
      saved.familyId,
      recipientUserId,
    );
    for (const rid of recipients) {
      await this.routeMessageToUser(rid, deliveryPayload);
    }

    // 5. Broadcast chat.message event across portals
    this.emit('chat.message', client.orgId, saved.branchId, {
      thread_id: saved.threadId,
      message_id: saved.id,
      sender_id: client.userId,
      created_at: createdAtIso,
    });
  }

  private async resolveRecipients(
    orgId: string,
    branchId: string,
    senderId: string,
    studentId: string | null,
    familyId: string | null,
    explicitRecipientId?: string,
  ): Promise<string[]> {
    if (explicitRecipientId && explicitRecipientId !== senderId) {
      return [explicitRecipientId];
    }
    const ids = new Set<string>();
    if (familyId && familyId !== senderId) ids.add(familyId);
    if (studentId) {
      const guards = await this.prisma.guardianship.findMany({
        where: { organizationId: orgId, studentId },
        select: { guardianId: true },
      });
      for (const g of guards) {
        if (g.guardianId !== senderId) ids.add(g.guardianId);
      }
    }
    if (ids.size === 0) {
      const staff = await this.prisma.membership.findMany({
        where: {
          organizationId: orgId,
          branchId,
          role: { in: ['BRANCH_ADMIN', 'TEACHER', 'STAFF'] },
        },
        select: { userId: true },
        take: 25,
      });
      for (const s of staff) {
        if (s.userId !== senderId) ids.add(s.userId);
      }
    }
    return Array.from(ids);
  }

  async routeMessageToUser(recipientUserId: string, item: QueuedDelivery): Promise<void> {
    const activeSessions = await this.sessions.getUserSessions(recipientUserId);
    if (activeSessions.length === 0) {
      await this.offlineQueue.enqueueForOfflineUser(recipientUserId, item);
      return;
    }

    // Deliver to every active device session of the recipient
    for (const s of activeSessions) {
      if (s.nodeId === this.sessions.nodeId) {
        const local = this.clientsBySocketId.get(s.socketId);
        if (local) {
          local.sendFrame(FrameType.MSG_DELIVER, { ...item });
          continue;
        }
      }
      await this.pubsub.publishToNode(s.nodeId, {
        kind: 'USER_FRAME',
        targetUserId: recipientUserId,
        targetSocketId: s.socketId,
        organizationId: item.organization_id,
        branchId: item.branch_id,
        frameType: FrameType.MSG_DELIVER,
        payload: { ...item },
        timestamp: item.created_at,
      });
    }
  }

  private async handleDeliveryAck(client: LocalSocketClient, payload: Record<string, unknown>) {
    const messageId = String(payload.message_id ?? '').trim();
    const threadId = String(payload.thread_id ?? '').trim();
    if (!messageId || !client.userId) return;

    await this.offlineQueue.purgeMessage(client.userId, messageId);
    await this.offlineQueue.setStatus(messageId, 'DELIVERED');

    const msg = await this.prisma.message.findFirst({
      where: { id: messageId, organizationId: client.orgId },
      select: { senderId: true, branchId: true, threadId: true },
    });
    if (!msg) return;

    const receipt = {
      thread_id: threadId || msg.threadId,
      message_id: messageId,
      user_id: client.userId,
      status: 'DELIVERED',
      timestamp: new Date().toISOString(),
    };
    await this.routeFrameToUser(msg.senderId, client.orgId, msg.branchId, FrameType.RECEIPT, receipt);
    this.emit('chat.delivered', client.orgId, msg.branchId, receipt);
  }

  private async handleReadReceipt(client: LocalSocketClient, payload: Record<string, unknown>) {
    const threadId = String(payload.thread_id ?? '').trim();
    const messageId = typeof payload.message_id === 'string' ? payload.message_id.trim() : undefined;
    if (!threadId || !client.userId) return;

    const readAt = await markThreadReadBy(this.redis, threadId, client.userId);
    if (messageId) {
      await this.offlineQueue.setStatus(messageId, 'READ');
    }
    const thread = await this.prisma.thread.findFirst({
      where: { id: threadId, organizationId: client.orgId },
      select: { branchId: true },
    });
    const branchId = thread?.branchId ?? client.branchId;

    this.emit('chat.read', client.orgId, branchId, {
      thread_id: threadId,
      message_id: messageId,
      user_id: client.userId,
      read_at: readAt,
    });
  }

  private async handlePresence(client: LocalSocketClient, payload: Record<string, unknown>) {
    const status = String(payload.status ?? 'online');
    const threadId = typeof payload.thread_id === 'string' ? payload.thread_id : undefined;
    await this.pubsub.publishBroadcast({
      kind: 'ORG_EVENT',
      organizationId: client.orgId,
      branchId: client.branchId,
      frameType: FrameType.PRESENCE,
      payload: { user_id: client.userId, status, thread_id: threadId },
      timestamp: new Date().toISOString(),
    });
  }

  async routeFrameToUser(
    targetUserId: string,
    orgId: string,
    branchId: string | null,
    frameType: FrameType,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const sessions = await this.sessions.getUserSessions(targetUserId);
    for (const s of sessions) {
      if (s.nodeId === this.sessions.nodeId) {
        const local = this.clientsBySocketId.get(s.socketId);
        if (local) {
          local.sendFrame(frameType, payload);
          continue;
        }
      }
      await this.pubsub.publishToNode(s.nodeId, {
        kind: 'USER_FRAME',
        targetUserId,
        targetSocketId: s.socketId,
        organizationId: orgId,
        branchId,
        frameType,
        payload,
        timestamp: new Date().toISOString(),
      });
    }
  }

  emit(
    type: RealtimeEventType,
    organizationId: string,
    branchId: string | null,
    payload: Record<string, unknown>,
  ) {
    const timestamp = new Date().toISOString();
    const evt: RealtimeEvent = { type, organizationId, branchId, payload, timestamp };
    this.deliverLocalOrgEvent(evt);
    void this.pubsub.publishBroadcast({
      kind: 'ORG_EVENT',
      organizationId,
      branchId,
      eventType: type,
      payload,
      timestamp,
    });
  }

  private deliverLocalOrgEvent(evt: RealtimeEvent) {
    this.subject.next(evt);
    const wire = {
      type: evt.type,
      branch_id: evt.branchId,
      payload: evt.payload,
      timestamp: evt.timestamp,
    };

    for (const client of this.clientsBySocketId.values()) {
      if (
        client.orgId === evt.organizationId &&
        (!client.branchId || !evt.branchId || client.branchId === evt.branchId)
      ) {
        client.sendLegacyJson(wire);
      }
    }
  }

  private handleCrossNodeEnvelope(env: CrossNodeEnvelope) {
    if (env.kind === 'USER_FRAME' && env.targetSocketId && env.frameType) {
      const local = this.clientsBySocketId.get(env.targetSocketId);
      if (local) {
        local.sendFrame(env.frameType as FrameType, env.payload);
      }
      return;
    }
    if (env.kind === 'ORG_EVENT' && env.eventType) {
      this.deliverLocalOrgEvent({
        type: env.eventType as RealtimeEventType,
        organizationId: env.organizationId,
        branchId: env.branchId,
        payload: env.payload,
        timestamp: env.timestamp,
      });
    }
  }

  private runHeartbeatSweep() {
    const now = Date.now();
    for (const client of this.clientsBySocketId.values()) {
      if (now - client.lastPongAt > HEARTBEAT_TIMEOUT_MS) {
        client.close(4008, 'Heartbeat timeout');
        void this.unregisterClient(client);
        continue;
      }
      client.sendFrame(FrameType.PING, { ts: now });
    }
  }

  private mapLegacyType(type: string): FrameType | null {
    switch (type) {
      case 'ping':
        return FrameType.PING;
      case 'pong':
        return FrameType.PONG;
      case 'send_msg':
        return FrameType.SEND_MSG;
      case 'delivery_ack':
        return FrameType.DELIVERY_ACK;
      case 'read_receipt':
        return FrameType.READ_RECEIPT;
      case 'presence':
        return FrameType.PRESENCE;
      default:
        return null;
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
