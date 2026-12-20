import { Injectable, Logger } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import {
  ADDRESSABLE_ROLES,
  NotificationAudience,
  NotificationAudienceRole,
  NotificationEventPayload,
} from '../../common/notifications/notification-events';

const SYSTEM_USER = '00000000-0000-0000-0000-000000000000';

export interface ResolvedRecipient {
  recipientId: string;
  userId: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  language: string;
  /** Contact details the notification service routes channels from. */
  profile: {
    userId: string;
    email: string | null;
    phone: string | null;
    deviceTokens: string[];
  };
}

export interface DeliveryRequest {
  channel: string;
  tenantId: string;
  deliveryId: string;
  eventType: string;
  recipient: string;
  content?: string;
  subject?: string;
  payload?: Record<string, unknown>;
}

@Injectable()
export class NotificationIntegrationService {
  private readonly logger = new Logger(NotificationIntegrationService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** System context scoped to one tenant+branch so RLS still applies. */
  private systemContext(orgId: string, branchId: string | null, userId = SYSTEM_USER): TenantContext {
    return { orgId, branchId, role: 'BRANCH_ADMIN', userId, branchIds: branchId ? [branchId] : [] };
  }

  async resolveRecipients(
    tenantId: string,
    payload: Partial<NotificationEventPayload> | null,
  ): Promise<{ recipients: ResolvedRecipient[]; evidence: unknown[] }> {
    const audience = payload?.audience;
    const branchId = payload?.branchId ?? null;
    if (!audience || !branchId) {
      return {
        recipients: [],
        evidence: [{ source: 'playschool-erp', outcome: 'NO_AUDIENCE', tenantId }],
      };
    }

    const ctx = this.systemContext(tenantId, branchId);
    const users = await this.prisma.withTenantContext(ctx, async (tx) => {
      const found = new Map<string, { role: string }>();
      await this.collect(tx, tenantId, branchId, audience, found);
      if (payload?.excludeUserId) found.delete(payload.excludeUserId);
      if (found.size === 0) return [];
      return tx.user
        .findMany({
          where: { id: { in: [...found.keys()] } },
          select: {
            id: true,
            email: true,
            phone: true,
            fullName: true,
            deviceSessions: { select: { pushToken: true } },
          },
        })
        .then((rows) => rows.map((u) => ({ ...u, role: found.get(u.id)!.role })));
    });

    const recipients: ResolvedRecipient[] = users.map((u) => {
      const deviceTokens = [
        ...new Set(u.deviceSessions.map((d) => d.pushToken).filter((t): t is string => Boolean(t))),
      ];
      return {
        recipientId: u.id,
        userId: u.id,
        name: u.fullName,
        email: u.email,
        phone: u.phone,
        role: u.role,
        language: 'en',
        profile: { userId: u.id, email: u.email, phone: u.phone, deviceTokens },
      };
    });

    return {
      recipients,
      evidence: [
        { source: 'playschool-erp', outcome: recipients.length ? 'RECIPIENTS_FOUND' : 'NO_RECIPIENTS', tenantId },
      ],
    };
  }

  private async collect(
    tx: Prisma.TransactionClient,
    orgId: string,
    branchId: string,
    audience: NotificationAudience,
    out: Map<string, { role: string }>,
  ) {
    const addRoles = async (roles: NotificationAudienceRole[]) => {
      // HQ_SUPER_ADMIN is never addressable, whatever the caller asked for.
      const allowed = roles.filter((r) => ADDRESSABLE_ROLES.includes(r)) as unknown as Role[];
      if (allowed.length === 0) return;
      const rows = await tx.membership.findMany({
        where: { organizationId: orgId, branchId, role: { in: allowed } },
        select: { userId: true, role: true },
      });
      for (const r of rows) if (!out.has(r.userId)) out.set(r.userId, { role: r.role });
    };

    if (audience.kind === 'GUARDIANS_OF_STUDENT') {
      const rows = await tx.guardianship.findMany({
        where: {
          organizationId: orgId,
          branchId,
          studentId: audience.studentId,
          canView: true,
          approvedByAdmin: true,
        },
        select: { guardianId: true },
      });
      for (const g of rows) out.set(g.guardianId, { role: 'PARENT' });
      if (audience.alsoRoles?.length) await addRoles(audience.alsoRoles);
    } else if (audience.kind === 'ROLES') {
      await addRoles(audience.roles);
    } else if (audience.kind === 'USERS') {
      const rows = await tx.membership.findMany({
        where: {
          organizationId: orgId,
          branchId,
          userId: { in: audience.userIds },
          role: { not: 'HQ_SUPER_ADMIN' },
        },
        select: { userId: true, role: true },
      });
      for (const r of rows) if (!out.has(r.userId)) out.set(r.userId, { role: r.role });
    }
  }

  /** IN_APP delivery: persist one inbox row per (user, delivery). Idempotent. */
  async recordInAppDelivery(req: DeliveryRequest, idempotencyKey: string) {
    if (req.channel !== 'IN_APP') {
      return { outcome: 'FAILED', failureCategory: 'UNSUPPORTED' };
    }
    const payload = (req.payload ?? {}) as Partial<NotificationEventPayload>;
    const title = req.subject || payload.title || 'Notification';
    const body = req.content || payload.body || '';
    const branchId = payload.branchId ?? null;
    const ctx = this.systemContext(req.tenantId, branchId, req.recipient);

    try {
      const row = await this.prisma.withTenantContext(ctx, (tx) =>
        tx.userNotification.upsert({
          where: { userId_deliveryKey: { userId: req.recipient, deliveryKey: idempotencyKey } },
          update: {},
          create: {
            organizationId: req.tenantId,
            branchId,
            userId: req.recipient,
            eventType: req.eventType,
            title,
            body,
            link: payload.link ?? null,
            entityType: payload.entityType ?? null,
            entityId: payload.entityId ?? null,
            deliveryKey: idempotencyKey,
          },
        }),
      );
      return { outcome: 'DELIVERED', providerMessageId: row.id };
    } catch (err) {
      this.logger.warn(
        `In-app delivery ${req.deliveryId} failed: ${err instanceof Error ? err.message : 'unknown'}`,
      );
      // Unknown user / FK or transient DB problem: let the platform retry.
      return { outcome: 'FAILED', failureCategory: 'TRANSIENT' };
    }
  }

  // ── Inbox (the bell), used by logged-in users of every portal ──────────────

  list(ctx: TenantContext, limit = 30) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const [items, unread] = await Promise.all([
        tx.userNotification.findMany({
          where: { userId: ctx.userId },
          orderBy: { createdAt: 'desc' },
          take: Math.min(Math.max(limit, 1), 100),
        }),
        tx.userNotification.count({ where: { userId: ctx.userId, readAt: null } }),
      ]);
      return { unread_count: unread, items };
    });
  }

  markRead(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const res = await tx.userNotification.updateMany({
        where: { id, userId: ctx.userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: res.count };
    });
  }

  markAllRead(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const res = await tx.userNotification.updateMany({
        where: { userId: ctx.userId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: res.count };
    });
  }
}
