import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  NOTIFICATION_EVENT_PRIORITY,
  NOTIFICATION_MODULE_ID,
  NotificationEventPayload,
  NotificationEventType,
  registrationEvents,
} from './notification-events';

export interface PublishNotificationInput {
  eventType: NotificationEventType;
  orgId: string;
  branchId: string | null;
  /** The business record the event is about (invoice id, message id…). */
  aggregateId: string;
  /** Distinguishes repeated events about one record, e.g. "created", "paid". */
  idempotencyKey: string;
  payload: Omit<NotificationEventPayload, 'branchId'>;
}

/**
 * Fire-and-forget publisher to the Notification Service.
 *
 * Contract with callers: publish() NEVER throws and never blocks business
 * work. If the service is disabled, unreachable or rejects the event, the
 * business operation still succeeds and the failure is only logged.
 */
@Injectable()
export class NotificationPublisherService {
  private readonly logger = new Logger(NotificationPublisherService.name);
  private readonly registeredTenants = new Set<string>();

  enabled(): boolean {
    return (
      process.env.NOTIFICATIONS_ENABLED?.trim().toLowerCase() === 'true' &&
      Boolean(process.env.NOTIFICATION_SERVICE_URL?.trim())
    );
  }

  /** Detached call: safe to use as `void this.publisher.publish(...)`. */
  async publish(input: PublishNotificationInput): Promise<{ accepted: boolean }> {
    if (!this.enabled()) return { accepted: false };
    try {
      await this.ensureRegistered(input.orgId);
      const eventId = this.eventId(input);
      const res = await this.post('/api/v1/events', {
        eventId,
        eventType: input.eventType,
        publisher: {
          moduleId: NOTIFICATION_MODULE_ID,
          environment: process.env.NODE_ENV ?? 'development',
        },
        tenantId: input.orgId,
        aggregate: { id: input.aggregateId, version: 1 },
        occurredAt: new Date().toISOString(),
        schemaVersion: '1.0',
        payload: { ...input.payload, branchId: input.branchId },
        correlationId: eventId,
        priorityHint: NOTIFICATION_EVENT_PRIORITY[input.eventType],
      });
      if (!res.ok) {
        this.logger.warn(`Notification service rejected ${input.eventType}: HTTP ${res.status}`);
        return { accepted: false };
      }
      return { accepted: true };
    } catch (err) {
      this.logger.warn(
        `Could not publish ${input.eventType}: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
      return { accepted: false };
    }
  }

  private eventId(input: PublishNotificationInput): string {
    const digest = createHash('sha256')
      .update(`${input.orgId}:${input.eventType}:${input.aggregateId}:${input.idempotencyKey}`)
      .digest('hex')
      .slice(0, 32);
    return `evt_${digest}`;
  }

  /** Registers event types + templates for a tenant once per process (server-side upsert). */
  private async ensureRegistered(orgId: string): Promise<void> {
    if (this.registeredTenants.has(orgId)) return;
    const res = await this.post('/api/v1/management/register-publisher', {
      tenantId: orgId,
      moduleId: NOTIFICATION_MODULE_ID,
      name: 'Xorbay Play School',
      events: registrationEvents(),
    });
    if (!res.ok) {
      throw new Error(`register-publisher failed: HTTP ${res.status}`);
    }
    this.registeredTenants.add(orgId);
  }

  private post(path: string, body: unknown): Promise<Response> {
    const base = process.env.NOTIFICATION_SERVICE_URL!.trim().replace(/\/$/, '');
    const key = process.env.NOTIFICATION_PUBLISHER_KEY?.trim();
    return fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { 'x-publisher-key': key } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Number(process.env.NOTIFICATION_TIMEOUT_MS || 5000)),
    });
  }
}
