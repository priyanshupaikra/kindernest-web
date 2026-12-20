import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomInt, randomUUID } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiException } from '../../common/errors/api-error';
import { TenantContext } from '../../common/middleware/tenant-context.middleware';
import { hashSecret, signJwt } from '../../common/security/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.module';
import { SubscriptionService } from '../subscription/subscription.service';

@Injectable()
export class WorkforceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly subscriptionService: SubscriptionService,
  ) {}

  async listStaff(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const staff = await tx.staffProfile.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: {
          user: { select: { id: true, fullName: true, email: true, phone: true, passwordHash: true } },
          credentials: true,
        },
      });
      const userIds = staff.map((s) => s.userId);
      const memberships = userIds.length
        ? await tx.membership.findMany({
            where: {
              organizationId: ctx.orgId,
              userId: { in: userIds },
            },
          })
        : [];
      const rooms = await tx.room.findMany({
        where: { organizationId: ctx.orgId },
        select: { id: true, name: true, classCode: true },
      });
      const roomMap = new Map(rooms.map((r) => [r.id, r]));
      const memByUser = new Map(memberships.map((m) => [m.userId, m]));

      return {
        staff: staff.map((s) => {
          const mem = memByUser.get(s.userId);
          const assignedRooms = (mem?.assignedRoomIds ?? [])
            .map((rid) => roomMap.get(rid))
            .filter(Boolean);
          return {
            id: s.id,
            user_id: s.userId,
            full_name: s.user.fullName,
            email: s.user.email,
            phone: s.user.phone,
            role: mem?.role ?? 'TEACHER',
            status: s.status,
            is_qualified: s.isQualified,
            has_password: Boolean(s.user.passwordHash),
            assigned_rooms: assignedRooms,
            credentials: s.credentials,
          };
        }),
      };
    });
  }

  async addStaff(
    ctx: TenantContext,
    items: Array<{
      full_name: string;
      email?: string;
      phone?: string;
      password?: string;
      role: 'BRANCH_ADMIN' | 'TEACHER' | 'STAFF' | 'ACCOUNTANT';
      is_qualified: boolean;
      assigned_room_ids: string[];
      pin?: string;
    }>,
  ) {
    if (!ctx.branchId) {
      throw new ApiException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Branch context is required.',
      );
    }

    await this.subscriptionService.assertSeatAvailable(ctx.orgId, items.length);

    return this.prisma.withTenantContext(ctx, async (tx) => {
      const created = [];
      for (const item of items) {
        const user = await tx.user.create({
          data: {
            fullName: item.full_name,
            email: item.email ?? null,
            phone: item.phone ?? null,
            passwordHash: item.password ? hashSecret(item.password) : null,
            pinHash: item.pin ? hashSecret(item.pin) : null,
          },
        });

        await tx.membership.create({
          data: {
            userId: user.id,
            organizationId: ctx.orgId,
            branchId: ctx.branchId!,
            role: item.role as Role,
            assignedRoomIds: item.assigned_room_ids,
          },
        });

        const profile = await tx.staffProfile.create({
          data: {
            organizationId: ctx.orgId,
            branchId: ctx.branchId!,
            userId: user.id,
            isQualified: item.is_qualified,
          },
        });

        created.push({ staff_id: profile.id, user_id: user.id, full_name: user.fullName });
      }
      return { created };
    });
  }

  async inviteStaff(ctx: TenantContext, staffIds: string[]) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profiles = await tx.staffProfile.findMany({
        where: {
          id: { in: staffIds },
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: { user: true },
      });

      return {
        invited_count: profiles.length,
        invited: profiles.map((p) => ({
          staff_id: p.id,
          email: p.user.email,
          phone: p.user.phone,
          status: 'INVITE_QUEUED',
        })),
      };
    });
  }

  async getStaffCredentials(ctx: TenantContext, staffId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const creds = await tx.credential.findMany({
        where: {
          staffId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        orderBy: { expiresAt: 'asc' },
      });

      const now = Date.now();
      return {
        credentials: creds.map((c) => {
          const daysLeft = Math.ceil((c.expiresAt.getTime() - now) / (1000 * 60 * 60 * 24));
          const alert =
            daysLeft <= 0
              ? 'EXPIRED'
              : daysLeft <= 7
                ? '7D_ALERT'
                : daysLeft <= 15
                  ? '15D_ALERT'
                  : daysLeft <= 30
                    ? '30D_ALERT'
                    : 'OK';
          return {
            ...c,
            days_until_expiry: daysLeft,
            alert_level: alert,
          };
        }),
      };
    });
  }

  async generateStaffCredentials(ctx: TenantContext, staffProfileId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { id: staffProfileId, organizationId: ctx.orgId },
        include: { user: true },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff member not found.');
      }

      const tempPassword = `Xorbay@${randomInt(1000, 9999)}`;
      await tx.user.update({
        where: { id: profile.userId },
        data: { passwordHash: hashSecret(tempPassword) },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'staff_profile',
        entityId: profile.id,
        action: 'STAFF_CREDENTIALS_GENERATED',
        afterState: { email: profile.user.email },
      });

      return {
        staff_id: profile.id,
        full_name: profile.user.fullName,
        email: profile.user.email,
        temporary_password: tempPassword,
      };
    });
  }

  async updateStaff(
    ctx: TenantContext,
    staffProfileId: string,
    input: {
      full_name?: string;
      email?: string;
      phone?: string | null;
      role?: 'BRANCH_ADMIN' | 'TEACHER' | 'STAFF' | 'ACCOUNTANT';
      status?: 'ACTIVE' | 'SUSPENDED';
      assigned_room_ids?: string[];
    },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { id: staffProfileId, organizationId: ctx.orgId },
        include: { user: true },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff member not found.');
      }
      if (ctx.branchId && profile.branchId !== ctx.branchId) {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_BRANCH',
          'Cannot access staff from another branch.',
        );
      }

      if (input.email && input.email !== profile.user.email) {
        const conflict = await tx.user.findUnique({ where: { email: input.email } });
        if (conflict && conflict.id !== profile.userId) {
          throw new ApiException(
            HttpStatus.CONFLICT,
            'VALIDATION_ERROR',
            'Another user already uses that email.',
          );
        }
      }

      await tx.user.update({
        where: { id: profile.userId },
        data: {
          ...(input.full_name !== undefined ? { fullName: input.full_name } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
        },
      });

      const membership = await tx.membership.findFirst({
        where: {
          userId: profile.userId,
          organizationId: ctx.orgId,
          branchId: profile.branchId,
        },
      });
      if (membership && (input.role !== undefined || input.assigned_room_ids !== undefined)) {
        await tx.membership.update({
          where: { id: membership.id },
          data: {
            ...(input.role !== undefined ? { role: input.role as Role } : {}),
            ...(input.assigned_room_ids !== undefined
              ? { assignedRoomIds: input.assigned_room_ids }
              : {}),
          },
        });
      }

      if (input.status !== undefined) {
        await tx.staffProfile.update({
          where: { id: profile.id },
          data: { status: input.status },
        });
      }

      await this.audit.logTx(tx, ctx, {
        entityType: 'staff_profile',
        entityId: profile.id,
        action: 'STAFF_UPDATED',
        afterState: input as Prisma.InputJsonValue,
      });

      return { id: profile.id, updated: true };
    });
  }

  async deleteStaff(ctx: TenantContext, staffProfileId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { id: staffProfileId, organizationId: ctx.orgId },
        include: { user: { select: { id: true, fullName: true, email: true } } },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff member not found.');
      }
      if (ctx.branchId && profile.branchId !== ctx.branchId) {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_BRANCH',
          'Cannot delete staff from another branch.',
        );
      }

      await tx.credential.deleteMany({
        where: { organizationId: ctx.orgId, staffId: profile.id },
      });
      await tx.timeEntry.deleteMany({
        where: { organizationId: ctx.orgId, staffId: profile.id },
      });
      await tx.membership.deleteMany({
        where: {
          organizationId: ctx.orgId,
          branchId: profile.branchId,
          userId: profile.userId,
        },
      });
      await tx.staffProfile.delete({ where: { id: profile.id } });

      await this.audit.logTx(tx, ctx, {
        entityType: 'staff_profile',
        entityId: profile.id,
        action: 'STAFF_DELETED',
        beforeState: {
          user_id: profile.userId,
          full_name: profile.user.fullName,
          email: profile.user.email,
        },
      });

      return { deleted: true, id: profile.id };
    });
  }

  async addCredential(
    ctx: TenantContext,
    staffId: string,
    input: { name: string; expires_at: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: {
          id: staffId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff profile not found.');
      }

      return tx.credential.create({
        data: {
          organizationId: ctx.orgId,
          branchId: profile.branchId,
          staffId: profile.id,
          name: input.name,
          expiresAt: new Date(input.expires_at),
        },
      });
    });
  }

  async getMySchedule(ctx: TenantContext, from?: string, to?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const membership = await tx.membership.findFirst({
        where: {
          userId: ctx.userId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
      });
      const rooms = membership?.assignedRoomIds.length
        ? await tx.room.findMany({
            where: { id: { in: membership.assignedRoomIds } },
            select: { id: true, name: true, ageBand: true, maxRatio: true },
          })
        : [];

      return {
        from: from ?? new Date().toISOString().slice(0, 10),
        to: to ?? new Date().toISOString().slice(0, 10),
        assigned_rooms: rooms,
      };
    });
  }

  async clockIn(
    ctx: TenantContext,
    input: { room_id?: string; source: string; device_id?: string },
  ) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { userId: ctx.userId, organizationId: ctx.orgId },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff profile not found.');
      }

      const openEntry = await tx.timeEntry.findFirst({
        where: { staffId: profile.id, clockOut: null },
      });
      if (openEntry) {
        return openEntry;
      }

      const entry = await tx.timeEntry.create({
        data: {
          organizationId: ctx.orgId,
          branchId: profile.branchId,
          staffId: profile.id,
          roomId: input.room_id ?? null,
          clockIn: new Date(),
          source: input.source,
          deviceId: input.device_id ?? null,
        },
      });

      await this.audit.logTx(tx, ctx, {
        entityType: 'time_entry',
        entityId: entry.id,
        action: 'STAFF_CLOCK_IN',
        afterState: { room_id: input.room_id ?? null, is_qualified: profile.isQualified },
      });

      this.realtime.emit('ratio.updated', ctx.orgId, profile.branchId, {
        room_id: input.room_id ?? null,
        staff_id: profile.id,
        action: 'clock_in',
      });

      return entry;
    });
  }

  async clockOut(ctx: TenantContext, entryId?: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { userId: ctx.userId, organizationId: ctx.orgId },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff profile not found.');
      }

      const openEntry = await tx.timeEntry.findFirst({
        where: {
          ...(entryId ? { id: entryId } : {}),
          staffId: profile.id,
          clockOut: null,
        },
        orderBy: { clockIn: 'desc' },
      });
      if (!openEntry) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'No active clock-in entry.');
      }

      const updated = await tx.timeEntry.update({
        where: { id: openEntry.id },
        data: { clockOut: new Date() },
      });

      this.realtime.emit('ratio.updated', ctx.orgId, profile.branchId, {
        room_id: openEntry.roomId,
        staff_id: profile.id,
        action: 'clock_out',
      });

      return updated;
    });
  }

  async getTimecards(ctx: TenantContext, period?: string, onlyMine = false) {
    const { start, end } = this.parsePeriod(period);
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const entries = await tx.timeEntry.findMany({
        where: {
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
          ...(onlyMine ? { staff: { userId: ctx.userId } } : {}),
          clockIn: { gte: start, lt: end },
        },
        include: {
          staff: { include: { user: { select: { id: true, fullName: true } } } },
        },
        orderBy: { clockIn: 'desc' },
      });

      return {
        period: `${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`,
        entries: entries.map((e) => ({
          id: e.id,
          staff_id: e.staffId,
          staff_name: e.staff.user.fullName,
          room_id: e.roomId,
          clock_in: e.clockIn,
          clock_out: e.clockOut,
          hours: e.clockOut
            ? Number(((e.clockOut.getTime() - e.clockIn.getTime()) / 3600000).toFixed(2))
            : null,
        })),
      };
    });
  }

  async submitTimeOff(
    ctx: TenantContext,
    input: { start_date: string; end_date: string; reason: string },
  ) {
    const requestId = randomUUID();
    await this.audit.log(ctx, {
      entityType: 'time_off',
      entityId: requestId,
      action: 'TIME_OFF_REQUESTED',
      afterState: input as unknown as Prisma.InputJsonValue,
    });
    return {
      id: requestId,
      status: 'PENDING_APPROVAL',
      ...input,
    };
  }

  async getMyCredentials(ctx: TenantContext) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: { userId: ctx.userId, organizationId: ctx.orgId },
      });
      if (!profile) return { credentials: [] };
      return this.getStaffCredentials(ctx, profile.id);
    });
  }

  async exportPayrollCsv(ctx: TenantContext, period?: string): Promise<string> {
    const { entries } = await this.getTimecards(ctx, period, false);
    const header = 'staff_id,staff_name,clock_in,clock_out,hours';
    const rows = entries.map(
      (e) =>
        `${e.staff_id},"${e.staff_name.replace(/"/g, '""')}",${e.clock_in.toISOString()},${e.clock_out ? e.clock_out.toISOString() : ''},${e.hours ?? 0}`,
    );
    return [header, ...rows].join('\n');
  }

  private parsePeriod(period?: string) {
    const now = new Date();
    if (period && /^\d{4}-\d{2}$/.test(period)) {
      const [y, m] = period.split('-').map(Number);
      const start = new Date(Date.UTC(y, m - 1, 1));
      const end = new Date(Date.UTC(y, m, 1));
      return { start, end };
    }
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { start, end };
  }

  /**
   * Admin "enters" a teacher/staff dashboard (view-as). Issues a short-lived
   * (1h, non-refreshable) token for the staff member's own user + membership,
   * so RBAC and room scoping behave exactly as for that teacher. Audited.
   */
  async enterStaff(ctx: TenantContext, staffProfileId: string) {
    return this.prisma.withTenantContext(ctx, async (tx) => {
      const profile = await tx.staffProfile.findFirst({
        where: {
          id: staffProfileId,
          organizationId: ctx.orgId,
          ...(ctx.branchId ? { branchId: ctx.branchId } : {}),
        },
        include: { user: { select: { id: true, fullName: true } } },
      });
      if (!profile) {
        throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Staff member not found.');
      }
      if (profile.status === 'SUSPENDED') {
        throw new ApiException(
          HttpStatus.FORBIDDEN,
          'FORBIDDEN_ROLE',
          'This teacher is suspended and cannot enter the dashboard.',
        );
      }
      const membership = await tx.membership.findFirst({
        where: {
          userId: profile.userId,
          organizationId: ctx.orgId,
          role: { in: ['TEACHER', 'STAFF'] },
        },
      });
      if (!membership) {
        throw new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Only teacher or staff accounts can be entered.',
        );
      }
      const branchId = membership.branchId ?? ctx.branchId;

      await this.audit.logTx(tx, ctx, {
        entityType: 'staff_profile',
        entityId: profile.id,
        action: 'ADMIN_ENTERED_TEACHER_DASHBOARD',
        afterState: { staff_user_id: profile.userId, role: membership.role },
      });

      return {
        access_token: signJwt(
          {
            sub: profile.userId,
            org_id: ctx.orgId,
            branch_id: branchId,
            role: membership.role,
            branch_ids: branchId ? [branchId] : [],
          },
          3600,
        ),
        org_id: ctx.orgId,
        branch_id: branchId,
        user_id: profile.userId,
        full_name: profile.user.fullName,
        role: membership.role,
      };
    });
  }
}
