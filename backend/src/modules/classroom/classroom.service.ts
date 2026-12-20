import { HttpStatus, Injectable } from '@nestjs/common';
import { ActivityVisibility, AudienceScope, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import { ALLOWED_MEDIA_CONTENT_TYPES, MAX_MEDIA_FILE_BYTES } from './classroom.schemas';

@Injectable()
export class ClassroomService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly storage: StorageService,
  ) {}

  async batchActivities(
    ctx: TenantContext,
    input: {
      student_ids: string[];
      room_id: string;
      type: string;
      data: Record<string, unknown>;
      visibility: 'FAMILY' | 'STAFF_ONLY';
      occurred_at?: string;
      media_ids: string[];
      client_event_id?: string;
    },
  ) {
    const occurredAt = input.occurred_at ? new Date(input.occurred_at) : new Date();
    const clientEventId = input.client_event_id ?? randomUUID();

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const room = await tx.room.findFirst({
        where: { id: input.room_id, organizationId: ctx.orgId },
      });
      if (!room) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Room not found.');
      }

      // Allergen conflict check for MEAL activities
      if (input.type === 'MEAL' && Array.isArray(input.data.allergens)) {
        const mealAllergens = (input.data.allergens as string[]).map((a) => a.toLowerCase());
        const studentAllergies = await tx.allergy.findMany({
          where: {
            organizationId: ctx.orgId,
            studentId: { in: input.student_ids },
          },
        });
        for (const al of studentAllergies) {
          const conflicts = al.allergens.filter((a) =>
            mealAllergens.includes(a.toLowerCase()),
          );
          if (conflicts.length > 0) {
            throw new ApiException(
              HttpStatus.CONFLICT,
              'ALLERGEN_CONFLICT',
              'Meal contains an allergen flagged on student profile.',
              { student_id: al.studentId, allergens: conflicts },
            );
          }
        }
      }

      const existingActivities = await tx.activity.findMany({
        where: {
          organizationId: ctx.orgId,
          clientEventId,
          studentId: { in: input.student_ids },
        },
      });
      const existingByStudentId = new Map(existingActivities.map((a) => [a.studentId, a]));

      const created = [];
      for (const studentId of input.student_ids) {
        const existing = existingByStudentId.get(studentId);
        if (existing) {
          created.push(existing);
          continue;
        }

        const act = await tx.activity.create({
          data: {
            organizationId: ctx.orgId,
            branchId: room.branchId,
            studentId,
            roomId: room.id,
            type: input.type,
            data: input.data as Prisma.InputJsonValue,
            visibility: input.visibility as ActivityVisibility,
            status: 'APPROVED',
            occurredAt,
            staffId: ctx.userId,
            clientEventId,
          },
        });

        for (const mediaId of input.media_ids) {
          await tx.activityMedia.create({
            data: { activityId: act.id, mediaId },
          });
        }

        if (input.visibility === 'FAMILY' && input.data?.audience_mode !== 'ALL') {
          await tx.feedItem.create({
            data: {
              organizationId: ctx.orgId,
              branchId: room.branchId,
              type: input.type,
              audienceScope: AudienceScope.STUDENT,
              roomId: room.id,
              studentId,
              authorId: ctx.userId,
              sourceRef: act.id,
              payload: input.data as Prisma.InputJsonValue,
              mediaIds: input.media_ids,
              visibility: ActivityVisibility.FAMILY,
              status: 'APPROVED',
            },
          });
        }

        created.push(act);
      }

      if (input.visibility === 'FAMILY' && input.data?.audience_mode === 'ALL' && created.length > 0) {
        await tx.feedItem.create({
          data: {
            organizationId: ctx.orgId,
            branchId: room.branchId,
            type: input.type,
            audienceScope: AudienceScope.ROOM,
            roomId: room.id,
            studentId: null,
            authorId: ctx.userId,
            sourceRef: created[0].id,
            payload: input.data as Prisma.InputJsonValue,
            mediaIds: input.media_ids,
            visibility: ActivityVisibility.FAMILY,
            status: 'APPROVED',
          },
        });
      }

      this.realtime.emit('feed.new', ctx.orgId, room.branchId, {
        room_id: room.id,
        type: input.type,
        count: created.length,
      });

      return { activities: created };
    });
  }

  async listActivities(
    ctx: TenantContext,
    filters: { room_id?: string; student_id?: string; type?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const activities = await tx.activity.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          ...(filters.room_id ? { roomId: filters.room_id } : {}),
          ...(filters.student_id ? { studentId: filters.student_id } : {}),
          ...(filters.type ? { type: filters.type } : {}),
          deletedAt: null,
        },
        include: {
          student: { select: { firstName: true, lastName: true } },
          media: { include: { media: true } },
        },
        orderBy: { occurredAt: 'desc' },
        take: 150,
      });

      const staffIds = Array.from(new Set(activities.map((a) => a.staffId)));
      const staffUsers = staffIds.length
        ? await tx.user.findMany({
            where: { id: { in: staffIds } },
            select: { id: true, fullName: true },
          })
        : [];
      const staffMap = new Map(staffUsers.map((u) => [u.id, u.fullName]));

      // Group batch activities (same clientEventId) so "All Class" posts show once in room feed
      const grouped = new Map<
        string,
        {
          id: string;
          activityIds: string[];
          type: string;
          room_id: string;
          occurred_at: Date;
          staff_id: string;
          is_mine: boolean;
          author_name: string;
          data: Record<string, unknown>;
          student_names: string[];
          photo_url: string | null;
          video_url: string | null;
        }
      >();

      for (const act of activities) {
        const key = `${act.clientEventId}:${act.type}`;
        const studentName = `${act.student.firstName} ${act.student.lastName}`.trim();
        const existing = grouped.get(key);
        if (existing) {
          existing.activityIds.push(act.id);
          if (!existing.student_names.includes(studentName)) {
            existing.student_names.push(studentName);
          }
          continue;
        }

        const data = (act.data ?? {}) as Record<string, unknown>;
        let photoUrl = typeof data.photo_url === 'string' ? data.photo_url : null;
        let videoUrl = typeof data.video_url === 'string' ? data.video_url : null;

        for (const am of act.media) {
          const signed = await this.storage.getSignedDownloadUrl(am.media.s3Key, 900);
          if (am.media.kind === 'VIDEO') {
            videoUrl = signed;
          } else {
            photoUrl = signed;
          }
        }

        grouped.set(key, {
          id: act.id,
          activityIds: [act.id],
          type: act.type,
          room_id: act.roomId,
          occurred_at: act.occurredAt,
          staff_id: act.staffId,
          is_mine: act.staffId === ctx.userId,
          author_name: staffMap.get(act.staffId) ?? 'Class Teacher',
          data,
          student_names: [studentName],
          photo_url: photoUrl,
          video_url: videoUrl,
        });
      }

      const allActivityIds = Array.from(grouped.values()).flatMap((g) => g.activityIds);
      const feedReactions = allActivityIds.length
        ? await tx.feedReaction.findMany({
            where: { targetId: { in: allActivityIds } },
            orderBy: { createdAt: 'asc' },
          })
        : [];
      const reactorIds = Array.from(new Set(feedReactions.map((r) => r.userId)));
      const reactors = reactorIds.length
        ? await tx.user.findMany({
            where: { id: { in: reactorIds } },
            select: {
              id: true,
              fullName: true,
              memberships: {
                where: { organizationId: ctx.orgId },
                select: { role: true },
                take: 1,
              },
              guardianships: {
                select: { relation: true },
                take: 1,
              },
            },
          })
        : [];
      const reactorMap = new Map(
        reactors.map((u) => {
          const rel = u.guardianships[0]?.relation;
          const role = u.memberships[0]?.role;
          const label = rel
            ? rel.charAt(0) + rel.slice(1).toLowerCase()
            : role === 'TEACHER' || role === 'STAFF'
              ? 'Teacher'
              : role === 'BRANCH_ADMIN' || role === 'HQ_SUPER_ADMIN'
                ? 'Admin'
                : null;
          return [u.id, { name: u.fullName, relation: label }];
        }),
      );

      return {
        activities: Array.from(grouped.values()).map(({ activityIds, ...rest }) => {
          const idSet = new Set(activityIds);
          const matching = feedReactions.filter((r) => idSet.has(r.targetId));
          const deduped = new Map<
            string,
            { emoji: string; user_name: string; relation: string | null; user_id: string }
          >();
          let myReaction: string | null = null;
          for (const r of matching) {
            if (r.userId === ctx.userId) myReaction = r.emoji;
            const info = reactorMap.get(r.userId);
            deduped.set(r.userId, {
              emoji: r.emoji,
              user_name: info?.name ?? 'User',
              relation: info?.relation ?? null,
              user_id: r.userId,
            });
          }
          return {
            ...rest,
            my_reaction: myReaction,
            reactions: Array.from(deduped.values()),
          };
        }),
      };
    });
  }

  private async resolveActivityTargetId(
    tx: Prisma.TransactionClient,
    orgId: string,
    activityId: string,
  ) {
    const existing = await tx.activity.findFirst({
      where: { id: activityId, organizationId: orgId, deletedAt: null },
    });
    if (!existing) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Activity not found.');
    }
    const batch = existing.clientEventId
      ? await tx.activity.findMany({
          where: {
            organizationId: orgId,
            clientEventId: existing.clientEventId,
            deletedAt: null,
          },
          select: { id: true },
        })
      : [{ id: existing.id }];
    const batchIds = batch.map((b) => b.id);
    const feedItem = await tx.feedItem.findFirst({
      where: { organizationId: orgId, sourceRef: { in: batchIds } },
      select: { sourceRef: true, id: true },
    });
    return {
      targetId: feedItem?.sourceRef || existing.id,
      branchId: existing.branchId,
    };
  }

  async setActivityReaction(ctx: TenantContext, activityId: string, emoji: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const { targetId, branchId } = await this.resolveActivityTargetId(
        tx,
        ctx.orgId,
        activityId,
      );
      const reaction = await tx.feedReaction.upsert({
        where: { targetId_userId: { targetId, userId: ctx.userId } },
        create: {
          organizationId: ctx.orgId,
          branchId,
          targetId,
          userId: ctx.userId,
          emoji,
        },
        update: { emoji },
      });
      return { reaction: { activity_id: activityId, emoji: reaction.emoji }, branchId };
    });

    this.realtime.emit('feed.new', ctx.orgId, result.branchId, {
      activity_id: activityId,
    });
    return result.reaction;
  }

  async removeActivityReaction(ctx: TenantContext, activityId: string) {
    const result = await this.prisma.withTenantContext(ctx, async (tx) => {
      const { targetId, branchId } = await this.resolveActivityTargetId(
        tx,
        ctx.orgId,
        activityId,
      );
      await tx.feedReaction.deleteMany({
        where: { targetId, userId: ctx.userId },
      });
      return { branchId };
    });

    this.realtime.emit('feed.new', ctx.orgId, result.branchId, {
      activity_id: activityId,
    });
  }

  async pinActivity(ctx: TenantContext, id: string, durationHours: 0 | 1 | 6 | 12 | 24 | 720) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.activity.findFirst({
        where: { id, organizationId: ctx.orgId, deletedAt: null },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Activity not found.');
      }

      const pinnedUntil =
        durationHours > 0
          ? new Date(Date.now() + durationHours * 3600 * 1000).toISOString()
          : null;

      const batchActivities = existing.clientEventId
        ? await tx.activity.findMany({
            where: {
              organizationId: ctx.orgId,
              clientEventId: existing.clientEventId,
              deletedAt: null,
            },
          })
        : [existing];

      const activityIds = batchActivities.map((a) => a.id);
      for (const act of batchActivities) {
        const prevData = (act.data ?? {}) as Record<string, unknown>;
        await tx.activity.update({
          where: { id: act.id },
          data: {
            data: {
              ...prevData,
              pinned_until: pinnedUntil,
            } as Prisma.InputJsonValue,
          },
        });
      }

      const feedItems = await tx.feedItem.findMany({
        where: {
          organizationId: ctx.orgId,
          sourceRef: { in: activityIds },
        },
      });
      for (const fi of feedItems) {
        const prevPayload = (fi.payload ?? {}) as Record<string, unknown>;
        await tx.feedItem.update({
          where: { id: fi.id },
          data: {
            payload: {
              ...prevPayload,
              pinned_until: pinnedUntil,
            } as Prisma.InputJsonValue,
          },
        });
      }

      this.realtime.emit('feed.new', ctx.orgId, existing.branchId, {
        action: pinnedUntil ? 'pinned' : 'unpinned',
        activity_id: id,
        room_id: existing.roomId,
        pinned_until: pinnedUntil,
      });

      return {
        id,
        pinned_until: pinnedUntil,
      };
    });
  }

  async updateActivity(ctx: TenantContext, id: string, data: Record<string, unknown>) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.activity.findFirst({
        where: { id, organizationId: ctx.orgId, deletedAt: null },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Activity not found.');
      }

      if (existing.staffId !== ctx.userId && ctx.role !== 'BRANCH_ADMIN' && ctx.role !== 'HQ_SUPER_ADMIN') {
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN_ROLE', 'Can only edit own activity.');
      }

      const ageMs = Date.now() - existing.occurredAt.getTime();
      if (ageMs > 5 * 60 * 1000) {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_ROLE',
          '5-minute edit window has expired.',
        );
      }

      const existingData = (existing.data ?? {}) as Record<string, unknown>;
      if (existingData.deleted_by_name) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Deleted message cannot be edited.',
        );
      }

      const batchActivities = existing.clientEventId
        ? await tx.activity.findMany({
            where: {
              organizationId: ctx.orgId,
              clientEventId: existing.clientEventId,
              deletedAt: null,
            },
          })
        : [existing];

      const editedAt = new Date().toISOString();
      const activityIds = batchActivities.map((a) => a.id);
      let updatedPrimary = existing;

      for (const act of batchActivities) {
        const prevData = (act.data ?? {}) as Record<string, unknown>;
        const nextData = {
          ...prevData,
          ...data,
          edited_at: editedAt,
        };
        const upd = await tx.activity.update({
          where: { id: act.id },
          data: { data: nextData as Prisma.InputJsonValue },
        });
        if (act.id === id) updatedPrimary = upd;
      }

      const feedItems = await tx.feedItem.findMany({
        where: {
          organizationId: ctx.orgId,
          sourceRef: { in: activityIds },
        },
      });
      for (const fi of feedItems) {
        const prevPayload = (fi.payload ?? {}) as Record<string, unknown>;
        await tx.feedItem.update({
          where: { id: fi.id },
          data: {
            payload: {
              ...prevPayload,
              ...data,
              edited_at: editedAt,
            } as Prisma.InputJsonValue,
          },
        });
      }

      this.realtime.emit('feed.new', ctx.orgId, existing.branchId, {
        action: 'edited',
        activity_id: id,
        room_id: existing.roomId,
      });

      return updatedPrimary;
    });
  }

  async deleteActivity(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.activity.findFirst({
        where: { id, organizationId: ctx.orgId, deletedAt: null },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Activity not found.');
      }

      const deleter = await tx.user.findUnique({
        where: { id: ctx.userId },
        select: { fullName: true },
      });
      const deleterName = deleter?.fullName || 'Teacher';
      const deletedAtIso = new Date().toISOString();

      const batchActivities = existing.clientEventId
        ? await tx.activity.findMany({
            where: {
              organizationId: ctx.orgId,
              clientEventId: existing.clientEventId,
              deletedAt: null,
            },
          })
        : [existing];

      const activityIds = batchActivities.map((a) => a.id);
      for (const act of batchActivities) {
        const prevData = (act.data ?? {}) as Record<string, unknown>;
        await tx.activity.update({
          where: { id: act.id },
          data: {
            data: {
              audience_mode: prevData.audience_mode,
              title: 'Message Deleted',
              notes: `Message deleted by ${deleterName}`,
              deleted_by_name: deleterName,
              deleted_at: deletedAtIso,
              pinned_until: null,
            } as Prisma.InputJsonValue,
          },
        });
      }

      const feedItems = await tx.feedItem.findMany({
        where: {
          organizationId: ctx.orgId,
          sourceRef: { in: activityIds },
        },
      });
      for (const fi of feedItems) {
        const prevPayload = (fi.payload ?? {}) as Record<string, unknown>;
        await tx.feedItem.update({
          where: { id: fi.id },
          data: {
            mediaIds: [],
            payload: {
              audience_mode: prevPayload.audience_mode,
              title: 'Message Deleted',
              notes: `Message deleted by ${deleterName}`,
              deleted_by_name: deleterName,
              deleted_at: deletedAtIso,
              pinned_until: null,
            } as Prisma.InputJsonValue,
          },
        });
      }

      await this.audit.logTx(tx, ctx, {
        entityType: 'activity',
        entityId: id,
        action: 'ACTIVITY_SOFT_DELETED',
        beforeState: { type: existing.type, student_id: existing.studentId },
        afterState: { deleted_by_name: deleterName },
      });

      this.realtime.emit('feed.new', ctx.orgId, existing.branchId, {
        action: 'deleted',
        activity_id: id,
        room_id: existing.roomId,
        deleted_by_name: deleterName,
      });

      return { id, deleted_by_name: deleterName };
    });
  }

  async createUploadUrl(
    ctx: TenantContext,
    input: { filename: string; kind: string; content_type: string },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    const mediaId = randomUUID();
    const safeFilename = input.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const s3Key = `orgs/${ctx.orgId}/branches/${ctx.branchId}/${mediaId}-${safeFilename}`;
    const uploadUrl = await this.storage.getSignedUploadUrl(s3Key, input.content_type, 900);

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const asset = await tx.mediaAsset.create({
        data: {
          id: mediaId,
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          s3Key,
          kind: input.kind,
          status: 'PENDING_UPLOAD',
        },
      });

      return {
        media_id: asset.id,
        upload_url: uploadUrl,
        expires_in_seconds: 900,
      };
    });
  }

  async completeMediaUpload(ctx: TenantContext, mediaId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.mediaAsset.findFirst({
        where: { id: mediaId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Media asset not found.');
      }

      const head = await this.storage.headObject(existing.s3Key);
      if (!head.exists) {
        throw new ApiException(
          HttpStatus.CONFLICT,
          'MEDIA_NOT_READY',
          'Uploaded object was not found in storage.',
        );
      }
      if (head.contentLength && head.contentLength > MAX_MEDIA_FILE_BYTES) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'File size exceeds the 50 MB maximum limit.',
        );
      }

      const updated = await tx.mediaAsset.update({
        where: { id: mediaId },
        data: { status: 'READY' },
      });

      return {
        media_id: updated.id,
        status: updated.status,
        signed_url: await this.storage.getSignedDownloadUrl(updated.s3Key, 900),
      };
    });
  }

  async uploadMediaDirect(
    ctx: TenantContext,
    mediaId: string,
    body: Buffer,
    rawContentType: string,
  ) {
    const contentType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!(ALLOWED_MEDIA_CONTENT_TYPES as readonly string[]).includes(contentType)) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Only image and video files are supported (PDFs and documents are not allowed).',
      );
    }
    if (!body.length) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Empty file upload.');
    }
    if (body.length > MAX_MEDIA_FILE_BYTES) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'File size exceeds the 50 MB maximum limit.',
      );
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.mediaAsset.findFirst({
        where: { id: mediaId, organizationId: ctx.orgId },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Media asset not found.');
      }

      await this.storage.putObject(existing.s3Key, body, contentType);

      const updated = await tx.mediaAsset.update({
        where: { id: mediaId },
        data: { status: 'READY' },
      });

      return {
        media_id: updated.id,
        status: updated.status,
        signed_url: await this.storage.getSignedDownloadUrl(updated.s3Key, 900),
      };
    });
  }

  async tagMilestones(
    ctx: TenantContext,
    input: {
      student_ids: string[];
      room_id: string;
      domain: string;
      title: string;
      notes?: string;
      media_ids: string[];
    },
  ) {
    return this.batchActivities(ctx, {
      student_ids: input.student_ids,
      room_id: input.room_id,
      type: 'MILESTONE',
      data: {
        domain: input.domain,
        title: input.title,
        notes: input.notes ?? null,
      },
      visibility: 'FAMILY',
      media_ids: input.media_ids,
    });
  }

  async getStudentAllergies(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const allergies = await tx.allergy.findMany({
        where: { studentId, organizationId: ctx.orgId },
      });
      return {
        student_id: studentId,
        badge_color: '#DC2626',
        non_dismissible: true,
        allergies: allergies.map((a) => ({
          id: a.id,
          allergens: a.allergens,
          version: a.version,
          updated_at: a.updatedAt,
        })),
      };
    });
  }

  async getStudentMedications(ctx: TenantContext, studentId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const meds = await tx.activity.findMany({
        where: {
          studentId,
          organizationId: ctx.orgId,
          type: 'MEDS',
          deletedAt: null,
        },
        orderBy: { occurredAt: 'desc' },
        take: 25,
      });
      return { student_id: studentId, medications: meds };
    });
  }

  async listIncidents(ctx: TenantContext, studentId?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const incidents = await tx.incident.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          ...(studentId ? { studentId } : {}),
        },
        include: { addenda: true },
        orderBy: { occurredAt: 'desc' },
      });
      return { incidents };
    });
  }

  async createIncident(
    ctx: TenantContext,
    input: {
      student_id: string;
      type: string;
      description: string;
      action_taken: string;
      occurred_at?: string;
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const incident = await tx.incident.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          studentId: input.student_id,
          type: input.type,
          description: input.description,
          actionTaken: input.action_taken,
          occurredAt: input.occurred_at ? new Date(input.occurred_at) : new Date(),
          staffId: ctx.userId,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'incident',
        entityId: incident.id,
        action: 'INCIDENT_REPORTED',
        afterState: { student_id: input.student_id, type: input.type },
      });

      return incident;
    });
  }

  async addIncidentAddendum(ctx: TenantContext, incidentId: string, note: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const incident = await tx.incident.findFirst({
        where: { id: incidentId, organizationId: ctx.orgId },
      });
      if (!incident) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Incident not found.');
      }

      const addendum = await tx.incidentAddendum.create({
        data: {
          incidentId: incident.id,
          authorId: ctx.userId,
          note,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'incident_addendum',
        entityId: addendum.id,
        action: 'INCIDENT_ADDENDUM_APPENDED',
        afterState: { incident_id: incident.id },
      });

      return addendum;
    });
  }

  async getLessonPlans(ctx: TenantContext, roomId?: string, week?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { settings: true } })
        : null;
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      return {
        room_id: roomId ?? null,
        week: week ?? new Date().toISOString().slice(0, 10),
        lesson_plan: settings.lesson_plan ?? { themes: [], activities: [] },
      };
    });
  }

  async getTodayMenu(ctx: TenantContext, roomId?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = ctx.branchId
        ? await tx.branch.findUnique({ where: { id: ctx.branchId }, select: { settings: true } })
        : null;
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      return {
        date: new Date().toISOString().slice(0, 10),
        room_id: roomId ?? null,
        menu: settings.menu ?? { breakfast: [], lunch: [], snack: [] },
      };
    });
  }
}
