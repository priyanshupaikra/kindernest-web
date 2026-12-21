import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { AudienceScope, Prisma, ThreadKind } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { chatToFamilyEvent } from '../../common/notifications/chat-notifications';
import { NotificationClientService } from '../../common/notifications/notification-client.service';
import { NotificationPublisherService } from '../../common/notifications/notification-publisher.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  abortSend,
  beginSend,
  finishSend,
  markThreadReadBy,
  peerReadAt,
} from './chat-receipts';

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly notificationClient: NotificationClientService,
    @Optional() private readonly notifier?: NotificationPublisherService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private isStaffRole(ctx: TenantContext) {
    return ctx.role === 'TEACHER' || ctx.role === 'STAFF';
  }

  /**
   * Rooms (classes) a teacher/staff member is assigned to.
   * `null` means "not scoped" (admins, or staff with no assignment recorded yet).
   */
  private async scopedRoomIds(
    tx: Prisma.TransactionClient,
    ctx: TenantContext,
  ): Promise<string[] | null> {
    if (!this.isStaffRole(ctx)) return null;
    const memberships = await tx.membership.findMany({
      where: { userId: ctx.userId, organizationId: ctx.orgId },
      select: { assignedRoomIds: true },
    });
    const rooms = Array.from(new Set(memberships.flatMap((m) => m.assignedRoomIds)));
    return rooms.length > 0 ? rooms : null;
  }

  private async studentIdsInRooms(tx: Prisma.TransactionClient, roomIds: string[]) {
    const rows = await tx.roomAssignment.findMany({
      where: { roomId: { in: roomIds }, assignedTo: null },
      select: { studentId: true },
    });
    return Array.from(new Set(rows.map((r) => r.studentId)));
  }

  /**
   * Who can see which thread:
   *  - Admin / super admin: every thread (1:1 with parents, 1:1 with teachers,
   *    parent<->teacher chats, class groups).
   *  - Teacher / staff: parent<->teacher chats and class groups of their own class(es),
   *    plus their own 1:1 thread with the admin. Never the parent<->admin chats.
   */
  private async threadAccessWhere(
    tx: Prisma.TransactionClient,
    ctx: TenantContext,
  ): Promise<Prisma.ThreadWhereInput> {
    if (this.isStaffRole(ctx)) {
      const rooms = await this.scopedRoomIds(tx, ctx);
      const studentIds = rooms ? await this.studentIdsInRooms(tx, rooms) : null;
      return {
        organizationId: ctx.orgId,
        OR: [
          {
            kind: { in: [ThreadKind.TEACHER, ThreadKind.STAFF] },
            ...(studentIds ? { studentId: { in: studentIds } } : {}),
            AND: [{ OR: [{ familyId: null }, { familyId: ctx.userId }] }],
          },
          {
            kind: ThreadKind.STAFF,
            studentId: null,
            OR: [{ familyId: ctx.userId }, { roomId: ctx.userId }],
          },
          { kind: ThreadKind.CLASS, ...(rooms ? { roomId: { in: rooms } } : {}) },
          { kind: ThreadKind.ADMIN, studentId: null, familyId: ctx.userId },
        ],
      };
    }
    return {
      organizationId: ctx.orgId,
      kind: { in: [ThreadKind.ADMIN, ThreadKind.TEACHER, ThreadKind.STAFF, ThreadKind.CLASS] },
    };
  }

  async listThreads(ctx: TenantContext) {
    const isAdminView = ctx.role === 'BRANCH_ADMIN' || ctx.role === 'HQ_SUPER_ADMIN';

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const scopedRooms = await this.scopedRoomIds(tx, ctx);
      const access = await this.threadAccessWhere(tx, ctx);
      const students = await tx.student.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          status: 'ACTIVE',
          ...(scopedRooms
            ? { roomAssignments: { some: { roomId: { in: scopedRooms }, assignedTo: null } } }
            : {}),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          branchId: true,
          roomAssignments: {
            where: { assignedTo: null },
            include: { room: { select: { id: true, name: true } } },
            take: 1,
          },
          guardianships: {
            select: {
              relation: true,
              guardian: { select: { fullName: true, phone: true } },
            },
          },
        },
      });

      const staffMembers = await tx.membership.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          role: { in: ['TEACHER', 'STAFF'] },
        },
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      });

      const uniqueStaff = new Map<
        string,
        { userId: string; name: string; email: string | null; role: string; branchId: string | null }
      >();
      for (const m of staffMembers) {
        if (m.userId === ctx.userId || uniqueStaff.has(m.userId)) continue;
        uniqueStaff.set(m.userId, {
          userId: m.userId,
          name: m.user.fullName,
          email: m.user.email,
          role: m.role,
          branchId: m.branchId,
        });
      }

      let threads = await tx.thread.findMany({
        where: {
          ...access,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: {
          messages: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      const toCreate: Prisma.ThreadCreateManyInput[] = [];

      // Ensure each active student has the threads this role takes part in:
      // admin -> parent<->admin (1:1) and parent<->teacher (admin can see + reply);
      // teacher -> parent<->teacher only.
      const studentKinds: ThreadKind[] = isAdminView
        ? [ThreadKind.ADMIN, ThreadKind.TEACHER]
        : [ThreadKind.TEACHER];
      for (const st of students) {
        for (const kind of studentKinds) {
          const hasThread = threads.some((t) => {
            if (t.studentId !== st.id) return false;
            return kind === ThreadKind.TEACHER
              ? t.kind === ThreadKind.TEACHER || t.kind === ThreadKind.STAFF
              : t.kind === kind;
          });
          if (!hasThread) {
            toCreate.push({
              organizationId: ctx.orgId,
              branchId: st.branchId,
              kind,
              studentId: st.id,
            });
          }
        }
      }

      // Class group chat (admin + the class's teachers + that class's parents), one per room.
      const rooms = await tx.room.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          ...(scopedRooms ? { id: { in: scopedRooms } } : {}),
        },
        select: { id: true, name: true, branchId: true },
      });
      for (const room of rooms) {
        const hasClassThread = threads.some(
          (t) => t.kind === ThreadKind.CLASS && t.roomId === room.id,
        );
        if (!hasClassThread) {
          toCreate.push({
            organizationId: ctx.orgId,
            branchId: room.branchId,
            kind: ThreadKind.CLASS,
            roomId: room.id,
          });
        }
      }
      const roomNameById = new Map(rooms.map((r) => [r.id, r.name]));

      // Admin view: ensure each active teacher/staff member has a direct Admin <-> Staff thread
      if (isAdminView) {
        for (const staff of uniqueStaff.values()) {
          const targetBranchId = staff.branchId ?? ctx.branchId ?? rooms[0]?.branchId;
          if (!targetBranchId) continue;
          const hasStaffThread = threads.some(
            (t) => t.kind === ThreadKind.ADMIN && t.studentId === null && t.familyId === staff.userId,
          );
          if (!hasStaffThread) {
            toCreate.push({
              organizationId: ctx.orgId,
              branchId: targetBranchId,
              kind: ThreadKind.ADMIN,
              studentId: null,
              familyId: staff.userId,
            });
          }
        }
      } else {
        // Teacher/Staff view: ensure this user has a direct thread with School Admin
        // AND a 1:1 peer thread with every other teacher/staff in the branch.
        const targetBranchId = ctx.branchId ?? rooms[0]?.branchId;
        if (targetBranchId) {
          const hasAdminThread = threads.some(
            (t) => t.kind === ThreadKind.ADMIN && t.studentId === null && t.familyId === ctx.userId,
          );
          if (!hasAdminThread) {
            toCreate.push({
              organizationId: ctx.orgId,
              branchId: targetBranchId,
              kind: ThreadKind.ADMIN,
              studentId: null,
              familyId: ctx.userId,
            });
          }
        }
        for (const peer of uniqueStaff.values()) {
          const pairBranchId = peer.branchId ?? targetBranchId;
          if (!pairBranchId) continue;
          const [u1, u2] = [ctx.userId, peer.userId].sort();
          const hasPeerThread = threads.some(
            (t) =>
              t.kind === ThreadKind.STAFF &&
              t.studentId === null &&
              t.familyId === u1 &&
              t.roomId === u2,
          );
          if (!hasPeerThread) {
            toCreate.push({
              organizationId: ctx.orgId,
              branchId: pairBranchId,
              kind: ThreadKind.STAFF,
              studentId: null,
              familyId: u1,
              roomId: u2,
            });
          }
        }
      }

      if (toCreate.length > 0) {
        await tx.thread.createMany({ data: toCreate });
        threads = await tx.thread.findMany({
          where: {
            ...access,
            ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          },
          include: {
            messages: {
              where: { deletedAt: null },
              orderBy: { createdAt: 'desc' },
              take: 20,
            },
          },
          orderBy: { createdAt: 'desc' },
        });
      }

      const studentMap = new Map(
        students.map((s) => [
          s.id,
          {
            name: `${s.firstName} ${s.lastName}`.trim(),
            roomName: s.roomAssignments[0]?.room?.name ?? null,
            guardianNames: s.guardianships
              .map((g) => {
                const name = g.guardian?.fullName?.trim();
                if (!name) return null;
                return g.relation ? `${name} (${g.relation})` : name;
              })
              .filter(Boolean)
              .join(' & '),
            parents: s.guardianships
              .map((g) => ({
                name: g.guardian?.fullName?.trim() ?? 'Parent',
                relation: g.relation,
                phone: g.guardian?.phone ?? null,
              })),
          },
        ]),
      );

      const mapped = threads
        .map((t) => {
          const latestMsg = t.messages[0] ?? null;
          let unreadCount = 0;
          for (const msg of t.messages) {
            if (msg.senderId === ctx.userId) break;
            unreadCount += 1;
          }

          if (t.studentId) {
            const info = studentMap.get(t.studentId);
            const teacherName =
              t.kind !== ThreadKind.ADMIN && t.familyId
                ? uniqueStaff.get(t.familyId)?.name ?? null
                : null;
            return {
              ...t,
              messages: latestMsg ? [latestMsg] : [],
              recipient_type: 'PARENT' as const,
              student_name: info?.name ?? null,
              room_name: info?.roomName ?? null,
              guardian_names: info?.guardianNames || null,
              parents: info?.parents ?? [],
              teacher_name: teacherName,
              last_message_at: latestMsg?.createdAt ?? t.createdAt,
              unread_count: latestMsg ? unreadCount : 0,
            };
          }

          if (t.kind === ThreadKind.CLASS) {
            const roomName = t.roomId ? roomNameById.get(t.roomId) : undefined;
            if (!roomName) return null;
            return {
              ...t,
              messages: latestMsg ? [latestMsg] : [],
              recipient_type: 'CLASS' as const,
              student_name: `${roomName} · Class Group`,
              room_name: 'Class group',
              guardian_names: 'Admin, teachers & parents',
              last_message_at: latestMsg?.createdAt ?? t.createdAt,
              unread_count: latestMsg ? unreadCount : 0,
            };
          }

          if (isAdminView && t.kind === ThreadKind.ADMIN && t.familyId) {
            const staff = uniqueStaff.get(t.familyId);
            if (!staff) return null;
            const roleLabel = staff.role === 'TEACHER' ? 'Teacher' : 'Staff';
            return {
              ...t,
              messages: latestMsg ? [latestMsg] : [],
              recipient_type: 'STAFF' as const,
              student_name: staff.name,
              room_name: roleLabel,
              guardian_names: staff.email,
              last_message_at: latestMsg?.createdAt ?? t.createdAt,
              unread_count: latestMsg ? unreadCount : 0,
            };
          }

          if (!isAdminView && t.kind === ThreadKind.STAFF && t.studentId === null) {
            const peerId = t.familyId === ctx.userId ? t.roomId : t.familyId;
            const peer = peerId ? uniqueStaff.get(peerId) : undefined;
            if (!peer) return null;
            return {
              ...t,
              messages: latestMsg ? [latestMsg] : [],
              recipient_type: 'PEER' as const,
              student_name: peer.name,
              room_name: peer.role === 'TEACHER' ? 'Teacher' : 'Staff',
              guardian_names: peer.email,
              last_message_at: latestMsg?.createdAt ?? t.createdAt,
              unread_count: latestMsg ? unreadCount : 0,
            };
          }

          if (!isAdminView && t.kind === ThreadKind.ADMIN && t.familyId === ctx.userId) {
            return {
              ...t,
              messages: latestMsg ? [latestMsg] : [],
              recipient_type: 'ADMIN' as const,
              student_name: 'School Admin',
              room_name: 'Admin',
              guardian_names: null,
              last_message_at: latestMsg?.createdAt ?? t.createdAt,
              unread_count: latestMsg ? unreadCount : 0,
            };
          }

          return null;
        })
        .filter((t): t is NonNullable<typeof t> => t !== null);

      mapped.sort(
        (a, b) =>
          new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime(),
      );

      // Deduplicate by logical participant key (e.g. if concurrent requests created two rows),
      // keeping the thread with messages / latest activity.
      const deduped = new Map<string, (typeof mapped)[number]>();
      for (const t of mapped) {
        const key = t.studentId
          ? `ST:${t.kind}:${t.studentId}:${t.familyId ?? ''}`
          : t.recipient_type === 'STAFF'
            ? `STAFF:${t.familyId}`
            : t.recipient_type === 'PEER'
              ? `PEER:${t.familyId}:${t.roomId}`
              : t.recipient_type === 'CLASS'
                ? `CLASS:${t.roomId}`
                : `ADMIN:${t.familyId}`;
        const existing = deduped.get(key);
        if (!existing || (existing.messages.length === 0 && t.messages.length > 0)) {
          deduped.set(key, t);
        }
      }

      return {
        threads: Array.from(deduped.values()),
      };
    });
  }

  async getThreadMessages(ctx: TenantContext, threadId: string, after?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const thread = await tx.thread.findFirst({
        where: {
          id: threadId,
          ...(await this.threadAccessWhere(tx, ctx)),
        },
      });
      if (!thread) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
      }

      // Students whose guardians can appear in this thread (for "Father/Mother" labels).
      const relationStudentIds = thread.studentId
        ? [thread.studentId]
        : thread.roomId
          ? await this.studentIdsInRooms(tx, [thread.roomId])
          : [];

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

      const senderIds = Array.from(new Set(messages.map((m) => m.senderId)));
      const messageReactions = messages.length
        ? await tx.messageReaction.findMany({
            where: { messageId: { in: messages.map((m) => m.id) } },
            orderBy: { createdAt: 'asc' },
          })
        : [];
      const reactorIds = Array.from(new Set(messageReactions.map((r) => r.userId)));
      const allUserIds = Array.from(new Set([...senderIds, ...reactorIds]));

      const senders = allUserIds.length
        ? await tx.user.findMany({
            where: { id: { in: allUserIds } },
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

      const guardianships =
        allUserIds.length && relationStudentIds.length
          ? await tx.guardianship.findMany({
              where: {
                studentId: { in: relationStudentIds },
                guardianId: { in: allUserIds },
              },
              select: { guardianId: true, relation: true },
            })
          : [];
      const relationByUserId = new Map(
        guardianships.map((g) => [g.guardianId, g.relation]),
      );

      const formatRoleLabel = (role: string, userId: string) => {
        const rel = relationByUserId.get(userId);
        if (rel) return rel.charAt(0) + rel.slice(1).toLowerCase();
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

      const reactionsByMessageId = new Map<
        string,
        Array<{ emoji: string; parent_name: string; relation: string | null; user_id: string }>
      >();
      for (const r of messageReactions) {
        const info = senderMap.get(r.userId);
        const rel = relationByUserId.get(r.userId);
        const list = reactionsByMessageId.get(r.messageId) ?? [];
        list.push({
          emoji: r.emoji,
          parent_name: info?.name ?? 'Parent',
          relation: rel ? rel.charAt(0) + rel.slice(1).toLowerCase() : null,
          user_id: r.userId,
        });
        reactionsByMessageId.set(r.messageId, list);
      }

      return {
        peer_read_at: this.redis ? await peerReadAt(this.redis, threadId, ctx.userId) : null,
        messages: messages.map((m) => {
          const info = senderMap.get(m.senderId);
          return {
            ...m,
            sender_name: info?.name ?? 'User',
            sender_role: info?.role ?? 'Parent',
            is_mine: m.senderId === ctx.userId,
            reactions: reactionsByMessageId.get(m.id) ?? [],
          };
        }),
      };
    });
  }

  async createThread(
    ctx: TenantContext,
    input: {
      kind: 'TEACHER' | 'STAFF' | 'ADMIN' | 'CLASS';
      student_id?: string;
      family_id?: string;
      room_id?: string;
    },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    return this.prisma.withTenantContext(ctx, (tx) =>
      tx.thread.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          kind: input.kind as ThreadKind,
          studentId: input.student_id ?? null,
          familyId: input.family_id ?? null,
          roomId: input.room_id ?? null,
        },
      }),
    );
  }

  async sendMessage(
    ctx: TenantContext,
    threadId: string,
    input: { topic: string; body: string; is_urgent: boolean; client_msg_id?: string },
  ) {
    // Idempotent retry: same client_msg_id => return the message created the first time.
    if (input.client_msg_id && this.redis) {
      const existingId = await beginSend(this.redis, ctx.userId, input.client_msg_id);
      if (existingId) {
        const existing = await this.prisma.withTenantContext(ctx, (tx) =>
          tx.message.findFirst({ where: { id: existingId, organizationId: ctx.orgId, threadId } }),
        );
        if (existing) return { ...existing, delivery_status: 'DELIVERED' };
      }
    }
    let sent;
    try {
      sent = await this.sendMessageTx(ctx, threadId, input);
    } catch (err) {
      if (input.client_msg_id && this.redis) await abortSend(this.redis, ctx.userId, input.client_msg_id);
      throw err;
    }
    if (input.client_msg_id && this.redis) {
      await finishSend(this.redis, ctx.userId, input.client_msg_id, sent.id);
    }
    const { _notify, ...response } = sent;
    // Emit only AFTER the transaction committed, so a client that refetches on this
    // event is guaranteed to see the new row.
    this.realtime.emit('chat.message', ctx.orgId, response.branchId, {
      thread_id: response.threadId,
      message_id: response.id,
      sender_id: ctx.userId,
      created_at: response.createdAt.toISOString(),
      deferred_by_quiet_hours: response.delivery_status === 'QUEUED_FOR_MORNING',
    });
    if (this.notifier) {
      const event = chatToFamilyEvent({
        orgId: ctx.orgId,
        branchId: response.branchId,
        threadId: response.threadId,
        messageId: response.id,
        senderId: ctx.userId,
        body: response.body,
        isUrgent: response.isUrgent,
        studentId: _notify.studentId,
        threadKind: _notify.kind,
      });
      if (event) void this.notifier.publish(event);
    }
    return response;
  }

  async markThreadRead(ctx: TenantContext, threadId: string) {
    const thread = await this.prisma.withTenantContext(ctx, async (tx) =>
      tx.thread.findFirst({
        where: { id: threadId, ...(await this.threadAccessWhere(tx, ctx)) },
        select: { id: true, branchId: true },
      }),
    );
    if (!thread) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
    }
    const readAt = this.redis
      ? await markThreadReadBy(this.redis, threadId, ctx.userId)
      : new Date().toISOString();
    this.realtime.emit('chat.read', ctx.orgId, thread.branchId, {
      thread_id: threadId,
      user_id: ctx.userId,
      read_at: readAt,
    });
    return { thread_id: threadId, read_at: readAt };
  }

  private async sendMessageTx(
    ctx: TenantContext,
    threadId: string,
    input: { topic: string; body: string; is_urgent: boolean },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const thread = await tx.thread.findFirst({
        where: { id: threadId, ...(await this.threadAccessWhere(tx, ctx)) },
      });
      if (!thread) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Thread not found.');
      }

      const branch = await tx.branch.findUnique({
        where: { id: thread.branchId },
        select: { settings: true },
      });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      const quietHours = settings.quiet_hours as { start?: string; end?: string } | undefined;
      const inQuietHours = this.isQuietHours(quietHours) && !input.is_urgent;

      const message = await tx.message.create({
        data: {
          organizationId: ctx.orgId,
          branchId: thread.branchId,
          threadId: thread.id,
          senderId: ctx.userId,
          topic: input.topic,
          body: input.body,
          isUrgent: input.is_urgent,
        },
      });

      return {
        ...message,
        delivery_status: inQuietHours ? 'QUEUED_FOR_MORNING' : 'DELIVERED',
        _notify: {
          studentId: thread.studentId,
          kind: thread.kind as 'TEACHER' | 'STAFF' | 'ADMIN' | 'CLASS',
        },
      };
    });
  }

  async deleteMessage(ctx: TenantContext, messageId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.message.findFirst({
        where: { id: messageId, organizationId: ctx.orgId, deletedAt: null },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Message not found.');
      }

      await tx.message.update({
        where: { id: messageId },
        data: { deletedAt: new Date(), body: '[Message deleted]' },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'message',
        entityId: messageId,
        action: 'MESSAGE_TOMBSTONED',
      });
    });
  }

  async postAnnouncement(
    ctx: TenantContext,
    input: { title: string; body: string; audience_scope: 'BRANCH' | 'ROOM'; room_id?: string },
  ) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const item = await tx.feedItem.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          type: 'ANNOUNCEMENT',
          audienceScope: input.audience_scope as AudienceScope,
          roomId: input.room_id ?? null,
          authorId: ctx.userId,
          payload: { title: input.title, body: input.body },
        },
      });

      this.realtime.emit('feed.new', ctx.orgId, ctx.branchId, {
        feed_item_id: item.id,
        type: 'ANNOUNCEMENT',
      });

      return item;
    });
  }

  async publishNewsletter(
    ctx: TenantContext,
    input: { title: string; body: string; channels: string[] },
  ) {
    const newsletterId = randomUUID();
    await this.audit.log(ctx, {
      entityType: 'newsletter',
      entityId: newsletterId,
      action: 'NEWSLETTER_QUEUED',
      afterState: input as unknown as Prisma.InputJsonValue,
    });
    return {
      id: newsletterId,
      status: 'QUEUED',
      channels: input.channels,
      title: input.title,
    };
  }

  async getSettings(ctx: TenantContext) {
    if (!ctx.branchId) return { quiet_hours: null };
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = await tx.branch.findUnique({
        where: { id: ctx.branchId! },
        select: { settings: true },
      });
      const settings = (branch?.settings ?? {}) as Record<string, unknown>;
      return { quiet_hours: settings.quiet_hours ?? { start: '21:00', end: '07:00' } };
    });
  }

  async updateSettings(ctx: TenantContext, quietHours: { start: string; end: string }) {
    if (!ctx.branchId) {
      throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'Branch context required.');
    }
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const branch = await tx.branch.findUnique({ where: { id: ctx.branchId! } });
      if (!branch) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Branch not found.');
      }
      const settings = (branch.settings ?? {}) as Record<string, unknown>;
      await tx.branch.update({
        where: { id: branch.id },
        data: {
          settings: {
            ...settings,
            quiet_hours: quietHours,
          } as Prisma.InputJsonValue,
        },
      });
      return { quiet_hours: quietHours };
    });
  }

  private isQuietHours(quietHours?: { start?: string; end?: string }): boolean {
    if (!quietHours?.start || !quietHours?.end) return false;
    const now = new Date();
    const hhmm = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
    if (quietHours.start > quietHours.end) {
      return hhmm >= quietHours.start || hhmm < quietHours.end;
    }
    return hhmm >= quietHours.start && hhmm < quietHours.end;
  }

  async sendBroadcast(
    ctx: TenantContext,
    input: {
      mode: 'GROUP' | 'DIRECT';
      title: string;
      body: string;
      audiences: string[];
      recipient_email?: string;
      channels: string[];
      scheduled_at?: string;
    },
  ) {
    if (!ctx.branchId) {
      const firstBranch = await this.prisma.branch.findFirst({
        where: { organizationId: ctx.orgId },
      });
      if (!firstBranch) {
        throw new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', 'No branch found.');
      }
      ctx = { ...ctx, branchId: firstBranch.id };
    }

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const sender = await tx.user.findUnique({
        where: { id: ctx.userId },
        select: { fullName: true },
      });

      const item = await tx.feedItem.create({
        data: {
          organizationId: ctx.orgId,
          branchId: ctx.branchId!,
          type: 'BROADCAST',
          audienceScope: AudienceScope.BRANCH,
          authorId: ctx.userId,
          payload: {
            mode: input.mode,
            title: input.title,
            body: input.body,
            audiences: input.audiences,
            recipient_email: input.recipient_email ?? null,
            channels: input.channels,
            scheduled_at: input.scheduled_at ?? null,
            sender_name: sender?.fullName ?? ctx.role,
          } as Prisma.InputJsonValue,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'feed_item',
        entityId: item.id,
        action: 'BROADCAST_SENT',
        afterState: {
          mode: input.mode,
          title: input.title,
          audiences: input.audiences,
          channels: input.channels,
        },
      });

      this.realtime.emit('feed.new', ctx.orgId, ctx.branchId, {
        feed_item_id: item.id,
        type: 'BROADCAST',
        title: input.title,
        audiences: input.audiences,
      });

      const targetMemberships = await tx.membership.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(input.audiences.length > 0 ? { role: { in: input.audiences as never[] } } : {}),
        },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              deviceSessions: {
                where: { pushToken: { not: null } },
                select: { platform: true, pushToken: true },
              },
            },
          },
        },
      });

      const recipients = targetMemberships
        .filter(
          (m) =>
            input.mode !== 'DIRECT' ||
            !input.recipient_email ||
            m.user.email?.toLowerCase() === input.recipient_email.toLowerCase(),
        )
        .map((m) => ({
          user_id: m.user.id,
          email: m.user.email,
          push_tokens: m.user.deviceSessions
            .filter((d) => Boolean(d.pushToken))
            .map((d) => ({ platform: d.platform, token: d.pushToken! })),
        }));

      void this.notificationClient.dispatch({
        event: 'broadcast.dispatch',
        organization_id: ctx.orgId,
        branch_id: ctx.branchId,
        mode: input.mode,
        title: input.title,
        body: input.body,
        audiences: input.audiences,
        channels: input.channels as Array<'IN_APP' | 'WEB_PUSH' | 'FCM_PUSH'>,
        recipients,
        scheduled_at: input.scheduled_at ?? null,
      });

      return {
        id: item.id,
        status: input.scheduled_at ? 'SCHEDULED' : 'SENT',
        title: input.title,
        audiences: input.audiences,
        channels: input.channels,
        created_at: item.createdAt,
      };
    });
  }

  async listBroadcasts(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const items = await tx.feedItem.findMany({
        where: {
          organizationId: ctx.orgId,
          type: 'BROADCAST',
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      });

      const visible = items.filter((item) => {
        const payload = (item.payload ?? {}) as {
          audiences?: string[];
          cancelled?: boolean;
          scheduled_at?: string | null;
        };
        if (ctx.role === 'HQ_SUPER_ADMIN' || ctx.role === 'BRANCH_ADMIN') return true;
        if (payload.cancelled) return false;
        if (payload.scheduled_at && new Date(payload.scheduled_at) > new Date()) return false;
        const audiences = Array.isArray(payload.audiences) ? payload.audiences : [];
        return audiences.includes(ctx.role) || (ctx.role === 'STAFF' && audiences.includes('TEACHER'));
      });

      return {
        broadcasts: visible.map((i) => ({
          id: i.id,
          created_at: i.createdAt,
          ...(i.payload as Record<string, unknown>),
        })),
      };
    });
  }

  async rescheduleBroadcast(ctx: TenantContext, id: string, scheduledAt: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.feedItem.findFirst({
        where: { id, organizationId: ctx.orgId, type: 'BROADCAST' },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Broadcast not found.');
      }

      const prevPayload = (existing.payload ?? {}) as Record<string, unknown>;
      const nextPayload = {
        ...prevPayload,
        scheduled_at: scheduledAt,
        cancelled: false,
      };

      const updated = await tx.feedItem.update({
        where: { id: existing.id },
        data: { payload: nextPayload as Prisma.InputJsonValue },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'feed_item',
        entityId: updated.id,
        action: 'BROADCAST_RESCHEDULED',
        afterState: { scheduled_at: scheduledAt },
      });

      return {
        id: updated.id,
        created_at: updated.createdAt,
        ...(updated.payload as Record<string, unknown>),
      };
    });
  }

  async cancelBroadcast(ctx: TenantContext, id: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const existing = await tx.feedItem.findFirst({
        where: { id, organizationId: ctx.orgId, type: 'BROADCAST' },
      });
      if (!existing) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Broadcast not found.');
      }

      const prevPayload = (existing.payload ?? {}) as Record<string, unknown>;
      const nextPayload = {
        ...prevPayload,
        cancelled: true,
      };

      const updated = await tx.feedItem.update({
        where: { id: existing.id },
        data: { payload: nextPayload as Prisma.InputJsonValue },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'feed_item',
        entityId: updated.id,
        action: 'BROADCAST_CANCELLED',
      });

      return {
        id: updated.id,
        cancelled: true,
      };
    });
  }
}
