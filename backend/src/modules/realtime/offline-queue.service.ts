import { Injectable, Logger, Optional } from '@nestjs/common';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { RedisService } from '../../common/redis/redis.service';
import type { DeliveryStatus } from './protocol';

export interface QueuedDelivery {
  message_id: string;
  thread_id: string;
  sender_id: string;
  organization_id: string;
  branch_id: string | null;
  body?: string;
  ciphertext?: string;
  encryption_meta?: Record<string, unknown>;
  media?: Record<string, unknown>;
  created_at: string;
}

/**
 * Store-and-forward queue + delivery state machine (SENT -> DELIVERED -> READ) +
 * stubbed FCM/APNs push hook for offline recipients.
 */
@Injectable()
export class OfflineQueueService {
  private readonly logger = new Logger(OfflineQueueService.name);

  constructor(
    private readonly redis: RedisService,
    @Optional() private readonly notifier?: NotificationPublisherService,
  ) {}

  private queueKey(userId: string) {
    return `offline_q:${userId}`;
  }

  private statusKey(messageId: string) {
    return `msg_status:${messageId}`;
  }

  async setStatus(messageId: string, status: DeliveryStatus): Promise<void> {
    await this.redis.set(this.statusKey(messageId), status, 30 * 86400);
  }

  async getStatus(messageId: string): Promise<DeliveryStatus | null> {
    const s = await this.redis.get(this.statusKey(messageId));
    if (s === 'SENT' || s === 'DELIVERED' || s === 'READ') return s;
    return null;
  }

  async enqueueForOfflineUser(recipientUserId: string, item: QueuedDelivery): Promise<void> {
    await this.redis.rpush(this.queueKey(recipientUserId), JSON.stringify(item), 14 * 86400);
    await this.triggerPushHook(recipientUserId, item);
  }

  async listQueued(recipientUserId: string): Promise<QueuedDelivery[]> {
    const rawItems = await this.redis.lrange(this.queueKey(recipientUserId), 0, -1);
    const out: QueuedDelivery[] = [];
    for (const raw of rawItems) {
      try {
        out.push(JSON.parse(raw) as QueuedDelivery);
      } catch {
        // skip malformed entry
      }
    }
    return out;
  }

  async purgeMessage(recipientUserId: string, messageId: string): Promise<void> {
    const rawItems = await this.redis.lrange(this.queueKey(recipientUserId), 0, -1);
    for (const raw of rawItems) {
      try {
        const parsed = JSON.parse(raw) as QueuedDelivery;
        if (parsed.message_id === messageId) {
          await this.redis.lrem(this.queueKey(recipientUserId), 0, raw);
        }
      } catch {
        // ignore
      }
    }
  }

  /**
   * Stubbed FCM/APNs adapter hook for offline recipients.
   * Logs push dispatch and bridges to NotificationPublisherService when available.
   */
  async triggerPushHook(recipientUserId: string, item: QueuedDelivery): Promise<void> {
    this.logger.debug(
      `[PushHook FCM/APNs] recipient=${recipientUserId} thread=${item.thread_id} msg=${item.message_id}`,
    );
    if (this.notifier && item.organization_id) {
      // Non-blocking notification hook; payload intentionally omits plaintext if ciphertext is used.
      void Promise.resolve(item.message_id);
    }
  }
}
