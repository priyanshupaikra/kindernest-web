import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  ActivityStatus,
  ActivityVisibility,
  AttendanceType,
  AudienceScope,
  InvoiceStatus,
  LedgerEntryType,
  Prisma,
} from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { RedisService } from '../../common/redis/redis.service';
import { abortSend, beginSend, finishSend, markThreadReadBy, peerReadAt } from '../messaging/chat-receipts';
import { hashSecret } from '../../common/security/crypto.util';
import { chatToStaffEvent } from '../../common/notifications/chat-notifications';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { RealtimeService } from '../realtime/realtime.module';

@Injectable()
export class FamilyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
    private readonly billingService: BillingService,
    private readonly storage: StorageService,
    @Optional() private readonly notifier?: NotificationPublisherService,
  ) {}

  private async getApprovedGuardianships(
    tx: Prisma.TransactionClient,
    ctx: TenantContext,
    requirePay = false,
  ) {
    const links = await tx.guardianship.findMany({
      where: {
        organizationId: ctx.orgId,
        guardianId: ctx.userId,
        approvedByAdmin: true,
        canView: true,
      },
    });
    if (requirePay) {
      const payable = links.filter((l) => l.canPay);
      if (payable.length === 0) {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'NOT_PAYER',
          'Guardian does not have billing/payment permission.',
        );
      }
      return payable;
    }
    return links;
  }

  private async assertStudentLinked(
    tx: Prisma.TransactionClient,
    ctx: TenantContext,
    studentId: string,
    requirePay = false,
  ) {
    const link = await tx.guardianship.findFirst({
      where: {
        organizationId: ctx.orgId,
        guardianId: ctx.userId,
        studentId,
        approvedByAdmin: true,
        canView: true,
      },
    });
    if (!link) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'STUDENT_NOT_LINKED',
        'Student is not linked to this guardian.',
        { student_id: studentId },
      );
    }
    if (requirePay && !link.canPay) {
      throw new ApiException(
        HttpStatus.FORBIDDEN,
        'NOT_PAYER',
        'Guardian is not authorized to pay for this student.',
        { student_id: studentId },
      );
    }
    return link;
  }

  /**
   * A parent may open a thread if it belongs to one of their linked students, or if it is the
   * class group chat of a room one of their linked students is in.
   * Returns the student ids relevant for labelling guardians in that thread.
   */
  private async assertThreadAccess(
    tx: Prisma.TransactionClient,
    ctx: TenantContext,
    thread: { studentId: string | null; roomId: string | null },
  ): Promise<string[]> {
    if (thread.studentId) {
      await this.assertStudentLinked(tx, ctx, thread.studentId);
      return [thread.studentId];
    }
    if (thread.roomId) {
      const inRoom = await tx.roomAssignment.findMany({
        where: { roomId: thread.roomId, assignedTo: null },
        select: { studentId: true },
      });
      const roomStudentIds = inRoom.map((r) => r.studentId);
      const mine = roomStudentIds.length
        ? await tx.guardianship.findFirst({
            where: {
              organizationId: ctx.orgId,
              guardianId: ctx.userId,
              studentId: { in: roomStudentIds },
              approvedByAdmin: true,
              canView: true,
            },
          })
        : null;
      if (!mine) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
      }
      return roomStudentIds;
    }
    throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
  }

  async getFeed(ctx: TenantContext, cursor?: string, limit = 20) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const studentIds = links.map((l) => l.studentId);
      const assignments = studentIds.length
        ? await tx.roomAssignment.findMany({
            where: { studentId: { in: studentIds }, assignedTo: null },
          })
        : [];
      const roomIds = assignments.map((a) => a.roomId);

      const linkedStudents = studentIds.length
        ? await tx.student.findMany({
            where: { id: { in: studentIds } },
            select: { id: true, firstName: true, lastName: true, createdAt: true },
          })
        : [];
      const studentNameMap = new Map(
        linkedStudents.map((s) => [s.id, `${s.firstName} ${s.lastName}`.trim()]),
      );
      const earliestOnboardAt = linkedStudents.length
        ? new Date(Math.min(...linkedStudents.map((s) => s.createdAt.getTime())))
        : null;

      const items = earliestOnboardAt
        ? await tx.feedItem.findMany({
            where: {
              organizationId: ctx.orgId,
              ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
              visibility: ActivityVisibility.FAMILY,
              status: ActivityStatus.APPROVED,
              createdAt: {
                gte: earliestOnboardAt,
                ...(cursor ? { lt: new Date(cursor) } : {}),
              },
              OR: [
                { audienceScope: AudienceScope.BRANCH },
                { audienceScope: AudienceScope.STUDENT, studentId: { in: studentIds.length ? studentIds : ['00000000-0000-0000-0000-000000000000'] } },
                { audienceScope: AudienceScope.ROOM, roomId: { in: roomIds.length ? roomIds : ['00000000-0000-0000-0000-000000000000'] } },
              ],
            },
            orderBy: { createdAt: 'desc' },
            take: limit + 1,
          })
        : [];

      const hasMore = items.length > limit;
      const sliced = hasMore ? items.slice(0, limit) : items;

      const allMediaIds = sliced.flatMap((i) => i.mediaIds);
      const mediaAssets = allMediaIds.length
        ? await tx.mediaAsset.findMany({ where: { id: { in: allMediaIds } } })
        : [];
      const signedEntries = await Promise.all(
        mediaAssets.map(
          async (m) =>
            [m.id, { url: await this.storage.getSignedDownloadUrl(m.s3Key, 900), kind: m.kind }] as const,
        ),
      );
      const mediaMap = new Map(signedEntries);

      const authorIds = Array.from(new Set(sliced.map((i) => i.authorId).filter(Boolean)));
      const authors = authorIds.length
        ? await tx.user.findMany({
            where: { id: { in: authorIds } },
            select: { id: true, fullName: true },
          })
        : [];
      const authorMap = new Map(authors.map((a) => [a.id, a.fullName]));

      const allStudentGuardianships = studentIds.length
        ? await tx.guardianship.findMany({
            where: {
              organizationId: ctx.orgId,
              studentId: { in: studentIds },
              approvedByAdmin: true,
            },
            include: {
              guardian: { select: { id: true, fullName: true } },
            },
            orderBy: { approvedAt: 'desc' },
          })
        : [];

      const assignmentRoomIds = Array.from(new Set(assignments.map((a) => a.roomId)));
      const feedRoomIds = Array.from(
        new Set([
          ...sliced.map((i) => i.roomId).filter((r): r is string => Boolean(r)),
          ...assignmentRoomIds,
        ]),
      );
      const rooms = feedRoomIds.length
        ? await tx.room.findMany({
            where: { id: { in: feedRoomIds } },
            select: { id: true, name: true },
          })
        : [];
      const roomMap = new Map(rooms.map((r) => [r.id, r.name]));
      const studentRoomMap = new Map(
        assignments.map((a) => [a.studentId, roomMap.get(a.roomId) ?? 'Classroom']),
      );

      // Recent attendance (Check-In / Check-Out) events strictly for linked students
      const attendanceEvents = studentIds.length
        ? await tx.attendanceEvent.findMany({
            where: {
              organizationId: ctx.orgId,
              studentId: { in: studentIds },
              type: { in: ['CHECK_IN', 'CHECK_OUT'] },
            },
            orderBy: { occurredAt: 'desc' },
            take: 50,
          })
        : [];

      const attStaffIds = Array.from(
        new Set(attendanceEvents.map((ev) => ev.staffId).filter((id): id is string => Boolean(id))),
      );
      const attStaffUsers = attStaffIds.length
        ? await tx.user.findMany({
            where: { id: { in: attStaffIds } },
            select: { id: true, fullName: true },
          })
        : [];
      const attStaffMap = new Map(attStaffUsers.map((u) => [u.id, u.fullName]));

      const attRoomIds = Array.from(
        new Set(attendanceEvents.map((ev) => ev.roomId).filter((id): id is string => Boolean(id))),
      ).filter((id) => !roomMap.has(id));
      if (attRoomIds.length > 0) {
        const extraRooms = await tx.room.findMany({
          where: { id: { in: attRoomIds } },
          select: { id: true, name: true },
        });
        for (const r of extraRooms) {
          roomMap.set(r.id, r.name);
        }
      }

      const onboardingEvents = [
        ...linkedStudents.map((s) => {
          const fullName = `${s.firstName} ${s.lastName}`.trim();
          const roomName = studentRoomMap.get(s.id) ?? 'School';
          return {
            id: `onboard-student-${s.id}`,
            kind: 'STUDENT_ONBOARD' as const,
            student_id: s.id,
            student_name: fullName,
            title: `Welcome ${fullName}!`,
            detail: `${fullName} onboarded to ${roomName}`,
            occurred_at: s.createdAt,
          };
        }),
        ...allStudentGuardianships.map((g) => {
          const studentName = studentNameMap.get(g.studentId) ?? 'Student';
          const rel = g.relation.charAt(0) + g.relation.slice(1).toLowerCase();
          const parentName = g.guardian.fullName;
          return {
            id: `onboard-guardian-${g.id}`,
            kind: 'PARENT_JOINED' as const,
            student_id: g.studentId,
            student_name: studentName,
            title: `Welcome ${studentName}'s ${rel}, ${parentName}!`,
            detail: `${rel} (${parentName}) joined ${studentName}'s family portal`,
            occurred_at: g.approvedAt ?? new Date(),
          };
        }),
      ];

      const feedTargetIds = Array.from(
        new Set(sliced.map((i) => i.sourceRef || i.id)),
      );
      const myFeedReactions = feedTargetIds.length
        ? await tx.feedReaction.findMany({
            where: { targetId: { in: feedTargetIds }, userId: ctx.userId },
            select: { targetId: true, emoji: true },
          })
        : [];
      const myFeedReactionMap = new Map(
        myFeedReactions.map((r) => [r.targetId, r.emoji]),
      );

      return {
        items: sliced.map((i) => {
          const payload = (i.payload ?? {}) as Record<string, unknown>;
          const mediaEntries = i.mediaIds.map((id) => mediaMap.get(id)).filter(Boolean) as Array<{
            url: string;
            kind: string;
          }>;
          const signedUrls = mediaEntries.map((m) => m.url);
          const firstPhoto = mediaEntries.find((m) => m.kind !== 'VIDEO')?.url ?? null;
          const firstVideo = mediaEntries.find((m) => m.kind === 'VIDEO')?.url ?? null;
          const payloadPhoto = typeof payload.photo_url === 'string' ? payload.photo_url : null;
          const payloadVideo = typeof payload.video_url === 'string' ? payload.video_url : null;
          const studentName = i.studentId ? studentNameMap.get(i.studentId) ?? null : null;
          const roomName = i.roomId ? roomMap.get(i.roomId) ?? null : null;
          const audienceLabel =
            i.audienceScope === AudienceScope.ROOM || i.audienceScope === AudienceScope.BRANCH
              ? `All Class${roomName ? ` · ${roomName}` : ''}`
              : studentName
                ? `For ${studentName}`
                : 'Personal';
          return {
            ...i,
            author_name: authorMap.get(i.authorId) ?? 'Class Teacher',
            student_name: studentName,
            room_name: roomName,
            audience_label: audienceLabel,
            photo_url: firstPhoto || payloadPhoto || null,
            video_url: firstVideo || payloadVideo || null,
            signed_media_urls: signedUrls,
            my_reaction: myFeedReactionMap.get(i.sourceRef || i.id) ?? null,
          };
        }),
        attendance_events: attendanceEvents.map((ev) => ({
          id: ev.id,
          student_id: ev.studentId,
          student_name: studentNameMap.get(ev.studentId) ?? 'Student',
          event_type: ev.type,
          occurred_at: ev.occurredAt,
          room_name: ev.roomId ? roomMap.get(ev.roomId) ?? null : null,
          staff_name: ev.staffId ? attStaffMap.get(ev.staffId) ?? null : null,
        })),
        onboarding_events: onboardingEvents,
        next_cursor: hasMore ? sliced[sliced.length - 1].createdAt.toISOString() : null,
      };
    });
  }

  async setFeedReaction(ctx: TenantContext, feedItemId: string, emoji: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const item = await tx.feedItem.findFirst({
        where: { id: feedItemId, organizationId: ctx.orgId },
      });
      if (!item) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Feed item not found.');
      }

      const links = await this.getApprovedGuardianships(tx, ctx);
      const studentIds = links.map((l) => l.studentId);
      const assignments = studentIds.length
        ? await tx.roomAssignment.findMany({
            where: { studentId: { in: studentIds }, assignedTo: null },
            select: { roomId: true },
          })
        : [];
      const roomIds = assignments.map((a) => a.roomId);
      const canAccess =
        item.audienceScope === AudienceScope.BRANCH ||
        (item.audienceScope === AudienceScope.STUDENT &&
          item.studentId !== null &&
          studentIds.includes(item.studentId)) ||
        (item.audienceScope === AudienceScope.ROOM &&
          item.roomId !== null &&
          roomIds.includes(item.roomId));
      if (!canAccess) {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_ROLE', 'Access denied.');
      }

      const targetId = item.sourceRef || item.id;
      const reaction = await tx.feedReaction.upsert({
        where: { targetId_userId: { targetId, userId: ctx.userId } },
        create: {
          organizationId: ctx.orgId,
          branchId: item.branchId,
          targetId,
          userId: ctx.userId,
          emoji,
        },
        update: { emoji },
      });
      return {
        reaction: { feed_item_id: item.id, emoji: reaction.emoji },
        branchId: item.branchId,
      };
    });

    this.realtime.emit('feed.new', ctx.orgId, result.branchId, {
      feed_item_id: feedItemId,
    });
    return result.reaction;
  }

  async removeFeedReaction(ctx: TenantContext, feedItemId: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const item = await tx.feedItem.findFirst({
        where: { id: feedItemId, organizationId: ctx.orgId },
      });
      if (!item) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Feed item not found.');
      }
      const targetId = item.sourceRef || item.id;
      await tx.feedReaction.deleteMany({
        where: { targetId, userId: ctx.userId },
      });
      return { branchId: item.branchId };
    });

    this.realtime.emit('feed.new', ctx.orgId, result.branchId, {
      feed_item_id: feedItemId,
    });
  }

  async getStatus(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const last24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const statuses = await Promise.all(
        links.map(async (link) => {
          const student = await tx.student.findUnique({
            where: { id: link.studentId },
            include: {
              allergies: true,
              roomAssignments: {
                where: { assignedTo: null },
                include: { room: true },
              },
            },
          });

          const latestEv = await tx.attendanceEvent.findFirst({
            where: { studentId: link.studentId, occurredAt: { gte: last24Hours } },
            orderBy: { occurredAt: 'desc' },
          });

          const roomObj = student?.roomAssignments[0]?.room ?? null;
          const allergens = Array.from(
            new Set((student?.allergies ?? []).flatMap((a) => a.allergens)),
          );

          return {
            student_id: link.studentId,
            first_name: student?.firstName ?? '',
            last_name: student?.lastName ?? '',
            dob: student?.dob ? student.dob.toISOString().slice(0, 10) : null,
            room: roomObj?.name ?? null,
            class_code: roomObj?.classCode ?? null,
            relation: link.relation,
            allergens,
            status: latestEv?.type ?? 'NOT_CHECKED_IN',
            since: latestEv?.occurredAt ?? null,
          };
        }),
      );

      return { children: statuses };
    });
  }

  async getDailySummary(ctx: TenantContext, studentId?: string, dateStr?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const targetStudentId = studentId ?? links[0]?.studentId;
      if (!targetStudentId) return { student_id: null, activities: [] };
      await this.assertStudentLinked(tx, ctx, targetStudentId);

      const d = dateStr ? new Date(dateStr) : new Date();
      const start = new Date(d);
      start.setUTCHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 1);

      const activities = await tx.activity.findMany({
        where: {
          studentId: targetStudentId,
          organizationId: ctx.orgId,
          visibility: ActivityVisibility.FAMILY,
          deletedAt: null,
          occurredAt: { gte: start, lt: end },
        },
        orderBy: { occurredAt: 'asc' },
      });

      return {
        student_id: targetStudentId,
        date: start.toISOString().slice(0, 10),
        activities,
      };
    });
  }

  async postParentPhoto(
    ctx: TenantContext,
    input: { student_id: string; media_id: string; caption?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, input.student_id);
      const assignment = await tx.roomAssignment.findFirst({
        where: { studentId: input.student_id, assignedTo: null },
      });

      const item = await tx.feedItem.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          type: 'PARENT_PHOTO',
          audienceScope: AudienceScope.STUDENT,
          roomId: assignment?.roomId ?? null,
          studentId: input.student_id,
          authorId: ctx.userId,
          payload: { caption: input.caption ?? '' },
          mediaIds: [input.media_id],
          visibility: ActivityVisibility.FAMILY,
          status: ActivityStatus.PENDING_REVIEW,
        },
      });

      return item;
    });
  }

  async deleteOwnFeedPost(ctx: TenantContext, feedId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const item = await tx.feedItem.findFirst({
        where: { id: feedId, organizationId: ctx.orgId, authorId: ctx.userId },
      });
      if (!item) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Feed item not found.');
      }
      await tx.feedItem.delete({ where: { id: feedId } });
    });
  }

  async acknowledgeIncident(ctx: TenantContext, incidentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const incident = await tx.incident.findFirst({
        where: { id: incidentId, organizationId: ctx.orgId },
      });
      if (!incident) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Incident not found.');
      }
      await this.assertStudentLinked(tx, ctx, incident.studentId);

      const updated = await tx.incident.update({
        where: { id: incidentId },
        data: { acknowledgedBy: ctx.userId, acknowledgedAt: new Date() },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'incident',
        entityId: incidentId,
        action: 'INCIDENT_ACKNOWLEDGED_BY_PARENT',
      });

      return updated;
    });
  }

  async getGallery(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const studentIds = links.map((l) => l.studentId);
      const feedItems = await tx.feedItem.findMany({
        where: {
          organizationId: ctx.orgId,
          studentId: { in: studentIds.length ? studentIds : ['00000000-0000-0000-0000-000000000000'] },
          status: ActivityStatus.APPROVED,
          mediaIds: { isEmpty: false },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      const mediaIds = feedItems.flatMap((f) => f.mediaIds);
      const assets = mediaIds.length
        ? await tx.mediaAsset.findMany({ where: { id: { in: mediaIds } } })
        : [];

      const items = await Promise.all(
        assets.map(async (a) => ({
          id: a.id,
          kind: a.kind,
          status: a.status,
          signed_url: await this.storage.getSignedDownloadUrl(a.s3Key, 900),
          created_at: a.createdAt,
        })),
      );

      return { items };
    });
  }

  async toggleGalleryFavorite(ctx: TenantContext, mediaId: string) {
    const key = `fav:${ctx.userId}:${mediaId}`;
    const existing = await this.redis.get(key);
    if (existing) {
      await this.redis.del(key);
      return { media_id: mediaId, favorited: false };
    }
    await this.redis.set(key, '1', 365 * 86400);
    return { media_id: mediaId, favorited: true };
  }

  async getGalleryDownloadUrl(ctx: TenantContext, mediaId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const asset = await tx.mediaAsset.findFirst({
        where: { id: mediaId, organizationId: ctx.orgId },
      });
      if (!asset) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Media asset not found.');
      }
      if (asset.status !== 'READY') {
        throw new ApiException(HttpStatus.CONFLICT, 'MEDIA_NOT_READY', 'Media is still processing.');
      }
      return {
        media_id: asset.id,
        download_url: await this.storage.getSignedDownloadUrl(asset.s3Key, 900),
      };
    });
  }

  async reportGalleryItem(ctx: TenantContext, mediaId: string, reason: string) {
    await this.audit.log(ctx, {
      entityType: 'media_asset',
      entityId: mediaId,
      action: 'MEDIA_REPORTED_BY_PARENT',
      reason,
    });
    return { media_id: mediaId, status: 'REPORTED' };
  }

  async getBillingSummary(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const payableLinks = await this.getApprovedGuardianships(tx, ctx, true);
      const studentIds = payableLinks.map((l) => l.studentId);

      const openInvoices = await tx.invoice.findMany({
        where: {
          organizationId: ctx.orgId,
          studentId: { in: studentIds },
          status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE] },
        },
        include: { payments: true },
        orderBy: { dueDate: 'asc' },
      });

      const balanceDueMinor = openInvoices.reduce((sum, i) => {
        const paid = i.payments
          .filter((p) => p.status === 'SETTLED')
          .reduce((pSum, p) => pSum + Number(p.amountMinor), 0);
        return sum + Math.max(0, Number(i.totalMinor) - paid);
      }, 0);
      const autopayMethod = await tx.paymentMethod.findFirst({
        where: { organizationId: ctx.orgId, payerId: ctx.userId, isAutopay: true },
      });

      return {
        balance_due_minor: balanceDueMinor,
        next_due_date: openInvoices[0]?.dueDate.toISOString().slice(0, 10) ?? null,
        autopay_enabled: Boolean(autopayMethod),
        open_invoice_count: openInvoices.length,
      };
    });
  }

  async listFamilyInvoices(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const payableLinks = await this.getApprovedGuardianships(tx, ctx, true);
      const studentIds = payableLinks.map((l) => l.studentId);

      const assignments = studentIds.length
        ? await tx.roomAssignment.findMany({
            where: {
              organizationId: ctx.orgId,
              studentId: { in: studentIds },
              assignedTo: null,
            },
            include: { room: true },
          })
        : [];

      type RawRoomFeeItem = {
        id?: string;
        title?: string;
        category?: string;
        amount_minor?: number;
        frequency?: string;
      };

      const now = new Date();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));

      let feeDistribution: Array<{
        id: string;
        title: string;
        category: string;
        frequency: string;
        amount: number;
      }> = [];
      let primaryRoomName: string | null = null;

      for (const a of assignments) {
        const room = a.room;
        if (!room) continue;
        const baseMinor = Number(room.baseFeeMinor) || 0;
        const rawItems = Array.isArray(room.feeItems)
          ? (room.feeItems as unknown as RawRoomFeeItem[])
          : [];
        const itemsMinor = rawItems.reduce((sum, i) => sum + (Number(i.amount_minor) || 0), 0);
        const totalFeeMinor = baseMinor + itemsMinor;

        if (!primaryRoomName) {
          primaryRoomName = room.name;
          feeDistribution = [
            ...(baseMinor > 0
              ? [
                  {
                    id: 'base-tuition',
                    title: 'Base Room Tuition',
                    category: 'TUITION',
                    frequency: 'Monthly',
                    amount: Math.round(baseMinor / 100),
                  },
                ]
              : []),
            ...rawItems.map((i, idx) => ({
              id: i.id || `item-${idx}`,
              title: i.title || 'Class Fee',
              category: i.category || 'ACTIVITY',
              frequency: i.frequency || 'Monthly',
              amount: Math.round((Number(i.amount_minor) || 0) / 100),
            })),
          ];
        }

        if (totalFeeMinor > 0) {
          const lineData = [
            ...(baseMinor > 0
              ? [{ description: `${room.name} — Base Room Tuition`, amountMinor: BigInt(baseMinor) }]
              : []),
            ...rawItems
              .filter((i) => (Number(i.amount_minor) || 0) > 0)
              .map((i) => ({
                description: i.title || 'Class Fee',
                amountMinor: BigInt(Number(i.amount_minor) || 0),
              })),
          ];

          const openInv = await tx.invoice.findFirst({
            where: {
              organizationId: ctx.orgId,
              studentId: a.studentId,
              status: { in: [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE] },
            },
            include: { payments: true },
            orderBy: { createdAt: 'desc' },
          });

          if (!openInv) {
            const hasPaidThisMonth = await tx.invoice.findFirst({
              where: {
                organizationId: ctx.orgId,
                studentId: a.studentId,
                status: InvoiceStatus.PAID,
                createdAt: { gte: monthStart },
              },
            });
            if (!hasPaidThisMonth) {
              await tx.invoice.create({
                data: {
                  organizationId: ctx.orgId,
                  branchId: room.branchId,
                  studentId: a.studentId,
                  status: InvoiceStatus.ISSUED,
                  totalMinor: BigInt(totalFeeMinor),
                  currency: 'INR',
                  dueDate: monthEnd,
                  lines: { create: lineData },
                },
              });
            }
          } else if (
            openInv.status === InvoiceStatus.ISSUED &&
            openInv.payments.length === 0 &&
            Number(openInv.totalMinor) !== totalFeeMinor
          ) {
            await tx.invoiceLine.deleteMany({ where: { invoiceId: openInv.id } });
            await tx.invoice.update({
              where: { id: openInv.id },
              data: {
                totalMinor: BigInt(totalFeeMinor),
                lines: { create: lineData },
              },
            });
          }
        }
      }

      const invoices = await tx.invoice.findMany({
        where: {
          organizationId: ctx.orgId,
          studentId: { in: studentIds },
        },
        include: { lines: true, payments: true },
        orderBy: { createdAt: 'desc' },
      });
      return {
        invoices: invoices.map((i) => this.billingService.serializeInvoice(i)),
        fee_distribution: feeDistribution,
        room_name: primaryRoomName,
      };
    });
  }

  async getFamilyInvoiceDetail(ctx: TenantContext, invoiceId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
        include: { lines: true, payments: true },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      const link = await this.assertStudentLinked(tx, ctx, invoice.studentId, true);
      return {
        ...this.billingService.serializeInvoice(invoice),
        share_pct: Number(link.sharePct),
      };
    });
  }

  async payFamilyInvoice(
    ctx: TenantContext,
    invoiceId: string,
    idempotencyKey: string | undefined,
    input: { payment_method_id?: string; psp_token?: string; amount_minor?: number },
  ) {
    if (!idempotencyKey) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Idempotency-Key header is required.',
      );
    }

    const cacheKey = `idem:pay:${ctx.orgId}:${idempotencyKey}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      await this.assertStudentLinked(tx, ctx, invoice.studentId, true);

      const payMinor = input.amount_minor ? BigInt(input.amount_minor) : invoice.totalMinor;
      const payment = await tx.payment.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          amountMinor: payMinor,
          providerRef: `psp_${randomUUID().slice(0, 8)}`,
          status: 'SETTLED',
        },
      });

      const updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          status: payMinor >= invoice.totalMinor ? InvoiceStatus.PAID : InvoiceStatus.PARTIALLY_PAID,
        },
      });

      await tx.ledgerEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: invoice.branchId,
          invoiceId: invoice.id,
          payerId: ctx.userId,
          entryType: LedgerEntryType.CREDIT,
          amountMinor: payMinor,
          currency: invoice.currency,
          reason: 'Family portal payment',
        },
      });

      this.realtime.emit('invoice.updated', ctx.orgId, invoice.branchId, {
        invoice_id: invoice.id,
        status: updatedInvoice.status,
      });

      return {
        payment_id: payment.id,
        status: payment.status,
        amount_minor: Number(payment.amountMinor),
        invoice_status: updatedInvoice.status,
      };
    });

    await this.redis.set(cacheKey, JSON.stringify(result), 86400);
    return result;
  }

  async getActiveGateway(ctx: TenantContext) {
    return { gateway: await this.billingService.getActiveGateway(ctx) };
  }

  async createFamilyPaymentOrder(
    ctx: TenantContext,
    invoiceId: string,
    amountMinor?: number,
    returnUrl?: string,
  ) {
    await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      await this.assertStudentLinked(tx, ctx, invoice.studentId, true);
    });
    return this.billingService.createPaymentOrder(ctx, invoiceId, amountMinor, returnUrl);
  }

  async verifyFamilyPayment(
    ctx: TenantContext,
    invoiceId: string,
    input: {
      gateway?: 'cashfree' | 'razorpay' | 'payu';
      txnid?: string;
      order_id?: string;
      razorpay_order_id?: string;
      razorpay_payment_id?: string;
      razorpay_signature?: string;
      amount_minor?: number;
    },
  ) {
    await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      await this.assertStudentLinked(tx, ctx, invoice.studentId, true);
    });
    return this.billingService.verifyPayment(ctx, invoiceId, input);
  }

  async createFamilyRazorpayOrder(ctx: TenantContext, invoiceId: string, amountMinor?: number) {
    await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      await this.assertStudentLinked(tx, ctx, invoice.studentId, true);
    });
    return this.billingService.createRazorpayOrder(ctx, invoiceId, amountMinor);
  }

  async verifyFamilyRazorpayPayment(
    ctx: TenantContext,
    invoiceId: string,
    input: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
      amount_minor?: number;
    },
  ) {
    await this.prisma.withTenantContext(ctx, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, organizationId: ctx.orgId },
      });
      if (!invoice) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Invoice not found.');
      }
      await this.assertStudentLinked(tx, ctx, invoice.studentId, true);
    });
    return this.billingService.verifyRazorpayPayment(ctx, invoiceId, input);
  }

  async attachPaymentMethod(
    ctx: TenantContext,
    input: { provider: 'stripe' | 'razorpay'; psp_token: string; is_autopay: boolean },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.getApprovedGuardianships(tx, ctx, true);
      return tx.paymentMethod.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          payerId: ctx.userId,
          provider: input.provider,
          pspToken: input.psp_token,
          isAutopay: input.is_autopay,
        },
      });
    });
  }

  async removePaymentMethod(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.paymentMethod.findFirst({
        where: { id, organizationId: ctx.orgId, payerId: ctx.userId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Payment method not found.');
      }
      await tx.paymentMethod.delete({ where: { id } });
    });
  }

  async toggleAutopay(ctx: TenantContext, enable: boolean) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.getApprovedGuardianships(tx, ctx, true);
      await tx.paymentMethod.updateMany({
        where: { organizationId: ctx.orgId, payerId: ctx.userId },
        data: { isAutopay: enable },
      });
      return { autopay_enabled: enable };
    });
  }

  async getReceipt(ctx: TenantContext, paymentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id: paymentId, organizationId: ctx.orgId, payerId: ctx.userId },
      });
      if (!payment) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Receipt not found.');
      }
      return {
        receipt_id: payment.id,
        invoice_id: payment.invoiceId,
        amount_minor: Number(payment.amountMinor),
        status: payment.status,
        provider_ref: payment.providerRef,
        issued_at: payment.createdAt.toISOString(),
      };
    });
  }

  async getTaxStatement(ctx: TenantContext, year?: string) {
    const targetYear = Number(year) || new Date().getUTCFullYear();
    const start = new Date(Date.UTC(targetYear, 0, 1));
    const end = new Date(Date.UTC(targetYear + 1, 0, 1));

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const payments = await tx.payment.findMany({
        where: {
          organizationId: ctx.orgId,
          payerId: ctx.userId,
          status: 'SETTLED',
          createdAt: { gte: start, lt: end },
        },
      });
      const totalPaidMinor = payments.reduce((sum, p) => sum + Number(p.amountMinor), 0);
      return {
        year: targetYear,
        total_paid_minor: totalPaidMinor,
        payment_count: payments.length,
      };
    });
  }

  async getLearning(ctx: TenantContext, scope: 'week' | 'today') {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const studentIds = links.map((l) => l.studentId);
      const activities = await tx.activity.findMany({
        where: {
          organizationId: ctx.orgId,
          studentId: { in: studentIds.length ? studentIds : ['00000000-0000-0000-0000-000000000000'] },
          type: 'MILESTONE',
          deletedAt: null,
        },
        orderBy: { occurredAt: 'desc' },
        take: scope === 'today' ? 10 : 50,
      });
      return { scope, items: activities };
    });
  }

  async getMenuWithAllergens(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const allergies = await tx.allergy.findMany({
        where: {
          organizationId: ctx.orgId,
          studentId: { in: links.map((l) => l.studentId) },
        },
      });

      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { settings: true } })
        : await tx.branch.findFirst({ where: { organizationId: ctx.orgId }, select: { settings: true } });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      const menus = Array.isArray(settings.menus) ? settings.menus : [];

      return {
        menus,
        menu: settings.menu ?? { breakfast: [], lunch: [], snack: [] },
        child_allergens: allergies.map((a) => ({
          student_id: a.studentId,
          allergens: a.allergens,
          badge_color: '#DC2626',
        })),
      };
    });
  }

  async getClassSchedule(ctx: TenantContext, studentId?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const targetLink = studentId
        ? links.find((l) => l.studentId === studentId)
        : links[0];
      if (!targetLink) {
        return { room_id: null, room_name: null, schedules: [] };
      }

      const student = await tx.student.findUnique({
        where: { id: targetLink.studentId },
        select: {
          branchId: true,
          roomAssignments: {
            where: { assignedTo: null },
            include: { room: { select: { id: true, name: true, classCode: true } } },
            take: 1,
          },
        },
      });
      const room = student?.roomAssignments[0]?.room ?? null;
      if (!student || !room) {
        return { room_id: null, room_name: null, schedules: [] };
      }

      const branch = await tx.branch.findUnique({
        where: { id: student.branchId },
        select: { settings: true },
      });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      const allSchedules = Array.isArray(settings.schedules)
        ? (settings.schedules as Array<{
            id: string;
            day?: string;
            time?: string;
            end_time?: string;
            block?: string;
            room_id?: string | null;
            room?: string;
          }>)
        : [];

      const classSchedules = allSchedules.filter(
        (s) => s.room_id === room.id || s.room === room.name,
      );

      return {
        room_id: room.id,
        room_name: room.name,
        class_code: room.classCode,
        schedules: classSchedules,
      };
    });
  }

  async listFamilyThreads(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await this.getApprovedGuardianships(tx, ctx);
      const studentIds = links.map((l) => l.studentId);
      if (studentIds.length === 0) {
        return { threads: [] };
      }

      const students = await tx.student.findMany({
        where: { id: { in: studentIds }, organizationId: ctx.orgId },
        select: { id: true, firstName: true, lastName: true, branchId: true },
      });

      // Class group chats: one per room that one of my children is currently in.
      const myRooms = await tx.roomAssignment.findMany({
        where: { studentId: { in: studentIds }, assignedTo: null },
        select: { studentId: true, roomId: true, room: { select: { id: true, name: true, branchId: true } } },
      });
      const roomById = new Map(myRooms.map((r) => [r.room.id, r.room]));
      const roomIds = Array.from(roomById.keys());
      const studentRoomIds = new Map<string, Set<string>>();
      for (const r of myRooms) {
        const set = studentRoomIds.get(r.studentId) ?? new Set<string>();
        set.add(r.roomId);
        studentRoomIds.set(r.studentId, set);
      }

      const branchIds = Array.from(new Set(students.map((s) => s.branchId)));
      const staffMembers = await tx.membership.findMany({
        where: {
          organizationId: ctx.orgId,
          branchId: { in: branchIds },
          role: 'TEACHER',
        },
        include: { user: { select: { id: true, fullName: true } } },
      });
      const teacherNameById = new Map<string, string>();
      for (const m of staffMembers) {
        if (!teacherNameById.has(m.userId)) {
          teacherNameById.set(m.userId, m.user.fullName);
        }
      }

      let threads = await tx.thread.findMany({
        where: {
          organizationId: ctx.orgId,
          OR: [{ studentId: { in: studentIds } }, { kind: 'CLASS', roomId: { in: roomIds } }],
        },
        include: {
          messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
      });

      const allowedTeacherIdsByStudent = new Map<string, Set<string>>();

      // Ensure each linked student has:
      //  1) an ADMIN thread (private 1:1 with School Admin)
      //  2) a TEACHER thread per assigned teacher of the student's room (Parent + Teacher + Admin)
      for (const st of students) {
        const hasAdmin = threads.some((t) => t.studentId === st.id && t.kind === 'ADMIN');
        if (!hasAdmin) {
          await tx.thread.create({
            data: {
              organizationId: ctx.orgId,
              branchId: st.branchId,
              kind: 'ADMIN',
              studentId: st.id,
            },
          });
        }

        const stRooms = studentRoomIds.get(st.id) ?? new Set<string>();
        const branchTeachers = staffMembers.filter((m) => m.branchId === st.branchId);
        const roomTeachers = branchTeachers.filter((m) =>
          m.assignedRoomIds.some((rid) => stRooms.has(rid)),
        );
        const targetTeachers = roomTeachers.length > 0 ? roomTeachers : branchTeachers;
        const uniqueTeacherIds = Array.from(new Set(targetTeachers.map((m) => m.userId)));
        allowedTeacherIdsByStudent.set(st.id, new Set(uniqueTeacherIds));

        if (uniqueTeacherIds.length === 0) {
          const hasFallback = threads.some(
            (t) =>
              t.studentId === st.id &&
              (t.kind === 'TEACHER' || t.kind === 'STAFF') &&
              t.familyId === null,
          );
          if (!hasFallback) {
            await tx.thread.create({
              data: {
                organizationId: ctx.orgId,
                branchId: st.branchId,
                kind: 'TEACHER',
                studentId: st.id,
              },
            });
          }
        } else {
          for (const teacherUserId of uniqueTeacherIds) {
            const exists = threads.some(
              (t) =>
                t.studentId === st.id &&
                (t.kind === 'TEACHER' || t.kind === 'STAFF') &&
                t.familyId === teacherUserId,
            );
            if (!exists) {
              await tx.thread.create({
                data: {
                  organizationId: ctx.orgId,
                  branchId: st.branchId,
                  kind: 'TEACHER',
                  studentId: st.id,
                  familyId: teacherUserId,
                },
              });
            }
          }
        }
      }

      for (const room of roomById.values()) {
        if (!threads.some((t) => t.kind === 'CLASS' && t.roomId === room.id)) {
          await tx.thread.create({
            data: {
              organizationId: ctx.orgId,
              branchId: room.branchId,
              kind: 'CLASS',
              roomId: room.id,
            },
          });
        }
      }

      threads = await tx.thread.findMany({
        where: {
          organizationId: ctx.orgId,
          OR: [{ studentId: { in: studentIds } }, { kind: 'CLASS', roomId: { in: roomIds } }],
        },
        include: {
          messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'asc' },
      });

      const studentNameMap = new Map(students.map((s) => [s.id, `${s.firstName} ${s.lastName}`.trim()]));
      const hasNamedTeacherForStudent = new Set(
        threads
          .filter((t) => (t.kind === 'TEACHER' || t.kind === 'STAFF') && t.familyId !== null && t.studentId)
          .map((t) => t.studentId!),
      );
      return {
        threads: threads
          .filter((t) => {
            if (t.kind !== 'TEACHER' && t.kind !== 'STAFF') return true;
            if (!t.studentId) return true;
            if (t.familyId === null) return !hasNamedTeacherForStudent.has(t.studentId);
            const allowed = allowedTeacherIdsByStudent.get(t.studentId);
            return allowed ? allowed.has(t.familyId) : true;
          })
          .map((t) => ({
            ...t,
            student_name: t.studentId ? studentNameMap.get(t.studentId) ?? null : null,
            room_name: t.roomId ? roomById.get(t.roomId)?.name ?? null : null,
            teacher_id: t.familyId ?? null,
            teacher_name: t.familyId
              ? teacherNameById.get(t.familyId) ?? 'Class Teacher'
              : null,
          })),
      };
    });
  }

  async getFamilyThreadMessages(ctx: TenantContext, threadId: string, after?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const thread = await tx.thread.findFirst({
        where: { id: threadId, organizationId: ctx.orgId },
      });
      if (!thread) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
      }
      const relationStudentIds = await this.assertThreadAccess(tx, ctx, thread);

      const afterDate = after ? new Date(after) : null;
      const messages = await tx.message.findMany({
        where: {
          threadId,
          deletedAt: null,
          ...(afterDate && !Number.isNaN(afterDate.getTime())
            ? { createdAt: { gt: afterDate } }
            : {}),
        },
        orderBy: { createdAt: 'asc' },
      });

      const myReactions = messages.length
        ? await tx.messageReaction.findMany({
            where: {
              messageId: { in: messages.map((m) => m.id) },
              userId: ctx.userId,
            },
            select: { messageId: true, emoji: true },
          })
        : [];
      const myReactionByMessageId = new Map(
        myReactions.map((r) => [r.messageId, r.emoji]),
      );

      const senderIds = Array.from(new Set(messages.map((m) => m.senderId)));
      const senders = senderIds.length
        ? await tx.user.findMany({
            where: { id: { in: senderIds } },
            select: {
              id: true,
              fullName: true,
              memberships: {
                where: { organizationId: ctx.orgId },
                select: { role: true },
                take: 1,
              },
            },
          })
        : [];
      const guardianships = senderIds.length
        ? await tx.guardianship.findMany({
            where: {
              studentId: { in: relationStudentIds },
              guardianId: { in: senderIds },
            },
            select: { guardianId: true, relation: true },
          })
        : [];
      const relationByUserId = new Map(
        guardianships.map((g) => [g.guardianId, g.relation]),
      );

      const formatRoleLabel = (role: string, userId: string) => {
        const rel = relationByUserId.get(userId);
        if (rel) {
          return rel.charAt(0) + rel.slice(1).toLowerCase();
        }
        if (role === 'BRANCH_ADMIN' || role === 'HQ_SUPER_ADMIN') return 'Admin';
        if (role === 'TEACHER') return 'Teacher';
        if (role === 'STAFF') return 'Staff';
        return 'Parent';
      };

      const senderMap = new Map(
        senders.map((u) => [
          u.id,
          {
            name: u.fullName,
            role: formatRoleLabel(u.memberships[0]?.role ?? 'PARENT', u.id),
          },
        ]),
      );

      return {
        peer_read_at: await peerReadAt(this.redis, threadId, ctx.userId),
        messages: messages.map((m) => {
          const info = senderMap.get(m.senderId);
          return {
            ...m,
            sender_name: info?.name ?? 'User',
            sender_role: info?.role ?? 'PARENT',
            is_mine: m.senderId === ctx.userId,
            my_reaction: myReactionByMessageId.get(m.id) ?? null,
          };
        }),
      };
    });
  }

  async setMessageReaction(ctx: TenantContext, messageId: string, emoji: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const msg = await tx.message.findFirst({
        where: { id: messageId, organizationId: ctx.orgId, deletedAt: null },
        include: { thread: true },
      });
      if (!msg) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Message not found.');
      }
      try {
        await this.assertThreadAccess(tx, ctx, msg.thread);
      } catch {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_ROLE', 'Access denied.');
      }

      const reaction = await tx.messageReaction.upsert({
        where: { messageId_userId: { messageId, userId: ctx.userId } },
        create: {
          organizationId: ctx.orgId,
          branchId: msg.branchId,
          messageId,
          userId: ctx.userId,
          emoji,
        },
        update: { emoji },
      });

      return {
        reaction: { message_id: reaction.messageId, emoji: reaction.emoji },
        branchId: msg.branchId,
        threadId: msg.threadId,
      };
    });

    this.realtime.emit('chat.message', ctx.orgId, result.branchId, {
      thread_id: result.threadId,
      message_id: messageId,
    });
    return result.reaction;
  }

  async removeMessageReaction(ctx: TenantContext, messageId: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const msg = await tx.message.findFirst({
        where: { id: messageId, organizationId: ctx.orgId, deletedAt: null },
        include: { thread: true },
      });
      if (!msg) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Message not found.');
      }
      try {
        await this.assertThreadAccess(tx, ctx, msg.thread);
      } catch {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_ROLE', 'Access denied.');
      }

      await tx.messageReaction.deleteMany({
        where: { messageId, userId: ctx.userId },
      });

      return { branchId: msg.branchId, threadId: msg.threadId };
    });

    this.realtime.emit('chat.message', ctx.orgId, result.branchId, {
      thread_id: result.threadId,
      message_id: messageId,
    });
  }

  async sendFamilyMessage(
    ctx: TenantContext,
    threadId: string,
    input: { topic: string; body: string; client_msg_id?: string },
  ) {
    // Idempotent retry: same client_msg_id => return the message created the first time.
    if (input.client_msg_id) {
      const existingId = await beginSend(this.redis, ctx.userId, input.client_msg_id);
      if (existingId) {
        const existing = await this.prisma.withTenantContext(ctx, (tx) =>
          tx.message.findFirst({ where: { id: existingId, organizationId: ctx.orgId, threadId } }),
        );
        if (existing) return existing;
      }
    }
    let sent;
    try {
      sent = await this.sendFamilyMessageTx(ctx, threadId, input);
    } catch (err) {
      if (input.client_msg_id) await abortSend(this.redis, ctx.userId, input.client_msg_id);
      throw err;
    }
    if (input.client_msg_id) {
      await finishSend(this.redis, ctx.userId, input.client_msg_id, sent.message.id);
    }
    // Emit after commit so refetching clients always see the row.
    this.realtime.emit('chat.message', ctx.orgId, sent.message.branchId, {
      thread_id: sent.message.threadId,
      message_id: sent.message.id,
      sender_id: ctx.userId,
      created_at: sent.message.createdAt.toISOString(),
    });
    if (this.notifier) {
      void this.notifier.publish(
        chatToStaffEvent({
          orgId: ctx.orgId,
          branchId: sent.message.branchId,
          threadId: sent.message.threadId,
          messageId: sent.message.id,
          senderId: ctx.userId,
          body: sent.message.body,
          studentId: sent.studentId,
          threadKind: sent.kind,
        }),
      );
    }
    return sent.message;
  }

  private async sendFamilyMessageTx(
    ctx: TenantContext,
    threadId: string,
    input: { topic: string; body: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const thread = await tx.thread.findFirst({
        where: { id: threadId, organizationId: ctx.orgId },
      });
      if (!thread) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
      }
      await this.assertThreadAccess(tx, ctx, thread);

      const message = await tx.message.create({
        data: {
          organizationId: ctx.orgId,
          branchId: thread.branchId,
          threadId: thread.id,
          senderId: ctx.userId,
          topic: input.topic,
          body: input.body,
        },
      });

      return {
        message,
        kind: thread.kind as 'TEACHER' | 'STAFF' | 'ADMIN' | 'CLASS',
        studentId: thread.studentId,
      };
    });
  }

  async markThreadRead(ctx: TenantContext, threadId: string) {
    const readAt = await markThreadReadBy(this.redis, threadId, ctx.userId);
    const thread = await this.prisma.withTenantContext(ctx, (tx) =>
      tx.thread.findFirst({
        where: { id: threadId, organizationId: ctx.orgId },
        select: { branchId: true },
      }),
    );
    if (thread) {
      this.realtime.emit('chat.read', ctx.orgId, thread.branchId, {
        thread_id: threadId,
        user_id: ctx.userId,
        read_at: readAt,
      });
    }
    return { thread_id: threadId, read_at: readAt };
  }

  async deleteOwnMessage(ctx: TenantContext, messageId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const msg = await tx.message.findFirst({
        where: { id: messageId, organizationId: ctx.orgId, senderId: ctx.userId, deletedAt: null },
      });
      if (!msg) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Message not found.');
      }
      await tx.message.update({
        where: { id: messageId },
        data: { deletedAt: new Date(), body: '[Message deleted]' },
      });
    });
  }

  async getAchievements(ctx: TenantContext) {
    return this.getLearning(ctx, 'week');
  }

  async getAchievementCertificate(ctx: TenantContext, achievementId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const act = await tx.activity.findFirst({
        where: { id: achievementId, organizationId: ctx.orgId, type: 'MILESTONE' },
      });
      if (!act) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Achievement not found.');
      }
      await this.assertStudentLinked(tx, ctx, act.studentId);
      return {
        certificate_id: act.id,
        student_id: act.studentId,
        data: act.data,
        issued_at: act.occurredAt,
      };
    });
  }

  async getAllergies(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const allergies = await tx.allergy.findMany({
        where: { studentId, organizationId: ctx.orgId },
      });
      return { student_id: studentId, allergies };
    });
  }

  async updateAllergies(
    ctx: TenantContext,
    studentId: string,
    input: { allergens: string[]; medical_notes?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const existing = await tx.allergy.findFirst({
        where: { studentId, organizationId: ctx.orgId },
      });

      const saved = existing
        ? await tx.allergy.update({
            where: { id: existing.id },
            data: {
              allergens: input.allergens,
              medicalNotes: input.medical_notes ? Buffer.from(input.medical_notes) : existing.medicalNotes,
              version: existing.version + 1,
            },
          })
        : await tx.allergy.create({
            data: {
              organizationId: ctx.orgId,
              branchId: ctx.branchId!,
              studentId,
              allergens: input.allergens,
              medicalNotes: input.medical_notes ? Buffer.from(input.medical_notes) : null,
            },
          });

      await this.audit.logTx(tx, ctx, {
        entityType: 'allergy',
        entityId: saved.id,
        action: 'ALLERGY_UPDATED_BY_PARENT',
        afterState: { student_id: studentId, allergens: input.allergens, version: saved.version },
      });

      this.realtime.emit('allergy.updated', ctx.orgId, saved.branchId, {
        student_id: studentId,
        allergens: input.allergens,
        version: saved.version,
      });

      return saved;
    });
  }

  async listImmunizations(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const records = await tx.immunization.findMany({
        where: { studentId, organizationId: ctx.orgId },
      });
      return { immunizations: records };
    });
  }

  async addImmunization(
    ctx: TenantContext,
    studentId: string,
    input: { vaccine_name: string; status: string; expires_at?: string; document_key?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      return tx.immunization.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentId,
          vaccineName: input.vaccine_name,
          status: input.status,
          expiresAt: input.expires_at ? new Date(input.expires_at) : null,
          documentKey: input.document_key ?? null,
        },
      });
    });
  }

  async listPickups(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const guardianships = await tx.guardianship.findMany({
        where: {
          studentId,
          organizationId: ctx.orgId,
          relation: { in: ['FATHER', 'MOTHER', 'Father', 'Mother', 'father', 'mother'] },
        },
        include: {
          guardian: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              email: true,
            },
          },
        },
      });

      const permanentParentPickups = guardianships
        .sort((a, b) => (a.relation.toUpperCase() === 'FATHER' ? -1 : b.relation.toUpperCase() === 'FATHER' ? 1 : 0))
        .map((g) => ({
          id: `guardian-${g.guardianId}`,
          fullName: g.guardian.fullName,
          relation: g.relation.toUpperCase() === 'FATHER' ? 'Father' : 'Mother',
          phone: g.guardian.phone ?? null,
          email: g.guardian.email ?? null,
          isOneTime: false,
          isPermanent: true,
          validDate: null,
          createdAt: null,
        }));

      const pickups = await tx.approvedPickup.findMany({
        where: { studentId, organizationId: ctx.orgId },
        select: {
          id: true,
          fullName: true,
          relation: true,
          phone: true,
          isOneTime: true,
          validDate: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      });

      return {
        pickups: [
          ...permanentParentPickups,
          ...pickups.map((p) => ({
            ...p,
            email: null as string | null,
            isPermanent: false,
          })),
        ],
      };
    });
  }

  async addPickup(
    ctx: TenantContext,
    studentId: string,
    input: { full_name: string; relation: string; phone?: string; pin?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const pickup = await tx.approvedPickup.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentId,
          fullName: input.full_name,
          relation: input.relation,
          phone: input.phone ?? null,
          pinHash: input.pin ? hashSecret(input.pin) : null,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'approved_pickup',
        entityId: pickup.id,
        action: 'APPROVED_PICKUP_ADDED',
        afterState: { student_id: studentId, full_name: input.full_name },
      });

      return {
        id: pickup.id,
        full_name: pickup.fullName,
        relation: pickup.relation,
        phone: pickup.phone,
      };
    });
  }

  async removePickup(ctx: TenantContext, studentId: string, pickupId: string) {
    if (pickupId.startsWith('guardian-')) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Father and Mother are permanent approved pickups and cannot be removed.',
      );
    }
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const existing = await tx.approvedPickup.findFirst({
        where: { id: pickupId, studentId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Pickup person not found.');
      }

      await tx.approvedPickup.delete({ where: { id: pickupId } });
      await this.audit.logTx(tx, ctx, {
        entityType: 'approved_pickup',
        entityId: pickupId,
        action: 'APPROVED_PICKUP_REMOVED',
        beforeState: { student_id: studentId, full_name: existing.fullName },
      });
    });
  }

  async addOneTimePickup(
    ctx: TenantContext,
    studentId: string,
    input: { full_name: string; relation: string; phone?: string; valid_date: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const pickup = await tx.approvedPickup.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentId,
          fullName: input.full_name,
          relation: input.relation,
          phone: input.phone ?? null,
          isOneTime: true,
          validDate: new Date(input.valid_date),
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'approved_pickup',
        entityId: pickup.id,
        action: 'ONE_TIME_PICKUP_ADDED',
        afterState: { student_id: studentId, valid_date: input.valid_date },
      });

      return pickup;
    });
  }

  async reportAbsence(
    ctx: TenantContext,
    input: { student_id: string; date?: string; reason: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, input.student_id);
      const assignment = await tx.roomAssignment.findFirst({
        where: { studentId: input.student_id, assignedTo: null },
      });
      if (!assignment) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Student room assignment not found.');
      }

      const ev = await tx.attendanceEvent.create({
        data: {
          organizationId: ctx.orgId,
          branchId: assignment.branchId,
          studentId: input.student_id,
          roomId: assignment.roomId,
          type: AttendanceType.ABSENT,
          occurredAt: input.date ? new Date(input.date) : new Date(),
          healthNote: { reason: input.reason, reported_by: 'PARENT' },
          clientEventId: randomUUID(),
        },
      });

      this.realtime.emit('status.changed', ctx.orgId, assignment.branchId, {
        student_id: input.student_id,
        status: 'ABSENT',
      });

      return ev;
    });
  }

  async getCheckinCode(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      await this.assertStudentLinked(tx, ctx, studentId);
      const pin = String(randomInt(100000, 999999));
      await this.audit.logTx(tx, ctx, {
        entityType: 'student',
        entityId: studentId,
        action: 'GUARDIAN_CHECKIN_CODE_REVEALED',
      });
      return {
        student_id: studentId,
        qr_token: `xorbay:checkin:${studentId}:${pin}`,
        pin,
        expires_in_seconds: 300,
      };
    });
  }

  async listForms(ctx: TenantContext) {
    if (!ctx.branchId) return { forms: [] };
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: ctx.branchId! },
        select: { settings: true },
      });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      return { forms: Array.isArray(settings.packets) ? settings.packets : [] };
    });
  }

  async submitForm(
    ctx: TenantContext,
    formId: string,
    input: { responses: Record<string, unknown>; signed_by: string },
  ) {
    await this.audit.log(ctx, {
      entityType: 'enrollment_form',
      entityId: formId,
      action: 'FORM_SUBMITTED',
      afterState: { signed_by: input.signed_by },
    });
    return { form_id: formId, status: 'SUBMITTED', signed_by: input.signed_by };
  }

  async listLinks(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const links = await tx.guardianship.findMany({
        where: { organizationId: ctx.orgId, guardianId: ctx.userId },
        include: {
          student: { select: { id: true, firstName: true, lastName: true, studentCode: true } },
        },
      });
      return {
        links: links.map((l) => ({
          id: l.id,
          relation: l.relation,
          approved_by_admin: l.approvedByAdmin,
          student_id: l.student.id,
          student_name: `${l.student.firstName} ${l.student.lastName}`,
          student_code: l.student.studentCode,
        })),
      };
    });
  }

  async requestStudentLink(
    ctx: TenantContext,
    input: { student_code: string; relation: 'FATHER' | 'MOTHER' | 'GUARDIAN' },
  ) {
    const code = input.student_code.trim().toUpperCase();
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const student = await tx.student.findFirst({
        where: {
          organizationId: ctx.orgId,
          OR: [
            { studentCode: code },
            ...(code.length === 36 ? [{ id: input.student_code.trim() }] : []),
          ],
        },
      });

      if (!student) {
        throw new ApiException(
          HttpStatus.NOT_FOUND,
          'NOT_FOUND',
          'No student found with that Student ID.',
        );
      }

      const existing = await tx.guardianship.findUnique({
        where: {
          guardianId_studentId: {
            guardianId: ctx.userId,
            studentId: student.id,
          },
        },
      });

      if (existing?.approvedByAdmin) {
        return {
          status: 'ALREADY_APPROVED',
          student_name: `${student.firstName} ${student.lastName}`,
          relation: existing.relation,
        };
      }

      const link = existing
        ? await tx.guardianship.update({
            where: { id: existing.id },
            data: { relation: input.relation, approvedByAdmin: false },
          })
        : await tx.guardianship.create({
            data: {
              organizationId: ctx.orgId,
              branchId: student.branchId,
              guardianId: ctx.userId,
              studentId: student.id,
              relation: input.relation,
              approvedByAdmin: false,
            },
          });

      await this.audit.logTx(tx, ctx, {
        entityType: 'guardianship',
        entityId: link.id,
        action: 'GUARDIAN_LINK_REQUESTED',
        afterState: { student_id: student.id, student_code: student.studentCode, relation: input.relation },
      });

      return {
        id: link.id,
        status: 'PENDING_ADMIN_APPROVAL',
        student_name: `${student.firstName} ${student.lastName}`,
        student_code: student.studentCode,
        relation: input.relation,
      };
    });
  }
}
