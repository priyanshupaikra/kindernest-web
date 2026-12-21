import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private subscriber: Redis | null = null;
  private readonly memoryFallback = new Map<string, { value: string; expiresAt: number }>();
  private readonly listFallback = new Map<string, string[]>();
  private readonly pubsubFallback = new EventEmitter();
  private readonly subHandlers = new Map<string, Set<(message: string) => void>>();

  constructor() {
    const url = process.env.REDIS_URL;
    if (url && process.env.NODE_ENV !== 'test') {
      this.client = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
      });
      this.client.on('error', () => {
        // Fallback to in-memory store if Redis is temporarily unavailable
      });
    }
  }

  async onModuleInit() {
    if (this.client) {
      await this.client.connect().catch(() => undefined);
    }
  }

  async onModuleDestroy() {
    if (this.subscriber) {
      await this.subscriber.quit().catch(() => undefined);
    }
    if (this.client) {
      await this.client.quit().catch(() => undefined);
    }
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.client) {
      try {
        await this.client.set(key, value, 'EX', ttlSeconds);
        return;
      } catch {
        // fallback below
      }
    }
    this.memoryFallback.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  /** Atomic SET NX. Returns true when the key was created by this call. */
  async setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    if (this.client) {
      try {
        const res = await this.client.set(key, value, 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch {
        // fallback below
      }
    }
    const existing = this.memoryFallback.get(key);
    if (existing && Date.now() <= existing.expiresAt) return false;
    this.memoryFallback.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
    return true;
  }

  async get(key: string): Promise<string | null> {
    if (this.client) {
      try {
        return await this.client.get(key);
      } catch {
        // fallback below
      }
    }
    const item = this.memoryFallback.get(key);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
      this.memoryFallback.delete(key);
      return null;
    }
    return item.value;
  }

  async del(key: string): Promise<void> {
    if (this.client) {
      try {
        await this.client.del(key);
        return;
      } catch {
        // fallback below
      }
    }
    this.memoryFallback.delete(key);
  }

  async rpush(key: string, value: string, ttlSeconds = 7 * 86400): Promise<void> {
    if (this.client) {
      try {
        await this.client.rpush(key, value);
        await this.client.expire(key, ttlSeconds);
        return;
      } catch {
        // fallback below
      }
    }
    const list = this.listFallback.get(key) ?? [];
    list.push(value);
    this.listFallback.set(key, list);
  }

  async lrange(key: string, start = 0, stop = -1): Promise<string[]> {
    if (this.client) {
      try {
        return await this.client.lrange(key, start, stop);
      } catch {
        // fallback below
      }
    }
    const list = this.listFallback.get(key) ?? [];
    const end = stop === -1 ? list.length : stop + 1;
    return list.slice(start, end);
  }

  async lrem(key: string, count: number, value: string): Promise<void> {
    if (this.client) {
      try {
        await this.client.lrem(key, count, value);
        return;
      } catch {
        // fallback below
      }
    }
    const list = this.listFallback.get(key);
    if (!list) return;
    if (count === 0) {
      this.listFallback.set(
        key,
        list.filter((item) => item !== value),
      );
    } else {
      const idx = list.indexOf(value);
      if (idx !== -1) list.splice(idx, 1);
    }
  }

  async lpop(key: string): Promise<string | null> {
    if (this.client) {
      try {
        return await this.client.lpop(key);
      } catch {
        // fallback below
      }
    }
    const list = this.listFallback.get(key);
    if (!list || list.length === 0) return null;
    return list.shift() ?? null;
  }

  async publish(channel: string, message: string): Promise<void> {
    if (this.client && this.client.status === 'ready') {
      try {
        await this.client.publish(channel, message);
        return;
      } catch {
        // fallback below
      }
    }
    this.pubsubFallback.emit(channel, message);
  }

  async subscribe(channel: string, handler: (message: string) => void): Promise<void> {
    let handlers = this.subHandlers.get(channel);
    if (!handlers) {
      handlers = new Set();
      this.subHandlers.set(channel, handlers);
      this.pubsubFallback.on(channel, (msg: string) => {
        for (const h of this.subHandlers.get(channel) ?? []) h(msg);
      });
    }
    handlers.add(handler);

    if (this.client && process.env.NODE_ENV !== 'test') {
      try {
        if (!this.subscriber) {
          this.subscriber = this.client.duplicate({
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableOfflineQueue: false,
          });
          this.subscriber.on('error', () => undefined);
          this.subscriber.on('message', (ch, msg) => {
            for (const h of this.subHandlers.get(ch) ?? []) h(msg);
          });
          await this.subscriber.connect();
        }
        await this.subscriber.subscribe(channel);
      } catch {
        // In-memory fallback already wired above
      }
    }
  }
}
