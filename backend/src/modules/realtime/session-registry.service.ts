import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from '../../common/redis/redis.service';

export type TransportKind = 'ws' | 'tcp';

export interface ActiveSession {
  userId: string;
  orgId: string;
  branchId: string | null;
  role: string;
  deviceId: string;
  nodeId: string;
  socketId: string;
  transport: TransportKind;
  connectedAt: string;
  lastSeenAt: string;
}

const SESSION_TTL_SEC = 120; // Refreshed on every heartbeat PONG

@Injectable()
export class SessionRegistryService {
  readonly nodeId = process.env.GATEWAY_NODE_ID?.trim() || `gw-${randomUUID().slice(0, 8)}`;

  constructor(private readonly redis: RedisService) {}

  private key(userId: string) {
    return `sessions:${userId}`;
  }

  async register(session: Omit<ActiveSession, 'nodeId' | 'connectedAt' | 'lastSeenAt'>): Promise<ActiveSession> {
    const now = new Date().toISOString();
    const record: ActiveSession = {
      ...session,
      nodeId: this.nodeId,
      connectedAt: now,
      lastSeenAt: now,
    };
    const list = (await this.getUserSessions(session.userId)).filter(
      (s) => s.socketId !== session.socketId && s.deviceId !== session.deviceId,
    );
    list.push(record);
    await this.redis.set(this.key(session.userId), JSON.stringify(list), SESSION_TTL_SEC);
    return record;
  }

  async touch(userId: string, socketId: string): Promise<void> {
    const list = await this.getUserSessions(userId);
    const target = list.find((s) => s.socketId === socketId);
    if (!target) return;
    target.lastSeenAt = new Date().toISOString();
    await this.redis.set(this.key(userId), JSON.stringify(list), SESSION_TTL_SEC);
  }

  async unregister(userId: string, socketId: string): Promise<void> {
    const list = await this.getUserSessions(userId);
    const remaining = list.filter((s) => s.socketId !== socketId);
    if (remaining.length === 0) {
      await this.redis.del(this.key(userId));
    } else {
      await this.redis.set(this.key(userId), JSON.stringify(remaining), SESSION_TTL_SEC);
    }
  }

  async getUserSessions(userId: string): Promise<ActiveSession[]> {
    const raw = await this.redis.get(this.key(userId));
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as ActiveSession[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async isOnline(userId: string): Promise<boolean> {
    const sessions = await this.getUserSessions(userId);
    return sessions.length > 0;
  }
}
